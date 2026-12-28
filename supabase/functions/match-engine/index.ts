import { adminMfaOk } from "../_shared/auth.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { guardModule, loadAiConfig } from "../_shared/aiConfig.ts";
import { parseMatchConfig, rankIdeas, rankMentors, type IdeaCandidate, type MatchConfig, type MemberProfile, type MentorCandidate } from "../_shared/matchScoring.ts";
import { withTelemetry } from "../_shared/guard.ts";

// Compute matches for a member against mentors / ideas, or (admins only) preview how a configuration would rank them.
// Body:
//   run     { type: 'mentor' | 'idea', userId?: string, all?: boolean, offset?: number }      writes match_scores
//   preview { mode: 'preview', type, userId, proposed?: <match settings> }                    writes NOTHING, notifies NOBODY
// The settings used are always the ones saved in ai_settings.match_weights at the moment of the call (never anything sent by the browser, except
// the explicit `proposed` of a preview, which is validated by the database and only ever scored in memory).
const BATCH = 200;          // members per recompute call
const CANDIDATES = 200;     // mentors / ideas considered per member

type Admin = SupabaseClient;
// deno-lint-ignore no-explicit-any
type MentorRow = MentorCandidate & { profiles?: { is_banned: boolean; full_name: string | null } | null };

async function loadMentors(admin: Admin): Promise<{ mentors: MentorCandidate[]; truncated: boolean }> {
  const { data, error } = await admin.from("mentors")
    .select("id,user_id,expertise,years_experience,is_verified,availability,profiles:user_id(full_name,is_banned)")
    .eq("is_verified", true).order("id").limit(CANDIDATES);
  if (error) throw new Error("Could not read mentors");
  const rows = (data ?? []) as unknown as MentorRow[];
  const ids = rows.map((r) => r.id as string);
  const withSlots = new Set<string>();
  if (ids.length) {
    const { data: slots } = await admin.from("mentor_availability").select("mentor_id").in("mentor_id", ids);
    for (const s of (slots ?? []) as { mentor_id: string }[]) withSlots.add(s.mentor_id as string);
  }
  return {
    truncated: rows.length >= CANDIDATES,
    mentors: rows.map((r) => ({
      id: r.id, user_id: r.user_id, expertise: r.expertise, years_experience: r.years_experience, is_verified: r.is_verified, availability: r.availability,
      has_slots: withSlots.has(r.id), banned: !!r.profiles?.is_banned, name: r.profiles?.full_name ?? null,
    })),
  };
}

async function loadIdeas(admin: Admin): Promise<IdeaCandidate[]> {
  // only ideas people can actually see: published, not hidden or removed by a moderator
  const { data, error } = await admin.from("ideas").select("id,title,description")
    .eq("is_published", true).eq("moderation_status", "none").or("admin_hidden.is.null,admin_hidden.eq.false").order("id").limit(CANDIDATES);
  if (error) throw new Error("Could not read ideas");
  return (data ?? []) as IdeaCandidate[];
}

