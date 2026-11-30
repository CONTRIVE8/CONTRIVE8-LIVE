import { Shield } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { PersonLink } from "@/components/profile/PersonLink";
import { RatingStars, StatusBadge } from "@/components/feedback/FeedbackBits";
import {
  EASE_OPTIONS, SUFFICIENT_OPTIONS, categoryLabel, typeLabel, whenFull, type FeedbackReply, type FeedbackRow,
} from "@/lib/platformFeedback";
import { cn } from "@/lib/utils";


function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-sm">{children}</dd></div>;
}

/** The original submission: every field the person wrote, in one readable card. */
export function SubmissionCard({ f, heading }: { f: FeedbackRow; heading?: React.ReactNode }) {
  const ctx = f.feature_context ?? {};
  const ease = EASE_OPTIONS.find((o) => o.key === ctx.ease)?.label;
  const tools = SUFFICIENT_OPTIONS.find((o) => o.key === ctx.tools_sufficient)?.label;
  return (
    <article className="space-y-4 rounded-lg border bg-card p-5" aria-label="Original feedback">
      {heading}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <RatingStars value={f.rating} />
        <StatusBadge status={f.status} />
        <span className="text-xs text-muted-foreground" title={whenFull(f.created_at)}>Sent {whenFull(f.created_at)}</span>
      </div>
      <h3 className="break-words text-lg font-semibold">{f.title}</h3>
      <dl className="space-y-3">
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Field label="About">{categoryLabel(f.category, f.audience)}</Field>
          <Field label="Type">{typeLabel(f.feedback_type)}</Field>
        </div>
        <Field label="Message">{f.message}</Field>
        {f.improvement_suggestion && <Field label="Improve first">{f.improvement_suggestion}</Field>}
        {f.goal_context && <Field label="Was trying to">{f.goal_context}</Field>}
        {ease && <Field label="Ease of guiding students">{ease}</Field>}
        {ctx.needs_most && <Field label="Workflow needing most improvement">{categoryLabel(ctx.needs_most, "mentor")}</Field>}
        {tools && <Field label="Tools sufficient?">{tools}</Field>}
        {ctx.wanted_capability && <Field label="Wanted capability">{ctx.wanted_capability}</Field>}
      </dl>
    </article>
  );
}

/** Admin replies in time order, clearly different from the person's own message. */
export function ReplyList({ replies }: { replies: FeedbackReply[] }) {
  if (replies.length === 0) return null;
  return (
    <ol className="space-y-3" aria-label="Replies from the CONTRIVE8 team">
      {replies.map((r) => (
        <li key={r.id} className="flex gap-3">
          <Avatar className="mt-1 h-9 w-9 shrink-0 ring-2 ring-primary/30">
            <AvatarImage src={r.admin.avatar_url || undefined} alt="" />
            <AvatarFallback className="bg-primary/10 text-primary"><Shield className="h-4 w-4" aria-hidden /></AvatarFallback>
          </Avatar>
          <div className={cn("min-w-0 flex-1 rounded-lg rounded-tl-sm border border-primary/30 bg-primary/5 p-4")}>
            <div className="mb-1 flex flex-wrap items-center gap-x-2 text-sm">
              <span className="font-semibold">{r.admin.id ? (
                <PersonLink person={{ id: r.admin.id, username: r.admin.username, full_name: r.admin.name }} className="hover:underline">{r.admin.name}</PersonLink>
              ) : r.admin.name}</span>
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">CONTRIVE8 Admin</span>
              <time dateTime={r.created_at} className="text-xs text-muted-foreground" title={whenFull(r.created_at)}>{whenFull(r.created_at)}</time>
            </div>
            <p className="whitespace-pre-wrap break-words text-sm">{r.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
