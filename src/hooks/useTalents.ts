import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { errorMessage } from "@/lib/errors";
import { RESUME_BUCKET, resumePath } from "@/lib/resume";

const db = () => supabase as any; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Every Talent query names its columns. The table also keeps old salary data and a legacy resume link; the database
 * refuses to return them, and `select("*")` would therefore fail outright - so nothing may use it.
 */
export const TALENT_COLUMNS =
  "id, user_id, title, bio, skills, experience_years, portfolio_url, availability, preferred_work_type, is_featured, created_at, resume_uploaded_at, resume_name, resume_size";

export interface Talent {
  id: string;
  user_id: string;
  title: string;
  bio: string | null;
  skills: string[];
  experience_years: number | null;
  portfolio_url: string | null;
  availability: "available" | "open" | "not_available";
  preferred_work_type: string[];
  is_featured: boolean;
  created_at: string;
  /** Set when a resume PDF is stored. The storage path is never exposed; viewing goes through a signed link. */
  resume_uploaded_at: string | null;
  resume_name: string | null;
  resume_size: number | null;
  profile?: {
    id: string;
    full_name: string | null;
    username: string | null;
    avatar_url: string | null;
    headline: string | null;
    location: string | null;
  };
}

/** What the form may send. No salary and no resume link: the resume is handled by useResume. */
export type TalentInput = Pick<Talent, "title" | "bio" | "skills" | "experience_years" | "portfolio_url" | "availability" | "preferred_work_type">;

export function useTalents(filters?: {
  skills?: string[];
  availability?: string;
  minExperience?: number;
  search?: string;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Fetch all talents
  const { data: talents = [], isLoading } = useQuery({
    queryKey: ["talents", filters],
    queryFn: async () => {
      let query = supabase
        .from("talents")
        .select(TALENT_COLUMNS)
        .neq("availability", "not_available")
        .order("is_featured", { ascending: false })
        .order("created_at", { ascending: false });

      if (filters?.availability && filters.availability !== "all") {
        query = query.eq("availability", filters.availability);
      }
      if (filters?.minExperience) {
        query = query.gte("experience_years", filters.minExperience);
      }
      if (filters?.skills && filters.skills.length > 0) {
        query = query.overlaps("skills", filters.skills);
      }

      const { data, error } = await query;
      if (error) throw error;

      // Fetch profiles
      const userIds = (data as unknown as { user_id: string }[]).map(t => t.user_id);
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, full_name, username, avatar_url, headline, location")
        .in("id", userIds);

      const profileMap = new Map(profiles?.map(p => [p.id, p]) || []);

      let result = (data as unknown as Omit<Talent, "profile">[]).map(talent => ({
        ...talent,
        profile: profileMap.get(talent.user_id),
      })) as Talent[];

      // Filter by search if provided
      if (filters?.search) {
        const searchLower = filters.search.toLowerCase().replace(/^@/, "");
        result = result.filter(t => 
          t.title.toLowerCase().includes(searchLower) ||
          t.profile?.full_name?.toLowerCase().includes(searchLower) ||
          t.profile?.username?.toLowerCase().includes(searchLower) ||
          t.skills.some(s => s.toLowerCase().includes(searchLower))
        );
      }

      return result;
    },
  });

  // Fetch my talent profile
  const { data: myTalentProfile } = useQuery({
    queryKey: ["talent-profile", user?.id],
    queryFn: async () => {
      if (!user) return null;
      
      const { data, error } = await supabase
        .from("talents")
        .select(TALENT_COLUMNS)
        .eq("user_id", user.id)
        .maybeSingle();

      if (error) throw error;
      return data as unknown as Talent | null;
    },
    enabled: !!user,
  });

  // Create/update talent profile
  const upsertTalentProfile = useMutation({
    mutationFn: async (talent: TalentInput) => {
      if (!user) throw new Error("Must be logged in");
      // The database function validates every field, sets is_talent, and is the ONLY way to write a Talent row.
      const { data, error } = await db().rpc("save_my_talent", {
        _title: talent.title, _bio: talent.bio, _skills: talent.skills, _experience_years: talent.experience_years,
        _portfolio_url: talent.portfolio_url, _availability: talent.availability, _preferred_work_type: talent.preferred_work_type,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["talent-profile"] });
      queryClient.invalidateQueries({ queryKey: ["talents"] });
      toast({ title: "Talent profile saved!" });
    },
    onError: (error: unknown) => {
      toast({ title: "Couldn't save your Talent profile", description: errorMessage(error), variant: "destructive" });
    },
  });

  // Delete talent profile
  const deleteTalentProfile = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Must be logged in");

      // The resume file goes with the profile (a missing file is fine).
      await supabase.storage.from(RESUME_BUCKET).remove([resumePath(user.id)]);

      const { error } = await supabase
        .from("talents")
        .delete()
        .eq("user_id", user.id);

      if (error) throw error;

      // Update profile flag
      await supabase
        .from("profiles")
        .update({ is_talent: false })
        .eq("id", user.id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["talent-profile"] });
      queryClient.invalidateQueries({ queryKey: ["talents"] });
      toast({ title: "Talent profile removed" });
    },
    onError: (error: unknown) => {
      toast({ title: "Couldn't remove your Talent profile", description: errorMessage(error), variant: "destructive" });
    },
  });

  // Featured talents
  const { data: featuredTalents = [] } = useQuery({
    queryKey: ["talents", "featured"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("talents")
        .select(TALENT_COLUMNS)
        .eq("is_featured", true)
        .eq("availability", "available")
        .limit(8);

      if (error) throw error;

      const userIds = (data as unknown as { user_id: string }[]).map(t => t.user_id);
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, full_name, username, avatar_url, headline, location")
        .in("id", userIds);

      const profileMap = new Map(profiles?.map(p => [p.id, p]) || []);

      return (data as unknown as Omit<Talent, "profile">[]).map(talent => ({
        ...talent,
        profile: profileMap.get(talent.user_id),
      })) as Talent[];
    },
  });

  return {
    talents,
    featuredTalents,
    myTalentProfile,
    isLoading,
    upsertTalentProfile,
    deleteTalentProfile,
    hasTalentProfile: !!myTalentProfile,
  };
}
