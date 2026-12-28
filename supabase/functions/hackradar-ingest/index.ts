import { withCors } from "../_shared/cors.ts";
import { adminMfaOk } from "../_shared/auth.ts";
// HackRadar pluggable ingestion.
// Runs source adapters, normalizes results, enriches via heuristics + optional AI classification,
// dedupes, and upserts into public.hackathons. Every run logs to hackathon_ingestion_runs with
// per-record error details for admin observability.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { absoluteUrl, classifyWithAI, decideAccess, deriveStatus, enrich, needsAi, type AiResult } from "./classify.ts";

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

type NormalizedListing = {
  source_slug: string;
  external_id: string;
  external_url: string;
  title: string;
  description: string;
  organizer: string;
  status: "upcoming" | "live" | "completed";
  mode: "online" | "offline" | "hybrid";
  city?: string | null;
  country?: string | null;
  themes?: string[];
  tags?: string[];
  prize_pool_inr?: number | null;
  prize_pool_text?: string | null;
  registration_url?: string | null;
  website_url?: string | null;
  registration_deadline?: string | null;
  start_date: string;
  end_date: string;
  image_url?: string | null;
  is_beginner_friendly?: boolean;
  is_student_only?: boolean;
  allows_solo?: boolean;
  team_size_min?: number;
  team_size_max?: number;
  difficulty?: string | null;
  eligibility?: string[];
  raw?: unknown;
};

