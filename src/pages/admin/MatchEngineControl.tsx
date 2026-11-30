import { useEffect, useMemo, useState } from "react";
import { Link2, RefreshCw, Rocket, FlaskConical, History, RotateCcw } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { ConfirmDialog, EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, formatWhen } from "@/components/admin/AdminUI";
import { useAdminUsers, useMatchConfig, useMatchHistory, usePublishMatchConfig, usePersonNames, useRollbackMatchConfig } from "@/hooks/useAdmin";
import * as api from "@/lib/adminApi";
import { MENTOR_CRITERIA, type IdeaRank, type MatchConfig, type MatchHistoryRow, type MatchPreview, type MentorRank } from "@/lib/adminApi";
import { CRITERIA_INFO, EXCLUDED_LABELS, diffConfig, sameConfig, shares, validateDraft } from "@/lib/matchUi";

type Kind = "mentor" | "idea";
interface Match { id: string; user_id: string; target_id: string; target_type: string; score: number; breakdown: Record<string, number> | null; computed_at: string | null; config_version: number | null }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const cfgText = (c: MatchConfig) => `${MENTOR_CRITERIA.map((k) => `${CRITERIA_INFO[k].label} ${c.mentor[k]}`).join(", ")} · idea threshold ${c.idea.similarity_threshold}`;

