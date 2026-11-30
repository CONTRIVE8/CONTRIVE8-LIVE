// Admin → AI Control → "Pitch Studio Benchmarks": the ONE place Pitch Studio's criteria, weights, performance bands and scoring rules are managed.
// Independent of the Idea Validation weights above it. TWO LAYERS: the CIOS core engine (read-only, defined by CIOS Final) and the administrator-approved Pitch Studio configurations managed here. Five contexts, each with its own versions: Draft → Validated → Active → Archived.
// The server decides everything that matters (validation, dependency gating, one active version per context); this screen only helps the admin get there.
import { useMemo, useState } from "react";
import { CheckCircle2, CircleDashed, Eye, Layers, Lock, Pencil, Plus, ShieldCheck } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog, ErrorBlock, LoadingBlock, formatWhen } from "@/components/admin/AdminUI";
import { BenchmarkEditor } from "@/components/admin/pitch/BenchmarkEditor";
import { CiosCorePanel } from "@/components/admin/pitch/CiosCorePanel";
import { useAdminBenchmarkActions, useAdminBenchmarks } from "@/hooks/usePitchStudio";
import { blockingDependencies, categoryLabel, configFromRow, enabledCriteria, pct, PITCH_CONTEXTS, SOURCE_LABELS, sourceOf, stageLabel, totalWeight, validateBenchmark, type ConfigRow, type DependencyRow } from "@/lib/pitchStudio";
import { configToForm, emptyForm, formToConfig, type ConfigForm } from "@/lib/pitchStudio/benchmarkForm";

const STATUS_STYLE: Record<ConfigRow["status"], string> = { draft: "", validated: "border-primary/60", active: "", archived: "text-muted-foreground" };

