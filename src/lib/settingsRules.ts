import { WEAK_PASSWORD_MESSAGE } from "@/lib/authErrors";
/** Settings: the lists, defaults and validation rules, kept free of React so they are easy to test. */

// ---------------------------------------------------------------- notifications
export interface NotificationPrefs {
  conn_requests: boolean; conn_accepted: boolean;
  post_likes: boolean; post_comments: boolean; post_reposts: boolean; post_mentions: boolean; post_shares: boolean;
  msg_new: boolean; msg_requests: boolean; msg_group: boolean;
  shorts_connections: boolean; shorts_recommended: boolean;
  idea_updates: boolean; mentor_updates: boolean; hackradar: boolean;
}
export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  conn_requests: true, conn_accepted: true, post_likes: true, post_comments: true, post_reposts: true, post_mentions: true, post_shares: true,
  msg_new: true, msg_requests: true, msg_group: true, shorts_connections: true, shorts_recommended: true,
  idea_updates: true, mentor_updates: true, hackradar: true,
};
export const NOTIFICATION_GROUPS: { title: string; items: { key: keyof NotificationPrefs; label: string; hint: string }[] }[] = [
  { title: "Connections", items: [
    { key: "conn_requests", label: "Connection requests", hint: "Someone wants to connect with you" },
    { key: "conn_accepted", label: "Request accepted", hint: "Someone accepted your request" },
  ] },
  { title: "Social", items: [
    { key: "post_likes", label: "Likes", hint: "Someone likes your post" },
    { key: "post_comments", label: "Comments", hint: "Someone comments on your post" },
    { key: "post_reposts", label: "Reposts", hint: "Someone reposts your post or SeedShort" },
    { key: "post_mentions", label: "Mentions", hint: "Someone mentions you" },
    { key: "post_shares", label: "Shares", hint: "Someone shares your post" },
  ] },
  { title: "Messages", items: [
    { key: "msg_new", label: "New messages", hint: "Messages from your chats" },
    { key: "msg_requests", label: "Message requests", hint: "Someone you aren't chatting with yet writes to you" },
    { key: "msg_group", label: "Group messages", hint: "Activity in your groups" },
  ] },
  { title: "SeedShorts", items: [
    { key: "shorts_connections", label: "From your connections", hint: "New SeedShorts from people you're connected to" },
    { key: "shorts_recommended", label: "Recommended", hint: "SeedShorts we think you'll like" },
  ] },
  { title: "Innovation", items: [
    { key: "idea_updates", label: "Ideas", hint: "Updates about your ideas, interest and applications" },
    { key: "mentor_updates", label: "Mentor", hint: "Mentor application results and sessions" },
    { key: "hackradar", label: "HackRadar", hint: "New hackathons that match you" },
  ] },
];

// ---------------------------------------------------------------- privacy
export type ProfileVisibility = "public" | "private" | "only_me";
export interface PrivacySettings {
  connection_requests: "everyone" | "mutual" | "nobody";
  message_policy: "everyone" | "connections" | "nobody";
  default_post_visibility: "public" | "connections" | "private";
  allow_reposts: boolean;
  show_online_status: boolean;
  show_connections: boolean;
  show_mutual_connections: boolean;
}
export const DEFAULT_PRIVACY: PrivacySettings = {
  connection_requests: "everyone", message_policy: "everyone", default_post_visibility: "public",
  allow_reposts: true, show_online_status: true, show_connections: true, show_mutual_connections: true,
};
/** "Connections" is stored as `private` (the long-standing value: connections-only). */
export const PROFILE_VISIBILITY_OPTIONS: { value: ProfileVisibility; label: string; hint: string }[] = [
  { value: "public", label: "Everyone", hint: "Anyone can see your profile and public posts" },
  { value: "private", label: "Connections", hint: "Only your connections see more than your name and photo" },
  { value: "only_me", label: "Only me", hint: "Nobody else sees your content" },
];
export const REQUEST_OPTIONS = [
  { value: "everyone", label: "Everyone" }, { value: "mutual", label: "People with a mutual connection" }, { value: "nobody", label: "Nobody" },
] as const;
export const MESSAGE_OPTIONS = [
  { value: "everyone", label: "Everyone" }, { value: "connections", label: "Connections only" }, { value: "nobody", label: "Nobody" },
] as const;
export const POST_VISIBILITY_OPTIONS = [
  { value: "public", label: "Public" }, { value: "connections", label: "Connections only" }, { value: "private", label: "Only me" },
] as const;