async function sha256Hex(s: string) {
  const b = new TextEncoder().encode(s);
  const h = await crypto.subtle.digest("SHA-256", b);
  return Array.from(new Uint8Array(h)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

function normalizeTitleForHash(t: string) {
  return t.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 96);
}

function stripHtml(s: string | null | undefined): string {
  if (!s) return "";
  return String(s).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&#\d+;/g, " ").replace(/\s+/g, " ").trim();
}

function abs(u: string | null | undefined, base: string): string | null {
  if (!u) return null;
  try { return new URL(u, base).toString(); } catch { return null; }
}

/** Real dates only. When the text cannot be read as a date range the result is empty, and the listing is skipped (never given an invented date). */
function parseDevpostDateRange(s?: string): { start: string; end: string } {
  const none = { start: "", end: "" };
  if (!s) return none;
  try {
    const parts = s.split(/\s*[-–]\s*/);
    if (parts.length !== 2) return none;
    const yearMatch = s.match(/\b(20\d{2})\b/);
    if (!yearMatch) return none; // a range with no year is ambiguous: do not guess it
    const year = yearMatch[1];
    const left = parts[0].includes(",") ? parts[0] : `${parts[0]}, ${year}`;
    const right = parts[1].includes(",") ? parts[1] : `${parts[1]}, ${year}`;
    const start = new Date(left);
    const end = new Date(right);
    if (isNaN(+start) || isNaN(+end)) return none;
    return { start: start.toISOString(), end: end.toISOString() };
  } catch {
    return none;
  }
}

/** An ISO date string, or "" when the value is missing or not a real date. */
function isoOrEmpty(v: unknown): string {
  if (!v) return "";
  const d = new Date(String(v));
  return isNaN(+d) ? "" : d.toISOString();
}

function parsePrizeToInr(txt?: string | null): number | null {
  if (!txt) return null;
  const clean = String(txt).replace(/,/g, "").replace(/&nbsp;/g, " ");
  const scale = (n: number, unit?: string) => {
    if (!unit) return n;
    const u = unit.toLowerCase();
    if (u.startsWith("k")) return n * 1_000;
    if (u.startsWith("m") || u.startsWith("mn")) return n * 1_000_000;
    if (u.startsWith("l") || u.startsWith("lakh")) return n * 100_000;
    if (u.startsWith("cr") || u.startsWith("crore")) return n * 10_000_000;
    if (u.startsWith("b") || u.startsWith("bn")) return n * 1_000_000_000;
    return n;
  };
  const rates: Record<string, number> = { inr: 1, usd: 84, eur: 90, gbp: 105 };
  const patterns: Array<{ re: RegExp; cur: keyof typeof rates }> = [
    { re: /(?:₹|rs\.?|inr)\s*(\d+(?:\.\d+)?)\s*(k|m|mn|l|lakh|lakhs|cr|crore|crores|b|bn)?/i, cur: "inr" },
    { re: /\$\s*(\d+(?:\.\d+)?)\s*(k|m|mn|b|bn)?/i, cur: "usd" },
    { re: /(?:€|eur)\s*(\d+(?:\.\d+)?)\s*(k|m|mn|b|bn)?/i, cur: "eur" },
    { re: /(?:£|gbp)\s*(\d+(?:\.\d+)?)\s*(k|m|mn|b|bn)?/i, cur: "gbp" },
  ];
  let best = 0;
  for (const { re, cur } of patterns) {
    const m = clean.match(re);
    if (m) {
      const n = parseFloat(m[1]);
      if (!isNaN(n)) best = Math.max(best, Math.round(scale(n, m[2]) * rates[cur]));
    }
  }
  return best || null;
}

// -------------------- Adapters --------------------

async function adapterDevpost(): Promise<NormalizedListing[]> {
  const res = await fetch("https://devpost.com/api/hackathons?status[]=upcoming&status[]=open&per_page=100", {
    headers: { "User-Agent": "HackRadarBot/1.0", "Accept": "application/json" },
  });
  if (!res.ok) throw new Error(`devpost ${res.status}`);
  const json = await res.json().catch(() => null);
  const items: {
    id: number | string; title: string; url: string; submission_period_dates: string; displayed_location?: { location?: string };
    prize_amount: string; themes?: { name: string }[]; open_to?: string[]; description_html?: string; organization_name?: string; thumbnail_url?: string;
  }[] = json?.hackathons || [];
  return items.map((h): NormalizedListing => {
    const { start, end } = parseDevpostDateRange(h.submission_period_dates);
    const locStr: string = h.displayed_location?.location || "";
    const isOnline = locStr.toLowerCase().includes("online");
    const prizeText = stripHtml(h.prize_amount) || null;
    const themes = (h.themes || []).map((t: { name: string }) => t.name).filter(Boolean);
    const openTo: string[] = Array.isArray(h.open_to) ? h.open_to : [];
    const eligibility = openTo.map((s) => s.toLowerCase());
    return {
      source_slug: "devpost",
      external_id: String(h.id),
      external_url: h.url,
      title: h.title,
      description: stripHtml(h.description_html || h.title).slice(0, 800),
      organizer: h.organization_name || "Devpost",
      status: deriveStatus(start, end),
      mode: isOnline ? "online" : (locStr ? "hybrid" : "online"),
      city: locStr || null,
      country: null,
      themes,
      tags: themes,
      prize_pool_text: prizeText,
      prize_pool_inr: parsePrizeToInr(prizeText),
      registration_url: h.url,
      website_url: h.url,
      registration_deadline: null, // Devpost lists the event period only; no deadline is invented
      start_date: start,
      end_date: end,
      image_url: h.thumbnail_url || null,
      eligibility,
      is_student_only: eligibility.some((e) => e.includes("student")),
      raw: h,
    };
  });
}

// ---------- Devfolio (public search API) ----------
async function adapterDevfolio(): Promise<NormalizedListing[]> {
  // Devfolio exposes an ElasticSearch-style search endpoint used by their site.
  const res = await fetch("https://api.devfolio.co/api/search/hackathons", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "HackRadarBot/1.0" },
    body: JSON.stringify({ result_per_page: 50, page: 0, filter: "all" }),
  });
  if (!res.ok) throw new Error(`devfolio ${res.status}`);
  const json = await res.json().catch(() => ({}));
  type Devfolio = Partial<Record<"slug" | "hackathon_slug" | "uuid" | "starts_at" | "hackathon_start_at" | "ends_at" |
    "hackathon_end_at" | "apply_close" | "hackathon_apply_close" | "setting" | "total_prize_pool" | "name" | "title" |
    "desc" | "description" | "tagline" | "city" | "country" | "cover_img" | "hackathon_cover" | "logo", string>> & {
    hackathon_setting?: { location?: string; city?: string; country?: string }; tracks?: (string | { name?: string } | null)[];
    themes?: (string | { name?: string } | null)[]; prizes?: unknown; total_prize?: unknown; team_size?: { min: number; max: number };
    organizer?: { name: string }; owner?: { name: string };
  };
  const hits: (Devfolio & { _id: string; _source?: Devfolio })[] = json?.hits?.hits || [];
  return hits.map((hit): NormalizedListing => {
    const h = hit._source || hit;
    const slug = h.slug || h.hackathon_slug || h.uuid || hit._id;
    const url = slug ? `https://${slug}.devfolio.co` : "https://devfolio.co/hackathons";
    const start = isoOrEmpty(h.starts_at || h.hackathon_start_at);
    const end = isoOrEmpty(h.ends_at || h.hackathon_end_at) || start;
    const deadline = isoOrEmpty(h.apply_close || h.hackathon_apply_close); // only a real registration deadline, never the event end
    const setting = (h.hackathon_setting?.location || h.setting || "").toString().toLowerCase();
    const isOnline = setting.includes("online") || setting.includes("virtual");
    const themes = (h.tracks || h.themes || [])
      .map((t) => typeof t === "string" ? t : t?.name)
      .filter((t): t is string => typeof t === "string" && Boolean(t));
    const prizes = h.prizes || h.total_prize || null;
    const prizeText = typeof prizes === "string" ? prizes : (h.total_prize_pool || null);
    return {
      source_slug: "devfolio",
      external_id: String(slug || hit._id),
      external_url: url,
      title: h.name || h.title || "Devfolio hackathon",
      description: stripHtml(h.desc || h.description || h.tagline || "").slice(0, 800),
      organizer: h.organizer?.name || h.owner?.name || "Devfolio",
      status: deriveStatus(start, end),
      mode: isOnline ? "online" : (setting.includes("offline") ? "offline" : "hybrid"),
      city: h.hackathon_setting?.city || h.city || null,
      country: h.hackathon_setting?.country || h.country || null,
      themes,
      tags: themes,
      prize_pool_text: prizeText,
      prize_pool_inr: parsePrizeToInr(prizeText),
      registration_url: url,
      website_url: url,
      registration_deadline: deadline || null,
      start_date: start,
      end_date: end,
      image_url: h.cover_img || h.hackathon_cover || h.logo || null,
      team_size_min: h.team_size?.min || 1,
      team_size_max: h.team_size?.max || 4,
      raw: h,
    };
  });
}

