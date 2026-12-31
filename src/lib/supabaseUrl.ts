/** Project URL for direct fetch() calls to edge functions. Falls back to the project the generated client already uses, so a missing .env does not turn calls into 404s. */
export const SUPABASE_FUNCTIONS_BASE = `${(import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, "") || "https://hgbuphpufacjkcjquupd.supabase.co"}/functions/v1`;
