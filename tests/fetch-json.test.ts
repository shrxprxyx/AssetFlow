import { describe, it, expect, afterEach, vi } from "vitest";
import { fetchJson } from "@/utils/fetchJson";

const reply = (status: number, body?: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(body === undefined ? "not json" : JSON.stringify(body), { status })));

afterEach(() => vi.unstubAllGlobals());

describe("fetchJson", () => {
  it("returns the body of a good response", async () => {
    reply(200, { available: 3 });
    expect(await fetchJson("/x")).toEqual({ available: 3 });
  });

  it("throws the API's own message for a failed response, instead of handing back its body as data", async () => {
    reply(429, { error: "rate_limited", message: "Too many requests. Please try again later." });
    await expect(fetchJson("/x")).rejects.toThrow("Too many requests. Please try again later.");
  });

  it("gives a plain sentence when the failure has no usable body", async () => {
    reply(500);
    await expect(fetchJson("/x")).rejects.toThrow("Something went wrong (500). Try again.");
  });

  it("says the server can't be reached when the request itself fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    await expect(fetchJson("/x")).rejects.toThrow("Can't reach the server");
  });
});
