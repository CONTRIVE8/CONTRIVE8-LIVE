/**
 * CAPTCHA (Cloudflare Turnstile) for sign-in, sign-up and password reset.
 * The check itself happens on Supabase's servers: enable "CAPTCHA protection" (Turnstile) in Supabase -> Authentication -> Attack Protection
 * and paste the Turnstile SECRET key there. The browser only obtains a one-time token and hands it to Supabase. If no site key is configured
 * (VITE_TURNSTILE_SITE_KEY) nothing is shown and nothing is sent, so the app keeps working until the switch is turned on in both places.
 */
export const TURNSTILE_SITE_KEY: string | undefined = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || undefined;
export const captchaEnabled = !!TURNSTILE_SITE_KEY;

let token: string | undefined;
export const setCaptchaToken = (t: string | undefined) => { token = t; };

/** Returns the current token once (tokens are single use) and asks every widget on screen to fetch a fresh one. */
export function takeCaptchaToken(): string | undefined {
  const t = token;
  token = undefined;
  if (t && typeof window !== "undefined") window.dispatchEvent(new Event("captcha:reset"));
  return t;
}
