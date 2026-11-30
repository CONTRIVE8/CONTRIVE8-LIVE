import { useEffect, useRef } from "react";
import { TURNSTILE_SITE_KEY, setCaptchaToken } from "@/lib/captcha";

declare global {
  interface Window { turnstile?: { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id?: string) => void; remove: (id?: string) => void } }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT_SRC; s.async = true; s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => { scriptPromise = null; reject(new Error("captcha script failed to load")); };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

/** Renders nothing unless a Turnstile site key is configured. */
export function CaptchaWidget() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let id: string | undefined;
    let cancelled = false;
    void loadScript().then(() => {
      if (cancelled || !box.current || !window.turnstile) return;
      id = window.turnstile.render(box.current, {
        sitekey: TURNSTILE_SITE_KEY,
        theme: "auto",
        callback: (t: string) => setCaptchaToken(t),
        "expired-callback": () => setCaptchaToken(undefined),
        "error-callback": () => setCaptchaToken(undefined),
      });
    }).catch(() => undefined);
    const reset = () => { setCaptchaToken(undefined); if (id) window.turnstile?.reset(id); };
    window.addEventListener("captcha:reset", reset);
    return () => {
      cancelled = true;
      window.removeEventListener("captcha:reset", reset);
      setCaptchaToken(undefined);
      if (id) window.turnstile?.remove(id);
    };
  }, []);
  if (!TURNSTILE_SITE_KEY) return null;
  return <div ref={box} className="flex justify-center" aria-label="Security check" />;
}
