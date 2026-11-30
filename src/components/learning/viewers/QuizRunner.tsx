import { useEffect, useMemo, useRef, useState } from "react";
import { Award, CheckCircle2, ChevronLeft, ChevronRight, Clock, Loader2, RotateCcw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { useAttemptResult, useQuizRunner, type LearningDetail, type QuizPaper, type QuizQuestion, type QuizResult } from "@/hooks/useLearning";
import { useAuth } from "@/contexts/AuthContext";
import { formatClock } from "@/lib/learning";
import { cn } from "@/lib/utils";

type Answers = Record<string, string | string[]>;

function Timer({ expiresAt, onExpire }: { expiresAt: string; onExpire: () => void }) {
  const [left, setLeft] = useState(() => Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)));
  const fired = useRef(false);
  useEffect(() => {
    const t = setInterval(() => {
      const s = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
      setLeft(s);
      if (s === 0 && !fired.current) { fired.current = true; onExpire(); }
    }, 500);
    return () => clearInterval(t);
  }, [expiresAt, onExpire]);
  return <Badge variant={left < 60 ? "destructive" : "secondary"} className="gap-1 tabular-nums" role="timer" aria-live="off"><Clock className="h-3.5 w-3.5" />{formatClock(left)}</Badge>;
}

function QuestionView({ q, value, onChange }: { q: QuizQuestion; value: string | string[] | undefined; onChange: (v: string | string[]) => void }) {
  if (q.kind === "short") {
    return <Input value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value.slice(0, 500))} placeholder="Type your answer" aria-label="Your answer" />;
  }
  const multi = q.kind === "multiple";
  const picked = multi ? ((value as string[]) ?? []) : [(value as string) ?? ""];
  return (
    <div role={multi ? "group" : "radiogroup"} aria-label={q.prompt} className="space-y-2">
      {q.options.map((o) => {
        const on = picked.includes(o.id);
        return (
          <label key={o.id} className={cn("flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors hover:border-primary/50", on && "border-primary bg-primary/5")}>
            <input type={multi ? "checkbox" : "radio"} name={q.id} className="mt-0.5" checked={on}
              onChange={() => onChange(multi ? (on ? picked.filter((p) => p !== o.id) : [...picked, o.id]) : o.id)} />
            <span>{o.text}</span>
          </label>
        );
      })}
    </div>
  );
}

