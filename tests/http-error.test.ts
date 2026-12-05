import { describe, it, expect } from "vitest";
import { isHttpError } from "@/utils/http";

// Routes use this to tell "a service refused on purpose" ({ status, body })
// from a real crash, which must still be logged and answered with a 500.
describe("isHttpError", () => {
  it("accepts the { status, body } objects that services throw", () => {
    expect(isHttpError({ status: 409, body: { error: "booking_overlap" } })).toBe(true);
  });

  it("rejects ordinary errors and values that are not errors at all", () => {
    expect(isHttpError(new Error("boom"))).toBe(false);
    expect(isHttpError(null)).toBe(false);
    expect(isHttpError(undefined)).toBe(false);
    expect(isHttpError("409")).toBe(false);
  });

  it("rejects objects that only look similar", () => {
    expect(isHttpError({ status: 500 })).toBe(false); // no body to answer with
    expect(isHttpError({ status: "409", body: {} })).toBe(false); // status is not a number
    expect(isHttpError({ status: 409, body: null })).toBe(false);
  });
});
