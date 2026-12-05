import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe(".env.example", () => {
  it("does not ship a usable AUTH_SECRET", () => {
    const line = readFileSync(".env.example", "utf8")
      .split(/\r?\n/)
      .find((l) => l.startsWith("AUTH_SECRET="));

    // An example value would be a publicly known signing key for anyone who copies the file as is.
    expect(line).toBeDefined();
    expect(line!.slice("AUTH_SECRET=".length).replace(/^["']|["']$/g, "")).toBe("");
  });
});