Deno.serve(withTelemetry({ feature: "match-engine", kind: "api" }, async (req, ctx) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { mode = "run", type = "mentor", userId, all = false, offset = 0, proposed } = await req.json().catch(() => ({}));

    // Investor matching has been retired; only these two kinds are computed.
    if (type !== "mentor" && type !== "idea") return json({ error: "Unsupported match type. Use 'mentor' or 'idea'." }, 400);
    if (mode !== "run" && mode !== "preview") return json({ error: "Unknown mode" }, 400);

    // Auth
    const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const { data: claims } = await admin.auth.getClaims(token);
    const caller = claims?.claims?.sub as string | undefined;
    if (!caller) return json({ error: "Unauthorized" }, 401);

    let isAdmin = false;
    if (all || mode === "preview" || (userId && userId !== caller)) {
      const { data } = await admin.rpc("has_role", { _user_id: caller, _role: "admin" });
      isAdmin = !!data && adminMfaOk(token);
    }

    // the active settings, exactly as saved (and their version, so a stored match can be traced back to the settings that produced it)
    const active: MatchConfig = parseMatchConfig((await loadAiConfig(admin)).matchWeights);
    const { data: ver } = await admin.from("ai_settings").select("match_version").maybeSingle();
    const version: number | null = (ver as { match_version: number } | null)?.match_version ?? null;

    // ------------------------------------------------------------------------------------ preview
    if (mode === "preview") {
      if (!isAdmin) return json({ error: "Admin only" }, 403);
      if (!userId || typeof userId !== "string") return json({ error: "Choose a member to preview" }, 400);
      let proposedCfg: MatchConfig | null = null;
      if (proposed !== undefined && proposed !== null) {
        const { data: ok, error } = await admin.rpc("match_i_validate", { _cfg: proposed });     // the database is the one validator
        if (error) return json({ error: error.message }, 400);
        proposedCfg = parseMatchConfig(ok);
      }
      const { data: prof } = await admin.from("profiles").select("id,full_name,skills,interests,is_banned").eq("id", userId).maybeSingle();
      if (!prof) return json({ error: "That member was not found" }, 404);
      const subject = prof as MemberProfile & { full_name?: string | null };
      const base = { simulated: true, type, config_version: version,
        subject: { id: subject.id, name: subject.full_name ?? null, skills: subject.skills ?? [], interests: subject.interests ?? [] } };

      if (type === "mentor") {
        const { mentors, truncated } = await loadMentors(admin);
        const a = rankMentors(subject, mentors, active);
        const p = proposedCfg ? rankMentors(subject, mentors, proposedCfg) : null;
        const cut = (r: typeof a.ranked) => r.slice(0, 20).map((x, i) => ({ ...x, rank: i + 1 }));
        const rankOf = new Map(a.ranked.map((x, i) => [x.id, i + 1]));
        return json({ ...base, eligible: a.ranked.length, excluded: a.excluded, truncated,
          active: { config: active, ranking: cut(a.ranked) },
          proposed: p ? { config: proposedCfg, ranking: cut(p.ranked).map((x) => ({ ...x, active_rank: rankOf.get(x.id) ?? null })) } : null });
      }
      const ideas = await loadIdeas(admin);
      const a = rankIdeas(subject, ideas, active);
      const p = proposedCfg ? rankIdeas(subject, ideas, proposedCfg) : null;
      const cut = (r: typeof a) => r.slice(0, 20).map((x, i) => ({ ...x, rank: i + 1 }));
      return json({ ...base, eligible: a.length, excluded: {}, truncated: ideas.length >= CANDIDATES,
        active: { config: active, ranking: cut(a), would_store: a.filter((x) => x.stored).length },
        proposed: p ? { config: proposedCfg, ranking: cut(p), would_store: p.filter((x) => x.stored).length } : null });
    }

    // ------------------------------------------------------------------------------------ run (writes match_scores)
    // admin-controlled switch (Admin > AI Control)
    const { blocked } = await guardModule(admin, "match");
    if (blocked) return blocked;
    if (all && !isAdmin) return json({ error: "Admin only for bulk" }, 403);
    // an ordinary member may only compute their own matches; computing for someone else is for admins (service-role writes bypass RLS)
    let target = caller;
    if (!all && userId && userId !== caller) {
      if (!isAdmin) return json({ error: "Forbidden: cannot compute matches for another user" }, 403);
      target = userId;
    }

    const start = Math.max(0, Math.floor(Number(offset) || 0));
    let targets: { id: string }[]; let total: number | null = null;
    if (all) {
      const q = await admin.from("profiles").select("id", { count: "exact" }).order("id").range(start, start + BATCH - 1);
      if (q.error) return json({ error: "Could not read members" }, 500);
      targets = (q.data ?? []) as { id: string }[]; total = q.count ?? null;
    } else targets = [{ id: target }];

    const mentors = type === "mentor" ? (await loadMentors(admin)).mentors : [];
    const ideas = type === "idea" ? await loadIdeas(admin) : [];
    const now = new Date().toISOString();
    let processed = 0; let written = 0;
    for (const u of targets) {
      const { data: prof } = await admin.from("profiles").select("id,skills,interests,is_banned").eq("id", u.id).maybeSingle();
      const profile = prof as MemberProfile | null;
      if (!profile || profile.is_banned) continue;          // suspended accounts get no recommendations

      let rows: { user_id: string; target_id: string; target_type: string; score: number; breakdown: Record<string, number>; computed_at: string; config_version: number | null }[];
      if (type === "mentor") {
        rows = rankMentors(profile, mentors, active).ranked.map((m) => ({ user_id: u.id, target_id: m.id, target_type: "mentor", score: m.score,
          breakdown: { skill: m.parts.skill, domain: m.parts.domain, exp: m.parts.experience, availability: m.parts.availability }, computed_at: now, config_version: version }));
      } else {
        rows = rankIdeas(profile, ideas, active).filter((i) => i.stored).map((i) => ({ user_id: u.id, target_id: i.id, target_type: "idea", score: i.score,
          breakdown: { overlap: i.overlap }, computed_at: now, config_version: version }));
      }
      if (rows.length) {
        const { error } = await admin.from("match_scores").upsert(rows, { onConflict: "user_id,target_id,target_type" } as never);
        if (error) return json({ error: "Could not store matches" }, 500);
      }
      // remove stored matches that no longer qualify (mentor no longer approved/available, idea below the threshold or hidden)
      const keep = rows.map((r) => r.target_id as string);
      let del = admin.from("match_scores").delete().eq("user_id", u.id).eq("target_type", type);
      if (keep.length) del = del.not("target_id", "in", `(${keep.join(",")})`);
      await del;
      written += rows.length; processed++;
    }

    const next = all && total !== null && start + targets.length < total ? start + targets.length : null;
    if (all) {
      // a recompute is an admin action: one audit row (the database re-checks that the caller is an admin)
      await admin.rpc("match_record_run", { _caller: caller, _type: type, _processed: processed, _written: written, _version: version ?? 0, _offset: start });
    }
    return json({ processed, type, matches_written: written, computed_at: now, config_version: version, offset: start, next_offset: next, total_members: total });
  } catch (e) {
    console.error("match-engine failed:", e instanceof Error ? e.message : "unknown");
    return json({ error: "The match engine could not finish. Please try again." }, 500);
  }
}));
