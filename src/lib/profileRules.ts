/**
 * Profile links, sharing, and which buttons/tabs each person sees.
 * Pure functions so the rules can be tested without rendering anything.
 */

// ---- URLs ---------------------------------------------------------------
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USERNAME_RE = /^[a-z0-9._]{3,30}$/i;

export interface ParsedHandle { id?: string; username?: string }

/** `@alice`, `alice` or a profile id -> what to look up. Returns null for anything else. */
export function parseHandle(raw: string | null | undefined): ParsedHandle | null {
  if (!raw) return null;
  let value = raw;
  try { value = decodeURIComponent(raw); } catch { return null; }
  value = value.trim().replace(/^@/, "");
  if (UUID_RE.test(value)) return { id: value.toLowerCase() };
  if (USERNAME_RE.test(value)) return { username: value.toLowerCase() };
  return null;
}

export function profilePath(p: { id: string; username?: string | null }): string {
  return p.username ? `/dashboard/profile/@${p.username}` : `/dashboard/user/${p.id}`;
}

export const profileUrl = (origin: string, p: { id: string; username?: string | null }) => origin.replace(/\/$/, "") + profilePath(p);

// ---- sharing ------------------------------------------------------------
export type ShareResult = "shared" | "copied" | "cancelled" | "failed";

interface ShareEnv {
  share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
  clipboard?: { writeText: (text: string) => Promise<void> };
}

/** Native share sheet where the browser has one; otherwise copy the link. */
export async function shareProfile(data: { url: string; name: string }, env: ShareEnv = navigator as unknown as ShareEnv): Promise<ShareResult> {
  if (typeof env.share === "function") {
    try {
      await env.share({ title: `${data.name} on CONTRIVE8`, url: data.url });
      return "shared";
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return "cancelled"; // the person closed the sheet
      // any other failure: fall through to copying
    }
  }
  return copyText(data.url, env);
}

export async function copyText(text: string, env: ShareEnv = navigator as unknown as ShareEnv): Promise<"copied" | "failed"> {
  try {
    if (env.clipboard) { await env.clipboard.writeText(text); return "copied"; }
  } catch { /* try the fallback below */ }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok ? "copied" : "failed";
  } catch { return "failed"; }
}

// ---- connection actions -------------------------------------------------
export type ConnectionState = "NONE" | "REQUEST_SENT" | "REQUEST_RECEIVED" | "CONNECTED" | "SELF";
export type VisitorAction = "connect" | "request_sent" | "accept" | "ignore" | "connected" | "message";

/**
 * Connection state decides which ACTIONS a visitor gets, never whether they can
 * see public content. Message is always available (the existing messaging rules decide the rest).
 */
export function visitorActions(state: ConnectionState): VisitorAction[] {
  switch (state) {
    case "REQUEST_SENT": return ["request_sent", "message"];
    case "REQUEST_RECEIVED": return ["accept", "ignore", "message"];
    case "CONNECTED": return ["connected", "message"];
    case "SELF": return [];
    default: return ["connect", "message"];
  }
}

export function asConnectionState(value: unknown): ConnectionState {
  return value === "REQUEST_SENT" || value === "REQUEST_RECEIVED" || value === "CONNECTED" || value === "SELF" ? value : "NONE";
}

// ---- tabs ---------------------------------------------------------------
export type ProfileTab = "posts" | "reposts" | "shorts" | "about" | "liked" | "commented" | "saved";
export const TAB_LABELS: Record<ProfileTab, string> = {
  posts: "Posts", reposts: "Reposts", shorts: "SeedShorts", about: "About", liked: "Liked", commented: "Commented",
  saved: "Saved",
};
const ALL_TABS: ProfileTab[] = ["posts", "reposts", "shorts", "about", "liked", "commented", "saved"];
/** Your own activity and bookmarks: nobody else ever sees these tabs. */
export const OWNER_ONLY_TABS: ProfileTab[] = ["liked", "commented", "saved"];

/** Visitors see Posts / SeedShorts / About; Liked, Commented and Saved are private to their owner. */
export function visibleTabs(isOwner: boolean, enabled: ProfileTab[] = ALL_TABS): ProfileTab[] {
  return ALL_TABS.filter((t) => enabled.includes(t) && (isOwner || !OWNER_ONLY_TABS.includes(t)));
}

// Old links: ?tab=saved_content and ?tab=saved_ideas were two tabs; they are now the sub-sections of ONE Saved tab.
// ?tab=projects and ?tab=following no longer exist and simply open the first tab.
const LEGACY_TABS: Record<string, ProfileTab> = { saved_content: "saved", saved_ideas: "saved" };

export type SavedSub = "content" | "ideas" | "hackathons";
export const SAVED_SUBS: { key: SavedSub; label: string }[] = [
  { key: "content", label: "Saved Content" }, { key: "ideas", label: "Saved Ideas" }, { key: "hackathons", label: "Saved Hackathons" },
];
/** Which Saved sub-section is open: ?sub= wins; otherwise an old ?tab=saved_ideas link opens Ideas; otherwise Content. */
export function savedSub(rawTab: string | null, rawSub: string | null): SavedSub {
  if (SAVED_SUBS.some((x) => x.key === rawSub)) return rawSub as SavedSub;
  return rawTab === "saved_ideas" ? "ideas" : "content";
}

export function normalizeTab(raw: string | null, tabs: ProfileTab[]): ProfileTab {
  const wanted = LEGACY_TABS[raw ?? ""] ?? raw;
  return (tabs as string[]).includes(wanted ?? "") ? (wanted as ProfileTab) : tabs[0];
}

export function formatCount(n: number | null | undefined): string {
  const v = Number(n ?? 0);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(v);
}

/** Only http(s) links are ever rendered as links. */
export function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const withScheme = /^https?:\/\//i.test(url) ? url : /^[a-z][a-z0-9+.-]*:/i.test(url) ? "" : `https://${url}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch { return null; }
}
