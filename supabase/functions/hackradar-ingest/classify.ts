// Pure classification logic for HackRadar ingestion (no Deno / network globals at import time, so it is unit-tested
// with Vitest). Priority for every field:
//
//     reliable source data  >  structured data the adapter already supplied  >  AI classification  >  keyword fallback
//
// The AI never overwrites something the source stated. If the AI is unavailable, malformed or slow, ingestion carries
// on with the keyword rules and the failure is counted and logged.

export type Difficulty = "beginner" | "intermediate" | "advanced" | "all";

/** What the adapters hand over. Fields left undefined are "the source did not say". */
export type ListingLike = {
  title: string;
  description?: string;
  tags?: string[];
  themes?: string[];
  difficulty?: string | null;
  eligibility?: string[];
  is_beginner_friendly?: boolean;
  is_student_only?: boolean;
  allows_solo?: boolean;
  team_size_min?: number;
  team_size_max?: number;
  registration_url?: string | null;
  external_url: string;
  website_url?: string | null;
  start_date: string;
  end_date: string;
  status: "upcoming" | "live" | "completed";
};

export type AiResult = {
  themes: string[];
  difficulty: Difficulty | null;
  is_beginner_friendly: boolean | null;
  is_student_only: boolean | null;
  allows_solo: boolean | null;
  eligibility: string[];
};

/** The theme vocabulary. The first twelve are the filter chips on the Discover page; keep them spelled exactly so. */
export const CANONICAL_THEMES = [
  "AI", "Machine Learning", "Web Development", "Cybersecurity", "Blockchain", "Open Innovation", "AR/VR",
  "Mobile Development", "Design", "FinTech", "HealthTech", "ClimateTech",
  "Cloud", "IoT", "Robotics", "Data Science", "EdTech", "Gaming",
] as const;

