/**
 * Error monitoring (Sentry). Active ONLY when VITE_SENTRY_DSN is set at build time; without it nothing is loaded and nothing is sent.
 * The SDK is loaded on demand so people without monitoring pay no download cost. Everything is scrubbed first (see sentryScrub.ts).
 * Setup and the test procedure: docs/security/MONITORING.md.
 */
import { reportError, setErrorReporter } from "@/lib/errorReporting";
import { scrubEvent, cleanUrl, redactString } from "@/lib/sentryScrub";

export const SENTRY_DSN: string | undefined = (import.meta.env.VITE_SENTRY_DSN as string | undefined) || undefined;
let started = false;

export async function initSentry(): Promise<boolean> {
  if (started) return true;
  if (!SENTRY_DSN) return false;
  try {
    const Sentry = await import("@sentry/react");
    const env = (import.meta.env.VITE_APP_ENV as string | undefined) || import.meta.env.MODE;
    Sentry.init({
      dsn: SENTRY_DSN,
      environment: env,
      release: (import.meta.env.VITE_APP_RELEASE as string | undefined) || undefined,
      // collect the minimum: no user info, cookies, headers, request bodies, query strings, AI inputs/outputs, database data or local variables
      dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, genAI: { inputs: false, outputs: false }, databaseQueryData: false, stackFrameVariables: false },
      tracesSampleRate: env === "production" ? 0.1 : 1.0,
      integrations: [Sentry.browserTracingIntegration()],
      tracePropagationTargets: [],                      // never add trace headers to calls to other servers (Supabase, LiveKit, AI)
      maxBreadcrumbs: 30,
      ignoreErrors: ["ResizeObserver loop limit exceeded", "ResizeObserver loop completed with undelivered notifications", "AbortError", "Non-Error promise rejection captured"],
      denyUrls: [/extensions\//i, /^chrome:\/\//i, /^moz-extension:\/\//i, /^safari-extension:\/\//i],
      beforeSend: (event) => scrubEvent(event),
      beforeSendTransaction: (event) => scrubEvent(event),
      beforeBreadcrumb: (b) => (b.category === "console" || b.category === "ui.input" ? null : b),
    });
    setErrorReporter((error, context) => {
      Sentry.withScope((scope) => {
        if (context?.message) scope.setTag("where", redactString(String(context.message)).slice(0, 120));
        scope.setTag("page", cleanUrl(window.location.pathname));
        Sentry.captureException(error instanceof Error ? error : new Error(typeof error === "string" ? redactString(error) : "Unknown error"));
      });
    });
    started = true;
    return true;
  } catch {
    return false;       // monitoring must never stop the app from starting
  }
}

/** Lets you confirm delivery from the browser console: `__sentryTest()` sends one clearly-labelled test error. Only exists when a DSN is configured. */
export function registerSentryTest(): void {
  if (!SENTRY_DSN) return;
  (window as unknown as { __sentryTest?: () => string }).__sentryTest = () => { reportError(new Error("CONTRIVE8 Sentry test error (frontend)"), { message: "manual test" }); return "sent - check Sentry in a minute"; };
}