// ---------- Unstop (public search API) ----------
async function adapterUnstop(): Promise<NormalizedListing[]> {
  const res = await fetch(
    "https://unstop.com/api/public/opportunity/search-result?opportunity=hackathons&per_page=50&oppstatus=open",
    { headers: { "User-Agent": "HackRadarBot/1.0", "Accept": "application/json" } },
  );
  if (!res.ok) throw new Error(`unstop ${res.status}`);
  const json = await res.json().catch(() => ({}));
  const items: (Partial<Record<"public_url" | "seo_url" | "slug" | "start_date" | "end_date" | "region" | "prize_amount" |
    "title" | "name" | "description" | "about_opportunity" | "short_description" | "location" | "city" | "banner_mobile" | "logoUrl2" | "logoUrl", string>> & {
    id: number | string; regnRequirements?: { start_regn_dt?: string; end_regn_dt?: string }; filters?: { type: string; name: string }[];
    prizes?: { cash: number }[]; organisation?: { name: string }; company?: { name: string }; team_min_size?: number; team_max_size?: number;
  })[] = json?.data?.data || json?.data || [];
  return items.map((h): NormalizedListing => {
    const url = h.public_url || h.seo_url ||
      (h.slug ? `https://unstop.com/hackathons/${h.slug}-${h.id}` : "https://unstop.com/hackathons");
    const start = isoOrEmpty(h.start_date || h.regnRequirements?.start_regn_dt);
    const end = isoOrEmpty(h.end_date || h.regnRequirements?.end_regn_dt) || start;
    const deadline = isoOrEmpty(h.regnRequirements?.end_regn_dt);
    const region = (h.region || "").toString().toLowerCase();
    const mode: NormalizedListing["mode"] = region.includes("online") ? "online"
      : region.includes("offline") ? "offline" : "hybrid";
    const themes = (h.filters || [])
      .filter((f: { type: string }) => f?.type === "category" || f?.type === "tag")
      .map((f: { name: string }) => f?.name).filter(Boolean);
    const prizeText = h.prizes?.[0]?.cash ? `INR ${h.prizes[0].cash}` : (h.prize_amount || null);
    return {
      source_slug: "unstop",
      external_id: String(h.id || h.slug),
      external_url: url,
      title: h.title || h.name || "Unstop hackathon",
      description: stripHtml(h.description || h.about_opportunity || h.short_description || "").slice(0, 800),
      organizer: h.organisation?.name || h.company?.name || "Unstop",
      status: deriveStatus(start, end),
      mode,
      city: h.location || h.city || null,
      country: "India",
      themes,
      tags: themes,
      prize_pool_text: prizeText,
      prize_pool_inr: parsePrizeToInr(prizeText),
      registration_url: url,
      website_url: url,
      registration_deadline: deadline || null,
      start_date: start,
      end_date: end,
      image_url: h.banner_mobile || h.logoUrl2 || h.logoUrl || null,
      team_size_min: h.team_min_size || 1,
      team_size_max: h.team_max_size || 4,
      raw: h,
    };
  });
}