const THEME_KEYWORDS: Record<string, string[]> = {
  "AI": ["ai", "artificial intelligence", "llm", "genai", "generative", "chatbot", "gpt"],
  "Machine Learning": ["machine learning", "ml", "deep learning", "neural", "computer vision", "nlp"],
  "Web Development": ["web", "frontend", "front-end", "react", "vue", "svelte", "nextjs", "website"],
  "Cybersecurity": ["security", "cybersecurity", "infosec", "ctf", "hacking"],
  "Blockchain": ["web3", "blockchain", "crypto", "solana", "ethereum", "defi", "nft", "smart contract"],
  "Open Innovation": ["open innovation", "open theme", "any theme", "open track", "freestyle"],
  "AR/VR": ["ar", "vr", "xr", "metaverse", "virtual reality", "augmented"],
  "Mobile Development": ["mobile", "android", "ios", "flutter", "react native"],
  "Design": ["design", "ux", "ui/ux", "figma"],
  "FinTech": ["fintech", "finance", "banking", "payments", "trading"],
  "HealthTech": ["health", "healthcare", "medtech", "medical", "biotech"],
  "ClimateTech": ["climate", "sustainab", "green", "cleantech", "energy"],
  "Cloud": ["cloud", "aws", "azure", "gcp", "serverless", "devops", "kubernetes"],
  "IoT": ["iot", "internet of things", "hardware", "embedded", "sensor"],
  "Robotics": ["robot", "robotics", "drone", "automation"],
  "Data Science": ["data science", "data", "analytics", "big data", "visualization"],
  "EdTech": ["edtech", "education", "learning", "e-learning"],
  "Gaming": ["game", "gaming", "gamedev", "unity", "unreal"],
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Whole words only: "ai" must not match "campaign" and "ml" must not match "html".
const KEYWORD_RES: Array<[string, RegExp]> = Object.entries(THEME_KEYWORDS).map(([theme, words]) => [
  theme,
  new RegExp(`(?:^|[^a-z0-9])(?:${words.map((w) => esc(w)).join("|")})(?:[^a-z0-9]|$)`, "i"),
]);

/** Keyword fallback: map free text to canonical themes. */
export function deriveThemes(text: string, existing: string[] = []): string[] {
  const found = new Set(existing.map((x) => x.trim()).filter(Boolean));
  for (const [theme, re] of KEYWORD_RES) if (re.test(text)) found.add(theme);
  return Array.from(found).slice(0, 12);
}

export function deriveDifficulty(text: string): Difficulty | null {
  const t = text.toLowerCase();
  if (/\b(beginner|intro|101|newbie|first[-\s]?time)\b/.test(t)) return "beginner";
  if (/\b(advanced|expert|senior)\b/.test(t)) return "advanced";
  if (/\b(intermediate)\b/.test(t)) return "intermediate";
  return null;
}

export function deriveEligibility(text: string): string[] {
  const t = text.toLowerCase();
  const out = new Set<string>();
  if (/\bstudent(s)?\b|\bcollege\b|\buniversity\b|\bschool\b/.test(t)) out.add("students");
  if (/\bprofessional(s)?\b|\bworking\b|\bemployee(s)?\b/.test(t)) out.add("professionals");
  if (/\bopen to all\b|\banyone\b|\bworldwide\b|\bglobal\b/.test(t)) out.add("everyone");
  if (/\bwomen\b/.test(t)) out.add("women");
  if (out.size === 0) out.add("everyone");
  return Array.from(out);
}

export function deriveStatus(startISO: string, endISO: string, now = Date.now()): "upcoming" | "live" | "completed" {
  const s = +new Date(startISO);
  const e = +new Date(endISO);
  if (now < s) return "upcoming";
  if (now > e) return "completed";
  return "live";
}

const uniq = (a: string[]) => Array.from(new Set(a.map((x) => x.trim()).filter(Boolean)));

/** Does the AI have anything useful to add for this listing? (Saves calls when the source already said everything.) */
export function needsAi(l: ListingLike): boolean {
  return !(l.themes && l.themes.length) || !l.difficulty || !(l.eligibility && l.eligibility.length) ||
    l.is_beginner_friendly === undefined || l.is_student_only === undefined || l.allows_solo === undefined;
}

/**
 * Fill in everything the source left blank. `ai` is optional and, when present, is consulted BEFORE the keyword rules
 * but AFTER anything the source stated.
 */
export function enrich<T extends ListingLike>(l: T, ai?: AiResult | null): T & {
  themes: string[]; tags: string[]; difficulty: string | null; eligibility: string[];
  is_beginner_friendly: boolean; is_student_only: boolean; allows_solo: boolean; team_size_min: number; team_size_max: number;
} {
  const blob = `${l.title} ${l.description || ""} ${(l.tags || []).join(" ")}`.toLowerCase();

  // themes: keep what the source said, and also map it onto the canonical names so the Discover filters can find it
  const sourceThemes = uniq(l.themes || []);
  let themes: string[];
  if (sourceThemes.length) themes = uniq([...sourceThemes, ...deriveThemes(sourceThemes.join(" "))]);
  else if (ai && ai.themes.length) themes = uniq(ai.themes);
  else themes = deriveThemes(blob);
  themes = themes.slice(0, 12);

  const tags = uniq([...(l.tags || []), ...themes]).slice(0, 20);
  const difficulty = l.difficulty || ai?.difficulty || deriveDifficulty(blob);
  const eligibility = l.eligibility && l.eligibility.length ? l.eligibility
    : ai && ai.eligibility.length ? ai.eligibility : deriveEligibility(blob);
  const is_beginner_friendly = l.is_beginner_friendly ?? ai?.is_beginner_friendly ?? (difficulty === "beginner" || /beginner|newbie/.test(blob));
  const is_student_only = l.is_student_only ?? ai?.is_student_only ?? (eligibility.includes("students") && !eligibility.includes("everyone"));
  const allows_solo = l.allows_solo ?? ai?.allows_solo ?? ((l.team_size_min ?? 1) <= 1);
  return {
    ...l,
    themes, tags, difficulty, eligibility, is_beginner_friendly, is_student_only, allows_solo,
    team_size_min: l.team_size_min ?? 1,
    team_size_max: l.team_size_max ?? 4,
    registration_url: l.registration_url || l.external_url,
    website_url: l.website_url || l.external_url,
    status: deriveStatus(l.start_date, l.end_date),
  };
}

// ----------------------------------------------------------------------------------------------------------------
// AI
// ----------------------------------------------------------------------------------------------------------------

/** Validate whatever the model returned; anything off-vocabulary or the wrong type is dropped, never trusted. */
export function parseAiResult(raw: unknown): AiResult | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const allowed = new Set<string>(CANONICAL_THEMES);
  const themes = Array.isArray(r.themes)
    ? uniq((r.themes as unknown[]).filter((x): x is string => typeof x === "string").map((x) => {
        const hit = CANONICAL_THEMES.find((c) => c.toLowerCase() === x.trim().toLowerCase());
        return hit ?? "";
      })).filter((x) => allowed.has(x)).slice(0, 6)
    : [];
  const difficulty: Difficulty | null =
    r.difficulty === "beginner" || r.difficulty === "intermediate" || r.difficulty === "advanced" || r.difficulty === "all"
      ? r.difficulty : null;
  const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
  const elig = Array.isArray(r.eligibility)
    ? uniq((r.eligibility as unknown[]).filter((x): x is string => typeof x === "string").map((x) => x.toLowerCase().trim()))
        .filter((x) => ["students", "professionals", "everyone", "women", "school students", "college students"].includes(x)).slice(0, 5)
    : [];
  const out: AiResult = {
    themes, difficulty,
    is_beginner_friendly: bool(r.is_beginner_friendly), is_student_only: bool(r.is_student_only), allows_solo: bool(r.allows_solo),
    eligibility: elig,
  };
  const empty = !themes.length && !difficulty && out.is_beginner_friendly === null && out.is_student_only === null &&
    out.allows_solo === null && !elig.length;
  return empty ? null : out;
}

