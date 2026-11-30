import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import type { ApplyBlock, MatchLevel, ReadinessCode } from "@/lib/teammateRules";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any; // the teammate functions are newer than the generated types

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args ?? {});
  if (error) throw error;
  return data as T;
}
export const errText = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string })?.message) || "Something went wrong";

export interface TeammateFilters { search: string; hackathon: string; skills: string[]; role: string; kind: "any" | "team" | "individual"; minMatch: number; sort: "newest" | "oldest" | "match" | "updated"; page: number; }
export const DEFAULT_FILTERS: TeammateFilters = { search: "", hackathon: "", skills: [], role: "", kind: "any", minMatch: 0, sort: "newest", page: 0 };

export interface PostItem {
  id: string; hackathon_id: string; hackathon_title: string | null; headline: string; message: string | null; skills: string[]; roles: string[];
  role_preference: string | null; availability: string | null; spots_needed: number | null; created_at: string; updated_at: string; team_id: string | null; is_owner: boolean;
  author: { id: string; full_name: string | null; username: string | null; avatar_url: string | null; headline: string | null };
  links: { github: string | null; portfolio: string | null } | null; links_locked: "sign_in" | null;
  match: { percent: number | null; required: number; level: MatchLevel; matched: string[]; missing: string[] };
  team: { id: string; name: string; is_open: boolean; max_size: number; members: number; looking_for: string[] } | null;
  actions: { apply_block: ApplyBlock; responded: boolean; can_message: boolean; invite_team: { id: string; name: string } | null };
}
export interface PostPage { total: number; limit: number; offset: number; has_skills: boolean; signed_in: boolean; items: PostItem[] }

export interface MyPost {
  id: string; hackathon_id: string; hackathon_title: string | null; headline: string; message: string | null; skills: string[]; roles: string[];
  role_preference: string | null; availability: string | null; spots_needed: number | null; status: "open" | "closed"; closed_reason: string | null;
  created_at: string; updated_at: string; team_id: string | null; github_url: string | null; portfolio_url: string | null;
  team: { id: string; name: string; is_open: boolean; max_size: number; members: number } | null;
  responses: number; pending_applications: number; recruiting: boolean; reopen_problem: string | null;
}
export interface PostResponse { id: string; message: string | null; created_at: string; responder: { id: string; full_name: string | null; username: string | null; avatar_url: string | null; headline: string | null; skills: string[] } }
export interface TeammateAlert { id: string; name: string; hackathon_id: string | null; skills: string[]; roles: string[]; kind: "any" | "team" | "individual"; email: boolean; paused: boolean; created_at: string }
export interface Readiness { code: ReadinessCode; team_min: number; team_max: number; allows_solo: boolean; needed: number | null; team: { id: string; name: string; members: number } | null }

export const PAGE = 12;

/** The board: one database call per page (search, filters, sort and paging all happen in the database). */
export function useTeammateList(f: TeammateFilters) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["teammate-board", user?.id ?? null, f],
    placeholderData: keepPreviousData,
    queryFn: () => rpc<PostPage>("list_teammate_posts", {
      _search: f.search.trim() || null, _hackathon: f.hackathon || null, _skills: f.skills.length ? f.skills : null, _role: f.role.trim() || null,
      _kind: f.kind, _min_match: f.minMatch || null, _sort: f.sort, _limit: PAGE, _offset: f.page * PAGE,
    }),
  });
}
export function useMyTeammatePosts(status: "all" | "open" | "closed" = "all") {
  const { user } = useAuth();
  return useQuery({ queryKey: ["teammate-my-posts", user?.id, status], enabled: !!user, queryFn: () => rpc<MyPost[]>("my_teammate_posts", { _status: status }) });
}
export function usePostResponses(postId: string | null) {
  return useQuery({ queryKey: ["teammate-responses", postId], enabled: !!postId, queryFn: () => rpc<PostResponse[]>("list_teammate_post_responses", { _post: postId }) });
}
export function useTeammateAlerts() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["teammate-alerts", user?.id], enabled: !!user,
    queryFn: async () => {
      const { data, error } = await db.from("teammate_alerts").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as TeammateAlert[];
    },
  });
}
/** Is this person's team ready for registration, and if not, why. Server-computed, so the CTA and the register button agree. */
export function useTeamReadiness(hackathonId: string | undefined) {
  const { user } = useAuth();
  return useQuery({ queryKey: ["team-readiness", hackathonId, user?.id], enabled: !!user && !!hackathonId, queryFn: () => rpc<Readiness>("hackathon_team_readiness", { _hackathon: hackathonId }) });
}

