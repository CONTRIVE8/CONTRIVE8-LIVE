import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertCircle, CheckCircle2, History, Loader2, MessageSquareHeart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StarRating } from "@/components/feedback/StarRating";
import { useMyFeedback, useSubmitFeedback } from "@/hooks/usePlatformFeedback";
import {
  EASE_OPTIONS, FEEDBACK_TYPES, LIMITS, MENTOR_CATEGORIES, SUFFICIENT_OPTIONS, categoriesFor, myFeedbackPath, newToken, validateFeedback,
  type FeedbackAudience, type FeedbackType, type MentorContext,
} from "@/lib/platformFeedback";
import { clearDraft, loadDraft, saveDraft } from "@/lib/feedbackDraft";
import { cn } from "@/lib/utils";

const COPY: Record<FeedbackAudience, { title: string; subtitle: string; intro: string; message: string }> = {
  student: {
    title: "Help Us Improve CONTRIVE8",
    subtitle: "Your feedback helps us build a better innovation and startup-building experience.",
    intro: "Honest feedback is welcome, whether it is a bug, a missing feature or something you loved. We read every message and reply here when we can.",
    message: "Describe your experience",
  },
  mentor: {
    title: "Help Us Improve the Mentor Experience",
    subtitle: "Tell us how CONTRIVE8 can make mentoring, guidance, and learning more effective.",
    intro: "You know mentoring better than we do. Tell us what works, what slows you down and what you wish existed. We read every message and reply here when we can.",
    message: "Describe your experience as a mentor",
  },
};

