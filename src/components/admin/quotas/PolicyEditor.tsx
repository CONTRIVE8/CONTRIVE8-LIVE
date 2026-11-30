// Create or edit ONE limit set (global, a role, or a module). Empty = that limit is switched off. Saving asks for a reason and shows what will change.
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/admin/AdminUI";
import { useToast } from "@/hooks/use-toast";
import { useSaveQuotaPolicy } from "@/hooks/useAiQuotas";
import { GLOBAL_FEATURE, LIMIT_LABELS, positiveOrNull, summarizePolicy, validateDraft, type LimitKey, type PolicyDraft, type QuotaPolicy, type QuotaRole } from "@/lib/aiQuotas";

type NumKey = LimitKey | "global_concurrent";
const GROUPS: { title: string; hint?: string; keys: NumKey[] }[] = [
  { title: "Requests", keys: ["max_requests", "minute_quota", "daily_quota", "monthly_quota"] },
  { title: "Tokens", hint: "Counted from what the AI provider reports. Where a provider reports nothing, the usage is marked as estimated and is shown separately.", keys: ["token_hour_quota", "token_day_quota", "token_month_quota"] },
  { title: "Per request", hint: "Input size is estimated before the call (about 4 characters per token); the output cap is passed to the provider.", keys: ["max_input_tokens", "max_output_tokens", "max_total_tokens"] },
  { title: "Concurrency", keys: ["max_concurrent", "global_concurrent"] },
];
const LABEL: Record<NumKey, string> = { ...LIMIT_LABELS, global_concurrent: "Concurrent requests, everyone together" };

export function PolicyEditor({ initial, title, onClose }: { initial: PolicyDraft; title: string; onClose: () => void }) {
  const { toast } = useToast(); const save = useSaveQuotaPolicy();
  const [d, setD] = useState<PolicyDraft>(initial);
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries((GROUPS.flatMap((g) => g.keys) as NumKey[]).map((k) => [k, initial[k] == null ? "" : String(initial[k])])));
  const [confirm, setConfirm] = useState(false);
  const parsed = useMemo(() => {
    const out: Partial<Record<NumKey, number | null>> = {}; const bad: string[] = [];
    for (const k of Object.keys(text) as NumKey[]) { const v = positiveOrNull(text[k]); if (v === "bad") bad.push(`${LABEL[k]} must be a whole number of 1 or more (or empty).`); else out[k] = v; }
    return { out, bad };
  }, [text]);
  const draft: PolicyDraft = { ...d, ...(parsed.out as Partial<PolicyDraft>) };
  const problems = [...parsed.bad, ...validateDraft({ ...draft, reason: "ok ok" })];
  const global = d.feature === GLOBAL_FEATURE;
  const run = (reason: string) => save.mutate({ ...draft, reason }, {
    onSuccess: () => { toast({ title: "Quota saved", description: "It applies to new requests straight away." }); setConfirm(false); onClose(); },
    onError: (e) => { setConfirm(false); toast({ title: "The quota was not saved", description: e instanceof Error ? e.message : undefined, variant: "destructive" }); },
  });
  return (
    <>
      <Dialog open={!confirm} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{title}</DialogTitle>
            <DialogDescription>Leave a box empty to switch that limit off. {global ? "This global limit counts every AI request a person makes, across all modules." : "Each limit is checked on the server before the AI is called."}</DialogDescription></DialogHeader>
          <div className="flex items-center justify-between rounded-lg border p-3"><div><p className="text-sm font-medium">This limit is active</p><p className="text-xs text-muted-foreground">Switch it off to stop applying it without losing its values.</p></div>
            <Switch checked={d.enabled} onCheckedChange={(v) => setD({ ...d, enabled: v })} aria-label="Limit is active" /></div>
          <div className="space-y-1.5"><Label htmlFor="q-window">Window for “requests per window” (minutes)</Label>
            <Input id="q-window" inputMode="decimal" value={String(d.window_minutes)} onChange={(e) => setD({ ...d, window_minutes: Number(e.target.value) || 0 })} /></div>
          {GROUPS.map((g) => (
            <fieldset key={g.title} className="space-y-2"><legend className="text-sm font-semibold">{g.title}</legend>
              {g.hint && <p className="text-xs text-muted-foreground">{g.hint}</p>}
              <div className="grid gap-3 sm:grid-cols-2">{g.keys.filter((k) => !(k === "global_concurrent" && !global && false)).map((k) => (
                <div key={k} className="space-y-1.5"><Label htmlFor={`q-${k}`}>{LABEL[k]}</Label>
                  <Input id={`q-${k}`} inputMode="numeric" placeholder={k === "max_requests" ? "required" : "off"} value={text[k]} onChange={(e) => setText({ ...text, [k]: e.target.value })} /></div>))}</div>
            </fieldset>
          ))}
          {problems.length > 0 && <ul className="text-sm text-destructive list-disc pl-5" role="alert">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          <DialogFooter><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={problems.length > 0} onClick={() => setConfirm(true)}>Review and save</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Save these limits?" confirmLabel="Save limits" requireReason busy={save.isPending} onConfirm={run}
        description={<span>{title}. New limits: <strong>{summarizePolicy({ ...draft, window_seconds: Math.round(draft.window_minutes * 60) } as never)}</strong>{draft.enabled ? "." : " (switched off)."} They apply to new requests immediately. People's personal overrides are not changed.</span>} />
    </>
  );
}
