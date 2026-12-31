// UI rollout only. Authentication, ownership and spending remain server-enforced.
export function phase1Available(url?: string) {
  return url?.replace(/\/$/, "") === "https://pvtjbwhwehujmywfgtjj.supabase.co";
}
const backend = import.meta.env.VITE_SUPABASE_URL;
export const providerControlsEnabled = phase1Available(backend);
export function workspaceAvailable(url?: string) {
  // With no override the Supabase client uses the production project.
  return !url || phase1Available(url) || url.replace(/\/$/, "") === "https://hgbuphpufacjkcjquupd.supabase.co";
}
export const phase1Enabled = workspaceAvailable(backend);
