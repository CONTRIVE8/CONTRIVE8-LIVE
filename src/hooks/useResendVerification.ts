import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { takeCaptchaToken } from "@/lib/captcha";
import { friendlyAuthError, isEmailRateLimited } from "@/lib/authErrors";

export const RESEND_COOLDOWN_SECONDS = 60;

/**
 * Sends the verification e-mail again. Two limits apply: this 60-second cooldown (and one request at a time) in the browser, and Supabase's
 * own per-address e-mail limit on the server, which is what actually stops abuse; its refusal is shown as a friendly message.
 */
export function useResendVerification(email: string | undefined) {
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (seconds <= 0) return;
    const t = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [seconds]);

  const resend = useCallback(async () => {
    if (!email || busy || seconds > 0) return;
    setBusy(true); setMessage(null);
    const captchaToken = takeCaptchaToken();
    const { error } = await supabase.auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo: `${window.location.origin}/auth`, ...(captchaToken ? { captchaToken } : {}) },
    });
    setBusy(false);
    if (error) {
      if (isEmailRateLimited(error)) setSeconds(RESEND_COOLDOWN_SECONDS);
      setMessage({ ok: false, text: friendlyAuthError(error) });
      return;
    }
    setSeconds(RESEND_COOLDOWN_SECONDS);
    setMessage({ ok: true, text: "Verification email sent. Check your inbox and spam folder." });
  }, [email, busy, seconds]);

  return { resend, busy, seconds, message };
}
