// "Improve & Regenerate Pitch": after a report, the AI rewrites the pitch for that context's audience WITHOUT adding facts. The person edits it, saves it as a
// new version (the original is never overwritten), and re-evaluates it. Re-evaluation uses the context's CURRENTLY active benchmark; the comparison says so if it changed.
import { useMemo, useRef, useState } from "react";
import { AlertTriangle, Copy, Download, History, Loader2, RefreshCw, Save, BrainCircuit } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useRegenerate, useSaveImproved } from "@/hooks/usePitchStudio";
import { contextLabel, type PitchEvaluationRow, type PitchInputRow, type RegenFlags, type RegenResult } from "@/lib/pitchStudio";

const newKey = () => (globalThis.crypto?.randomUUID?.() ?? "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16)));
const MAX = 40_000;
const placeholderCount = (t: string) => (t.match(/\[[^\]\n]{2,}\]/g) ?? []).length;

interface Props { userId: string; evaluation: PitchEvaluationRow; pitches: PitchInputRow[]; reevaluating: boolean; onReevaluate: (input: PitchInputRow) => void }

export function ImprovePanel({ userId, evaluation, pitches, reevaluating, onReevaluate }: Props) {
  const { toast } = useToast();
  const regen = useRegenerate(); const saveV = useSaveImproved();
  const evaluated = pitches.find((p) => p.id === evaluation.pitch_input_id) ?? null;
  const rootId = evaluated ? evaluated.root_id ?? evaluated.id : null;
  const versions = useMemo(() => pitches.filter((p) => rootId && (p.id === rootId || p.root_id === rootId)).sort((a, b) => a.version_no - b.version_no), [pitches, rootId]);
  const original = versions.find((v) => v.kind === "original") ?? evaluated;

  const [text, setText] = useState(""); const [meta, setMeta] = useState<RegenResult | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);             // the saved version currently loaded in the editor
  const [showDiff, setShowDiff] = useState(false); const [err, setErr] = useState<string | null>(null);
  const keyRef = useRef<string | null>(null);

  const saved = versions.find((v) => v.id === openId) ?? null;
  const dirty = !saved || saved.content !== text;
  const canAct = !!evaluated && text.trim().length >= 50 && text.length <= MAX;
  const flags: RegenFlags | null = meta ? { newNumbers: meta.newNumbers, changes: meta.changes, evidenceNeeded: meta.evidenceNeeded, assumptions: meta.assumptions } : saved?.flags ?? null;

  const doRegenerate = () => {
    setErr(null);
    regen.mutate(evaluation.id, { onSuccess: (r) => { setMeta(r); setText(r.improvedPitch); setOpenId(null); keyRef.current = null; }, onError: (e) => setErr((e as Error).message) });
  };
  const doSave = (then?: (v: PitchInputRow) => void) => {
    if (!evaluated || !canAct) return;
    keyRef.current ??= newKey();
    const base = (original?.title ?? evaluated.title).replace(/\s*\((improved|v)\b.*$/i, "");
    saveV.mutate({ userId, title: `${base} (improved v${versions.filter((v) => v.kind === "improved").length + 1})`, content: text, parentId: evaluated.id, sourceEvaluationId: evaluation.id, workspaceId: evaluated.workspace_id, flags, requestKey: keyRef.current }, {
      onSuccess: (v) => { keyRef.current = null; setOpenId(v.id); setMeta(null); toast({ title: `Saved as improved v${v.version_no}`, description: "Your original pitch is unchanged." }); then?.(v); },
      onError: (e) => { setErr((e as Error).message); },
    });
  };
  const copy = async () => { try { await navigator.clipboard.writeText(text); toast({ title: "Copied" }); } catch { toast({ title: "Couldn't copy", description: "Select the text and copy it manually.", variant: "destructive" }); } };
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `${(saved?.title ?? "improved-pitch").replace(/[^\w.-]+/g, "_")}.txt`; a.click(); URL.revokeObjectURL(url);
  };
  const reevaluate = () => { if (dirty) doSave((v) => onReevaluate(v)); else if (saved) onReevaluate(saved); };
  const load = (v: PitchInputRow) => { setText(v.content); setOpenId(v.id); setMeta(null); setErr(null); };

  if (!evaluated) return <Alert data-testid="improve-unavailable"><AlertTitle>The pitch behind this evaluation is no longer available</AlertTitle><AlertDescription>It was deleted, so it cannot be improved from here. Paste your pitch again to evaluate a new version.</AlertDescription></Alert>;

  return (
    <Card data-testid="improve-panel">
      <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><BrainCircuit className="h-4 w-4" />Improve &amp; Regenerate Pitch</CardTitle>
        <CardDescription>Rewrites your pitch for a {contextLabel(evaluation.context)} audience using this report. It improves wording and structure only. It does not add revenue, customers, statistics or partnerships: missing facts become [placeholders] for you to fill with real information.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={doRegenerate} disabled={regen.isPending || reevaluating}>{regen.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <BrainCircuit className="mr-1 h-4 w-4" />}{text ? "Regenerate" : "Generate improved pitch"}</Button>
          {!text && saved === null && versions.length > 1 && <span className="text-xs text-muted-foreground">or open a saved version below</span>}
        </div>
        {err && <Alert variant="destructive"><AlertTitle>That didn't work</AlertTitle><AlertDescription>{err}</AlertDescription></Alert>}

        {(text || meta) && (
          <div className="space-y-3">
            {meta && meta.newNumbers.length > 0 && (
              <Alert className="border-warning/50 bg-warning/5" data-testid="new-numbers"><AlertTriangle className="h-4 w-4" /><AlertTitle>Check these numbers before you use this</AlertTitle>
                <AlertDescription>The rewrite contains figures that are not in your original pitch: <b>{meta.newNumbers.join(", ")}</b>. Remove them or replace them with real, supported figures. Do not present them as facts.</AlertDescription></Alert>)}
            {flags && (flags.changes?.length || flags.evidenceNeeded?.length || flags.assumptions?.length) ? (
              <div className="grid gap-3 sm:grid-cols-3 text-sm" data-testid="regen-notes">
                <div><h4 className="mb-1 font-semibold">Improved wording</h4><ul className="list-disc space-y-1 pl-5 text-muted-foreground">{(flags.changes ?? []).filter((c) => c.kind !== "placeholder").map((c, i) => <li key={i}>{c.note}</li>)}</ul></div>
                <div><h4 className="mb-1 font-semibold">Evidence needed from you</h4><ul className="list-disc space-y-1 pl-5 text-muted-foreground">{[...(flags.changes ?? []).filter((c) => c.kind === "placeholder").map((c) => c.note), ...(flags.evidenceNeeded ?? [])].map((x, i) => <li key={i}>{x}</li>)}</ul></div>
                <div><h4 className="mb-1 font-semibold">Assumptions (not facts)</h4><ul className="list-disc space-y-1 pl-5 text-muted-foreground">{(flags.assumptions ?? []).map((x, i) => <li key={i}>{x}</li>)}</ul></div>
              </div>) : null}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2"><label htmlFor="improved-text" className="text-sm font-medium">Improved pitch {saved ? <Badge variant="secondary" className="ml-1">improved v{saved.version_no}{dirty ? " · edited" : ""}</Badge> : <Badge variant="outline" className="ml-1">unsaved</Badge>}</label>
                {placeholderCount(text) > 0 && <span className="text-xs text-warning ">{placeholderCount(text)} [placeholder{placeholderCount(text) === 1 ? "" : "s"}] still to fill in</span>}</div>
              <Textarea id="improved-text" rows={14} value={text} onChange={(e) => setText(e.target.value)} />
              <p className="text-xs text-muted-foreground">{text.length.toLocaleString()} / {MAX.toLocaleString()} characters · edit freely; nothing is saved until you press Save version.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => doSave()} disabled={!canAct || !dirty || saveV.isPending}>{saveV.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}Save version</Button>
              <Button variant="outline" onClick={copy} disabled={!text}><Copy className="mr-1 h-4 w-4" />Copy</Button>
              <Button variant="outline" onClick={download} disabled={!text}><Download className="mr-1 h-4 w-4" />Download</Button>
              <Button onClick={reevaluate} disabled={!canAct || saveV.isPending || reevaluating}>{reevaluating ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1 h-4 w-4" />}Re-evaluate in {contextLabel(evaluation.context)}</Button>
            </div>
            <p className="text-xs text-muted-foreground">Re-evaluation uses the benchmark that is active now for this context. If an administrator has changed it since your first evaluation, the comparison will say so. An improved pitch is not guaranteed a higher score.</p>
          </div>)}

        {versions.length > 0 && (
          <div data-testid="pitch-versions"><h4 className="mb-1 flex items-center gap-2 text-sm font-semibold"><History className="h-4 w-4" />Pitch versions</h4>
            <ul className="space-y-1">{versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm"><Badge variant={v.kind === "original" ? "outline" : "secondary"}>{v.kind === "original" ? "Original" : `Improved v${v.version_no}`}</Badge>
                <span className="flex-1 truncate text-xs text-muted-foreground">{v.title} · {new Date(v.created_at).toLocaleString()}{v.benchmark_version ? ` · benchmark ${v.benchmark_version}` : ""}</span>
                <Button size="sm" variant="ghost" onClick={() => load(v)}>Open</Button></li>))}</ul>
            {saved && original && saved.id !== original.id && <div className="mt-2"><Button size="sm" variant="ghost" onClick={() => setShowDiff((s) => !s)}>{showDiff ? "Hide" : "Compare"} with the original</Button>
              {showDiff && <div className="mt-2 grid gap-3 md:grid-cols-2" data-testid="version-diff"><div><p className="mb-1 text-xs font-medium">Original</p><Textarea readOnly rows={10} value={original.content} aria-label="Original pitch" /></div>
                <div><p className="mb-1 text-xs font-medium">Improved v{saved.version_no}</p><Textarea readOnly rows={10} value={saved.content} aria-label="Improved pitch" /></div></div>}</div>}
          </div>)}
      </CardContent>
    </Card>
  );
}