// ---------- HackerEarth (HTML scrape of the challenges list) ----------
// The HackerEarth listing page carries no event dates, and a hackathon without a real date is never shown (dates are never
// invented). Until a dated feed is available this source contributes nothing; it stays registered so an admin can see that.
async function adapterHackerEarth(): Promise<NormalizedListing[]> {
  return [];
}

async function adapterReskilll(): Promise<NormalizedListing[]> {
  const url = "https://reskilll.com/allhacks";
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    },
  });
  if (!res.ok) throw new Error(`reskilll ${res.status}`);
  const html = await res.text();
  const out: NormalizedListing[] = [];
  // Cards look like: <div class="... hackathonCard"> ... <a class="allhackname" href="...">Title</a>
  //   <div class="eventDescription">html-escaped desc</div>
  //   <div class="hackregisterdatehead">Registration Start:</div><div class="hackresgiterdate">YYYY-MM-DD</div>
  //   <div class="hackregisterdatehead">Registration End:</div><div class="hackresgiterdate">YYYY-MM-DD</div>
  const cards = html.split(/class="[^"]*hackathonCard[^"]*"/i).slice(1);
  for (const card of cards) {
    const linkM = card.match(/<a[^>]+class="allhackname[^"]*"[^>]+href="(https?:\/\/reskilll\.com\/hack\/[^"]+)"[^>]*>([^<]+)</i);
    if (!linkM) continue;
    const link = linkM[1];
    const title = stripHtml(linkM[2]);
    const descRaw = card.match(/class="[^"]*eventDescription[^"]*"[^>]*>([\s\S]*?)<\/div>/i)?.[1] || "";
    const desc = stripHtml(descRaw.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
    const dates = Array.from(card.matchAll(/class="hackresgiterdate"[^>]*>([^<]+)</g)).map((m) => m[1].trim());
    const start = isoOrEmpty(dates[0]);
    const end = isoOrEmpty(dates[1]) || start;
    const modeM = card.match(/\b(online|offline|hybrid)\b/i);
    const cityM = card.match(/(Bangalore|Bengaluru|Mumbai|Delhi|Hyderabad|Chennai|Pune|Kolkata|Ahmedabad|Noida|Gurgaon|Jaipur|Indore)/i);
    const prizeM = card.match(/(?:Prize[s]?|Prize\s*Pool)[^₹$0-9]{0,20}((?:₹|Rs\.?|INR|\$)\s*[\d,.]+\s*(?:k|m|lakh|cr|crore)?)/i);
    if (!title) continue;
    out.push({
      source_slug: "reskilll",
      external_id: link,
      external_url: link,
      title,
      description: (desc || title).slice(0, 800),
      organizer: "Reskilll",
      status: deriveStatus(start, end),
      mode: (modeM?.[1].toLowerCase() as NormalizedListing["mode"]) || "hybrid",
      city: cityM?.[1] || null,
      country: "India",
      themes: [],
      tags: [],
      prize_pool_text: prizeM?.[1] || null,
      prize_pool_inr: parsePrizeToInr(prizeM?.[1]),
      registration_url: link,
      website_url: link,
      registration_deadline: null, // the page lists event dates only; no deadline is invented
      start_date: start,
      end_date: end,
      raw: { link, dates },
    });
    if (out.length >= 60) break;
  }
  return out;
}

// ---------- Firecrawl fallback (only if key present) ----------
async function adapterFirecrawlList(source_slug: string, url: string): Promise<NormalizedListing[]> {
  const key = Deno.env.get("FIRECRAWL_API_KEY");
  if (!key) return [];
  try {
    const res = await fetch("https://api.firecrawl.dev/v2/scrape", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        url,
        formats: [{
          type: "json",
          prompt: "Extract up to 25 hackathons listed on this page. For each: title, organizer, description (<=400 chars), registration_deadline (ISO), start_date, end_date, mode (online/offline/hybrid), city, prize_pool_text, themes (array of strings), registration_url (absolute), external_id (from url).",
          schema: {
            type: "object",
            properties: {
              hackathons: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    title: { type: "string" }, organizer: { type: "string" }, description: { type: "string" },
                    registration_deadline: { type: "string" }, start_date: { type: "string" }, end_date: { type: "string" },
                    mode: { type: "string" }, city: { type: "string" }, prize_pool_text: { type: "string" },
                    themes: { type: "array", items: { type: "string" } },
                    registration_url: { type: "string" }, external_id: { type: "string" },
                  },
                  required: ["title", "registration_url"],
                },
              },
            },
          },
        }],
        onlyMainContent: true,
      }),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const list: (Partial<NormalizedListing> & { title: string; registration_url: string })[] = data?.data?.json?.hackathons || data?.json?.hackathons || [];
    const now = new Date().toISOString();
    return list.map((h): NormalizedListing => ({
      source_slug,
      external_id: String(h.external_id || h.registration_url || h.title),
      external_url: h.registration_url,
      title: h.title,
      description: (h.description || "").slice(0, 800),
      organizer: h.organizer || source_slug,
      status: "upcoming",
      mode: (["online", "offline", "hybrid"].includes((h.mode || "").toLowerCase())
        ? (h.mode?.toLowerCase()) : "hybrid") as NormalizedListing["mode"],
      city: h.city || null,
      country: "India",
      themes: h.themes || [],
      tags: h.themes || [],
      prize_pool_text: h.prize_pool_text || null,
      prize_pool_inr: parsePrizeToInr(h.prize_pool_text),
      registration_url: h.registration_url,
      website_url: h.registration_url,
      registration_deadline: isoOrEmpty(h.registration_deadline) || null,
      start_date: isoOrEmpty(h.start_date),
      end_date: isoOrEmpty(h.end_date) || isoOrEmpty(h.start_date),
      raw: h,
    }));
  } catch {
    return [];
  }
}