function RankList({ title, ranking, type, onlyNote }: { title: string; ranking: Array<MentorRank | IdeaRank>; type: Kind; onlyNote?: string }) {
  return (
    <div className="space-y-2 min-w-0">
      <h4 className="text-sm font-semibold">{title}</h4>
      {onlyNote && <p className="text-xs text-muted-foreground">{onlyNote}</p>}
      {ranking.length === 0 ? <p className="text-sm text-muted-foreground">No eligible candidates.</p> : (
        <ol className="space-y-2">
          {ranking.map((r) => {
            const m = r as MentorRank & IdeaRank;
            const moved = type === "mentor" && m.active_rank != null && m.active_rank !== m.rank;
            return (
              <li key={r.id} className="rounded-lg border border-border/50 p-2.5 text-sm">
                <div className="flex items-center gap-2"><span className="tabular-nums text-muted-foreground w-6">#{m.rank}</span>
                  <span className="font-medium truncate">{(type === "mentor" ? m.name : m.title) ?? "Unnamed"}</span>
                  {moved && <Badge variant="outline" className="text-[10px]">was #{m.active_rank}</Badge>}
                  <span className="ml-auto font-semibold tabular-nums">{m.score}</span></div>
                {type === "mentor" ? (
                  <p className="text-xs text-muted-foreground mt-1">{MENTOR_CRITERIA.map((k) => `${CRITERIA_INFO[k].label} +${m.contribution[k].toFixed(1)}`).join(" · ")}</p>
                ) : (
                  <p className="text-xs text-muted-foreground mt-1">{m.overlap} matching interest{m.overlap === 1 ? "" : "s"} · {m.stored ? "would be stored" : "below the threshold, not stored"}</p>
                )}
                {m.missing.length > 0 && <ul className="text-xs text-warning mt-1 list-disc ml-4">{m.missing.map((x) => <li key={x}>{x}</li>)}</ul>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

export default function MatchEngineControl() {
  const cfg = useMatchConfig();
  const history = useMatchHistory(20);
  const publish = usePublishMatchConfig();
  const rollback = useRollbackMatchConfig();
  const qc = useQueryClient();
  const { toast } = useToast();
  const c = cfg.data;
  const [draft, setDraft] = useState<MatchConfig | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [restoring, setRestoring] = useState<MatchHistoryRow | null>(null);
  const [lastRun, setLastRun] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);

  // (re)load the draft whenever the saved version changes (first load, after publish, after someone else's change)
  useEffect(() => { if (c) setDraft(structuredClone(c.config)); }, [c?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const errors = draft ? validateDraft(draft) : {};
  const valid = Object.keys(errors).length === 0;
  const dirty = !!c && !!draft && !sameConfig(c.config, draft);
  const denied = cfg.error instanceof api.AdminApiError && cfg.error.notAdmin;

  // ---- simulation
  const [search, setSearch] = useState("");
  const [member, setMember] = useState<{ id: string; name: string | null } | null>(null);
  const [type, setType] = useState<Kind>("mentor");
  const [sim, setSim] = useState<MatchPreview | null>(null);
  const users = useAdminUsers({ search, role: "all", status: "all", limit: 5, offset: 0 });
  const simulate = useMutation({
    mutationFn: () => api.previewMatches(type, member!.id, dirty && valid ? draft! : undefined),
    onSuccess: setSim,
    onError: (e: Error) => toast({ title: "The simulation did not run", description: e.message, variant: "destructive" }),
  });

  // ---- recompute (saved settings only; continues batch by batch)
  const recompute = useMutation({
    mutationFn: async (k: Kind) => {
      let offset = 0; let processed = 0; let written = 0; let at = ""; let version: number | null = null;
      for (;;) {
        const r = await api.recomputeMatches(k, offset);
        processed += r.processed; written += r.matches_written; at = r.computed_at; version = r.config_version;
        if (r.next_offset === null || r.next_offset <= offset) break;
        offset = r.next_offset; setProgress(`${k}: ${processed} of ${r.total_members ?? "?"} members processed…`);
      }
      return { k, processed, written, at, version };
    },
    onSuccess: (r) => { setProgress(null); setLastRun(`Finished ${formatWhen(r.at)}: ${r.processed} people processed, ${r.written} ${r.k} matches written using settings version ${r.version ?? "?"}.`); void qc.invalidateQueries({ queryKey: ["admin", "match"] }); },
    onError: (e: Error) => { setProgress(null); toast({ title: "Recompute failed", description: e.message, variant: "destructive" }); },
  });

  const top = useQuery({
    queryKey: ["admin", "match", "top"],
    queryFn: async () => {
      const { data, error } = await db.from("match_scores").select("id,user_id,target_id,target_type,score,breakdown,computed_at,config_version").in("target_type", ["mentor", "idea"]).order("score", { ascending: false }).limit(10);
      if (error) throw new Error(error.message);
      return (data ?? []) as Match[];
    },
  });
  const names = usePersonNames((top.data ?? []).map((m) => m.user_id)).data;

  const shown = useMemo(() => (draft ? shares(draft) : null), [draft]);
  const conflict = [publish.error, rollback.error].find((e) => e instanceof api.AdminApiError && e.code === "40001");

  return (
    <div className="space-y-6">
      <PageHeader icon={Link2} section="Intelligence" title="Match Engine" description="Choose how members are matched to mentors and ideas. Published settings are the ones the production engine uses on its next run." />

      {cfg.error ? <ErrorBlock error={cfg.error} title={denied ? "You do not have access to the match settings" : "The match settings could not be loaded"} onRetry={denied ? undefined : () => void cfg.refetch()} />
        : cfg.isLoading || !c || !draft ? <LoadingBlock rows={3} /> : (
        <>
          <Card className="border-border/50"><CardContent className="p-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <Badge>Active: version {c.version}</Badge>
            <span className="text-muted-foreground">{c.updated_at ? `Published ${formatWhen(c.updated_at)}${c.updated_by?.name ? ` by ${c.updated_by.name}` : ""}` : "Original defaults, never changed"}</span>
            <span className="sm:ml-auto text-muted-foreground">{c.matches.stored === 0 ? "No matches are stored yet." : c.matches.outdated > 0 ? `${c.matches.outdated} of ${c.matches.stored} stored matches were made with older settings. Recompute to refresh them.` : `All ${c.matches.stored} stored matches use these settings.`}</span>
          </CardContent></Card>

          {conflict && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm flex flex-wrap items-center gap-3">
            <span>{(conflict as Error).message}</span><Button size="sm" variant="outline" onClick={() => { publish.reset(); rollback.reset(); void cfg.refetch(); void history.refetch(); }}>Reload the latest settings</Button></div>}

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="border-border/50">
              <CardHeader><CardTitle>Mentor matching</CardTitle><CardDescription>Each weight is a relative importance from 0 to 100. Weights are normalized automatically (divided by their total), so they do not need to add up to 100.</CardDescription></CardHeader>
              <CardContent className="space-y-5">
                {MENTOR_CRITERIA.map((k) => (
                  <div key={k} className="space-y-1.5">
                    <div className="flex justify-between gap-2 text-sm"><label htmlFor={`w-${k}`} className="font-medium">{CRITERIA_INFO[k].label}</label>
                      <span className="text-muted-foreground tabular-nums">{draft.mentor[k]}{shown && valid ? ` · ${shown[k]}% of the score` : ""}</span></div>
                    <Slider id={`w-${k}`} aria-label={`${CRITERIA_INFO[k].label} weight`} value={[draft.mentor[k]]} max={100} step={5}
                      onValueChange={([v]) => setDraft({ ...draft, mentor: { ...draft.mentor, [k]: v } })} />
                    <p className="text-xs text-muted-foreground">{CRITERIA_INFO[k].help}</p>
                    {errors[k] && <p className="text-xs text-destructive" role="alert">{errors[k]}</p>}
                  </div>))}
                {errors.total && <p className="text-xs text-destructive" role="alert">{errors.total}</p>}
                <p className="text-xs text-muted-foreground">Only mentors who are approved, not suspended and not marked unavailable are ever recommended.</p>
              </CardContent>
            </Card>
            <Card className="border-border/50">
              <CardHeader><CardTitle>Idea matching</CardTitle><CardDescription>An idea is stored as a match for a member only when its score reaches this threshold. Only published ideas that are visible to everyone are considered.</CardDescription></CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between text-sm"><label htmlFor="thr" className="font-medium">Similarity threshold</label><span className="tabular-nums text-muted-foreground">{draft.idea.similarity_threshold}</span></div>
                <Slider id="thr" aria-label="Similarity threshold" value={[draft.idea.similarity_threshold]} max={100} step={5} onValueChange={([v]) => setDraft({ ...draft, idea: { similarity_threshold: v } })} />
                {errors.threshold && <p className="text-xs text-destructive" role="alert">{errors.threshold}</p>}
                <p className="text-xs text-muted-foreground">Each matching interest adds 25 points on top of a base of 30. A threshold of 75 means two matching interests.</p>
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => setReviewing(true)} disabled={!dirty || !valid || publish.isPending}><Rocket className="h-4 w-4 mr-2" />Review and publish</Button>
            <Button variant="ghost" disabled={!dirty} onClick={() => setDraft(structuredClone(c.config))}>Discard changes</Button>
            <Button variant="ghost" disabled={sameConfig(draft, c.defaults)} onClick={() => setDraft(structuredClone(c.defaults))}>Load original defaults</Button>
            {dirty && <span className="text-sm text-warning">Not published yet. The engine still uses version {c.version}.</span>}
          </div>

          <Card className="border-border/50">
            <CardHeader><CardTitle className="flex items-center gap-2"><FlaskConical className="h-4 w-4 text-primary" aria-hidden />Preview and compare</CardTitle>
              <CardDescription>A simulation for one real member. It ranks the real eligible candidates with the active settings{dirty ? " and with your unpublished draft" : ""}. Nothing is saved and nobody is notified.</CardDescription></CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2 items-center">
                <Input aria-label="Find a member" className="max-w-xs h-9" placeholder="Find a member by name" value={search} onChange={(e) => setSearch(e.target.value)} />
                <select aria-label="Match type" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={type} onChange={(e) => { setType(e.target.value as Kind); setSim(null); }}>
                  <option value="mentor">Mentors</option><option value="idea">Ideas</option></select>
                <Button disabled={!member || simulate.isPending || (dirty && !valid)} onClick={() => simulate.mutate()}>{simulate.isPending ? "Running…" : "Run simulation"}</Button>
              </div>
              {search.trim() && (users.data?.rows.length ?? 0) > 0 && <ul className="flex flex-wrap gap-2">{users.data!.rows.map((u) => (
                <li key={u.id}><Button size="sm" variant={member?.id === u.id ? "default" : "outline"} onClick={() => { setMember({ id: u.id, name: u.full_name }); setSim(null); }}>{u.full_name ?? u.username ?? u.id.slice(0, 8)}</Button></li>))}</ul>}
              {member && <p className="text-sm">Member: <strong>{member.name ?? member.id.slice(0, 8)}</strong></p>}
              {simulate.isError && <ErrorBlock error={simulate.error} title="The simulation did not run" />}
              {sim && (
                <div className="space-y-3" data-testid="simulation">
                  <div className="rounded-lg border border-warning/40 bg-warning/5 p-2.5 text-xs">Simulation only: nothing here was saved, written to the match table or sent to anyone. Settings version {sim.config_version ?? "?"}.</div>
                  <p className="text-sm text-muted-foreground">
                    {sim.subject.skills.length ? `${sim.subject.skills.length} skills` : "No skills listed"} · {sim.subject.interests.length ? `${sim.subject.interests.length} interests` : "No interests listed"} · {sim.eligible} eligible {type === "mentor" ? "mentors" : "ideas"}
                    {Object.keys(sim.excluded).length > 0 && ` · left out: ${Object.entries(sim.excluded).map(([k, n]) => `${n} ${EXCLUDED_LABELS[k] ?? k}`).join(", ")}`}
                    {sim.truncated && " · only the first 200 candidates were considered"}
                  </p>
                  <div className={`grid gap-4 ${sim.proposed ? "md:grid-cols-2" : ""}`}>
                    <RankList title="Active settings" ranking={sim.active.ranking} type={type} onlyNote={sim.active.would_store !== undefined ? `${sim.active.would_store} would be stored` : undefined} />
                    {sim.proposed && <RankList title="Your draft" ranking={sim.proposed.ranking} type={type} onlyNote={sim.proposed.would_store !== undefined ? `${sim.proposed.would_store} would be stored` : undefined} />}
                  </div>
                </div>)}
            </CardContent>
          </Card>

          <Card className="border-border/50">
            <CardHeader><CardTitle>Recompute</CardTitle><CardDescription>Recalculates stored matches for every member using the published settings (version {c.version}). It works through members in batches and is recorded in the activity log.</CardDescription></CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">{(["mentor", "idea"] as Kind[]).map((k) => (
                <Button key={k} variant="outline" disabled={recompute.isPending} onClick={() => recompute.mutate(k)}>
                  <RefreshCw className={`h-4 w-4 mr-2 ${recompute.isPending && recompute.variables === k ? "animate-spin" : ""}`} />Recompute {k} matches</Button>))}</div>
              {progress && <p className="text-sm" role="status">{progress}</p>}
              {lastRun && <p className="text-sm" role="status">{lastRun}</p>}
              <p className="text-xs text-muted-foreground">{c.matches.newest_at ? `Newest stored match: ${formatWhen(c.matches.newest_at)}` : "No matches are stored yet."}</p>
            </CardContent>
          </Card>

          <Card className="border-border/50">
            <CardHeader><CardTitle className="flex items-center gap-2"><History className="h-4 w-4 text-primary" aria-hidden />Settings history</CardTitle><CardDescription>Every published change, newest first. Restoring an older version publishes it as a new version, so nothing is lost.</CardDescription></CardHeader>
            <CardContent>
              {history.error ? <ErrorBlock error={history.error} onRetry={() => void history.refetch()} /> : history.isLoading ? <LoadingBlock rows={2} />
                : (history.data?.rows.length ?? 0) === 0 ? <EmptyBlock icon={History} title="No history yet" />
                : <ul className="divide-y divide-border">{history.data!.rows.map((h) => (
                    <li key={h.version} className="py-3 flex flex-wrap items-start gap-3 text-sm">
                      <Badge variant={h.version === c.version ? "default" : "outline"}>v{h.version}</Badge>
                      <div className="min-w-0 flex-1">
                        <p className="break-words">{cfgText(h.config)}</p>
                        <p className="text-xs text-muted-foreground">{h.kind === "baseline" ? "Original defaults" : h.kind === "rollback" ? `Restored from v${h.from_version ?? "?"}` : h.kind === "change" ? "Changed from AI Control" : "Published"} · {formatWhen(h.created_at)}{h.changed_by?.name ? ` · ${h.changed_by.name}` : ""}{h.reason ? ` · “${h.reason}”` : ""}</p>
                      </div>
                      {h.version !== c.version && <Button size="sm" variant="outline" onClick={() => setRestoring(h)}><RotateCcw className="h-3.5 w-3.5 mr-1.5" />Restore</Button>}
                    </li>))}</ul>}
            </CardContent>
          </Card>

          <ConfirmDialog open={reviewing} onOpenChange={setReviewing} title="Review before publishing" confirmLabel="Publish settings" requireReason reasonHint="Why are you changing the matching? (at least 5 characters, saved in the activity log)"
            busy={publish.isPending} onConfirm={(reason) => publish.mutate({ config: draft, expectedVersion: c.version, reason }, { onSuccess: () => setReviewing(false), onError: () => setReviewing(false) })}
            description={<span>This changes recommendations for every member from the next recompute. Currently version {c.version}.</span>}>
            <ul className="text-sm space-y-1" data-testid="publish-diff">{diffConfig(c.config, draft).map((d) => <li key={d.label}>{d.label}: <span className="line-through text-muted-foreground">{d.from}</span> → <strong>{d.to}</strong></li>)}</ul>
          </ConfirmDialog>
          <ConfirmDialog open={!!restoring} onOpenChange={(o) => { if (!o) setRestoring(null); }} title={`Restore version ${restoring?.version ?? ""}`} confirmLabel="Restore" requireReason reasonHint="Why are you restoring it? (at least 5 characters)"
            busy={rollback.isPending} onConfirm={(reason) => restoring && rollback.mutate({ toVersion: restoring.version, expectedVersion: c.version, reason }, { onSuccess: () => setRestoring(null), onError: () => setRestoring(null) })}
            description={restoring ? <span>{cfgText(restoring.config)}</span> : undefined} />
        </>)}

      <Card className="border-border/50">
        <CardHeader><CardTitle>Top stored matches</CardTitle><CardDescription>The highest scores stored right now, with the parts that make up each score</CardDescription></CardHeader>
        <CardContent>
          {top.error ? <ErrorBlock error={top.error} onRetry={() => void top.refetch()} /> : top.isLoading ? <LoadingBlock rows={3} />
            : (top.data?.length ?? 0) === 0 ? <EmptyBlock icon={Link2} title="No matches yet" hint="Run a recompute above." />
            : <ul className="divide-y divide-border">{top.data!.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <Badge variant="outline" className="capitalize">{m.target_type}</Badge>
                  <span className="text-sm">{names?.get(m.user_id) ?? m.user_id.slice(0, 8)} <span className="text-muted-foreground">→ {m.target_id.slice(0, 8)}</span></span>
                  {m.breakdown && <span className="text-xs text-muted-foreground">{Object.entries(m.breakdown).map(([k, v]) => `${k} ${v}`).join(" · ")}</span>}
                  <span className="text-xs text-muted-foreground">{m.config_version ? `v${m.config_version}` : "older settings"}</span>
                  <span className="ml-auto font-semibold tabular-nums">{m.score}</span>
                </li>))}</ul>}
        </CardContent>
      </Card>
    </div>
  );
}
