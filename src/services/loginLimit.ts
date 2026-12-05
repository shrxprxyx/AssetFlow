import { LIMITS, UNKNOWN_IP, peekRateLimit, rateLimit, resetRateLimit, type RateLimitResult } from "@/services/rateLimit";

export const LOGIN_EMAIL_RULE = LIMITS.loginEmail;
export const LOGIN_IP_RULE = LIMITS.loginIp;

const emailKey = (email: string) => email.trim().toLowerCase();

/**
 * Counts one sign-in attempt against the account and checks the caller's
 * address. The account limit stops guessing one password list against one
 * person. The address limit stops one machine trying many accounts, so it only
 * counts FAILED attempts (see recordLoginFailure): people behind one office
 * address who sign in correctly never use it up. A caller whose address is not
 * known is not limited by address, since everyone would share one bucket.
 */
export async function consumeLoginAttempt(email: string, ip: string): Promise<RateLimitResult> {
  const byEmail = await rateLimit(LOGIN_EMAIL_RULE, emailKey(email));
  if (!byEmail.allowed || ip === UNKNOWN_IP) return byEmail;
  const byIp = await peekRateLimit(LOGIN_IP_RULE, ip);
  return byIp.allowed ? byEmail : byIp;
}

/** A wrong password or unverified account counts against the caller's address. */
export async function recordLoginFailure(ip: string) {
  if (ip !== UNKNOWN_IP) await rateLimit(LOGIN_IP_RULE, ip);
}

/** A correct password gives the account its attempts back. */
export function clearLoginFailures(email: string) {
  return resetRateLimit(LOGIN_EMAIL_RULE, emailKey(email));
}