function Preview({ row, onClose }: { row: ConfigRow; onClose: () => void }) {
  const cfg = configFromRow(row);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader><DialogTitle>Preview: {PITCH_CONTEXTS.find((c) => c.id === row.context)?.label} {row.version}</DialogTitle>
          <DialogDescription>What a student sees before evaluating, read from this configuration. Scale {row.scale_min}–{row.scale_max}.</DialogDescription></DialogHeader>
        <div className="space-y-3" data-testid="benchmark-preview">
          {enabledCriteria(cfg).map((c) => (
            <div key={c.id} className="rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{c.name}</span><Badge variant="outline">{pct(c.weight)}</Badge><Badge variant="secondary">{categoryLabel(c.category)}</Badge><Badge variant={sourceOf(c) === "cios" ? "default" : "outline"} data-testid={`preview-source-${c.id}`}>{SOURCE_LABELS[sourceOf(c)].label}</Badge>{c.dimension && <Badge variant="outline" className="capitalize">CIOS {c.dimension}</Badge>}</div>
              <p className="mt-1 text-muted-foreground">{c.description}</p>
              {Object.entries(c.benchmarks).map(([k, bands]) => (bands ?? []).length > 0 && (
                <div key={k} className="mt-2"><p className="text-xs font-medium">{k === "all" ? "All stages" : stageLabel(k)}</p>
                  <ul className="mt-1 grid gap-1 sm:grid-cols-2">{(bands ?? []).map((b) => <li key={b.label} className="rounded border px-2 py-1 text-xs"><b>{b.label}</b> · {b.min}–{b.max}{c.type === "quantitative" && b.score != null ? ` → score ${b.score}` : ""}{b.description ? ` · ${b.description}` : ""}</li>)}</ul></div>))}
            </div>))}
        </div>
        <DialogFooter><Button onClick={onClose}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function PitchBenchmarks() {
  const { toast } = useToast();
  const q = useAdminBenchmarks(); const act = useAdminBenchmarkActions();
  const [edit, setEdit] = useState<{ form: ConfigForm; saved: ConfigForm | null; readOnly: boolean } | null>(null);
  const [preview, setPreview] = useState<ConfigRow | null>(null);
  const [result, setResult] = useState<{ row: ConfigRow; ok: boolean; errors: string[] } | null>(null);
  const [activate, setActivate] = useState<ConfigRow | null>(null); const [archive, setArchive] = useState<ConfigRow | null>(null); const [remove, setRemove] = useState<ConfigRow | null>(null);
  const [dep, setDep] = useState<{ d: DependencyRow; resolve: boolean } | null>(null);
  const fail = (e: unknown) => toast({ title: "That didn't work", description: (e as Error).message, variant: "destructive" });
  const ok = (m: string) => toast({ title: m });
  const deps = useMemo(() => q.data?.dependencies ?? [], [q.data]);

  const open = (row: ConfigRow, readOnly = false) => { const f = configToForm(row); setEdit({ form: f, saved: f, readOnly }); };
  const validate = (row: ConfigRow) => act.validate.mutate(row.id, { onSuccess: (r) => setResult({ row, ok: r.ok, errors: r.errors }), onError: fail });

  return (
    <section aria-labelledby="pitch-benchmarks-title" className="space-y-4" data-testid="pitch-benchmarks">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="pitch-benchmarks-title" className="flex items-center gap-2 text-lg font-semibold"><Layers className="h-5 w-5 text-primary" />Pitch Studio benchmarks</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Criteria, weights, performance bands and scoring rules for each Pitch Studio evaluation type. This is separate from the Idea Validation weights: changing one never changes the other. A context stays unavailable to students until a validated configuration is activated; no weights or scores are ever invented.</p>
        </div>
      </div>
      <CiosCorePanel />
      {q.isLoading ? <LoadingBlock rows={3} /> : q.isError ? <ErrorBlock error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="grid gap-4 xl:grid-cols-2">
          {PITCH_CONTEXTS.map((c) => {
            const rows = (q.data?.configs ?? []).filter((r) => r.context === c.id);
            const active = rows.find((r) => r.status === "active");
            const editable = rows.find((r) => r.status === "draft" || r.status === "validated");
            const shown = active ?? editable ?? rows[0];
            const cDeps = deps.filter((d) => d.context === c.id); const openDeps = cDeps.filter((d) => !d.resolved);
            const cfg = shown ? configFromRow(shown) : null;
            const enabled = cfg ? enabledCriteria(cfg) : [];
            const valid = cfg ? validateBenchmark(cfg).length === 0 : false;
            const blockers = cfg ? blockingDependencies(cfg, deps) : [];
            return (
              <Card key={c.id} data-testid={`pitch-context-${c.id}`}>
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-base">{c.label}</CardTitle>
                    {active ? <Badge className="gap-1"><CheckCircle2 className="h-3 w-3" />Active {active.version}</Badge> : <Badge variant="outline" className="gap-1 border-warning/60"><CircleDashed className="h-3 w-3" />Benchmark configuration pending</Badge>}
                    {openDeps.length > 0 && <Badge variant="outline" className="gap-1"><Lock className="h-3 w-3" />{openDeps.length} open CIOS gap{openDeps.length === 1 ? "" : "s"}</Badge>}
                  </div>
                  <CardDescription>{c.purpose}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3" data-testid={`pitch-summary-${c.id}`}>
                    <div><dt className="text-xs text-muted-foreground">Activation</dt><dd>{active ? "Active for students" : "Not active"}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">{active ? "Active version" : "Latest version"}</dt><dd>{shown ? `${shown.version} · ${shown.status}` : "None yet"}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Criteria</dt><dd>{shown ? `${enabled.length} enabled` : "0"}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Total weight</dt><dd className={cfg && Math.abs(totalWeight(cfg.criteria) - 1) > 1e-9 ? "text-warning" : ""}>{cfg ? pct(totalWeight(cfg.criteria)) : "—"}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Last updated</dt><dd>{shown ? formatWhen(shown.updated_at ?? shown.created_at) : "—"}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Ready to activate</dt><dd>{shown && shown.status !== "active" && shown.status !== "archived" ? (valid && blockers.length === 0 ? "Yes" : blockers.length ? `Blocked: ${blockers.join(", ")}` : "No: checks fail") : "—"}</dd></div>
                  </dl>
                  <div className="flex flex-wrap gap-2">
                    {editable ? <Button size="sm" onClick={() => open(editable)}><Pencil className="mr-1 h-4 w-4" />Configure {editable.version}</Button>
                      : <Button size="sm" onClick={() => (active ? act.newDraft.mutate(active.id, { onSuccess: () => ok("New draft created from the active version"), onError: fail }) : setEdit({ form: emptyForm(c.id), saved: null, readOnly: false }))}><Plus className="mr-1 h-4 w-4" />{active ? "New draft from active" : "Configure"}</Button>}
                    {active && <Button size="sm" variant="outline" onClick={() => setPreview(active)}><Eye className="mr-1 h-4 w-4" />Preview</Button>}
                  </div>
                  {!active && !editable && <details><summary className="cursor-pointer font-medium">What is needed for this context</summary><ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">{c.needs.map((n) => <li key={n}>{n}</li>)}</ul></details>}
                  {cDeps.length > 0 && (
                    <div><p className="mb-1 font-medium">CIOS dependencies (must be resolved before activation)</p>
                      <ul className="space-y-1">{cDeps.map((d) => <li key={d.dep_id} className="flex flex-wrap items-center gap-2"><Badge variant={d.resolved ? "secondary" : "outline"}>{d.dep_id}</Badge><span className="flex-1 text-muted-foreground">{d.description}</span>
                        <Button size="sm" variant="ghost" onClick={() => setDep({ d, resolve: !d.resolved })}>{d.resolved ? "Re-open" : "Mark resolved"}</Button></li>)}</ul></div>)}
                  {rows.length > 0 && (
                    <details data-testid={`pitch-versions-${c.id}`}><summary className="cursor-pointer font-medium">Version history ({rows.length})</summary>
                      <ul className="mt-2 space-y-2">{rows.map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2"><span className="font-medium">{r.version}</span>
                          <Badge variant={r.status === "active" ? "default" : "outline"} className={STATUS_STYLE[r.status]}>{r.status}</Badge>
                          <span className="flex-1 text-xs text-muted-foreground">{formatWhen(r.updated_at ?? r.created_at)}{r.evaluations ? ` · used by ${r.evaluations} evaluation${r.evaluations === 1 ? "" : "s"}` : ""}</span>
                          <Button size="sm" variant="ghost" onClick={() => setPreview(r)}><Eye className="mr-1 h-3 w-3" />Preview</Button>
                          {(r.status === "draft" || r.status === "validated") && <>
                            <Button size="sm" variant="outline" onClick={() => open(r)}><Pencil className="mr-1 h-3 w-3" />Edit</Button>
                            <Button size="sm" variant="outline" disabled={act.validate.isPending} onClick={() => validate(r)}><ShieldCheck className="mr-1 h-3 w-3" />Validate</Button>
                            {r.status === "validated" && <Button size="sm" onClick={() => setActivate(r)}>Activate</Button>}
                            <Button size="sm" variant="ghost" onClick={() => setRemove(r)}>Delete</Button></>}
                          {(r.status === "active" || r.status === "archived") && <Button size="sm" variant="outline" onClick={() => open(r, true)}>View</Button>}
                          {r.status === "active" && <Button size="sm" variant="outline" onClick={() => setArchive(r)}>Archive</Button>}
                          {r.status !== "draft" && r.status !== "validated" && !editable && <Button size="sm" variant="ghost" disabled={act.newDraft.isPending} onClick={() => act.newDraft.mutate(r.id, { onSuccess: () => ok("New draft created"), onError: fail })}>New draft from this</Button>}
                        </li>))}</ul></details>)}
                </CardContent>
              </Card>);
          })}
        </div>)}
      {!q.isLoading && !q.isError && deps.some((d) => d.context.startsWith("adjustment:") || d.context.startsWith("dimension:")) && (
        <Card data-testid="pitch-adjustment-deps"><CardHeader className="pb-2"><CardTitle className="text-base">CIOS dependencies of CIOS-scored criteria and adjustments</CardTitle>
          <CardDescription>Using a CIOS dimension that CIOS Final does not define yet (Problem), or switching on the confidence modifier or the reality penalty, needs the matching item below to be resolved first. Resolving one records who approved it; the evaluation still checks the saved CIOS result and refuses to score when the CIOS engine cannot.</CardDescription></CardHeader>
          <CardContent><ul className="space-y-1 text-sm">{deps.filter((d) => d.context.startsWith("adjustment:") || d.context.startsWith("dimension:")).map((d) => (
            <li key={d.context + d.dep_id} className="flex flex-wrap items-center gap-2"><Badge variant="outline" className="text-[10px]">{d.context.startsWith("dimension:") ? `CIOS ${d.context.slice(10)}` : d.context.slice(11)}</Badge><Badge variant={d.resolved ? "secondary" : "outline"}>{d.dep_id}</Badge><span className="flex-1 text-muted-foreground">{d.description}</span>
              <Button size="sm" variant="ghost" onClick={() => setDep({ d, resolve: !d.resolved })}>{d.resolved ? "Re-open" : "Mark resolved"}</Button></li>))}</ul></CardContent></Card>)}

      {edit && <BenchmarkEditor form={edit.form} saved={edit.saved} deps={deps} readOnly={edit.readOnly} busy={act.save.isPending}
        onChange={(f) => setEdit({ ...edit, form: f })} onClose={() => setEdit(null)}
        onSave={(f) => act.save.mutate({ id: f.id, c: formToConfig(f) }, { onSuccess: () => { ok("Draft saved. Validate it to make it eligible for activation."); setEdit(null); }, onError: fail })} />}
      {preview && <Preview row={preview} onClose={() => setPreview(null)} />}
      <Dialog open={!!result} onOpenChange={(o) => !o && setResult(null)}>
        <DialogContent><DialogHeader><DialogTitle>{result?.ok ? "Validated" : "Not valid yet"}: {result?.row.version}</DialogTitle>
          <DialogDescription>{result?.ok ? "Every rule passed on the server. It can now be activated." : "It stays a draft. Fix these and validate again."}</DialogDescription></DialogHeader>
          {result && !result.ok && <ul className="max-h-72 list-disc space-y-1 overflow-y-auto pl-5 text-sm" data-testid="validation-errors">{result.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
          <DialogFooter><Button onClick={() => setResult(null)}>Close</Button></DialogFooter></DialogContent>
      </Dialog>
      <ConfirmDialog open={!!activate} onOpenChange={(o) => !o && setActivate(null)} title={`Activate ${activate?.version}?`} requireReason reasonLabel="Approval note" reasonHint="Who approved these benchmarks, and where the approval is recorded" confirmLabel="Activate" busy={act.activate.isPending}
        description={<>From now on {PITCH_CONTEXTS.find((c) => c.id === activate?.context)?.label} evaluations are scored with this configuration. It cannot be edited afterwards; a change needs a new draft. Any other active version of this context is archived. Past results keep the exact version they were scored with.</>}
        onConfirm={(note) => activate && act.activate.mutate({ id: activate.id, note }, { onSuccess: () => { ok("Configuration activated"); setActivate(null); }, onError: fail })} />
      <ConfirmDialog open={!!archive} onOpenChange={(o) => !o && setArchive(null)} title={`Archive ${archive?.version}?`} requireReason confirmLabel="Archive" destructive busy={act.archive.isPending}
        description="The context becomes unavailable to students until another version is activated. Past results keep the configuration they were scored with."
        onConfirm={(note) => archive && act.archive.mutate({ id: archive.id, note }, { onSuccess: () => { ok("Configuration archived"); setArchive(null); }, onError: fail })} />
      <ConfirmDialog open={!!remove} onOpenChange={(o) => !o && setRemove(null)} title="Delete this draft?" confirmLabel="Delete" destructive busy={act.remove.isPending}
        description="Only a draft that no evaluation uses can be deleted."
        onConfirm={() => remove && act.remove.mutate(remove.id, { onSuccess: () => { ok("Draft deleted"); setRemove(null); }, onError: fail })} />
      <ConfirmDialog open={!!dep} onOpenChange={(o) => !o && setDep(null)} title={dep?.resolve ? `Mark ${dep.d.dep_id} resolved?` : `Re-open ${dep?.d.dep_id}?`} requireReason confirmLabel={dep?.resolve ? "Mark resolved" : "Re-open"} busy={act.dependency.isPending}
        reasonLabel="Note" reasonHint="Where the missing definition was approved" description={dep?.d.description}
        onConfirm={(note) => dep && act.dependency.mutate({ context: dep.d.context, dep: dep.d.dep_id, resolved: dep.resolve, note }, { onSuccess: () => { ok("Updated"); setDep(null); }, onError: fail })} />
    </section>
  );
}
