import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface ProfileTalent {
  id: string; title: string; skills: string[]; experience_years: number | null; availability: string | null; bio: string | null;
  /** Only WHETHER a resume exists. The file itself is opened through a signed link the database authorises per viewer. */
  resume_uploaded_at: string | null; resume_name: string | null; user_id?: string;
}

/**
 * The columns a PROFILE may show from a Talent profile. Deliberately explicit: the talents table also holds
 * salary expectations (never returned) and the resume storage path (never stored in this table), which must never be pulled into someone's public profile.
 * (A guard test fails if this list ever gains one of those fields, or if the query uses select("*").)
 */
export const TALENT_PUBLIC_COLUMNS = "id, title, skills, experience_years, availability, bio, resume_uploaded_at, resume_name";

/** A person's Talent profile, if they have one the viewer may see (the database hides ones marked "not available"). */
export function useProfileTalent(userId?: string) {
  return useQuery({
    queryKey: ["profile-talent", userId],
    enabled: !!userId,
    queryFn: async (): Promise<ProfileTalent | null> => {
      const { data, error } = await supabase
        .from("talents")
        .select(TALENT_PUBLIC_COLUMNS)
        .eq("user_id", userId!)
        .order("updated_at", { ascending: false })
        .limit(1);
      if (error) throw error;
      return (((data ?? []) as unknown as ProfileTalent[])[0]) ?? null;
    },
  });
}