export interface PostInput {
  hackathon: string; headline: string; message: string | null; skills: string[]; roles: string[]; rolePreference: string | null; availability: string | null;
  team: string | null; spots: number | null; github: string | null; portfolio: string | null;
}

/** Every change goes through a database function (it checks who is asking and the limits); the board refreshes afterwards. */
export function useTeammateActions() {
  const qc = useQueryClient(); const { toast } = useToast();
  const refresh = () => { for (const k of ["teammate-links-visibility", "teammate-board", "teammate-my-posts", "teammate-responses", "teammate-alerts", "hackathon-teams", "team-readiness"]) qc.invalidateQueries({ queryKey: [k] }); };
  const useAction = <A,>(fn: (a: A) => Promise<unknown>, ok?: string) => useMutation({
    mutationFn: fn, onSuccess: () => { refresh(); if (ok) toast({ title: ok }); },
    onError: (e) => toast({ variant: "destructive", title: "That didn't work", description: errText(e) }),
  });
  return {
    create: useAction((p: PostInput) => rpc<string>("create_teammate_post", { _hackathon: p.hackathon, _headline: p.headline, _message: p.message, _skills: p.skills, _roles: p.roles, _role_preference: p.rolePreference, _availability: p.availability, _team: p.team, _spots: p.spots, _github: p.github, _portfolio: p.portfolio }), "Post published"),
    update: useAction((a: { id: string } & PostInput) => rpc("update_teammate_post", { _post: a.id, _headline: a.headline, _message: a.message, _skills: a.skills, _roles: a.roles, _role_preference: a.rolePreference, _availability: a.availability, _spots: a.spots, _github: a.github, _portfolio: a.portfolio }), "Post updated"),
    close: useAction((id: string) => rpc("close_teammate_post", { _post: id }), "Post closed"),
    reopen: useAction((id: string) => rpc("reopen_teammate_post", { _post: id }), "Post reopened"),
    remove: useAction((id: string) => rpc("delete_teammate_post", { _post: id }), "Post deleted"),
    respond: useAction((a: { post: string; message: string }) => rpc("respond_to_teammate_post", { _post: a.post, _message: a.message.trim() || null }), "Response sent"),
    apply: useAction((a: { team: string; message: string; role: string }) => rpc("apply_to_team", { _team: a.team, _message: a.message.trim() || null, _role: a.role.trim() || null }), "Application sent"),
    invite: useAction((a: { team: string; invitee: string; message: string }) => rpc("invite_to_team", { _team: a.team, _invitee: a.invitee, _message: a.message.trim() || null, _role: null }), "Invitation sent"),
    saveAlert: useAction((a: { id: string | null; name: string; skills: string[]; roles: string[]; hackathon: string | null; kind: string; email: boolean; paused: boolean }) => rpc("save_teammate_alert", { _id: a.id, _name: a.name, _skills: a.skills, _roles: a.roles, _hackathon: a.hackathon, _kind: a.kind, _email: a.email, _paused: a.paused }), "Alert saved"),
    deleteAlert: useAction((id: string) => rpc("delete_teammate_alert", { _id: id }), "Alert deleted"),
    linksVisibility: useAction((v: string) => rpc("set_teammate_links_visibility", { _v: v }), "Link visibility updated"),
  };
}

/** Who may see the GitHub/portfolio links on this person's posts. Defaults to signed-in members until they choose. */
export function useLinkVisibility() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["teammate-links-visibility", user?.id], enabled: !!user,
    queryFn: async () => {
      const { data, error } = await db.from("privacy_settings").select("teammate_links_visibility").eq("user_id", user!.id).maybeSingle();
      if (error) throw error;
      return ((data?.teammate_links_visibility as string | undefined) ?? "signed_in") as "public" | "signed_in" | "private";
    },
  });
}
