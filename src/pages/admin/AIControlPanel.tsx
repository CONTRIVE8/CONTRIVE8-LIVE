import { providerControlsEnabled } from "@/lib/phase1Availability";
import { useEffect, useMemo, useState } from "react";
import { Brain, Zap, Database, Clock, Save, Info } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog, ErrorBlock, LoadingBlock, PageHeader, StatTile, formatWhen } from "@/components/admin/AdminUI";
import { WeightSliders } from "@/components/admin/WeightSliders";
import PitchBenchmarks from "@/components/admin/PitchBenchmarks";
import AIProviderControl from "@/components/admin/AIProviderControl";
import AICapabilityRegistry from "@/components/admin/AICapabilityRegistry";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAdminAiSettings, useAdminAiUsage, useUpdateAiSettings } from "@/hooks/useAdmin";
import { checkWeights } from "@/lib/adminUtils";

const MODULES: { key: string; label: string; what: string }[] = [
  { key: "validation", label: "Idea validation", what: "Scoring ideas in the idea workspace" },
  { key: "strategy", label: "Strategy builder", what: "Generating business strategies" },
  { key: "chat", label: "AI chat & AI mentor", what: "The assistant chats" },
  { key: "match", label: "Matching", what: "Mentor and idea matching" },
  { key: "ideas_hub", label: "Ideas Hub generator", what: "The \"Generate ideas\" and budget-estimate tools in the Ideas Hub. When off, members see a short \"temporarily unavailable\" message." },
];
/** The server wants the four core switches together; the Ideas Hub switch is optional. Anything not saved yet counts as on. */
const withAllModules = (m: Record<string, boolean>): Record<string, boolean> => Object.fromEntries(MODULES.map((x) => [x.key, m[x.key] !== false]));
const same = (a: Record<string, unknown>, b: Record<string, unknown>) => JSON.stringify(Object.keys(a).sort().map((k) => [k, a[k]])) === JSON.stringify(Object.keys(b).sort().map((k) => [k, b[k]]));

