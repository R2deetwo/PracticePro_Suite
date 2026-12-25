/**
 * D10 regression (2026-12-24, surfaced by the Atrium CI execution round).
 *
 * `startRegistration` is an ACTION: `ctx.db` is undefined there, so the
 * previous direct `checkRateLimit(ctx, …)` call threw on EVERY request and
 * was swallowed as "non-blocking" — signup rate limiting was vacuous. The
 * fix routes the check through `internal.securityHelpers.consumeRateLimit`
 * (the internalMutation written for action contexts) while KEEPING the
 * fail-open catch (an infrastructure outage must not block user acquisition).
 *
 * The counter semantics of the limiter itself are covered by
 * roundQASecurity.test.ts ("Rate limiter simulation — checkRateLimit's exact
 * semantics"); this file pins the ACTION-side wiring so the vacuous path
 * cannot silently return.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const server = readFileSync(resolve(__dirname, "../../convex/myFunctions.ts"), "utf8");

describe("D10 — signup rate limiting actually runs in the startRegistration action", () => {
  it("rate-limits through consumeRateLimit (the action-context helper), not the raw ctx.db check", () => {
    expect(server).toContain("internal.securityHelpers.consumeRateLimit");
    // the broken raw call must be gone from the signup path
    expect(server).not.toContain("await checkRateLimit(ctx, emailRateKey, 5)");
  });

  it("keeps the documented cap (5 attempts per email window) and the RATE_LIMITED contract", () => {
    expect(server).toContain("key: emailRateKey");
    expect(server).toContain("maxRequests: 5");
    expect(server).toContain("code: 'RATE_LIMITED'");
  });

  it("keeps the fail-open catch — an infrastructure failure still must not block signup", () => {
    expect(server).toContain("Rate limit check failed (non-blocking)");
    expect(server).toContain("allowedByEmail = true; // Allow on failure — don't block signup");
  });
});
