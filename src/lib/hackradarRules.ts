/**
 * HackRadar rules that are pure (no network, no React), so they are unit-tested:
 * where the Register button goes, how share links look, how filter chips map onto stored themes,
 * team status, and when the scheduled ingestion runs next.
 */

/** Only http(s) links are ever opened. Anything else (javascript:, data:, empty) is "no link". */
export function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const t = url.trim();
  if (!/^https?:\/\//i.test(t)) return null;
  try { return new URL(t).toString(); } catch { return null; }
}

const PLATFORMS: Array<{ host: RegExp; name: string }> = [
  { host: /(^|\.)devfolio\.co$/i, name: "Devfolio" },
  { host: /(^|\.)unstop\.com$/i, name: "Unstop" },
  { host: /(^|\.)devpost\.com$/i, name: "Devpost" },
  { host: /(^|\.)hackerearth\.com$/i, name: "HackerEarth" },
  { host: /(^|\.)reskilll\.com$/i, name: "Reskilll" },
  { host: /(^|\.)dorahacks\.io$/i, name: "DoraHacks" },
  { host: /(^|\.)mlh\.io$/i, name: "MLH" },
  { host: /(^|\.)hack2skill\.com$/i, name: "Hack2skill" },
  { host: /(^|\.)skillenza\.com$/i, name: "Skillenza" },
];
const SOURCE_NAMES: Record<string, string> = { devfolio: "Devfolio", unstop: "Unstop", devpost: "Devpost", hackerearth: "HackerEarth", reskilll: "Reskilll" };

/** The platform's name, taken from the link's own host (devfolio.co -> Devfolio). Unknown hosts are shown as the host itself. */
export function platformName(url: string | null | undefined): string | null {
  const safe = safeExternalUrl(url);
  if (!safe) return null;
  const host = new URL(safe).hostname.replace(/^www\./, "");
  return PLATFORMS.find((p) => p.host.test(host))?.name ?? host;
}

export type RegisterTarget = { href: string; platform: string; label: string; short: string } | null;

/** The Register button's target. Uses ONLY the stored registration link (or, if there is none, the listing's own page). Never builds a URL. */
export function registerTarget(h: { registration_url?: string | null; external_url?: string | null; source_slug?: string | null }): RegisterTarget {
  const href = safeExternalUrl(h.registration_url) || safeExternalUrl(h.external_url);
  if (!href) return null;
  // The link is the listing's own page on its source platform: name that platform even if its host is unusual.
  const ownPage = href === safeExternalUrl(h.external_url) && !!h.source_slug && !!SOURCE_NAMES[h.source_slug];
  const platform = (ownPage && PLATFORMS.every((p) => !p.host.test(new URL(href).hostname)) ? SOURCE_NAMES[h.source_slug as string] : platformName(href)) || "the organizer";
  return { href, platform, label: `Register on ${platform}`, short: "Register" };
}

/** Listings that come from the aggregator (as opposed to ones a member created inside CONTRIVE8). */
export const isAggregated = (sourceSlug?: string | null) => !!sourceSlug && sourceSlug !== "user" && sourceSlug !== "manual";

/** Filter chips use friendly names; older rows hold lower-case keys from the first ingestion. Match both. */
const THEME_ALIASES: Record<string, string[]> = {
  "AI": ["AI", "ai", "Artificial Intelligence"],
  "Machine Learning": ["Machine Learning", "ml", "Machine Learning/AI"],
  "Web Development": ["Web Development", "web", "Web"],
  "Cybersecurity": ["Cybersecurity", "cybersecurity"],
  "Blockchain": ["Blockchain", "web3", "Web3", "Blockchain/Web3"],
  "Open Innovation": ["Open Innovation"],
  "AR/VR": ["AR/VR", "ar_vr", "AR/VR/XR"],
  "Mobile Development": ["Mobile Development", "mobile", "Mobile"],
  "Design": ["Design", "design"],
  "FinTech": ["FinTech", "fintech", "Fintech"],
  "HealthTech": ["HealthTech", "healthtech", "Health"],
  "ClimateTech": ["ClimateTech", "climate", "Sustainability"],
  "Cloud": ["Cloud", "cloud", "DevOps"],
  "IoT": ["IoT", "iot", "Hardware"],
  "Robotics": ["Robotics", "robotics"],
  "Data Science": ["Data Science", "data", "Data"],
  "EdTech": ["EdTech", "edtech", "Education"],
  "Gaming": ["Gaming", "gaming", "Games"],
};
export function themeFilterValues(selected: string[]): string[] {
  return Array.from(new Set(selected.flatMap((t) => THEME_ALIASES[t] ?? [t])));
}
/** Does a stored theme list contain the chosen chip (in any of its spellings)? Used for "For you" ranking. */
export function themeMatches(stored: string[] | null | undefined, chip: string): boolean {
  const want = new Set(themeFilterValues([chip]).map((x) => x.toLowerCase()));
  return (stored || []).some((s) => want.has(String(s).toLowerCase()));
}

export type TeamStatus = "looking" | "full" | "closed";
export function teamStatus(t: { is_open: boolean | null; max_size: number | null }, members: number): TeamStatus {
  if (t.is_open === false) return "closed";
  if (members >= (t.max_size ?? 4)) return "full";
  return "looking";
}
export const TEAM_STATUS_LABEL: Record<TeamStatus, string> = { looking: "Looking for members", full: "Team full", closed: "Closed" };

// Next fire time of an "every N hours at minute 0" cron expression (UTC), e.g. the 6-hourly one. Anything else: null.
export function nextCronRun(expr: string | null | undefined, now: Date = new Date()): Date | null {
  const m = /^0 \*\/(\d{1,2}) \* \* \*$/.exec((expr || "").trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!n || n > 24) return null;
  const d = new Date(now); d.setUTCMinutes(0, 0, 0);
  do { d.setUTCHours(d.getUTCHours() + 1); } while (d.getUTCHours() % n !== 0);
  return d;
}

/** Registration state shown on a card/detail, from dates + lifecycle. */
export type DeadlineState = "open" | "closing-soon" | "closed" | "unknown";
export function deadlineState(deadline: string | null | undefined, now: Date = new Date()): DeadlineState {
  if (!deadline) return "unknown";
  const ms = +new Date(deadline) - +now;
  if (Number.isNaN(ms)) return "unknown";
  if (ms < 0) return "closed";
  return ms <= 72 * 3600_000 ? "closing-soon" : "open";
}
