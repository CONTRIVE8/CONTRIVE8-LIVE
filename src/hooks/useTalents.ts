import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { errorMessage } from "@/lib/errors";

/**
 * Talent queries name their columns because the table keeps legacy fields the database refuses to return.
 * The TALENT_COLUMNS list is still exported for mutation returns, but the Browse list now comes from the
 * talents_page RPC which only returns the same safe shape.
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
  } | null;
}

export type TalentInput = Pick<
  Talent,
  "title" | "bio" | "skills" | "experience_years" | "portfolio_url" | "availability" | "preferred_work_type"
>;

/** Page size for the Browse list. Also exported so tests and UI can assert the pagination contract. */
export const TALENTS_PAGE_SIZE = 20;

interface TalentsPage {
  items: Talent[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

export function useTalents(filters?: {
  skills?: string[];
  availability?: string;
  minExperience?: number;
  search?: string;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const browseFilters = {
    search: filters?.search?.trim() || undefined,
    skills: filters?.skills && filters.skills.length > 0 ? filters.skills : undefined,
    availability:
      filters?.availability && filters.availability !== "all" ? filters.availability : undefined,
    minExperience: filters?.minExperience && filters.minExperience > 0 ? filters.minExperience : undefined,
  };

  const browseQuery = useInfiniteQuery({
    queryKey: ["talents", "page", browseFilters],
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<TalentsPage> => {
      const { data, error } = await supabase.rpc("talents_page", {
        _search: browseFilters.search ?? null,
        _skills: browseFilters.skills ?? null,
        _availability: browseFilters.availability ?? null,
        _min_experience: browseFilters.minExperience ?? null,
        _limit: TALENTS_PAGE_SIZE,
        _offset: pageParam ?? 0,
      });
      if (error) throw error;
      // The RPC returns a single jsonb; supabase-js sometimes delivers it as data itself.
      const payload = (data ?? { items: [], total: 0, limit: TALENTS_PAGE_SIZE, offset: 0, has_more: false }) as unknown as TalentsPage;
      return payload;
    },
    getNextPageParam: (lastPage) =>
      lastPage.has_more ? lastPage.offset + lastPage.items.length : undefined,
  });

  // Featured list: small, bounded, independent of Browse filters (same contract as before).
  const featuredQuery = useQuery({
    queryKey: ["talents", "featured"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("talents")
        .select(TALENT_COLUMNS + ", profile:profiles(id, full_name, username, avatar_url, headline, location)")
        .eq("is_featured", true)
        .neq("availability", "not_available")
        .order("created_at", { ascending: false })
        .limit(12);
      if (error) throw error;
      return (data ?? []) as unknown as Talent[];
    },
  });

  // The signed-in user's own talent profile (unchanged behaviour).
  const myTalentQuery = useQuery({
    enabled: !!user?.id,
    queryKey: ["talents", "mine", user?.id ?? null],
    queryFn: async () => {
      if (!user?.id) return null;
      const { data, error } = await supabase
        .from("talents")
        .select(TALENT_COLUMNS)
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as unknown as Talent | null;
    },
  });

  const upsertTalentProfile = useMutation({
    mutationFn: async (input: TalentInput) => {
      if (!user?.id) throw new Error("Not authenticated");
      const { data, error } = await supabase.rpc("save_my_talent", {
        _title: input.title,
        _bio: input.bio,
        _skills: input.skills,
        _experience_years: input.experience_years,
        _portfolio_url: input.portfolio_url,
        _availability: input.availability,
        _preferred_work_type: input.preferred_work_type,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["talents"] });
      toast({ title: "Talent profile saved" });
    },
    onError: (e) => toast({ title: "Could not save your profile", description: errorMessage(e), variant: "destructive" }),
  });

  const deleteTalentProfile = useMutation({
    mutationFn: async () => {
      if (!user?.id) throw new Error("Not authenticated");
      const { error } = await supabase.from("talents").delete().eq("user_id", user.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["talents"] });
      toast({ title: "Talent profile deleted" });
    },
    onError: (e) => toast({ title: "Could not delete your profile", description: errorMessage(e), variant: "destructive" }),
  });

  // Flatten pages for the existing UI shape (talents: Talent[]).
  const seen = new Set<string>();
  const talents = (browseQuery.data?.pages ?? [])
    .flatMap((p) => p.items)
    .filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));

  const featuredTalents = featuredQuery.data ?? [];
  const myTalentProfile = (myTalentQuery.data ?? null) as Talent | null;
  const hasTalentProfile = !!myTalentProfile;

  return {
    talents,
    featuredTalents,
    myTalentProfile,
    hasTalentProfile,
    isLoading: browseQuery.isLoading || featuredQuery.isLoading || myTalentQuery.isLoading,
    error: browseQuery.error ?? featuredQuery.error ?? myTalentQuery.error,
    fetchNextPage: browseQuery.fetchNextPage,
    hasNextPage: !!browseQuery.hasNextPage,
    isFetchingNextPage: browseQuery.isFetchingNextPage,
    upsertTalentProfile,
    deleteTalentProfile,
  };
}

/** One talent by id, used by the Talent profile page (does not depend on which Browse page it is on). */
export function useTalent(talentId: string | undefined) {
  return useQuery({
    enabled: !!talentId,
    queryKey: ["talents", "one", talentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("talents")
        .select(TALENT_COLUMNS + ", profile:profiles(id, full_name, username, avatar_url, headline, location)")
        .eq("id", talentId!)
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as unknown as Talent | null;
    },
  });
}
