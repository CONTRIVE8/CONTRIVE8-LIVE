import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { themeFilterValues } from "@/lib/hackradarRules";

// The HackRadar columns added by migration 20260923100000 are newer than the generated types; regenerate them and this cast can go.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

/** What list cards and the detail page need. (Not the raw scrape, search text, or AI bookkeeping: those are heavy and not for the browser.) */
export const LISTING_COLUMNS =
  "id, title, description, organizer, status, prize, prize_pool_inr, prize_pool_text, start_date, end_date, registration_deadline, location, city, mode, " +
  "themes, tags, difficulty, team_size_min, team_size_max, is_student_only, is_beginner_friendly, allows_solo, registration_url, external_url, website_url, " +
  "source_slug, image_url, saves_count, views_count, shares_count, register_clicks_count, popularity_score, is_verified, lifecycle, first_seen_at, creator_id, eligibility, " +
  "max_participants, hosted_on_platform, created_at";

/** Characters that mean something in a PostgREST filter string. Removed from search text so it can never alter the filter. */
export const sanitizeSearch = (q: string) => q.replace(/[,()*%\\:"]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

export interface HackRadarListing {
  id: string;
  title: string;
  description: string;
  organizer: string;
  status: string;
  prize: string | null;
  prize_pool_inr: number | null;
  prize_pool_text: string | null;
  start_date: string;
  end_date: string;
  registration_deadline: string | null;
  location: string | null;
  city: string | null;
  mode: string;
  themes: string[];
  tags: string[];
  difficulty: string | null;
  team_size_min: number | null;
  team_size_max: number | null;
  is_student_only: boolean | null;
  is_beginner_friendly: boolean | null;
  allows_solo: boolean | null;
  registration_url: string | null;
  external_url: string | null;
  source_slug: string;
  image_url: string | null;
  saves_count: number | null;
  views_count?: number | null;
  shares_count?: number | null;
  register_clicks_count?: number | null;
  popularity_score: number | null;
  website_url?: string | null;
  max_participants?: number | null;
  /** Hosted and approved through the Organizer Portal: people register here, not on another site. */
  hosted_on_platform?: boolean | null;
  created_at?: string | null;
  eligibility?: string[] | null;
  lifecycle?: "active" | "stale" | "archived";
  first_seen_at?: string | null;
  creator_id?: string | null;
  is_verified: boolean;
  is_saved?: boolean;
  is_registered?: boolean;
}

export interface HackRadarFilters {
  q?: string;
  themes?: string[];
  mode?: "any" | "online" | "offline" | "hybrid";
  city?: string;
  minPrize?: number;
  deadlineWithinDays?: number;
  beginnerOnly?: boolean;
  studentOnly?: boolean;
  soloAllowed?: boolean;
  sources?: string[];
  sort?: "trending" | "deadline" | "prize" | "newest";
}

/** Save / unsave a hackathon. One implementation for every bookmark button (cards and the detail page). */
export function useToggleSave() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: async ({ id, save }: { id: string; save: boolean }) => {
      if (!user) throw new Error("Sign in to save hackathons");
      if (save) {
        const { error } = await supabase.from("hackathon_saves").insert({ user_id: user.id, hackathon_id: id });
        if (error && error.code !== "23505" && !String(error.message).includes("duplicate")) throw error;   // already saved = fine
      } else {
        const { error } = await supabase.from("hackathon_saves").delete().eq("user_id", user.id).eq("hackathon_id", id);
        if (error) throw error;
      }
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["hackradar"] }); },
    onError: (e: any) => toast({ variant: "destructive", title: "Couldn't update", description: e.message }),
  });
}

