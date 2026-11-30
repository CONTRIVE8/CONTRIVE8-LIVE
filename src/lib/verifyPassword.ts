import { createClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

/**
 * Checks someone's current password WITHOUT touching their real session: it signs in on a throw-away client that stores nothing.
 * (Signing in on the main client would swap the session mid-form and make the page reload under them.)
 */
export async function verifyCurrentPassword(email: string, password: string): Promise<{ ok: true } | { ok: false; error: unknown }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const main = supabase as any;
  const probe = createClient(main.supabaseUrl, main.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { error } = await probe.auth.signInWithPassword({ email, password });
  if (error) return { ok: false, error };
  await probe.auth.signOut({ scope: "local" }).catch(() => undefined);
  return { ok: true };
}