export const AI_TOOL = {
  type: "function",
  function: {
    name: "classify_hackathon",
    description: "Classify a hackathon from its title, description and metadata. Only state what the text supports.",
    parameters: {
      type: "object",
      properties: {
        themes: { type: "array", items: { type: "string", enum: [...CANONICAL_THEMES] }, maxItems: 6 },
        difficulty: { type: "string", enum: ["beginner", "intermediate", "advanced", "all"] },
        is_beginner_friendly: { type: "boolean" },
        is_student_only: { type: "boolean", description: "true only if participation is restricted to students" },
        allows_solo: { type: "boolean", description: "true only if individual participation is explicitly or clearly allowed" },
        eligibility: { type: "array", items: { type: "string", enum: ["students", "professionals", "everyone", "women"] } },
      },
      required: ["themes"],
      additionalProperties: false,
    },
  },
} as const;

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<{ choices?: { message?: { tool_calls?: { function?: { arguments?: string } }[] } }[] }>; text(): Promise<string> }>;

/**
 * One classification call. Throws on any failure (network, HTTP status, timeout, unusable answer) so the caller can count
 * it and fall back to the keyword rules.
 */
export async function classifyWithAI(
  l: { title: string; description?: string; organizer?: string; tags?: string[] },
  apiKey: string,
  fetchImpl: FetchLike,
  timeoutMs = 12000,
): Promise<AiResult> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const resp = await fetchImpl("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      signal: ctl.signal,
      body: JSON.stringify({
        model: "google/gemini-3-flash-preview",
        messages: [
          { role: "system", content: "You classify hackathon listings for a student discovery platform. Use only the provided text; if unsure leave a field out." },
          { role: "user", content: `Title: ${l.title}\nOrganizer: ${l.organizer || ""}\nTags: ${(l.tags || []).join(", ")}\nDescription: ${(l.description || "").slice(0, 1500)}` },
        ],
        tools: [AI_TOOL],
        tool_choice: { type: "function", function: { name: "classify_hackathon" } },
      }),
    });
    if (!resp.ok) throw new Error(`ai gateway ${resp.status}`);
    const json = await resp.json();
    const args = json?.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
    const parsed = parseAiResult(typeof args === "string" ? JSON.parse(args) : args);
    if (!parsed) throw new Error("ai returned nothing usable");
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

// ----------------------------------------------------------------------------------------------------------------
// Who may trigger ingestion
// ----------------------------------------------------------------------------------------------------------------

/** Constant-time string comparison (no early exit on the first differing character). */
export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a), y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export type Access =
  | { allowed: true; via: "cron" }
  | { allowed: "check-admin" }
  | { allowed: false; status: 401; reason: string };

/**
 * Decide who is asking. Fails CLOSED:
 *  - a correct x-cron-secret -> the scheduler
 *  - no / wrong secret but a bearer token -> must still be checked to be a signed-in ADMIN
 *  - nothing -> 401
 * If the server has no secret configured the scheduler path is simply off (admins can still run it); an unset secret
 * never means "open to everyone" any more (the old code skipped the check entirely in that case).
 */
export function decideAccess(opts: { cronSecret: string | undefined; headerSecret: string | null; bearer: string | null }): Access {
  const { cronSecret, headerSecret, bearer } = opts;
  if (cronSecret && headerSecret && safeEqual(headerSecret, cronSecret)) return { allowed: true, via: "cron" };
  if (bearer) return { allowed: "check-admin" };
  return { allowed: false, status: 401, reason: "Unauthorized" };
}

// ---- links: sources sometimes return a path ("hackathons/slug") instead of a full address
const SOURCE_BASE: Record<string, string> = {
  unstop: "https://unstop.com/", devfolio: "https://devfolio.co/", devpost: "https://devpost.com/",
  hackerearth: "https://www.hackerearth.com/", reskilll: "https://reskilll.com/",
};
/** A usable http(s) address, or null. Never guesses a host for an unknown source and never passes javascript:/data: through. */
export function absoluteUrl(url: string | null | undefined, source: string): string | null {
  const u = (url ?? "").trim();
  if (!u) return null;
  if (/^https?:\/\/\S+$/i.test(u)) return u;
  if (/^\/\/[^/\s]+/.test(u)) return "https:" + u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u) || /\s/.test(u)) return null;
  const base = SOURCE_BASE[source];
  return base ? base + u.replace(/^\/+/, "") : null;
}