export function useHackRadar(filters: HackRadarFilters = {}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();

  const listings = useQuery({
    queryKey: ["hackradar", "listings", filters],
    queryFn: async () => {
      let q = db
        .from("hackathons")
        .select(LISTING_COLUMNS)
        .neq("status", "completed")
        .neq("lifecycle", "archived");

      const term = filters.q ? sanitizeSearch(filters.q) : "";
      if (term) {
        q = q.or(`title.ilike.%${term}%,description.ilike.%${term}%,organizer.ilike.%${term}%`);
      }
      if (filters.themes?.length) q = q.overlaps("themes", themeFilterValues(filters.themes));
      if (filters.mode && filters.mode !== "any") q = q.eq("mode", filters.mode);
      if (filters.city) q = q.ilike("city", `%${filters.city}%`);
      if (filters.minPrize) q = q.gte("prize_pool_inr", filters.minPrize);
      if (filters.beginnerOnly) q = q.eq("is_beginner_friendly", true);
      if (filters.studentOnly) q = q.eq("is_student_only", true);
      if (filters.soloAllowed) q = q.eq("allows_solo", true);
      if (filters.sources?.length) q = q.in("source_slug", filters.sources);
      if (filters.deadlineWithinDays) {
        const end = new Date(
          Date.now() + filters.deadlineWithinDays * 86400_000
        ).toISOString();
        q = q.lte("registration_deadline", end).gte("registration_deadline", new Date().toISOString());
      }

      const sort = filters.sort || "trending";
      if (sort === "trending") q = q.order("popularity_score", { ascending: false, nullsFirst: false }).order("saves_count", { ascending: false, nullsFirst: false });
      else if (sort === "deadline") q = q.order("registration_deadline", { ascending: true, nullsFirst: false });
      else if (sort === "prize") q = q.order("prize_pool_inr", { ascending: false, nullsFirst: false });
      else q = q.order("first_seen_at", { ascending: false, nullsFirst: false });

      const { data, error } = await q.limit(120);
      if (error) throw error;

      let saved = new Set<string>();
      let registered = new Set<string>();
      if (user && data && data.length) {
        const ids = data.map((d: any) => d.id);
        const [{ data: s }, { data: r }] = await Promise.all([
          supabase.from("hackathon_saves").select("hackathon_id").eq("user_id", user.id).in("hackathon_id", ids),
          supabase.from("hackathon_registrations").select("hackathon_id").eq("user_id", user.id).in("hackathon_id", ids),
        ]);
        s?.forEach((x: any) => saved.add(x.hackathon_id));
        r?.forEach((x: any) => registered.add(x.hackathon_id));
      }

      return (data || []).map((h: any) => ({
        ...h,
        is_saved: saved.has(h.id),
        is_registered: registered.has(h.id),
      })) as HackRadarListing[];
    },
  });

  const savedIds = useQuery({
    queryKey: ["hackradar", "saved", user?.id],
    queryFn: async () => {
      if (!user) return [] as string[];
      const { data, error } = await supabase
        .from("hackathon_saves")
        .select("hackathon_id")
        .eq("user_id", user.id);
      if (error) throw error;
      return (data || []).map((r: any) => r.hackathon_id as string);
    },
    enabled: !!user,
  });

  const toggleSave = useToggleSave();

  const prefs = useQuery({
    queryKey: ["hackradar", "prefs", user?.id],
    queryFn: async () => {
      if (!user) return null;
      const { data } = await supabase.from("hackradar_preferences").select("*").eq("user_id", user.id).maybeSingle();
      return data;
    },
    enabled: !!user,
  });

  const savePrefs = useMutation({
    mutationFn: async (patch: Record<string, any>) => {
      if (!user) throw new Error("Sign in required");
      // Weekly digest is opt-in: a row created just by picking interests must not silently subscribe someone.
      const first = prefs.data ? {} : { weekly_digest: false };
      const { error } = await supabase.from("hackradar_preferences").upsert({ user_id: user.id, ...first, ...patch }, { onConflict: "user_id" });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hackradar", "prefs"] });
      toast({ title: "Preferences saved" });
    },
    onError: (e: any) => toast({ variant: "destructive", title: "Couldn't save preferences", description: e.message }),
  });

  return { listings, savedIds, toggleSave, prefs, savePrefs };
}

export function useHackRadarStats() {
  return useQuery({
    queryKey: ["hackradar", "stats"],
    queryFn: async () => {
      const nowIso = new Date().toISOString();
      const weekIso = new Date(Date.now() + 7 * 86400_000).toISOString();
      const [active, closing, prizeAgg] = await Promise.all([
        supabase.from("hackathons").select("id", { count: "exact", head: true }).in("status", ["upcoming", "live"]),
        supabase.from("hackathons").select("id", { count: "exact", head: true })
          .gte("registration_deadline", nowIso).lte("registration_deadline", weekIso),
        supabase.from("hackathons").select("prize_pool_inr").in("status", ["upcoming", "live"]).not("prize_pool_inr", "is", null).limit(1000),
      ]);
      const totalPrize = (prizeAgg.data || []).reduce((a: number, r: any) => a + (r.prize_pool_inr || 0), 0);
      return {
        active: active.count || 0,
        closingThisWeek: closing.count || 0,
        totalPrizeInr: totalPrize,
      };
    },
  });
}

