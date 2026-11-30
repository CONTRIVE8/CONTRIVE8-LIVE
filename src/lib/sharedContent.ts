/** Pure rules for shared reels in chat (no network, no React) so they are unit-tested. */

export type ReelKind = "short" | "post";
export interface ReelRef { kind: ReelKind; id: string }

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
export const isUuid = (v: unknown): v is string => typeof v === "string" && new RegExp(`^${UUID}$`, "i").test(v);

/** The structured reference stored on a message. Anything malformed (wrong kind, bad id, both ids) is "not a shared reel". */
export function reelRefFromMessage(m: { shared_kind?: string | null; shared_short_id?: string | null; shared_post_id?: string | null }): { ref: ReelRef | null; unavailable: boolean } {
  if (m.shared_kind !== "short" && m.shared_kind !== "post") return { ref: null, unavailable: false };
  const id = m.shared_kind === "short" ? m.shared_short_id : m.shared_post_id;
  const other = m.shared_kind === "short" ? m.shared_post_id : m.shared_short_id;
  if (other) return { ref: null, unavailable: false };
  // kind is set but the id is gone: the original was deleted ("unavailable"), still a shared reel
  if (!id) return { ref: null, unavailable: true };
  return isUuid(id) ? { ref: { kind: m.shared_kind, id }, unavailable: false } : { ref: null, unavailable: false };
}

/** The real in-app address of the original. SeedShorts have their own page; a video post uses the existing post page. */
export const reelPath = (r: ReelRef) => (r.kind === "short" ? `/dashboard/short/${r.id}` : `/dashboard/post/${r.id}`);

/**
 * Old messages carry only text: "📎 Shared: https://host/short/<id>" (or /post/<id>). Find a link to one of OUR pages so it can be
 * shown as a card when it resolves. Only the address shape is trusted here; the content itself always comes from the database.
 * `knownHosts` are the hosts that count as this app (its own origin plus the production domain).
 */
export function legacyReelRef(content: string, knownHosts: string[]): { ref: ReelRef; rest: string } | null {
  const re = new RegExp(`(?:📎\\s*)?(?:Shared:\\s*)?(https?://[^\\s/]+)/(short|post)/(${UUID})(?:[/?#][^\\s]*)?`, "i");
  const m = re.exec(content);
  if (!m) return null;
  let host = "";
  try { host = new URL(m[1]).host.toLowerCase(); } catch { return null; }
  if (!knownHosts.map((h) => h.toLowerCase()).includes(host)) return null;
  const rest = content.replace(m[0], "").replace(/\n{3,}/g, "\n\n").trim();
  return { ref: { kind: m[2].toLowerCase() as ReelKind, id: m[3] }, rest };
}

/** Only http(s) image addresses are ever put in an <img>. */
export function safeImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const t = url.trim();
  if (!/^https?:\/\//i.test(t)) return null;
  try { return new URL(t).toString(); } catch { return null; }
}
