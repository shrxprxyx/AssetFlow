import { NextResponse } from "next/server";
import IORedis from "ioredis";
import { redisUrl } from "@/services/queue";

/**
 * Fixed-window rate limiting.
 *
 *   const r = await rateLimit(LIMITS.signup, clientIp(req));
 *   if (!r.allowed) return tooManyRequests(r);
 *
 * Counters live in Redis, so the limit holds across every web instance. If
 * Redis is down the counters fall back to this process's memory (limits then
 * apply per instance) instead of failing the request: an outage must not lock
 * everyone out of the app. Tests and QUEUE_MODE=inline use memory only.
 */

export type RateLimitRule = {
  /** Namespace for the counter, e.g. "signup". */
  name: string;
  /** Requests allowed per window. */
  limit: number;
  windowSec: number;
};

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the window ends and the counter starts again. */
  retryAfterSec: number;
};

/** Every limit in one place. */
export const LIMITS = {
  /** Sign-in attempts per account (see services/loginLimit.ts). */
  loginEmail: { name: "login-email", limit: 10, windowSec: 15 * 60 },
  /** Sign-in attempts per address, across all accounts. */
  loginIp: { name: "login-ip", limit: 30, windowSec: 15 * 60 },
  signup: { name: "signup", limit: 10, windowSec: 60 * 60 },
  forgotPassword: { name: "forgot-password", limit: 10, windowSec: 60 * 60 },
  verifyEmail: { name: "verify-email", limit: 20, windowSec: 60 * 60 },
  resendVerification: { name: "resend-verification", limit: 10, windowSec: 60 * 60 },
  resetPassword: { name: "reset-password", limit: 20, windowSec: 60 * 60 },
  /** Any POST/PUT/PATCH/DELETE by a signed-in user. */
  writes: { name: "writes", limit: 120, windowSec: 60 },
  /** Photo uploads per user, on top of the general write limit. */
  uploads: { name: "uploads", limit: 30, windowSec: 10 * 60 },
} satisfies Record<string, RateLimitRule>;

/* ─────────────────────────────── memory store ─────────────────────────────── */

type Counter = { count: number; resetAt: number };
const memory = new Map<string, Counter>();
const MAX_MEMORY_KEYS = 10_000;

function hitMemory(key: string, windowMs: number) {
  const now = Date.now();

  if (memory.size > MAX_MEMORY_KEYS) {
    for (const [k, c] of memory) if (c.resetAt <= now) memory.delete(k);
  }

  let entry = memory.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    memory.set(key, entry);
  }
  entry.count += 1;
  return { count: entry.count, ttlMs: entry.resetAt - now };
}

/** For tests: forget every counter. */
export function resetRateLimitsForTests() {
  memory.clear();
}

/* ──────────────────────────────── redis store ─────────────────────────────── */

