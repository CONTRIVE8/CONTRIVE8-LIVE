// The database refuses restricted writes during maintenance with ONE consistent error: SQLSTATE MT001, hint "maintenance_mode",
// and the administrator's own maintenance message as the text. This tells that error apart from every other one.
export const MAINTENANCE_CODE = "MT001";
export const MAINTENANCE_HINT = "maintenance_mode";
export const DEFAULT_MAINTENANCE_TEXT = "CONTRIVE8 is under maintenance. Please try again soon.";

interface ErrLike { code?: string; hint?: string; details?: string; message?: string }

export function isMaintenanceError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const x = e as ErrLike;
  return x.code === MAINTENANCE_CODE || x.hint === MAINTENANCE_HINT || x.details === MAINTENANCE_HINT;
}

/** The text to show people for a maintenance refusal (the admin's message, or the default). */
export function maintenanceText(e: unknown): string {
  const m = (e as ErrLike | null)?.message;
  return typeof m === "string" && m.trim() ? m.trim().split("\n")[0] : DEFAULT_MAINTENANCE_TEXT;
}
