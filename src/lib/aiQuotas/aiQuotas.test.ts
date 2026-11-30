/** Advanced AI quotas: input checks, wording, the member's allowance note, and how a quota refusal is worded for the person. */
import { describe, expect, it } from "vitest";
import { allowanceNotice, isoToLocal, localToIso, nearestLimit, originLabel, overrideActive, positiveOrNull, summarizePolicy, validateDraft, type MyQuota } from "./index";
import { rateLimitMessage } from "../rateLimit";

const ok = { max_requests: 60, window_minutes: 60, daily_quota: null, monthly_quota: null, minute_quota: null, token_hour_quota: null, token_day_quota: null, token_month_quota: null, max_input_tokens: null, max_output_tokens: null, max_total_tokens: null, max_concurrent: null, global_concurrent: null, reason: "because" };

describe("input checks", () => {
  it("empty means off; a whole number of 1+ is accepted; anything else is rejected", () => {
    expect(positiveOrNull("")).toBeNull(); expect(positiveOrNull("  ")).toBeNull(); expect(positiveOrNull("1,500")).toBe(1500);
    for (const b of ["0", "-3", "2.5", "abc", "1e3", "NaN"]) expect(positiveOrNull(b), b).toBe("bad");
  });
  it("a plain draft is valid", () => { expect(validateDraft(ok)).toEqual([]); });
  it("token limits must grow with the period", () => {
    expect(validateDraft({ ...ok, token_hour_quota: 9000, token_day_quota: 5000 }).join()).toMatch(/hour ≤ day ≤ month/);
    expect(validateDraft({ ...ok, token_day_quota: 9000, token_month_quota: 5000 }).join()).toMatch(/hour ≤ day ≤ month/);
    expect(validateDraft({ ...ok, token_hour_quota: 1000, token_day_quota: 5000, token_month_quota: 20000 })).toEqual([]);
  });
  it("monthly requests cannot be below daily", () => { expect(validateDraft({ ...ok, daily_quota: 100, monthly_quota: 50 }).join()).toMatch(/monthly limit cannot be lower/); });
  it("input and output caps cannot exceed the total cap", () => { expect(validateDraft({ ...ok, max_total_tokens: 1000, max_input_tokens: 2000 }).join()).toMatch(/cannot be larger than the total/); });
  it("a reason is required", () => { expect(validateDraft({ ...ok, reason: " x " }).join()).toMatch(/reason/); });
  it("the window and limits stay in range", () => {
    expect(validateDraft({ ...ok, max_requests: null }).join()).toMatch(/between 1 and 100,000/); expect(validateDraft({ ...ok, window_minutes: 0 }).join()).toMatch(/window/);
    expect(validateDraft({ ...ok, minute_quota: 10001 }).join()).toMatch(/10,000/); expect(validateDraft({ ...ok, max_concurrent: 1001 }).join()).toMatch(/1,000/);
  });
});

describe("wording", () => {
  it("summarises a policy, leaving off limits out", () => {
    const s = summarizePolicy({ ...ok, window_seconds: 3600, global_concurrent: null, max_concurrent: 2, token_day_quota: 50000 } as never);
    expect(s).toMatch(/60\/1 h/); expect(s).toMatch(/2 at once/); expect(s).toMatch(/50,000\/day/); expect(s).not.toMatch(/min\b.*min/);
  });
  it("origin labels are plain words", () => { expect(originLabel("override")).toBe("Personal override"); expect(originLabel("role policy")).toBe("Role limit"); expect(originLabel("built-in")).toBe("Built-in default"); expect(originLabel(undefined)).toBe("—"); });
  it("a local date-time round-trips and bad input is null", () => { const iso = localToIso("2026-11-05T14:30"); expect(iso).toMatch(/Z$/); expect(isoToLocal(iso)).toBe("2026-11-05T14:30"); expect(localToIso("")).toBeNull(); expect(localToIso("nope")).toBeNull(); expect(isoToLocal("nope")).toBe(""); });
  it("an override is active only inside its window", () => {
    const now = Date.parse("2026-11-02T12:00:00Z");
    expect(overrideActive({ starts_at: null, expires_at: null }, now)).toBe(true); expect(overrideActive({ starts_at: "2026-11-03T00:00:00Z", expires_at: null }, now)).toBe(false);
    expect(overrideActive({ starts_at: null, expires_at: "2026-11-02T11:00:00Z" }, now)).toBe(false); expect(overrideActive({ starts_at: "2026-11-01T00:00:00Z", expires_at: "2026-11-09T00:00:00Z" }, now)).toBe(true);
  });
});

describe("the member's allowance note", () => {
  const q = (used: number, limit = 100, period: "hour" | "day" | "month" = "day"): MyQuota => ({ suspended: false, limits: [{ scope: "all", period, used, limit, resets_at: "2026-11-03T00:00:00Z" }] });
  it("says nothing below 80%", () => { expect(nearestLimit(q(79))).toBeNull(); expect(nearestLimit(null)).toBeNull(); expect(nearestLimit({ suspended: false, limits: [] })).toBeNull(); });
  it("at 80% it says how many are used, in plain words", () => { expect(allowanceNotice(nearestLimit(q(80))!)).toEqual({ atLimit: false, text: "80 of 100 daily AI requests used." }); });
  it("at the limit it explains and gives the reset time", () => {
    const n = allowanceNotice(nearestLimit(q(100))!, "UTC"); expect(n.atLimit).toBe(true); expect(n.text).toBe("You have reached your daily AI request limit (100/100). Your quota resets at 12:00 AM.");
  });
  it("picks the allowance closest to its limit", () => { const m: MyQuota = { suspended: false, limits: [{ scope: "feature", period: "hour", used: 9, limit: 10, resets_at: "2026-11-02T13:00:00Z" }, { scope: "all", period: "day", used: 81, limit: 100, resets_at: "2026-11-03T00:00:00Z" }] }; expect(nearestLimit(m)!.period).toBe("hour"); });
  it("never shows tokens, cost or admin wording", () => { for (const u of [80, 100]) expect(allowanceNotice(nearestLimit(q(u))!).text).not.toMatch(/token|cost|policy|override|role|admin/i); });
});

describe("how a refusal reaches the person", () => {
  it("a quota refusal keeps the server sentence and shows the reset in the person's time", () => {
    const m = rateLimitMessage(429, { code: "quota_exceeded", error: "You have reached your daily AI request limit (100/100). Your quota resets at 00:00 UTC.", reset_at: "2026-11-03T00:00:00Z" })!;
    expect(m).toMatch(/^You have reached your daily AI request limit \(100\/100\)\./); expect(m).toMatch(/Your quota resets at /); expect(m).not.toMatch(/UTC/);
  });
  it("a paused account and a too-large request show the server's sentence unchanged", () => {
    expect(rateLimitMessage(403, { code: "ai_access_paused", error: "AI access is paused on your account." })).toBe("AI access is paused on your account.");
    expect(rateLimitMessage(413, { code: "quota_request_too_large", error: "This request is too large for your current AI allowance." })).toMatch(/too large/);
  });
  it("too many at once suggests a short wait", () => { expect(rateLimitMessage(429, { code: "concurrency_limit", error: "You already have the maximum number of AI requests running.", retry_after_seconds: 5 })).toMatch(/Try again in about 5 seconds/); });
  it("the earlier rate-limit wording is unchanged", () => { expect(rateLimitMessage(429, { code: "rate_limited", error: "Slow down.", retry_after_seconds: 30 })).toBe("Slow down. You can try again in about 30 seconds."); });
});