const SOURCE_ADAPTERS: Record<string, () => Promise<NormalizedListing[]>> = {
  devpost: adapterDevpost,
  devfolio: adapterDevfolio,
  unstop: adapterUnstop,
  reskilll: adapterReskilll,
  hackerearth: adapterHackerEarth,
};

// -------------------- Runner --------------------

const AI_PER_RUN_LIMIT = 30;       // at most this many NEW model calls per source per run (everything else is cached or keyword-based)
const ADAPTER_TIMEOUT_MS = 90_000; // one slow site must not hold the others up

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function runSource(
  admin: SupabaseClient, slug: string,
  meta: { trigger: "cron" | "admin"; triggeredBy: string | null },
) {
  const adapter = SOURCE_ADAPTERS[slug];
  if (!adapter) return { slug, error: "no adapter" };

  // One run per source at a time: a second click (or the scheduler firing during a manual run) is refused, not stacked.
  // A "running" row older than 15 minutes is treated as a crashed run and does not block anything.
  const { data: active } = await admin
    .from("hackathon_ingestion_runs")
    .select("id, started_at")
    .eq("source_slug", slug).eq("status", "running")
    .gte("started_at", new Date(Date.now() - 15 * 60 * 1000).toISOString())
    .limit(1);
  if (active && active.length) return { slug, ok: false, skipped: true, error: "A run for this source is already in progress" };

  const started = Date.now();
  const { data: run } = await admin
    .from("hackathon_ingestion_runs")
    .insert({ source_slug: slug, status: "running", trigger: meta.trigger, triggered_by: meta.triggeredBy })
    .select("id").single();

  let duplicates = 0, aiPaused = false, noDate = 0;
  let inserted = 0, updated = 0, skipped = 0, aiDone = 0, aiFailed = 0, staleMarked = 0;
  const errorDetails: Array<{ external_id?: string; title?: string; error: string }> = [];
  const notes: string[] = [];
  let seen = 0;
  try {
    const rawListings = await withTimeout(adapter(), ADAPTER_TIMEOUT_MS, `${slug} adapter`);
    seen = rawListings.length;

    // What we already know about these listings (so unchanged ones are not sent to the model again).
    const ids = rawListings.map((l) => l.external_id).filter(Boolean);
    const known = new Map<string, { id: string; ai_meta: { input_hash?: string; result?: AiResult } | null }>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await admin.from("hackathons").select("id, external_id, ai_meta").eq("source_slug", slug).in("external_id", ids.slice(i, i + 200));
      (data || []).forEach((r) => known.set(r.external_id, { id: r.id, ai_meta: r.ai_meta }));
    }

    const aiKey = Deno.env.get("LOVABLE_API_KEY");
    let aiSpendOk: boolean | undefined;   // AI spending gate (an admin cap or emergency shutdown makes this run keyword-only)
    let aiBudget = AI_PER_RUN_LIMIT;
    if (!aiKey) notes.push("LOVABLE_API_KEY not set: keyword classification only");

    for (const l0 of rawListings) {
      // complete relative links with the source's own host (Unstop returns "hackathons/<slug>"); unusable ones become null
      l0.external_url = absoluteUrl(l0.external_url, slug) ?? "";
      l0.registration_url = absoluteUrl(l0.registration_url, slug);
      l0.website_url = absoluteUrl(l0.website_url, slug);
      if (!l0.title || !l0.external_url) {
        skipped++;
        errorDetails.push({ external_id: l0.external_id, title: l0.title, error: "missing title or external_url" });
        continue;
      }
      // Dates are never invented: a listing the source gave no readable start date for is skipped, not guessed.
      const sd = new Date(l0.start_date); const ed = new Date(l0.end_date);
      if (!l0.start_date || isNaN(+sd)) {
        skipped++; noDate++;
        if (noDate <= 3) notes.push(`skipped (no readable start date): ${l0.title}`);
        continue;
      }
      if (!l0.end_date || isNaN(+ed) || +ed < +sd) l0.end_date = l0.start_date;
      // ---- classification: source data first, then AI (cached), then keywords
      const inputHash = await sha256Hex(`${l0.title}|${l0.description || ""}|${(l0.tags || []).join(",")}`);
      const prior = known.get(l0.external_id);
      let ai: AiResult | null = null;
      if (needsAi(l0)) {
        if (prior?.ai_meta?.input_hash === inputHash && prior.ai_meta.result) {
          ai = prior.ai_meta.result as AiResult;            // unchanged listing: reuse the earlier answer
        } else if (aiKey && aiBudget > 0 && !aiPaused && (aiSpendOk ??= await aiSpendOpen(admin))) {
          aiBudget--;
          try {
            ai = await classifyWithAI({ title: l0.title, description: l0.description, organizer: l0.organizer, tags: l0.tags }, aiKey, fetch);
            aiDone++;
          } catch (e) {
            aiFailed++;                                      // never fatal: the keyword rules below still run
            // the gateway says "slow down" (429) or "out of credits" (402): stop asking for the rest of this run
            if (/gateway (429|402)/.test(String(e instanceof Error ? e.message : e))) { aiPaused = true; notes.push(`AI paused for this run: ${String(e instanceof Error ? e.message : e)}`); }
            if (aiFailed <= 3) errorDetails.push({ external_id: l0.external_id, title: l0.title, error: `AI classification failed (keyword fallback used): ${String(e instanceof Error ? e.message : e)}` });
          }
        }
      }
      const l = enrich(l0, ai);

      const dedupe_hash = await sha256Hex(normalizeTitleForHash(l.title) + "|" + (l.organizer || ""));
      const searchable = [
        l.title, l.organizer, l.city, l.country, (l.themes || []).join(" "),
        (l.tags || []).join(" "), (l.eligibility || []).join(" "), l.difficulty || "",
        l.description,
      ].filter(Boolean).join(" ").slice(0, 4000);
      const row: Record<string, unknown> = {
        creator_id: null,
        title: l.title,
        description: l.description || l.title,
        organizer: l.organizer,
        status: l.status,
        prize: l.prize_pool_text || null,
        prize_pool_text: l.prize_pool_text || null,
        prize_pool_inr: l.prize_pool_inr || null,
        start_date: l.start_date,
        end_date: l.end_date,
        registration_deadline: l.registration_deadline || null,
        registration_url: l.registration_url || l.external_url,
        website_url: l.website_url || l.external_url,
        external_url: l.external_url,
        external_id: l.external_id,
        source_slug: l.source_slug,
        dedupe_hash,
        mode: l.mode,
        city: l.city || null,
        country: l.country || "India",
        themes: l.themes || [],
        tags: l.tags || l.themes || [],
        difficulty: l.difficulty || null,
        eligibility: l.eligibility || [],
        team_size_min: l.team_size_min ?? 1,
        team_size_max: l.team_size_max ?? 4,
        is_beginner_friendly: l.is_beginner_friendly ?? false,
        is_student_only: l.is_student_only ?? false,
        allows_solo: l.allows_solo ?? true,
        image_url: l.image_url || null,
        is_verified: true,
        last_seen_at: new Date().toISOString(),
        searchable_text: searchable,
        raw: l.raw ?? null,
      };
      if (ai) {
        row.ai_meta = { input_hash: inputHash, result: ai, at: new Date().toISOString() };
        row.ai_classified_at = new Date().toISOString();
      }
      const { error } = await admin
        .from("hackathons")
        .upsert(row, { onConflict: "source_slug,external_id" })
        .select("id");
      if (error) {
        // a different listing already owns this title+organizer fingerprint: that is a duplicate, not a failure
        skipped++;
        if (error.code === "23505" && /dedupe_hash/.test(error.message)) {
          duplicates++;
          if (duplicates <= 3) notes.push(`duplicate of an existing listing (kept the first): ${l.title}`);
          continue;
        }
        errorDetails.push({ external_id: l.external_id, title: l.title, error: error.message });
        continue;
      }
      if (prior) updated++; else inserted++;
    }

    // Anything this source used to list but no longer returns is marked stale (never deleted). Only on a successful run.
    try {
      const { data: m } = await admin.rpc("mark_source_missing", { _source: slug, _seen: rawListings.map((l) => l.external_id).filter(Boolean) });
      staleMarked = Number(m?.missed || 0);
      if (m?.skipped) notes.push(`stale check skipped: ${m.skipped}`);
    } catch (e) {
      notes.push(`stale check failed: ${String(e instanceof Error ? e.message : e)}`);
    }

    await admin.from("hackathon_ingestion_runs").update({
      status: "success", finished_at: new Date().toISOString(),
      inserted_count: inserted, updated_count: updated, skipped_count: skipped,
      error: errorDetails.length ? errorDetails.slice(0, 5).map((e) => e.error).join(" | ") : null,
      error_details: errorDetails,
      records_seen: seen,
      duration_ms: Date.now() - started,
      ai_classified: aiDone, ai_failed: aiFailed, stale_marked: staleMarked,
      notes: (notes.join("; ") + (duplicates > 3 ? `; ${duplicates} duplicate listings skipped in total` : "")).replace(/^; /, "") || null,
    }).eq("id", run!.id);
    await admin.from("hackathon_sources").update({
      last_run_at: new Date().toISOString(), last_status: "success",
    }).eq("slug", slug);
    return { slug, run_id: run!.id, ok: true, inserted, updated, skipped, seen, ai_classified: aiDone, ai_failed: aiFailed, stale_marked: staleMarked, duration_ms: Date.now() - started };
  } catch (e) {
    const message = String(e instanceof Error ? e.message : e);
    await admin.from("hackathon_ingestion_runs").update({
      status: "error", finished_at: new Date().toISOString(), error: message,
      error_details: [{ error: message }],
      records_seen: seen,
      duration_ms: Date.now() - started,
      ai_classified: aiDone, ai_failed: aiFailed,
    }).eq("id", run!.id);
    await admin.from("hackathon_sources").update({
      last_run_at: new Date().toISOString(), last_status: "error",
    }).eq("slug", slug);
    return { slug, run_id: run!.id, ok: false, error: message, duration_ms: Date.now() - started };
  }
}

