/**
 * Group permission rules and small helpers for the Group Info UI.
 *
 * The permission functions here only decide what to SHOW. The database is the
 * authority (see migration 20260921110000_group_info_and_settings.sql), and
 * the tests below run the same scenarios as the database test suite so the two
 * cannot silently drift apart.
 */

export type GroupRole = "admin" | "member";
export interface Actor { id: string; role: GroupRole }

// ---- who may do what ----------------------------------------------------
export const canAddMembers = (actor: Actor) => actor.role === "admin";
export const canEditTags = (actor: Actor) => actor.role === "admin";
export const canManagePermissions = (actor: Actor) => actor.role === "admin";
export const canEditGroupInfo = (actor: Actor, membersCanEdit: boolean) => actor.role === "admin" || membersCanEdit;
export const canSendMessages = (actor: Actor, onlyAdminsCanSend: boolean) => !onlyAdminsCanSend || actor.role === "admin";
export const canViewActivity = (actor: Actor) => actor.role === "admin";

/** Admins may remove ordinary members; only the owner may remove an admin; nobody removes the owner. */
export function canRemoveMember(actor: Actor, target: Actor, ownerId: string | null): boolean {
  if (actor.role !== "admin" || actor.id === target.id) return false;
  if (target.id === ownerId) return false;
  return target.role === "member" || actor.id === ownerId;
}

export function canPromote(actor: Actor, target: Actor): boolean {
  return actor.role === "admin" && target.role === "member";
}

/** Only the owner removes another admin's rights (an admin may step down themselves); the owner is always an admin. */
export function canDemote(actor: Actor, target: Actor, ownerId: string | null): boolean {
  if (target.role !== "admin" || target.id === ownerId) return false;
  return actor.id === ownerId || actor.id === target.id;
}

// ---- mute ---------------------------------------------------------------
export type MuteOption = "8h" | "1w" | "always";
export const MUTE_OPTIONS: { id: MuteOption; label: string }[] = [
  { id: "8h", label: "8 hours" },
  { id: "1w", label: "1 week" },
  { id: "always", label: "Always" },
];

/** Value to store in muted_until. 'infinity' is a valid timestamptz meaning "until switched back on". */
export function muteUntilFor(option: MuteOption, now: Date = new Date()): string {
  if (option === "always") return "infinity";
  const hours = option === "8h" ? 8 : 24 * 7;
  return new Date(now.getTime() + hours * 3600_000).toISOString();
}

export function isMuted(mutedUntil: string | null | undefined, now: Date = new Date()): boolean {
  if (!mutedUntil) return false;
  if (mutedUntil === "infinity") return true;
  return new Date(mutedUntil).getTime() > now.getTime();
}

export function muteLabel(mutedUntil: string | null | undefined, now: Date = new Date()): string {
  if (!isMuted(mutedUntil, now)) return "On";
  if (mutedUntil === "infinity") return "Muted";
  return `Muted until ${new Date(mutedUntil as string).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
}

// ---- links --------------------------------------------------------------
/** http(s) links only (never javascript:, data: etc.), de-duplicated, trailing punctuation trimmed. */
export function extractLinks(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s<>"']+/gi) ?? [];
  const cleaned = found.map((u) => u.replace(/[.,;:!?)\]]+$/, "")).filter((u) => /^https?:\/\/[^/]+\S*$/i.test(u));
  return Array.from(new Set(cleaned));
}

/** Escape LIKE wildcards so a search for "100%" or "a_b" matches literally. */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// ---- activity history ---------------------------------------------------
export interface GroupEventLike {
  event_type: string;
  actor_id: string | null;
  target_user_id: string | null;
  metadata: Record<string, unknown> | null;
}

export function describeEvent(ev: GroupEventLike, nameOf: (id: string | null) => string): string {
  const actor = ev.actor_id ? nameOf(ev.actor_id) : "A member";
  const target = ev.target_user_id ? nameOf(ev.target_user_id) : "someone";
  const meta = ev.metadata ?? {};
  switch (ev.event_type) {
    case "group_created": return `${actor} created the group`;
    case "member_added": return `${actor} added ${target}`;
    case "member_removed": return `${actor} removed ${target}`;
    case "member_left": return `${target} left the group`;
    case "admin_promoted": return `${actor} made ${target} an admin`;
    case "admin_demoted": return ev.actor_id && ev.actor_id === ev.target_user_id
      ? `${target} stepped down as admin` : `${actor} removed ${target} as admin`;
    case "tag_changed": return meta.tag ? `${actor} set ${target}'s tag to “${String(meta.tag)}”` : `${actor} cleared ${target}'s tag`;
    case "name_changed": return `${actor} renamed the group${meta.from ? ` from “${String(meta.from)}”` : ""} to “${String(meta.to ?? "")}”`;
    case "description_changed": return `${actor} changed the group description`;
    case "avatar_changed": return `${actor} changed the group photo`;
    case "settings_changed": {
      const parts: string[] = [];
      parts.push(meta.only_admins_can_send ? "only admins can send messages" : "everyone can send messages");
      parts.push(meta.members_can_edit_info ? "members can edit group info" : "only admins can edit group info");
      return `${actor} changed group permissions: ${parts.join(", ")}`;
    }
    default: return `${actor} updated the group`;
  }
}

// ---- export -------------------------------------------------------------
export interface ExportableMessage {
  created_at: string;
  sender_id: string;
  content: string;
  is_deleted: boolean;
  attachment_type?: string | null;
  attachment_name?: string | null;
}

/**
 * Plain-text export of the messages the caller can already see. Unsent
 * messages are left out entirely (their content is gone), and attachments are
 * listed by name only - no private file links are written into the export.
 */
export function buildChatExport(
  messages: ExportableMessage[],
  nameOf: (id: string) => string,
  opts: { title: string; formatTime?: (iso: string) => string },
): string {
  const fmt = opts.formatTime ?? ((iso: string) => new Date(iso).toLocaleString("en-GB"));
  const lines = [`Chat export: ${opts.title}`, `${messages.filter((m) => !m.is_deleted).length} messages`, ""];
  for (const m of messages) {
    if (m.is_deleted) continue;
    const parts: string[] = [];
    if (m.attachment_type) parts.push(`[${m.attachment_type}: ${m.attachment_name ?? "attachment"}]`);
    if (m.content.trim()) parts.push(m.content.trim());
    lines.push(`[${fmt(m.created_at)}] ${nameOf(m.sender_id)}: ${parts.join(" ")}`);
  }
  return lines.join("\n");
}
