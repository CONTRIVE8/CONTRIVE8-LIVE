/**
 * Supabase / PostgREST errors are PLAIN OBJECTS ({ message, code, details, hint }), not `Error` instances,
 * so `e instanceof Error ? e.message : "Please try again."` silently throws the real reason away.
 * This reads the message from either shape.
 */
export function errorMessage(e: unknown, fallback = "Please try again."): string {
  if (typeof e === "string" && e.trim()) return e;
  if (e && typeof e === "object") {
    const m = (e as { message?: unknown }).message;
    if (typeof m === "string" && m.trim()) return m;
  }
  return fallback;
}

export function errorCode(e: unknown): string | undefined {
  const c = e && typeof e === "object" ? (e as { code?: unknown }).code : undefined;
  return typeof c === "string" ? c : undefined;
}

/** Friendly wording for the database errors people can actually hit while saving their profile or settings. */
export function describeSaveError(e: unknown): string {
  const msg = errorMessage(e, "");
  const code = errorCode(e);
  if (code === "23505" || /duplicate key|already exists|unique constraint/i.test(msg)) {
    if (/username/i.test(msg)) return "That username was just taken. Pick another one.";
    return "That value is already in use.";
  }
  if (code === "42501" || /row-level security|permission denied/i.test(msg)) return "You don't have permission to change that.";
  if (code === "23514" || /check constraint/i.test(msg)) return "One of the values isn't allowed. Check the fields and try again.";
  if (/Failed to fetch|NetworkError|network request failed|fetch failed/i.test(msg)) return "Couldn't reach the server. Check your connection and try again.";
  if (/JWT|not authenticated|sign in again/i.test(msg)) return "Your session expired. Please sign in again.";
  return msg || "Something went wrong. Please try again.";
}

/** An Edge Function failure arrives as FunctionsHttpError whose real reason is in the response body. */
export async function readFunctionError(error: unknown, fallback = "Something went wrong. Please try again."): Promise<string> {
  const ctx = error && typeof error === "object" ? (error as { context?: unknown }).context : undefined;
  if (ctx && typeof (ctx as Response).json === "function") {
    try {
      const body = await (ctx as Response).clone().json();
      if (body && typeof body.error === "string" && body.error.trim()) return body.error;
    } catch { /* fall through */ }
  }
  const m = errorMessage(error, "");
  if (/Failed to send a request to the Edge Function|Failed to fetch/i.test(m)) return "Couldn't reach the server. Check your connection and try again.";
  return fallback;
}
