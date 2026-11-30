import { describe, it, expect, vi } from "vitest";
import { setCaptchaToken, takeCaptchaToken, captchaEnabled } from "./captcha";

describe("captcha token store", () => {
  it("is off (and sends nothing) when no site key is configured", () => {
    expect(captchaEnabled).toBe(false);
    expect(takeCaptchaToken()).toBeUndefined();
  });
  it("hands out a token once and asks the widget for a fresh one", () => {
    const onReset = vi.fn();
    window.addEventListener("captcha:reset", onReset);
    setCaptchaToken("tok-1");
    expect(takeCaptchaToken()).toBe("tok-1");
    expect(takeCaptchaToken()).toBeUndefined();   // single use
    expect(onReset).toHaveBeenCalledTimes(1);
    window.removeEventListener("captcha:reset", onReset);
  });
});
