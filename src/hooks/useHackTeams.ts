import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any; // team functions / new columns are newer than the generated types

// ---------------------------------------------------------------------------------------------------------------
// Teams for one hackathon. Reading is plain table access (the board is public); every change goes through a
// database function that checks who is asking (see migration 20260923100000_hackradar_complete.sql).
// ---------------------------------------------------------------------------------------------------------------
export type TeamMember = { user_id: string; role: string | null; profile: { id: string; full_name: string | null; username: string | null; avatar_url: string | null; headline: string | null } | null };
export type HackTeam = {
  id: string; hackathon_id: string; owner_id: string; name: string; pitch: string | null; looking_for: string[]; required_skills: string[];
  max_size: number; is_open: boolean; created_at: string; members: TeamMember[];
};
export type TeamApplication = { id: string; team_id: string; applicant_id: string; status: string; message: string | null; role: string | null; created_at: string; applicant: TeamMember["profile"] };
export type TeamInvite = { id: string; team_id: string; inviter_id: string; invitee_id: string; status: string; message: string | null; role: string | null; created_at: string; team_name?: string };

export function useHackathonTeams(hackathonId?: string) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const key = ["hackathon-teams", hackathonId, user?.id ?? "anon"];

  const data = useQuery({
    queryKey: key,
    enabled: !!hackathonId,
    queryFn: async () => {
      const { data: teams, error } = await supabase.from("hackathon_teams").select("*").eq("hackathon_id", hackathonId!).order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      const ids = (teams || []).map((t) => t.id);
      let members: Pick<import("@/integrations/supabase/types").Tables<"hackathon_team_members">, "team_id" | "user_id" | "role">[] = [], apps: import("@/integrations/supabase/types").Tables<"hackathon_team_applications">[] = [], invites: import("@/integrations/supabase/types").Tables<"hackathon_team_invites">[] = [];
      if (ids.length) {
        const [m, a, i] = await Promise.all([
          supabase.from("hackathon_team_members").select("team_id, user_id, role").in("team_id", ids),
          user ? supabase.from("hackathon_team_applications").select("*").in("team_id", ids).eq("status", "pending") : Promise.resolve({ data: [] }),
          user ? supabase.from("hackathon_team_invites").select("*").in("team_id", ids).eq("status", "pending") : Promise.resolve({ data: [] }),
        ]);
        members = (m.data) || []; apps = (a.data) || []; invites = (i.data) || [];
      }
      const uids = Array.from(new Set([...members.map((m) => m.user_id), ...apps.map((a) => a.applicant_id)]));
      const profiles = new Map<string, TeamMember["profile"]>();
      if (uids.length) {
        const { data: ps } = await supabase.from("profiles").select("id, full_name, username, avatar_url, headline").in("id", uids);
        (ps || []).forEach((p) => profiles.set(p.id, p));
      }
      const result: HackTeam[] = (teams || []).map((t) => ({
        ...t,
        looking_for: t.looking_for || [], required_skills: t.required_skills || [],
        members: members.filter((m) => m.team_id === t.id).map((m) => ({ user_id: m.user_id, role: m.role, profile: profiles.get(m.user_id) || null })),
      }));
      const nameById = new Map(result.map((t) => [t.id, t.name]));
      return {
        teams: result,
        applications: apps.map((a) => ({ ...a, applicant: profiles.get(a.applicant_id) || null })) as TeamApplication[],
        invites: invites.map((i) => ({ ...i, team_name: nameById.get(i.team_id) })) as TeamInvite[],
      };
    },
  });

  const myTeam = (data.data?.teams || []).find((t) => user && t.members.some((m) => m.user_id === user.id)) || null;
  const refresh = () => qc.invalidateQueries({ queryKey: ["hackathon-teams", hackathonId] });
  const useRpc = (name: string, success?: string) =>
    useMutation({
      mutationFn: async (args: Record<string, unknown>) => {
        const { data: out, error } = await db.rpc(name, args);
        if (error) throw error;
        return out;
      },
      onSuccess: () => { refresh(); if (success) toast({ title: success }); },
      onError: (e) => toast({ variant: "destructive", title: "That didn't work", description: e.message }),
    });

  const createTeam = useRpc("create_hackathon_team", "Team created");
  const applyToTeam = useRpc("apply_to_team", "Application sent");
  const withdrawApplication = useRpc("withdraw_team_application", "Application withdrawn");
  const respondApplication = useRpc("respond_team_application");
  const inviteToTeam = useRpc("invite_to_team", "Invitation sent");
  const respondInvite = useRpc("respond_team_invite");
  const cancelInvite = useRpc("cancel_team_invite", "Invitation cancelled");
  const leaveTeam = useRpc("leave_team", "You left the team");
  const removeMember = useRpc("remove_team_member", "Member removed");
  const setOpen = useMutation({
    mutationFn: async ({ teamId, open }: { teamId: string; open: boolean }) => {
      const { error } = await supabase.from("hackathon_teams").update({ is_open: open }).eq("id", teamId);
      if (error) throw error;
    },
    onSuccess: refresh,
    onError: (e) => toast({ variant: "destructive", title: "Couldn't update the team", description: e.message }),
  });
  const deleteTeam = useMutation({
    mutationFn: async (teamId: string) => {
      const { error } = await supabase.from("hackathon_teams").delete().eq("id", teamId);
      if (error) throw error;
    },
    onSuccess: () => { refresh(); toast({ title: "Team deleted" }); },
    onError: (e) => toast({ variant: "destructive", title: "Couldn't delete the team", description: e.message }),
  });

  return { data, myTeam, createTeam, applyToTeam, withdrawApplication, respondApplication, inviteToTeam, respondInvite, cancelInvite, leaveTeam, removeMember, setOpen, deleteTeam };
}

/** Find people to invite by name / username (public profile fields only). */
export async function searchPeople(term: string, excludeId?: string) {
  const t = term.replace(/[,()*%\\:"]/g, " ").trim().slice(0, 40);
  if (t.length < 2) return [];
  const { data } = await supabase.from("profiles").select("id, full_name, username, avatar_url, headline")
    .or(`full_name.ilike.%${t}%,username.ilike.%${t}%`).limit(8);
  return ((data) || []).filter((p) => p.id !== excludeId);
}
