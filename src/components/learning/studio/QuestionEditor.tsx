import { useState } from "react";
import { AlertCircle, ArrowDown, ArrowUp, CheckCircle2, HelpCircle, Loader2, Pencil, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuestions, type QuestionRow } from "@/hooks/useLearning";
import { ConfirmDialog } from "./ConfirmDialog";
import { QuestionForm } from "./QuestionForm";
import { QUESTION_KINDS, blankQuestion, describeCorrect } from "./studioModel";

type Row = QuestionRow & { id: string; position?: number };
type Editing = { mode: "new" } | { mode: "edit"; id: string } | null;

/** Add, edit, reorder and delete the questions of a quiz or test. */
export function QuestionEditor({ contentId, isTest = false, disabled = false }: { contentId: string; isTest?: boolean; disabled?: boolean }) {
  const { data, isLoading, isError, refetch, save, remove } = useQuestions(contentId);
  const [editing, setEditing] = useState<Editing>(null);
  const [toDelete, setToDelete] = useState<Row | null>(null);
  const [moving, setMoving] = useState(false);
  const rows = (data ?? []) as Row[];
  const busy = save.isPending || remove.isPending || moving;

  const persist = async (q: QuestionRow) => {
    const position = q.id ? (rows.find((r) => r.id === q.id)?.position ?? rows.findIndex((r) => r.id === q.id) + 1) : rows.length + 1;
    try { await save.mutateAsync({ q, position }); setEditing(null); } catch { /* the hook already toasted; keep the form open */ }
  };

  const move = async (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= rows.length) return;
    const next = rows.slice();
    [next[index], next[target]] = [next[target], next[index]];
    setMoving(true);
    try {
      // renumber everything that is out of place, so duplicate or gappy positions heal themselves
      for (let i = 0; i < next.length; i++) if (next[i].position !== i + 1) await save.mutateAsync({ q: next[i], position: i + 1 });
    } catch { /* toasted by the hook */ } finally { setMoving(false); }
  };

  const editingRow = editing?.mode === "edit" ? rows.find((r) => r.id === editing.id) : undefined;

  return (
    <section className="space-y-4" aria-labelledby="questions-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id="questions-heading" className="text-base font-semibold">Questions <span className="text-muted-foreground">({rows.length})</span></h3>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5 shrink-0" />Students never see the answers until they submit.</p>
        </div>
        <Button type="button" size="sm" onClick={() => setEditing({ mode: "new" })} disabled={disabled || busy || editing !== null}><Plus className="mr-1.5 h-4 w-4" />Add question</Button>
      </div>

      {isLoading && <div className="space-y-2" aria-busy="true"><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /></div>}
      {isError && (
        <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertTitle>Couldn't load the questions</AlertTitle>
          <AlertDescription className="flex items-center gap-3">Check your connection and try again.<Button size="sm" variant="outline" onClick={() => refetch()}>Retry</Button></AlertDescription></Alert>
      )}

      {!isLoading && !isError && rows.length === 0 && editing === null && (
        <div className="flex flex-col items-center gap-2 rounded-md border border-dashed p-8 text-center">
          <HelpCircle className="h-8 w-8 text-muted-foreground" aria-hidden />
          <p className="font-medium">No questions yet</p>
          <p className="max-w-sm text-sm text-muted-foreground">Add at least one question with its correct answer before you can publish.</p>
        </div>
      )}

      <ol className="space-y-3">
        {rows.map((r, i) => (
          <li key={r.id}>
            {editing?.mode === "edit" && editing.id === r.id && editingRow ? (
              <QuestionForm initial={editingRow} allowSections={isTest} saving={save.isPending} onSave={persist} onCancel={() => setEditing(null)} />
            ) : (
              <div className="flex gap-3 rounded-md border border-border/60 bg-card p-3 sm:p-4">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary" aria-hidden>{i + 1}</span>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="whitespace-pre-wrap break-words text-sm font-medium">{r.prompt}</p>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <Badge variant="secondary">{QUESTION_KINDS.find((k) => k.value === r.kind)?.label ?? r.kind}</Badge>
                    <Badge variant="outline">{r.points} {r.points === 1 ? "point" : "points"}</Badge>
                    {r.section && <Badge variant="outline">{r.section}</Badge>}
                  </div>
                  <p className="flex items-start gap-1.5 break-words text-xs text-muted-foreground"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden /><span><span className="sr-only">Correct answer: </span>{describeCorrect(r) || "No answer set"}</span></p>
                </div>
                <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move question ${i + 1} up`} disabled={disabled || busy || i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move question ${i + 1} down`} disabled={disabled || busy || i === rows.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Edit question ${i + 1}`} disabled={disabled || busy || editing !== null} onClick={() => setEditing({ mode: "edit", id: r.id })}><Pencil className="h-4 w-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-destructive" aria-label={`Delete question ${i + 1}`} disabled={disabled || busy} onClick={() => setToDelete(r)}><Trash2 className="h-4 w-4" /></Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ol>

      {moving && <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status"><Loader2 className="h-3.5 w-3.5 animate-spin" />Saving the new order…</p>}

      {editing?.mode === "new" && (
        <QuestionForm initial={blankQuestion()} allowSections={isTest} saving={save.isPending} onSave={persist} onCancel={() => setEditing(null)} />
      )}

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(o) => { if (!o) setToDelete(null); }}
        title="Delete this question?"
        description="The question and its answer are removed permanently."
        confirmLabel="Delete question"
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id); setToDelete(null); }}
      />
    </section>
  );
}