/** A group of buttons where exactly one can be chosen. */
function Choice<T extends string>({ label, value, options, onChange, disabled, error, id, columns }: {
  label: string; value: T | ""; options: { key: T; label: string; hint?: string }[]; onChange: (v: T) => void; disabled?: boolean; error?: string; id: string; columns?: string;
}) {
  return (
    <fieldset className="space-y-2" aria-describedby={error ? `${id}-err` : undefined}>
      <legend id={`${id}-label`} className="text-sm font-medium">{label}</legend>
      <div role="radiogroup" aria-labelledby={`${id}-label`} className={cn("grid gap-2", columns ?? "sm:grid-cols-2 lg:grid-cols-3")}>
        {options.map((o) => (
          <button
            key={o.key} type="button" role="radio" aria-checked={value === o.key} disabled={disabled} onClick={() => onChange(o.key)}
            className={cn("rounded-md border px-3 py-2.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
              value === o.key ? "border-primary bg-primary/10 font-medium text-foreground" : "border-border bg-card text-muted-foreground hover:border-primary/50 hover:text-foreground")}
          >
            {o.label}
            {o.hint && <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[11px] font-normal text-muted-foreground">{o.hint}</span>}
          </button>
        ))}
      </div>
      {error && <p id={`${id}-err`} role="alert" className="flex items-center gap-1 text-sm text-destructive"><AlertCircle className="h-4 w-4" aria-hidden />{error}</p>}
    </fieldset>
  );
}

function Counter({ value, max }: { value: string; max: number }) {
  return <span className={cn("text-xs tabular-nums", value.length > max ? "text-destructive" : "text-muted-foreground")}>{value.length}/{max}</span>;
}

export function FeedbackForm({ audience }: { audience: FeedbackAudience }) {
  const copy = COPY[audience];
  const navigate = useNavigate();
  const submit = useSubmitFeedback();
  const unreadReplies = (useMyFeedback(audience).data ?? []).filter((f) => f.unread_reply).length; // admin replies not read yet
  const token = useRef(newToken());
  const draft = useRef(loadDraft(audience)).current; // what was typed before a visit to My Feedback
  const [rating, setRating] = useState(draft?.rating ?? 0);
  const [category, setCategory] = useState(draft?.category ?? "");
  const [type, setType] = useState<FeedbackType | "">((draft?.type as FeedbackType) ?? "");
  const [title, setTitle] = useState(draft?.title ?? "");
  const [message, setMessage] = useState(draft?.message ?? "");
  const [improvement, setImprovement] = useState(draft?.improvement ?? "");
  const [goal, setGoal] = useState(draft?.goal ?? "");
  const [ctx, setCtx] = useState<MentorContext>((draft?.ctx as MentorContext) ?? {});
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ id: string } | null>(null);

  const categories = useMemo(() => categoriesFor(audience).map((c) => ({ key: c.key, label: c.label, hint: c.suggestion ? "Suggestion" : undefined })), [audience]);
  const errors = useMemo(() => validateFeedback({ audience, rating, category, feedbackType: type || undefined, title, message, improvement, goal }), [audience, rating, category, type, title, message, improvement, goal]);
  const show = (k: string) => (tried ? errors[k] : undefined);
  const busy = submit.isPending;
  useEffect(() => { if (!sent) saveDraft(audience, { rating, category, type, title, message, improvement, goal, ctx: ctx as Record<string, string | undefined> }); }, [audience, sent, rating, category, type, title, message, improvement, goal, ctx]);

  const reset = () => {
    setRating(0); setCategory(""); setType(""); setTitle(""); setMessage(""); setImprovement(""); setGoal(""); setCtx({}); setTried(false); setServerError(null); setSent(null); clearDraft(audience);
    token.current = newToken();
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;                                   // a double click or Enter key cannot send it twice
    setTried(true); setServerError(null);
    if (Object.keys(errors).length > 0) return;
    submit.mutate(
      { audience, rating, category, feedbackType: type as FeedbackType, title, message, improvement, goal, context: ctx, token: token.current },
      {
        onSuccess: (r) => { clearDraft(audience); setSent({ id: r.id }); },         // the form is cleared only after the database confirmed it
        onError: (err) => setServerError(err instanceof Error ? err.message : "We couldn't send your feedback. Please try again."), // everything typed stays
      },
    );
  };

  if (sent) {
    return (
      <Card className="mx-auto max-w-2xl" role="status">
        <CardContent className="space-y-4 p-8 text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-success" aria-hidden />
          <h2 className="text-2xl font-bold">Thank you. Your feedback is in.</h2>
          <p className="text-muted-foreground">The CONTRIVE8 team reads every message. If we reply, you will get a notification and the conversation will appear in My Feedback.</p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Button asChild><Link to={myFeedbackPath(audience, sent.id)}>View my feedback</Link></Button>
            <Button variant="outline" onClick={reset}>Send more feedback</Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="mx-auto max-w-3xl space-y-8" aria-busy={busy}>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="rounded-md bg-primary/10 p-3 text-primary"><MessageSquareHeart className="h-6 w-6" aria-hidden /></div>
            <h1 className="text-2xl font-bold sm:text-3xl">{copy.title}</h1>
          </div>
          <Button asChild variant="outline"><Link to={myFeedbackPath(audience)}><History className="mr-2 h-4 w-4" aria-hidden />My Feedback{unreadReplies > 0 && <span className="ml-2 rounded-full bg-primary px-1.5 text-xs text-primary-foreground" aria-label={`${unreadReplies} unread ${unreadReplies === 1 ? "reply" : "replies"}`}>{unreadReplies}</span>}</Link></Button>
        </div>
        <p className="text-lg text-muted-foreground">{copy.subtitle}</p>
        <p className="text-sm text-muted-foreground">{copy.intro}</p>
      </header>

      {serverError && (
        <div role="alert" className="flex items-start gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden />
          <div><p className="font-medium">We couldn't send your feedback</p><p className="text-muted-foreground">{serverError} Everything you wrote is still here.</p></div>
        </div>
      )}

      <section className="space-y-2">
        <p id="fb-rating-label" className="text-sm font-medium">How would you rate your overall experience {audience === "mentor" ? "as a CONTRIVE8 mentor" : "with CONTRIVE8"}?</p>
        <StarRating value={rating} onChange={setRating} disabled={busy} labelledBy="fb-rating-label" />
        {show("rating") && <p role="alert" className="flex items-center gap-1 text-sm text-destructive"><AlertCircle className="h-4 w-4" aria-hidden />{errors.rating}</p>}
      </section>

      <Choice id="fb-category" label="What is your feedback about?" value={category} options={categories} onChange={setCategory} disabled={busy} error={show("category")} />
      {audience === "mentor" && categories.some((c) => c.hint) && <p className="-mt-5 text-xs text-muted-foreground">“Suggestion” marks an idea for something CONTRIVE8 does not offer yet.</p>}
      <Choice id="fb-type" label="What kind of feedback is it?" value={type} options={FEEDBACK_TYPES} onChange={(v) => setType(v as FeedbackType)} disabled={busy} error={show("feedbackType")} columns="grid-cols-2 lg:grid-cols-3" />

      {audience === "mentor" && (
        <section className="space-y-6 rounded-lg border bg-card p-5" aria-label="Mentoring questions">
          <div><h2 className="font-semibold">A few quick questions about mentoring</h2><p className="text-sm text-muted-foreground">All optional. Skip any you like.</p></div>
          <Choice id="fb-ease" label="How easy is it to guide students/innovators using CONTRIVE8?" value={(ctx.ease as never) ?? ""} options={[...EASE_OPTIONS]} onChange={(v) => setCtx((c) => ({ ...c, ease: v }))} disabled={busy} columns="grid-cols-2 sm:grid-cols-5" />
          <div className="space-y-2">
            <Label htmlFor="fb-needs">Which part of your mentoring workflow needs the most improvement?</Label>
            <Select value={ctx.needs_most ?? ""} onValueChange={(v) => setCtx((c) => ({ ...c, needs_most: v }))} disabled={busy}>
              <SelectTrigger id="fb-needs"><SelectValue placeholder="Choose one (optional)" /></SelectTrigger>
              <SelectContent>{MENTOR_CATEGORIES.map((c) => <SelectItem key={c.key} value={c.key}>{c.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <Choice id="fb-tools" label="Are the available tools sufficient to manage your mentoring activities?" value={(ctx.tools_sufficient as never) ?? ""} options={[...SUFFICIENT_OPTIONS]} onChange={(v) => setCtx((c) => ({ ...c, tools_sufficient: v }))} disabled={busy} columns="grid-cols-3" />
          <div className="space-y-2">
            <div className="flex items-center justify-between"><Label htmlFor="fb-capability">What additional tool or capability would make you a more effective mentor?</Label><Counter value={ctx.wanted_capability ?? ""} max={LIMITS.capability} /></div>
            <Textarea id="fb-capability" rows={3} maxLength={LIMITS.capability} value={ctx.wanted_capability ?? ""} onChange={(e) => setCtx((c) => ({ ...c, wanted_capability: e.target.value }))} disabled={busy} placeholder="Optional" />
          </div>
        </section>
      )}

      <section className="space-y-5">
        <div className="space-y-2">
          <div className="flex items-center justify-between"><Label htmlFor="fb-title">Feedback title</Label><Counter value={title} max={LIMITS.title.max} /></div>
          <Input id="fb-title" value={title} maxLength={LIMITS.title.max} onChange={(e) => setTitle(e.target.value)} disabled={busy} placeholder="A short summary" aria-invalid={!!show("title")} aria-describedby={show("title") ? "fb-title-err" : undefined} />
          {show("title") && <p id="fb-title-err" role="alert" className="text-sm text-destructive">{errors.title}</p>}
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between"><Label htmlFor="fb-message">{copy.message}</Label><Counter value={message} max={LIMITS.message.max} /></div>
          <Textarea id="fb-message" rows={6} value={message} maxLength={LIMITS.message.max + 200} onChange={(e) => setMessage(e.target.value)} disabled={busy} placeholder="What happened, and what was it like?" aria-invalid={!!show("message")} aria-describedby={show("message") ? "fb-message-err" : undefined} />
          {show("message") && <p id="fb-message-err" role="alert" className="text-sm text-destructive">{errors.message}</p>}
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between"><Label htmlFor="fb-improve">What should we improve first? <span className="font-normal text-muted-foreground">(optional)</span></Label><Counter value={improvement} max={LIMITS.improvement} /></div>
          <Textarea id="fb-improve" rows={3} value={improvement} maxLength={LIMITS.improvement + 100} onChange={(e) => setImprovement(e.target.value)} disabled={busy} />
          {show("improvement") && <p role="alert" className="text-sm text-destructive">{errors.improvement}</p>}
        </div>
        {audience === "student" && (
          <div className="space-y-2">
            <div className="flex items-center justify-between"><Label htmlFor="fb-goal">What were you trying to accomplish when you encountered this issue? <span className="font-normal text-muted-foreground">(optional)</span></Label><Counter value={goal} max={LIMITS.goal} /></div>
            <Textarea id="fb-goal" rows={2} value={goal} maxLength={LIMITS.goal + 100} onChange={(e) => setGoal(e.target.value)} disabled={busy} />
            <p className="text-xs text-muted-foreground">Please don't paste private workspace content. We never attach it automatically.</p>
            {show("goal") && <p role="alert" className="text-sm text-destructive">{errors.goal}</p>}
          </div>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-5">
        <Button type="button" variant="ghost" disabled={busy} onClick={() => navigate(-1)}>Cancel</Button>
        <Button type="submit" disabled={busy} className="bg-primary text-primary-foreground min-w-40">
          {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />Sending…</> : "Send feedback"}
        </Button>
      </div>
    </form>
  );
}
