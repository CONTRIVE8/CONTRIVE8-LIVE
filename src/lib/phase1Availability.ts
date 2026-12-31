// UI rollout only. Authentication, ownership and spending remain server-enforced.
export function phase1Available(url?: string) {
  return url?.replace(/\/$/, "") === "https://pvtjbwhwehujmywfgtjj.supabase.co";
}
export const phase1Enabled = phase1Available(import.meta.env.VITE_SUPABASE_URL);