function Review({ r }: { r: QuizResult }) {
  const show = (v: unknown, q: { options: { id: string; text: string }[]; kind: string }) => {
    if (v == null || v === "") return "—";
    const ids = Array.isArray(v) ? v : [v];
    if (q.kind === "short") return ids.join(", ");
    return ids.map((id) => q.options.find((o) => o.id === id)?.text ?? String(id)).join(", ");
  };
  return (
    <ol className="space-y-3">
      {r.review.map((q, i) => (
        <li key={q.question_id} className="rounded-lg border p-3 text-sm">
          <div className="flex items-start gap-2">
            {q.correct ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label="Correct" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-label="Incorrect" />}
            <div className="space-y-1">
              <p className="font-medium">{i + 1}. {q.prompt}</p>
              <p className="text-muted-foreground">Your answer: {show(q.your_answer, q)}</p>
              {!q.correct && <p>Correct answer: <span className="font-medium">{show(q.correct_answer, q)}</span></p>}
              {q.explanation && <p className="text-muted-foreground">{q.explanation}</p>}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function ResultCard({ r, item, onRetry, canRetry }: { r: QuizResult; item: LearningDetail; onRetry: () => void; canRetry: boolean }) {
  return (
    <div className="space-y-4">
      <Card className={cn(r.passed ? "border-success/50" : "border-destructive/40")}>
        <CardContent className="space-y-3 p-6 text-center">
          {r.passed ? <CheckCircle2 className="mx-auto h-10 w-10 text-success" /> : <XCircle className="mx-auto h-10 w-10 text-destructive" />}
          <p className="text-2xl font-bold">{Math.round(r.percent)}%</p>
          <p className="text-sm text-muted-foreground">{r.score} of {r.max_score} points · passing score {r.passing_percent}%</p>
          <p className="font-medium">{r.timed_out ? "Time ran out, so this attempt can't pass." : r.passed ? "You passed!" : "Not quite there yet."}</p>
          {r.certificate && <Badge className="gap-1"><Award className="h-3.5 w-3.5" />Certificate earned · {r.certificate.code}</Badge>}
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            {canRetry && <Button onClick={onRetry}><RotateCcw className="mr-2 h-4 w-4" />Try again</Button>}
            {r.max_attempts != null && <span className="self-center text-xs text-muted-foreground">Attempt {r.attempts_used} of {r.max_attempts}</span>}
          </div>
        </CardContent>
      </Card>
      {!r.passed && item.skills.length > 0 && <p className="text-sm text-muted-foreground">Brush up on: {item.skills.join(", ")}. See the related content below.</p>}
      <Card><CardHeader><CardTitle className="text-base">Review</CardTitle></CardHeader><CardContent><Review r={r} /></CardContent></Card>
    </div>
  );
}

/** Take a quiz or a timed test. Grading happens on the server: this screen never sees the answers until you have submitted. */
export function QuizRunner({ item }: { item: LearningDetail }) {
  const { user } = useAuth();
  const { start, submit } = useQuizRunner(item.id);
  const [paper, setPaper] = useState<QuizPaper | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [idx, setIdx] = useState(0);
  const [resultId, setResultId] = useState<string | null>(null);
  const [result, setResult] = useState<QuizResult | null>(null);
  const attempts = item.attempts ?? [];
  const done = attempts.filter((a) => a.submitted_at);
  const lastDone = done[0];
  const viewing = useAttemptResult(resultId && !result ? resultId : null);
  const limitReached = item.max_attempts != null && done.length >= item.max_attempts;
  const shownResult = result ?? viewing.data ?? null;
  const submitting = useRef(false);

  const doSubmit = useMemo(() => () => {
    if (!paper || submitting.current) return;
    submitting.current = true;
    submit.mutate({ attemptId: paper.attempt_id, answers }, {
      onSuccess: (r) => { setResult(r); setPaper(null); },
      onSettled: () => { submitting.current = false; },
    });
  }, [paper, answers, submit]);

  if (!user) return <Card><CardContent className="p-6 text-sm text-muted-foreground">Sign in to take this {item.type}.</CardContent></Card>;
  if (item.is_owner && item.status !== "published") return <Card><CardContent className="p-6 text-sm text-muted-foreground">Publish this to let learners take it. You can try it from the published page.</CardContent></Card>;

  if (shownResult) {
    return <ResultCard r={shownResult} item={item} canRetry={!limitReached || !!result && (item.max_attempts == null || shownResult.attempts_used < item.max_attempts)}
      onRetry={() => { setResult(null); setResultId(null); setAnswers({}); setIdx(0); start.mutate(undefined, { onSuccess: setPaper }); }} />;
  }

  if (paper) {
    const q = paper.questions[idx];
    const answered = (id: string) => { const v = answers[id]; return Array.isArray(v) ? v.length > 0 : !!v?.trim?.(); };
    const count = paper.questions.filter((x) => answered(x.id)).length;
    return (
      <Card>
        <CardHeader className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Question {idx + 1} of {paper.questions.length}</CardTitle>
            {paper.expires_at && <Timer expiresAt={paper.expires_at} onExpire={doSubmit} />}
          </div>
          <Progress value={(count / paper.questions.length) * 100} className="h-1.5" aria-label={`${count} of ${paper.questions.length} answered`} />
          {q.section && <Badge variant="outline" className="w-fit">{q.section}</Badge>}
        </CardHeader>
        <CardContent className="space-y-5">
          <div><p className="font-medium">{q.prompt}</p><p className="text-xs text-muted-foreground">{q.points} point{q.points === 1 ? "" : "s"}{q.kind === "multiple" ? " · select all that apply" : ""}</p></div>
          <QuestionView key={q.id} q={q} value={answers[q.id]} onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="outline" onClick={() => setIdx((i) => Math.max(0, i - 1))} disabled={idx === 0}><ChevronLeft className="mr-1 h-4 w-4" />Previous</Button>
            <div className="flex flex-wrap gap-1" aria-label="Jump to question">
              {paper.questions.map((x, i) => (
                <button key={x.id} type="button" onClick={() => setIdx(i)} aria-label={`Question ${i + 1}${answered(x.id) ? " (answered)" : ""}`} aria-current={i === idx}
                  className={cn("h-7 w-7 rounded-md border text-xs", i === idx && "border-primary bg-primary text-primary-foreground", answered(x.id) && i !== idx && "bg-primary/10")}>{i + 1}</button>
              ))}
            </div>
            {idx < paper.questions.length - 1
              ? <Button onClick={() => setIdx((i) => i + 1)}>Next<ChevronRight className="ml-1 h-4 w-4" /></Button>
              : <Button onClick={() => { if (count === paper.questions.length || window.confirm(`You've answered ${count} of ${paper.questions.length}. Submit anyway?`)) doSubmit(); }} disabled={submit.isPending}>{submit.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Submit</Button>}
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="space-y-4 p-6">
        <div className="grid gap-3 text-sm sm:grid-cols-4">
          <div><p className="text-muted-foreground">Questions</p><p className="font-semibold">{item.question_count ?? "—"}</p></div>
          <div><p className="text-muted-foreground">Passing score</p><p className="font-semibold">{item.passing_percent}%</p></div>
          <div><p className="text-muted-foreground">Time limit</p><p className="font-semibold">{item.time_limit_minutes ? `${item.time_limit_minutes} min` : "None"}</p></div>
          <div><p className="text-muted-foreground">Attempts</p><p className="font-semibold">{item.max_attempts ? `${done.length} of ${item.max_attempts} used` : "Unlimited"}</p></div>
        </div>
        {item.type === "test" && <p className="text-sm text-muted-foreground">Pass this test to earn a certificate. {item.time_limit_minutes ? "The timer starts when you press Start and keeps running if you leave." : ""}</p>}
        {done.length > 0 && (
          <div className="rounded-lg border p-3 text-sm">
            <p className="mb-2 font-medium">Your attempts</p>
            <ul className="space-y-1">{done.slice(0, 5).map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2">
                <span>{a.submitted_at ? new Date(a.submitted_at).toLocaleDateString() : ""} · {a.percent != null ? `${Math.round(Number(a.percent))}%` : "—"} {a.passed ? "· passed" : a.timed_out ? "· timed out" : ""}</span>
                <Button size="sm" variant="ghost" onClick={() => setResultId(a.id)}>Review</Button>
              </li>))}</ul>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button size="lg" disabled={start.isPending || limitReached} onClick={() => start.mutate(undefined, { onSuccess: (p) => { setPaper(p); setAnswers({}); setIdx(0); } })}>
            {start.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{limitReached ? "No attempts left" : done.length ? "Start another attempt" : "Start"}
          </Button>
          {lastDone?.passed && <Badge className="gap-1"><CheckCircle2 className="h-3.5 w-3.5" />Passed</Badge>}
        </div>
      </CardContent>
    </Card>
  );
}