// INCR and the expiry happen in one step, so a crash between them can never
// leave a counter that never expires.
const HIT_SCRIPT = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local t = redis.call('PTTL', KEYS[1])
if t < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[1]); t = tonumber(ARGV[1]) end
return {c, t}
`;

const RETRY_REDIS_AFTER_MS = 10_000;
let redisDownUntil = 0;
const g = globalThis as unknown as { __rateLimitRedis?: IORedis };

const redisEnabled = () => process.env.QUEUE_MODE !== "inline" && process.env.RATE_LIMIT_STORE !== "memory";

function redis() {
  if (!g.__rateLimitRedis) {
    // Fail fast: a request must never wait on a dead Redis.
    g.__rateLimitRedis = new IORedis(redisUrl(), {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 1_000,
    });
    g.__rateLimitRedis.on("error", () => {
      /* handled where it is used: we fall back to memory */
    });
  }
  return g.__rateLimitRedis;
}

type ReadyClient = Pick<IORedis, "status" | "once" | "off">;

/**
 * The client starts connecting when it is created, and with the offline queue
 * off a command sent before that finishes fails at once ("Stream isn't
 * writeable"). So the first request after a start waits (at most 1 s) for the
 * connection instead of being counted in memory with a scary warning.
 *
 * A client that is already reconnecting after a drop does NOT wait: Redis is
 * down, and a request must never queue behind it.
 */
export function waitUntilReady(client: ReadyClient, timeoutMs = 1_000): Promise<void> {
  if (client.status === "ready") return Promise.resolve();
  if (client.status !== "connecting" && client.status !== "connect" && client.status !== "wait") {
    return Promise.reject(new Error(`Redis connection is ${client.status}`));
  }
  return new Promise((resolve, reject) => {
    const onReady = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      client.off("ready", onReady);
      reject(new Error(`Redis not ready after ${timeoutMs} ms`));
    }, timeoutMs);
    client.once("ready", onReady);
  });
}

function markRedisDown(err: unknown) {
  redisDownUntil = Date.now() + RETRY_REDIS_AFTER_MS;
  console.warn("[rateLimit] Redis unavailable, counting in memory for 10s:", (err as Error)?.message);
}

async function hit(key: string, windowMs: number): Promise<{ count: number; ttlMs: number }> {
  if (redisEnabled() && Date.now() >= redisDownUntil) {
    try {
      const client = redis();
      await waitUntilReady(client);
      const [count, ttlMs] = (await client.eval(HIT_SCRIPT, 1, key, String(windowMs))) as [number, number];
      return { count, ttlMs };
    } catch (err) {
      markRedisDown(err);
    }
  }
  return hitMemory(key, windowMs);
}

const keyFor = (rule: RateLimitRule, id: string) => `rl:${rule.name}:${id}`;

/* ──────────────────────────────────── API ─────────────────────────────────── */

let warnedDisabled = false;

/**
 * Load tests send thousands of requests from one machine, which the limits
 * would (rightly) block. Setting RATE_LIMIT_DISABLED=true switches them off for
 * that run. Only the exact value "true" counts. Never set it on a real server.
 */
function limitsDisabled() {
  if (process.env.RATE_LIMIT_DISABLED !== "true") return false;
  if (!warnedDisabled) {
    warnedDisabled = true;
    console.warn("[rateLimit] RATE_LIMIT_DISABLED=true: rate limiting is OFF. Use this for load tests only.");
  }
  return true;
}

/** Counts this request and says whether it is within the limit. */
export async function rateLimit(rule: RateLimitRule, identifier: string): Promise<RateLimitResult> {
  if (limitsDisabled()) {
    return { allowed: true, limit: rule.limit, remaining: rule.limit, retryAfterSec: 1 };
  }
  const { count, ttlMs } = await hit(keyFor(rule, identifier), rule.windowSec * 1000);
  return {
    allowed: count <= rule.limit,
    limit: rule.limit,
    remaining: Math.max(0, rule.limit - count),
    retryAfterSec: Math.max(1, Math.ceil(ttlMs / 1000)),
  };
}

/** Says whether the limit is already used up, without counting this request. */
export async function peekRateLimit(rule: RateLimitRule, identifier: string): Promise<RateLimitResult> {
  const open = { allowed: true, limit: rule.limit, remaining: rule.limit, retryAfterSec: 1 };
  if (limitsDisabled()) return open;
  const key = keyFor(rule, identifier);
  let count = 0;
  let ttlMs = 0;
  let found = false;
  if (redisEnabled() && Date.now() >= redisDownUntil) {
    try {
      const client = redis();
      await waitUntilReady(client);
      count = Number(await client.get(key)) || 0;
      ttlMs = await client.pttl(key);
      found = true;
    } catch (err) {
      markRedisDown(err);
    }
  }
  if (!found) {
    const entry = memory.get(key);
    if (entry && entry.resetAt > Date.now()) {
      count = entry.count;
      ttlMs = entry.resetAt - Date.now();
    }
  }
  return {
    allowed: count < rule.limit,
    limit: rule.limit,
    remaining: Math.max(0, rule.limit - count),
    retryAfterSec: Math.max(1, Math.ceil(ttlMs / 1000)),
  };
}

/** Forget the counter, e.g. after a successful sign-in. */
export async function resetRateLimit(rule: RateLimitRule, identifier: string): Promise<void> {
  const key = keyFor(rule, identifier);
  memory.delete(key);
  if (redisEnabled() && Date.now() >= redisDownUntil) {
    try {
      await redis().del(key);
    } catch (err) {
      markRedisDown(err);
    }
  }
}

export function tooManyRequests(result: RateLimitResult, message = "Too many requests. Please try again later.") {
  return NextResponse.json(
    { error: "rate_limited", message, retryAfterSec: result.retryAfterSec },
    { status: 429, headers: { "Retry-After": String(result.retryAfterSec) } }
  );
}

/**
 * The caller's address, from the proxy's X-Forwarded-For header.
 *
 * A proxy appends the address it saw to whatever the client already sent, so
 * the first entry can be forged and the LAST entries are the trustworthy ones.
 * TRUSTED_PROXY_HOPS is how many proxies sit in front of the app (default 1);
 * the address is the one that many entries from the end. With no header the
 * address is "unknown", and per-address limits should not be applied to it.
 * Logins are also limited per account, so the address alone guards nothing.
 */
export function clientIp(req: { headers: Headers }): string {
  const hops = Math.max(1, Number.parseInt(process.env.TRUSTED_PROXY_HOPS ?? "1", 10) || 1);
  const chain = (req.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((a) => a.trim())
    .filter(Boolean);
  const forwarded = chain[Math.max(0, chain.length - hops)];
  return forwarded || req.headers.get("x-real-ip")?.trim() || UNKNOWN_IP;
}

export const UNKNOWN_IP = "unknown";
