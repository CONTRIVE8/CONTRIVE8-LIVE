import { describe, expect, it } from "vitest";
import { formatWait, rateLimitMessage } from "./rateLimit";

describe("rate-limit wording", () => {
  it("uses the retry time the server gave, in friendly units", () => {
    expect(formatWait(1)).toBe("1 second"); expect(formatWait(45)).toBe("45 seconds"); expect(formatWait(61)).toBe("2 minutes"); expect(formatWait(3600)).toBe("1 hour"); expect(formatWait(7300)).toBe("3 hours");
  });
  it("explains a 429 with the wait, and never invents one", () => {
    expect(rateLimitMessage(429, { error: "Too fast.", code: "rate_limited", retry_after_seconds: 90 })).toBe("Too fast. You can try again in about 2 minutes.");
    expect(rateLimitMessage(429, { error: "Too fast.", code: "rate_limited" })).toBe("Too fast.");
    expect(rateLimitMessage(429, { error: "Too fast.", code: "rate_limited" }, "30")).toContain("30 seconds");
  });
  it("does not treat a provider 429 as the app's own limit", () => {
    expect(rateLimitMessage(429, { error: "AI is busy. Try again in a moment." })).toBeNull();
    expect(rateLimitMessage(500, { error: "x", code: "rate_limited" })).toBeNull();
  });
  it("words a limiter outage as busy, not as the person's fault", () => {
    expect(rateLimitMessage(503, { code: "rate_limit_unavailable" })).toContain("busy");
  });
});
