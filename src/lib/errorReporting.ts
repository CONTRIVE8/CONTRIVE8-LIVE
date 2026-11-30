/**
 * Single place errors are reported from. It sends to Sentry ONLY if the person running the app has configured one
 * (VITE_SENTRY_DSN) - the SDK is not bundled; set it up with docs/security/MONITORING.md. Without a DSN this does nothing, and it never throws.
 * Request bodies, tokens and the signed-in person's e-mail are never attached.
 */
type Reporter = (error: unknown, context?: Record<string, unknown>) => void;
let reporter: Reporter | null = null;

export function setErrorReporter(r: Reporter | null): void { reporter = r; }

export function reportError(error: unknown, context?: Record<string, unknown>): void {
  try { reporter?.(error, context); } catch { /* reporting must never break the app */ }
}
