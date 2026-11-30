import { supabase } from "@/integrations/supabase/client";

/**
 * ADMIN-ONLY contact lookup (email / phone of other people).
 *
 * This reads the protected profile_private table. The database - not this code - decides who gets
 * rows back: an admin receives everyone's; anyone else receives at most their own row (usually
 * none of the ids asked for); a logged-out visitor is refused outright. So even if this function
 * were called from the wrong screen, it could not expose anyone's contact details.
 *
 * Use it ONLY from admin screens. Never log or toast what it returns.
 */
export interface Contact { email: string | null; phone: string | null }

const CHUNK = 100; // keep each request's URL short

export async function fetchAdminContacts(ids: string[]): Promise<Map<string, Contact>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  const result = new Map<string, Contact>();
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("profile_private")
      .select("id, email, phone")
      .in("id", unique.slice(i, i + CHUNK));
    if (error) throw error;
    for (const row of data ?? []) result.set(row.id, { email: row.email, phone: row.phone });
  }
  return result;
}