export default function AIControlPanel() {
  const settings = useAdminAiSettings();
  const usage = useAdminAiUsage(24);
  const save = useUpdateAiSettings();
  const s = settings.data;
  const [weights, setWeights] = useState<Record<string, number>>({});
  const [modules, setModules] = useState<Record<string, boolean>>({});
  const [confirm, setConfirm] = useState<"weights" | "modules" | null>(null);

  useEffect(() => { if (s) { setWeights(s.validation_weights); setModules(s.modules_enabled); } }, [s]);

  const weightsDirty = useMemo(() => !!s && !same(weights, s.validation_weights), [weights, s]);
  const modulesDirty = useMemo(() => !!s && !same(withAllModules(modules), withAllModules(s.modules_enabled)), [modules, s]);
  const weightCheck = checkWeights(weights);
  const u = usage.data;

  return (
    <div className="space-y-6">
      <PageHeader icon={Brain} section="Intelligence" title="AI Control" description="Choose how idea scores are weighted and switch AI features on or off. Saved changes apply to the next request." />

      <Tabs defaultValue="settings" className="space-y-6">
        <TabsList><TabsTrigger value="settings">Settings &amp; benchmarks</TabsTrigger><TabsTrigger value="registry">Feature registry</TabsTrigger>{providerControlsEnabled && <TabsTrigger value="providers">Providers &amp; models</TabsTrigger>}</TabsList>
        {providerControlsEnabled && <TabsContent value="providers" className="mt-0"><AIProviderControl /></TabsContent>}
        <TabsContent value="registry" className="mt-0"><AICapabilityRegistry /></TabsContent>
        <TabsContent value="settings" className="mt-0 space-y-6">
      <section aria-label="Usage in the last 24 hours">
        {usage.error ? <ErrorBlock error={usage.error} onRetry={() => void usage.refetch()} title="Usage numbers could not be loaded" /> : (
          <>
            <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
              <StatTile icon={Zap} label="Requests (24h)" value={u?.requests ?? 0} loading={usage.isLoading} />
              <StatTile icon={Database} label="Cache hit rate" value={u?.cache_hit_rate == null ? "No data" : `${u.cache_hit_rate}%`} loading={usage.isLoading} />
              <StatTile icon={Brain} label="Tokens used" value={(u?.tokens ?? 0).toLocaleString()} loading={usage.isLoading} />
              <StatTile icon={Clock} label="Average latency" value={u?.avg_latency_ms == null ? "No data" : `${u.avg_latency_ms} ms`} loading={usage.isLoading} />
            </div>
            <p className="text-xs text-muted-foreground mt-2">{u ? (u.requests === 0 ? "No AI requests were logged in the last 24 hours." : `Last AI request ${u.last_event_at ? formatDistanceToNow(new Date(u.last_event_at), { addSuffix: true }) : "—"}. `) : ""}These come from the AI usage log, which every AI function writes to.</p>
          </>
        )}
      </section>

      {settings.error ? <ErrorBlock error={settings.error} onRetry={() => void settings.refetch()} /> : settings.isLoading || !s ? <LoadingBlock rows={3} label="Loading AI settings" /> : (
        <>
          <p className="text-sm text-muted-foreground">{s.updated_at ? <>Last saved {formatWhen(s.updated_at)}{s.updated_by?.name ? ` by ${s.updated_by.name}` : ""}.</> : "These are the default settings; nothing has been changed yet."}</p>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="border-border/50">
              <CardHeader><CardTitle>Validation weights</CardTitle><CardDescription>How much each part counts towards an idea's score. The idea validator reads these when it scores.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <WeightSliders weights={weights} onChange={setWeights} disabled={save.isPending} />
                <div className="flex gap-2">
                  <Button className="flex-1" disabled={!weightsDirty || !weightCheck.ok || save.isPending} onClick={() => setConfirm("weights")}><Save className="h-4 w-4 mr-2" />Save weights</Button>
                  <Button variant="ghost" disabled={!weightsDirty || save.isPending} onClick={() => setWeights(s.validation_weights)}>Reset</Button>
                </div>
              </CardContent>
            </Card>

            <Card className="border-border/50">
              <CardHeader><CardTitle>AI modules</CardTitle><CardDescription>A module that is off refuses requests on the server, so it cannot be bypassed from the app.</CardDescription></CardHeader>
              <CardContent className="space-y-3">
                {MODULES.map((m) => (
                  <div key={m.key} className="flex items-center justify-between gap-3 p-3 rounded-lg bg-secondary/30">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">{m.label}</p>
                      <p className="text-xs text-muted-foreground">{m.what}</p>
                      {u?.by_module.find((x) => x.module === m.key) && <p className="text-xs text-muted-foreground">{u.by_module.find((x) => x.module === m.key)!.requests} requests in 24h</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={modules[m.key] === false ? "secondary" : "default"}>{modules[m.key] === false ? "Off" : "On"}</Badge>
                      <Switch aria-label={m.label} checked={modules[m.key] !== false} disabled={save.isPending} onCheckedChange={(v) => setModules({ ...modules, [m.key]: v })} />
                    </div>
                  </div>
                ))}
                <div className="flex gap-2 pt-1">
                  <Button className="flex-1" variant="outline" disabled={!modulesDirty || save.isPending} onClick={() => setConfirm("modules")}><Save className="h-4 w-4 mr-2" />Save modules</Button>
                  <Button variant="ghost" disabled={!modulesDirty || save.isPending} onClick={() => setModules(s.modules_enabled)}>Reset</Button>
                </div>
                <p className="text-xs text-muted-foreground flex gap-1.5"><Info className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden />Some older AI tools (pitch deck and similar) are not covered by these switches. The Ideas Hub switch is enforced by the database as well, so an in-flight or direct request is refused too.</p>
              </CardContent>
            </Card>
          </div>
        </>
      )}

      {/* Pitch Studio's own benchmark system: independent of the Idea Validation weights above */}
      <PitchBenchmarks />
        </TabsContent>
      </Tabs>

      {confirm && (
        <ConfirmDialog open onOpenChange={(o) => !o && setConfirm(null)} busy={save.isPending}
          title={confirm === "weights" ? "Save validation weights?" : "Save AI module switches?"} confirmLabel="Save" reasonHint="Why? (optional, saved in the activity log)"
          destructive={confirm === "modules" && Object.values(modules).some((v) => v === false)}
          description={confirm === "weights" ? "New idea scores use these weights straight away. Scores already shown are not recalculated." : "A module that is off stops working for everyone right away."}
          onConfirm={(reason) => save.mutate(confirm === "weights" ? { validation_weights: weights, reason } : { modules: withAllModules(modules), reason }, { onSuccess: () => setConfirm(null), onError: () => setConfirm(null) })} />
      )}
    </div>
  );
}
