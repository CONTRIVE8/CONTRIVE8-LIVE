import { useId, useState } from "react";
import { Plus, Trash2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { QuestionRow } from "@/hooks/useLearning";
import { MAX_OPTIONS, QUESTION_KINDS, TRUE_FALSE_OPTIONS, blankQuestion, cleanQuestion, nextOptionId, validateQuestion } from "./studioModel";

/** Edits one question. Everything is local until "Save question", which validates first. */
export function QuestionForm({ initial, allowSections, saving, onSave, onCancel }: {
  initial: QuestionRow; allowSections: boolean; saving: boolean; onSave: (q: QuestionRow) => void; onCancel: () => void;
}) {
  const uid = useId();
  const [q, setQ] = useState<QuestionRow>(initial);
  const [error, setError] = useState<string | null>(null);
  const patch = (p: Partial<QuestionRow>) => { setQ((cur) => ({ ...cur, ...p })); setError(null); };

  const changeKind = (kind: QuestionRow["kind"]) => {
    if (kind === q.kind) return;
    const fresh = blankQuestion(kind);
    // keep the wording, drop the answer: an answer for one kind is meaningless for another
    patch({ kind, options: fresh.options, correct: fresh.correct, accepted: [] });
  };

  const setOptionText = (id: string, text: string) => patch({ options: q.options.map((o) => (o.id === id ? { ...o, text } : o)) });
  const addOption = () => {
    const id = nextOptionId(q.options);
    if (id) patch({ options: [...q.options, { id, text: "" }] });
  };
  const removeOption = (id: string) => {
    const correct = Array.isArray(q.correct) ? (q.correct as string[]).filter((x) => x !== id) : q.correct === id ? null : q.correct;
    patch({ options: q.options.filter((o) => o.id !== id), correct });
  };
  const toggleCorrect = (id: string, on: boolean) => {
    const cur = Array.isArray(q.correct) ? (q.correct as string[]) : [];
    patch({ correct: on ? Array.from(new Set([...cur, id])) : cur.filter((x) => x !== id) });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const problem = validateQuestion(q);
    if (problem) { setError(problem); return; }
    onSave(cleanQuestion(q));
  };

  const correctIds = Array.isArray(q.correct) ? (q.correct as string[]) : [];
  const accepted = q.accepted.length ? q.accepted : [""];

  return (
    <form onSubmit={submit} className="space-y-4 rounded-md border border-primary/30 bg-card p-4" aria-label={q.id ? "Edit question" : "New question"}>
      <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
        <div className="space-y-2">
          <Label htmlFor={`${uid}-kind`}>Question type</Label>
          <Select value={q.kind} onValueChange={(v) => changeKind(v as QuestionRow["kind"])}>
            <SelectTrigger id={`${uid}-kind`}><SelectValue /></SelectTrigger>
            <SelectContent>{QUESTION_KINDS.map((k) => <SelectItem key={k.value} value={k.value}>{k.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${uid}-points`}>Points</Label>
          <Input id={`${uid}-points`} type="number" inputMode="numeric" min={1} max={100} className="w-full sm:w-24" value={q.points}
            onChange={(e) => patch({ points: Number(e.target.value) })} />
        </div>
      </div>

      {allowSections && (
        <div className="space-y-2">
          <Label htmlFor={`${uid}-section`}>Section (optional)</Label>
          <Input id={`${uid}-section`} maxLength={80} placeholder="e.g. Fundamentals" value={q.section ?? ""} onChange={(e) => patch({ section: e.target.value || null })} />
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor={`${uid}-prompt`}>Question</Label>
        <Textarea id={`${uid}-prompt`} rows={3} maxLength={2000} value={q.prompt} onChange={(e) => patch({ prompt: e.target.value })} placeholder="What should the learner answer?" />
      </div>

      {q.kind === "single" && (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Options <span className="font-normal text-muted-foreground">(select the correct one)</span></legend>
          <RadioGroup value={typeof q.correct === "string" ? q.correct : ""} onValueChange={(v) => patch({ correct: v })} className="gap-2">
            {q.options.map((o, i) => (
              <div key={o.id} className="flex items-center gap-2">
                <RadioGroupItem value={o.id} id={`${uid}-r-${o.id}`} aria-label={`Option ${i + 1} is correct`} />
                <Input aria-label={`Option ${i + 1} text`} value={o.text} maxLength={300} onChange={(e) => setOptionText(o.id, e.target.value)} placeholder={`Option ${i + 1}`} />
                <Button type="button" variant="ghost" size="icon" disabled={q.options.length <= 2} onClick={() => removeOption(o.id)} aria-label={`Remove option ${i + 1}`}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
          </RadioGroup>
        </fieldset>
      )}

      {q.kind === "multiple" && (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Options <span className="font-normal text-muted-foreground">(tick every correct one)</span></legend>
          {q.options.map((o, i) => (
            <div key={o.id} className="flex items-center gap-2">
              <Checkbox checked={correctIds.includes(o.id)} onCheckedChange={(v) => toggleCorrect(o.id, v === true)} aria-label={`Option ${i + 1} is correct`} />
              <Input aria-label={`Option ${i + 1} text`} value={o.text} maxLength={300} onChange={(e) => setOptionText(o.id, e.target.value)} placeholder={`Option ${i + 1}`} />
              <Button type="button" variant="ghost" size="icon" disabled={q.options.length <= 2} onClick={() => removeOption(o.id)} aria-label={`Remove option ${i + 1}`}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
        </fieldset>
      )}

      {(q.kind === "single" || q.kind === "multiple") && (
        <Button type="button" variant="outline" size="sm" onClick={addOption} disabled={q.options.length >= MAX_OPTIONS}>
          <Plus className="mr-1.5 h-4 w-4" />Add option
        </Button>
      )}

      {q.kind === "true_false" && (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">The statement is</legend>
          <RadioGroup value={typeof q.correct === "string" ? q.correct : ""} onValueChange={(v) => patch({ correct: v })} className="flex gap-6">
            {TRUE_FALSE_OPTIONS.map((o) => (
              <div key={o.id} className="flex items-center gap-2">
                <RadioGroupItem value={o.id} id={`${uid}-tf-${o.id}`} />
                <Label htmlFor={`${uid}-tf-${o.id}`} className="font-normal">{o.text}</Label>
              </div>
            ))}
          </RadioGroup>
        </fieldset>
      )}

      {q.kind === "short" && (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Accepted answers <span className="font-normal text-muted-foreground">(not case sensitive)</span></legend>
          {accepted.map((a, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input aria-label={`Accepted answer ${i + 1}`} value={a} maxLength={200} placeholder="e.g. photosynthesis"
                onChange={(e) => patch({ accepted: accepted.map((x, j) => (j === i ? e.target.value : x)) })} />
              <Button type="button" variant="ghost" size="icon" disabled={accepted.length <= 1} onClick={() => patch({ accepted: accepted.filter((_, j) => j !== i) })} aria-label={`Remove accepted answer ${i + 1}`}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => patch({ accepted: [...accepted, ""] })}><Plus className="mr-1.5 h-4 w-4" />Add another accepted answer</Button>
        </fieldset>
      )}

      <div className="space-y-2">
        <Label htmlFor={`${uid}-expl`}>Explanation (optional)</Label>
        <Textarea id={`${uid}-expl`} rows={2} maxLength={1000} value={q.explanation} onChange={(e) => patch({ explanation: e.target.value })} placeholder="Shown to the learner after they submit." />
      </div>

      {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save question</Button>
      </div>
    </form>
  );
}