/** Saved hackathons, independent of whatever filters the Discover tab has on. */
export function useSavedHackathons() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["hackradar", "saved-list", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await db
        .from("hackathon_saves")
        .select(`created_at, hackathon:hackathons(${LISTING_COLUMNS})`)
        .eq("user_id", user!.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data || []).map((r: any) => r.hackathon && { ...r.hackathon, is_saved: true }).filter(Boolean) as HackRadarListing[];
    },
  });
}

/** One hackathon by id (public read), plus what THIS signed-in person has done with it. */
export function useHackathon(id: string | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["hackradar", "one", id, user?.id ?? "anon"],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await db.from("hackathons").select(LISTING_COLUMNS).eq("id", id!).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      let is_saved = false, is_registered = false, clicked_register = false;
      if (user) {
        const [s, r, e] = await Promise.all([
          supabase.from("hackathon_saves").select("hackathon_id").eq("user_id", user.id).eq("hackathon_id", id!).maybeSingle(),
          supabase.from("hackathon_registrations").select("id").eq("user_id", user.id).eq("hackathon_id", id!).maybeSingle(),
          db.from("hackathon_events").select("id").eq("user_id", user.id).eq("hackathon_id", id!).eq("kind", "register_click").limit(1),
        ]);
        is_saved = !!s.data; is_registered = !!r.data; clicked_register = !!(e.data && e.data.length);
      }
      return { ...(data as any), is_saved, is_registered, clicked_register } as HackRadarListing & { clicked_register: boolean };
    },
  });
}

export type HackathonEventKind = "view" | "register_click" | "share";

/**
 * Tell the database something happened (a view, a click on the official Register button, a completed share).
 * The database decides whether it counts (signed-in only, once per person per day, never the creator's own).
 * Analytics must never get in the way, so failures are swallowed.
 */
export async function recordHackathonEvent(hackathonId: string, kind: HackathonEventKind, channel = ""): Promise<boolean> {
  try {
    const { data, error } = await db.rpc("record_hackathon_event", { _hackathon: hackathonId, _kind: kind, _channel: channel });
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}

/** Admin-only health + trending overview (the function itself refuses anyone else). */
export function useHackRadarAdminOverview() {
  return useQuery({
    queryKey: ["hackradar-admin-overview"],
    queryFn: async () => {
      const { data, error } = await db.rpc("hackradar_admin_overview");
      if (error) throw error;
      return data as any;
    },
    refetchInterval: 60_000,
  });
}

/** When a listing is "upcoming" for the dashboard: its event has not ended and it is not archived, nearest registration deadline / start first. */
export function sortUpcoming<T extends { registration_deadline: string | null; start_date: string }>(rows: T[], now = Date.now()): T[] {
  const key = (h: T) => {
    const dl = h.registration_deadline ? Date.parse(h.registration_deadline) : NaN;
    // A deadline that has already passed no longer drives the ordering; the start date does.
    return !isNaN(dl) && dl >= now ? dl : Date.parse(h.start_date);
  };
  return [...rows].sort((a, b) => key(a) - key(b));
}

/**
 * Real upcoming hackathons for the dashboard, from the same `hackathons` table HackRadar uses.
 * Errors are thrown (never turned into an empty list) so the card can show "couldn't load" with a retry
 * instead of the misleading "No upcoming hackathons".
 */
export function useUpcomingHackathons(limit = 3) {
  return useQuery({
    queryKey: ["hackradar", "upcoming-dashboard", limit],
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const nowIso = new Date().toISOString();
      const { data, error } = await db
        .from("hackathons")
        .select(LISTING_COLUMNS)
        .neq("lifecycle", "archived")
        .neq("status", "completed")
        .gte("end_date", nowIso)
        .limit(60);
      if (error) throw error;
      return sortUpcoming((data || []) as HackRadarListing[]).slice(0, limit);
    },
  });
}
