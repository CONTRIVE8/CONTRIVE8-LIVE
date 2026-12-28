import { Fragment, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Radar, Play, RefreshCw, CheckCircle2, XCircle, Clock, Loader2, ChevronDown, ChevronRight } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNow, format } from "date-fns";
import { useHackRadarAdminOverview } from "@/hooks/useHackRadar";
import { nextCronRun } from "@/lib/hackradarRules";

type Source = {
  slug: string;
  display_name: string;
  type: string;
  base_url: string | null;
  is_active: boolean;
  last_status: string | null;
  last_run_at: string | null;
};

type Run = {
  id: string;
  source_slug: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  inserted_count: number | null;
  updated_count: number | null;
  skipped_count: number | null;
  error: string | null;
  records_seen: number | null;
  duration_ms: number | null;
  error_details: Array<{ external_id?: string; title?: string; error: string }> | null;
};

export default function HackRadarIngestion() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [running, setRunning] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [lastResults, setLastResults] = useState<{ slug: string; ok: boolean; inserted?: number; updated?: number; seen?: number; skipped?: number; ai_classified?: number; ai_failed?: number; stale_marked?: number; duration_ms?: number; error?: string }[] | null>(null);
  const overview = useHackRadarAdminOverview();
  const ov = overview.data as {
    schedule: { name: string; active: boolean; schedule: string }[];
    sources: { slug: string; last_success_at: string; last_failure_at: string; last_run_at: string; inserted_count: number; updated_count: number; error_count: number }[];
    jobs: { job: string; ok: boolean; ran_at: string; detail?: { error?: string } }[];
    health: Record<string, number>;
    trending: { id: string; title: string; score_breakdown: unknown; popularity_score: number; popularity_updated_at: string | null }[];
  };
  const ingestJob = (ov?.schedule || []).find((j) => j.name === "hackradar-ingest");
  const nextRun = ingestJob?.active ? nextCronRun(ingestJob.schedule) : null;
  const srcStat = (slug: string) => (ov?.sources || []).find((x) => x.slug === slug);

  const sources = useQuery({
    queryKey: ["hackradar-sources"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hackathon_sources")
        .select("slug, display_name, type, base_url, is_active, last_status, last_run_at")
        .order("slug");
      if (error) throw error;
      return data as Source[];
    },
  });

  const runs = useQuery({
    queryKey: ["hackradar-runs"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hackathon_ingestion_runs")
        .select("*")
        .order("started_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data.map(row => ({
        ...row,
        error_details: Array.isArray(row.error_details)
          ? row.error_details.filter((entry): entry is NonNullable<Run["error_details"]>[number] =>
              !!entry && typeof entry === "object" && !Array.isArray(entry) && typeof entry.error === "string")
          : null,
      }));
    },
  });

  useEffect(() => {
    const channel = supabase
      .channel("hackradar-ingestion-runs")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "hackathon_ingestion_runs" },
        () => qc.invalidateQueries({ queryKey: ["hackradar-runs"] }),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [qc]);

  const toggleActive = useMutation({
    mutationFn: async ({ slug, active }: { slug: string; active: boolean }) => {
      const { error } = await supabase
        .from("hackathon_sources")
        .update({ is_active: active })
        .eq("slug", slug);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hackradar-sources"] }),
    onError: (e) => toast({ variant: "destructive", title: "Update failed", description: e.message }),
  });

  const runIngestion = async (slugs?: string[]) => {
    setRunning(slugs ? slugs.join(",") : "all");
    try {
      const { data, error } = await supabase.functions.invoke("hackradar-ingest", {
        body: slugs ? { sources: slugs } : {},
      });
      if (error) {
        const status = error?.context?.status;
        throw new Error(status === 401 || status === 403 ? "Your session isn't allowed to run ingestion (admin sign-in required)." : error.message);
      }
      const results = data?.results || [];
      setLastResults(results);
      const failed = results.filter((r) => r.ok === false).length;
      const totalInserted = results.reduce((n: number, r) => n + (r.inserted || 0), 0);
      const totalUpdated = results.reduce((n: number, r) => n + (r.updated || 0), 0);
      toast({
        title: failed ? "Ingestion finished with errors" : "Ingestion complete",
        variant: failed ? "destructive" : undefined,
        description: `${totalInserted} new, ${totalUpdated} updated across ${results.length} source${results.length === 1 ? "" : "s"}${failed ? `; ${failed} failed (see below)` : ""}.`,
      });
      qc.invalidateQueries({ queryKey: ["hackradar-sources"] });
      qc.invalidateQueries({ queryKey: ["hackradar-runs"] });
      qc.invalidateQueries({ queryKey: ["hackradar"] });
      qc.invalidateQueries({ queryKey: ["hackradar-admin-overview"] });
    } catch (e) {
      toast({ variant: "destructive", title: "Ingestion failed", description: e.message });
    } finally {
      setRunning(null);
    }
  };

  const statusBadge = (status: string | null) => {
    if (status === "success") return <Badge className="bg-success/15 text-success border-success/30"><CheckCircle2 className="h-3 w-3 mr-1" />Success</Badge>;
    if (status === "error") return <Badge variant="destructive"><XCircle className="h-3 w-3 mr-1" />Error</Badge>;
    if (status === "running") return <Badge className="bg-primary/15 text-primary border-primary/30"><Loader2 className="h-3 w-3 mr-1 animate-spin" />Running</Badge>;
    return <Badge variant="outline"><Clock className="h-3 w-3 mr-1" />Idle</Badge>;
  };

  return (
    <div className="space-y-8">
      <Card className="bg-card border-border/50 overflow-hidden relative">
        <CardContent className="p-8 relative flex items-center gap-4">
          <div className="p-4 rounded-lg bg-primary shadow-lg">
            <Radar className="h-8 w-8 text-primary-foreground" />
          </div>
          <div className="flex-1">
            <h1 className="text-3xl font-bold text-foreground">HackRadar Ingestion</h1>
            <p className="text-muted-foreground mt-1">Manage sources, trigger syncs, and review pipeline health.</p>
          </div>
          <Button
            onClick={() => runIngestion()}
            disabled={!!running}
            size="lg"
            className="shrink-0"
          >
            {running === "all" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Play className="h-4 w-4 mr-2" />}
            Run all active sources
          </Button>
        </CardContent>
      </Card>


      <div className="grid gap-4 md:grid-cols-3">
        <Card className="border-border/50">
          <CardHeader className="pb-2"><CardTitle className="text-base">Schedule</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {overview.isError ? (
              <p className="text-destructive">Couldn't load health (admin only).</p>
            ) : !ingestJob ? (
              <p className="text-muted-foreground">No scheduled ingest found. Run the HackRadar migration and set the Vault secrets (docs/HACKRADAR.md).</p>
            ) : (
              <>
                <p>Every 6 hours <Badge variant="outline" className="ml-1">{ingestJob.active ? "active" : "paused"}</Badge></p>
                <p className="text-muted-foreground">Next run: {nextRun ? `${format(nextRun, "PPp")} (${formatDistanceToNow(nextRun, { addSuffix: true })})` : "—"}</p>
                {(() => {
                  const last = (ov?.jobs || []).find((j) => j.job === "ingest-schedule");
                  return last ? <p className={last.ok ? "text-muted-foreground" : "text-destructive"}>Last trigger: {last.ok ? "sent" : `failed – ${last.detail?.error ?? "error"}`} {formatDistanceToNow(new Date(last.ran_at), { addSuffix: true })}</p> : null;
                })()}
              </>
            )}
          </CardContent>
        </Card>
        <Card className="border-border/50">
          <CardHeader className="pb-2"><CardTitle className="text-base">Hackathon health</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
            {ov?.health ? ([["Active", "active"], ["Upcoming", "upcoming"], ["Live", "live"], ["Recently ended", "recently_completed"], ["Stale", "stale"], ["Archived", "archived"], ["Unverified", "unverified"]] as const).map(([l, k]) => (
              <Fragment key={k}><span className="text-muted-foreground">{l}</span><span className="font-medium text-right">{ov.health[k] ?? 0}</span></Fragment>
            )) : <span className="text-muted-foreground col-span-2">—</span>}
          </CardContent>
        </Card>
        <Card className="border-border/50">
          <CardHeader className="pb-2"><CardTitle className="text-base">Trending health</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {(ov?.trending || []).slice(0, 5).map((t) => (
              <div key={t.id} className="flex justify-between gap-2" title={JSON.stringify(t.score_breakdown ?? {})}>
                <span className="truncate">{t.title}</span><span className="font-mono text-xs text-muted-foreground">{Number(t.popularity_score ?? 0).toFixed(1)}</span>
              </div>
            ))}
            {ov && !(ov.trending || []).length && <p className="text-muted-foreground">No scored hackathons yet.</p>}
            {ov?.trending?.[0]?.popularity_updated_at && <p className="pt-1 text-xs text-muted-foreground">Scores updated {formatDistanceToNow(new Date(ov.trending[0].popularity_updated_at), { addSuffix: true })}</p>}
          </CardContent>
        </Card>
      </div>

      {lastResults && (
        <Card className="border-border/50">
          <CardHeader><CardTitle>Last manual run</CardTitle><CardDescription>Per-source result of the run you just triggered.</CardDescription></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {lastResults.map((r) => (
              <div key={r.slug} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium w-24">{r.slug}</span>
                {r.ok === false ? <Badge variant="destructive">failed</Badge> : <Badge className="bg-success/15 text-success border-success/30">ok</Badge>}
                {r.ok === false ? <span className="text-destructive">{r.error}</span> : (
                  <span className="text-muted-foreground">{r.seen} seen · {r.inserted} new · {r.updated} updated · {r.skipped} skipped · AI {r.ai_classified ?? 0}{r.ai_failed ? ` (${r.ai_failed} fell back)` : ""} · stale {r.stale_marked ?? 0}</span>
                )}
                {r.duration_ms != null && <span className="text-xs text-muted-foreground">{(r.duration_ms / 1000).toFixed(1)}s</span>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card className="border-border/50">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Sources</CardTitle>
            <CardDescription>Toggle sources on/off and trigger individual runs.</CardDescription>
          </div>
          <Button variant="ghost" size="sm" onClick={() => sources.refetch()}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Source</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Active</TableHead>
                <TableHead>Last status</TableHead>
                <TableHead>Last run</TableHead>
                <TableHead>Last success / failure</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(sources.data || []).map((s) => (
                <TableRow key={s.slug}>
                  <TableCell>
                    <div className="font-medium">{s.display_name}</div>
                    <div className="text-xs text-muted-foreground">{s.slug}</div>
                  </TableCell>
                  <TableCell><Badge variant="outline">{s.type}</Badge></TableCell>
                  <TableCell>
                    <Switch
                      checked={s.is_active}
                      onCheckedChange={(v) => toggleActive.mutate({ slug: s.slug, active: v })}
                    />
                  </TableCell>
                  <TableCell>{statusBadge(s.last_status)}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {s.last_run_at ? `${formatDistanceToNow(new Date(s.last_run_at))} ago` : "Never"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {(() => { const x = srcStat(s.slug); return x ? (<>
                      <div>OK: {x.last_success_at ? `${formatDistanceToNow(new Date(x.last_success_at))} ago` : "never"}</div>
                      <div>Fail: {x.last_failure_at ? `${formatDistanceToNow(new Date(x.last_failure_at))} ago` : "never"}</div>
                      {x.last_run_at && <div>{x.inserted_count ?? 0} new · {x.updated_count ?? 0} upd · {x.error_count ?? 0} err</div>}
                    </>) : "—"; })()}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!!running || !s.is_active}
                      onClick={() => runIngestion([s.slug])}
                    >
                      {running === s.slug ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                      <span className="ml-1.5">Run now</span>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card className="border-border/50">
        <CardHeader>
          <CardTitle>Recent runs</CardTitle>
          <CardDescription>Live feed: updates as ingestion runs complete.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8" />
                <TableHead>Source</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Started</TableHead>
                <TableHead>Seen</TableHead>
                <TableHead>Inserted</TableHead>
                <TableHead>Updated</TableHead>
                <TableHead>Skipped</TableHead>
                <TableHead>Duration</TableHead>
                <TableHead>Error</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(runs.data || []).map((r, i) => {
                const isOpen = expanded === r.id;
                const details = Array.isArray(r.error_details) ? r.error_details : [];
                const hasDetails = details.length > 0 || !!r.error;
                return (
                  <Fragment key={r.id}>
                    <motion.tr
                      key={r.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ delay: Math.min(i * 0.02, 0.4) }}
                      className="border-b hover:bg-secondary/30 cursor-pointer"
                      onClick={() => hasDetails && setExpanded(isOpen ? null : r.id)}
                    >
                      <TableCell>
                        {hasDetails ? (isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />) : null}
                      </TableCell>
                      <TableCell className="font-medium">{r.source_slug}</TableCell>
                      <TableCell>{statusBadge(r.status)}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {formatDistanceToNow(new Date(r.started_at))} ago
                      </TableCell>
                      <TableCell>{r.records_seen ?? 0}</TableCell>
                      <TableCell>{r.inserted_count ?? 0}</TableCell>
                      <TableCell>{r.updated_count ?? 0}</TableCell>
                      <TableCell>{r.skipped_count ?? 0}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {r.duration_ms != null ? `${(r.duration_ms / 1000).toFixed(1)}s` : "—"}
                      </TableCell>
                      <TableCell className="text-xs text-destructive max-w-xs truncate" title={r.error || ""}>
                        {r.error || ""}
                      </TableCell>
                    </motion.tr>
                    {isOpen && hasDetails && (
                      <tr key={r.id + "-details"} className="bg-secondary/20">
                        <TableCell colSpan={10}>
                          <div className="p-3 space-y-1 max-h-64 overflow-auto">
                            {details.length ? details.slice(0, 50).map((d, idx) => (
                              <div key={idx} className="text-xs font-mono flex gap-2">
                                <span className="text-muted-foreground shrink-0">{d.external_id?.slice(0, 40) || "—"}</span>
                                <span className="text-foreground truncate">{d.title || ""}</span>
                                <span className="text-destructive truncate">{d.error}</span>
                              </div>
                            )) : (
                              <div className="text-xs text-destructive">{r.error}</div>
                            )}
                            {details.length > 50 && (
                              <div className="text-xs text-muted-foreground">…{details.length - 50} more</div>
                            )}
                          </div>
                        </TableCell>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {!runs.isLoading && !(runs.data || []).length && (
                <TableRow>
                  <TableCell colSpan={10} className="text-center text-muted-foreground py-8">
                    No runs yet. Trigger one above.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}