// ---------------------------------------------------------------- appearance
/** Only light and dark exist: the app never follows the operating system or the time of day. An old saved "system" choice reads as dark. */
export type ThemeChoice = "light" | "dark";
export type AccentChoice = "violet" | "blue" | "emerald" | "rose" | "amber";
export type DensityChoice = "compact" | "comfortable";
export interface AppearanceSettings { theme: ThemeChoice; accent: AccentChoice; density: DensityChoice; animations: boolean }
export const DEFAULT_APPEARANCE: AppearanceSettings = { theme: "dark", accent: "violet", density: "comfortable", animations: true };
export const ACCENTS: { value: AccentChoice; label: string; hue: number | null; swatch: string }[] = [
  { value: "violet", label: "Forest", hue: null, swatch: "hsl(160 48% 22%)" }, // key stays "violet" so saved settings keep working
  { value: "blue", label: "Slate blue", hue: 215, swatch: "hsl(215 42% 30%)" },
  { value: "emerald", label: "Moss", hue: 120, swatch: "hsl(120 42% 30%)" },
  { value: "rose", label: "Brick", hue: 8, swatch: "hsl(8 42% 30%)" },
  { value: "amber", label: "Ochre", hue: 36, swatch: "hsl(36 42% 30%)" },
];
export const isTheme = (v: unknown): v is ThemeChoice => v === "light" || v === "dark";
export const isAccent = (v: unknown): v is AccentChoice => ACCENTS.some((a) => a.value === v);
export const isDensity = (v: unknown): v is DensityChoice => v === "compact" || v === "comfortable";
/** Whatever came from storage or the database becomes a safe, complete settings object. */
export function normalizeAppearance(raw: unknown): AppearanceSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    theme: isTheme(r.theme) ? r.theme : DEFAULT_APPEARANCE.theme,
    accent: isAccent(r.accent) ? r.accent : DEFAULT_APPEARANCE.accent,
    density: isDensity(r.density) ? r.density : DEFAULT_APPEARANCE.density,
    animations: typeof r.animations === "boolean" ? r.animations : DEFAULT_APPEARANCE.animations,
  };
}

// ---------------------------------------------------------------- account forms
export const DELETE_PHRASE = "DELETE";
export const canConfirmDelete = (typed: string) => typed.trim() === DELETE_PHRASE;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const MIN_PASSWORD = 8;

export function validateEmailChange(i: { currentEmail: string; newEmail: string; confirmEmail: string; password: string; needsPassword: boolean }): string | null {
  const n = i.newEmail.trim().toLowerCase();
  if (!n) return "Enter your new email address.";
  if (!EMAIL.test(n)) return "That doesn't look like a valid email address.";
  if (n === i.currentEmail.trim().toLowerCase()) return "That's already your email address.";
  if (i.confirmEmail.trim().toLowerCase() !== n) return "The two email addresses don't match.";
  if (i.needsPassword && !i.password) return "Enter your current password to confirm it's you.";
  return null;
}
export function validatePasswordChange(i: { current: string; next: string; confirm: string }): string | null {
  if (!i.current) return "Enter your current password.";
  if (i.next.length < MIN_PASSWORD) return `Your new password must be at least ${MIN_PASSWORD} characters.`;
  if (i.next === i.current) return "Your new password must be different from the current one.";
  if (i.confirm !== i.next) return "The two new passwords don't match.";
  return null;
}
export function describeAuthError(e: unknown): string {
  const m = e && typeof e === "object" && typeof (e as { message?: unknown }).message === "string" ? (e as { message: string }).message : "";
  if (/invalid login credentials/i.test(m)) return "Your current password is incorrect.";
  if (/same.*password|different from the old/i.test(m)) return "Your new password must be different from the current one.";
  if (/already (been )?registered|already exists|email.*(taken|in use)/i.test(m)) return "That email address is already used by another account.";
  if (/rate limit|too many|security purposes/i.test(m)) return "Too many attempts. Wait a minute and try again.";
  if (/weak|easy to guess|pwned|breach|compromised/i.test(m)) return WEAK_PASSWORD_MESSAGE;
  if (/at least \d+ char|should contain/i.test(m)) return m;
  if (/Failed to fetch|network/i.test(m)) return "Couldn't reach the server. Check your connection and try again.";
  return m || "Something went wrong. Please try again.";
}