/** Is AI spending open right now? Same gate every AI request passes (migration 20261123100000). Closed => keyword classification only. */
async function aiSpendOpen(admin: SupabaseClient): Promise<boolean> {
  const id = crypto.randomUUID();
  try {
    const { data, error } = await admin.rpc("ai_spend_begin", { _request_id: id, _provider: "lovable-gateway" });
    if (error) return error.code === "42883" || error.code === "PGRST202";     // not installed yet = open
    if (!data?.allowed) return false;
    await admin.rpc("ai_spend_release", { _request_id: id });
    return true;
  } catch { return false; }
}

Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  // ---- who is asking? (fails closed; see decideAccess)
  // verify_jwt is off for this function because the scheduler has no user session, so the check lives here:
  //   * the scheduler proves itself with the shared secret in x-cron-secret (constant-time compare), or
  //   * a signed-in ADMIN sends their normal session token (the "Run now" button), verified server-side below.
  const bearer = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim() || null;
  const access = decideAccess({
    cronSecret: Deno.env.get("HACKRADAR_CRON_SECRET") || undefined,
    headerSecret: req.headers.get("x-cron-secret"),
    bearer,
  });
  if (access.allowed === false) return reply({ error: access.reason }, access.status);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  let trigger: "cron" | "admin" = "cron";
  let triggeredBy: string | null = null;
  if (access.allowed === "check-admin") {
    const { data: u, error: uerr } = await admin.auth.getUser(bearer!);
    const uid = u?.user?.id;
    if (uerr || !uid) return reply({ error: "Unauthorized" }, 401);
    const { data: isAdmin } = await admin.rpc("has_role", { _user_id: uid, _role: "admin" });
    if (!isAdmin) return reply({ error: "Forbidden" }, 403);
    if (!adminMfaOk(bearer!)) return reply({ error: "Two-step verification required", code: "mfa_required" }, 403);
    trigger = "admin"; triggeredBy = uid;
  }

  let body: { sources?: unknown } = {};
  try { body = await req.json(); } catch { /* no body */ }
  const requested: string[] | undefined = Array.isArray(body?.sources) ? body.sources.filter((s: unknown) => typeof s === "string") : undefined;

  const { data: sources } = await admin
    .from("hackathon_sources")
    .select("slug")
    .eq("is_active", true);
  const slugs = (sources || []).map((s) => s.slug).filter((s: string) => SOURCE_ADAPTERS[s]);
  const toRun = requested?.length ? slugs.filter((s: string) => requested.includes(s)) : slugs;

  // Each source runs on its own: one failing, timing out or returning nothing never affects the others.
  const results = await Promise.all(toRun.map((s: string) =>
    runSource(admin, s, { trigger, triggeredBy }).catch((e) => ({ slug: s, ok: false, error: String(e instanceof Error ? e.message : e) }))));

  // Statuses and scores are refreshed right after new data lands (the scheduler also does this every 30 minutes).
  let maintenance = "ok";
  try { const { error } = await admin.rpc("hackradar_maintenance"); if (error) maintenance = error.message; }
  catch (e) { maintenance = String(e instanceof Error ? e.message : e); }

  return reply({ ok: results.every((r) => r.ok !== false), trigger, maintenance, results });
}));
