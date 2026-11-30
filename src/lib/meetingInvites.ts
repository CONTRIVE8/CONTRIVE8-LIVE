/** Pure rules for meeting invitations, shared by the invite dialog, the People panel and the session page. The database decides; this only explains and gates the buttons. */
export type InviteResultCode = "invited" | "requested" | "already_in" | "already_pending" | "full" | "unavailable";
export interface InviteResultRow { user_id: string; name: string; result: InviteResultCode }
export interface InviteResponse { added: number; status: "invited" | "requested"; results: InviteResultRow[]; capacity: number; used: number }

export const RESULT_TEXT: Record<InviteResultCode, string> = {
  invited: "Invitation sent.",
  requested: "Sent to the mentor for approval.",
  already_in: "Already in this meeting.",
  already_pending: "Invitation already pending.",
  full: "Session capacity reached.",
  unavailable: "Can't be invited.",
};

export type InviteTone = "success" | "warning" | "error";

/** What happened, in words. Success is only claimed for people the server says it stored. */
export function describeInvite(r: InviteResponse | null | undefined): { title: string; tone: InviteTone } {
  const rows = r?.results ?? [];
  const stored = rows.filter((x) => x.result === "invited" || x.result === "requested");
  if (stored.length === 0) {
    if (rows.some((x) => x.result === "full")) return { title: "Session capacity reached", tone: "error" };
    if (rows.length > 0 && rows.every((x) => x.result === "already_in")) return { title: "Already in this meeting", tone: "warning" };
    if (rows.length > 0 && rows.every((x) => x.result === "already_pending")) return { title: "Invitation already pending", tone: "warning" };
    return { title: "No one was invited", tone: "error" };
  }
  const asked = stored.every((x) => x.result === "requested");
  if (stored.length === rows.length) return { title: asked ? "Request sent to the mentor" : stored.length === 1 ? "Invitation sent" : `${stored.length} invitations sent`, tone: "success" };
  return { title: `${stored.length} of ${rows.length} ${asked ? "sent for approval" : "invited"}`, tone: "warning" };
}

export type InvitePolicy = "host_only" | "approval" | "open";
export const POLICY_LABEL: Record<InvitePolicy, string> = {
  host_only: "Only I can invite",
  approval: "Attendees ask me to approve",
  open: "Attendees can invite directly",
};
export const invitePolicyOf = (s: { allow_invites?: boolean; allow_invite_requests?: boolean }): InvitePolicy =>
  s.allow_invites ? "open" : s.allow_invite_requests === false ? "host_only" : "approval";
export const policyPatch = (p: InvitePolicy): { allowInvites: boolean; allowInviteRequests: boolean } =>
  ({ allowInvites: p === "open", allowInviteRequests: p !== "host_only" });

/** Whether to show the Add member button. Hosts always can; attendees only when the mentor allows asking or inviting. (The server enforces it regardless.) */
export function canOpenInvite(s: { my_role: string | null; allow_invites?: boolean; allow_invite_requests?: boolean }): boolean {
  if (s.my_role === "host" || s.my_role === "cohost") return true;
  if (s.my_role !== "participant") return false;
  return invitePolicyOf(s) !== "host_only";
}

export const MAX_ATTENDEES = 12;
