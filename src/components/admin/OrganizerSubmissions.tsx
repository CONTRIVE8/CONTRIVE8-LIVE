import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, CheckCircle, ExternalLink, FileText, Trash2, ShieldCheck, Trophy } from "lucide-react";
import { format } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog, EmptyBlock, ErrorBlock, LoadingBlock, PaginationBar, formatWhen } from "@/components/admin/AdminUI";
import { SubmissionStatusBadge } from "@/components/organizer/StatusBadge";
import EventPreview from "@/components/organizer/EventPreview";
import { documentLink, useAdminOrganizer, useAdminOrganizers, useAdminSubmission, useAdminSubmissionActions, useAdminSubmissions } from "@/hooks/useOrganizer";
import { fromRow, inReview, REVIEW_SECTIONS, sectionLabel, STATUS_META, type SubmissionStatus } from "@/lib/organizerRules";
import { useToast } from "@/hooks/use-toast";
import { PAGE_SIZE } from "@/lib/adminUtils";

type Decision = "approve" | "reject" | "request_changes" | "unpublish" | "restore";
const COPY: Record<Decision, { title: string; confirm: string; destructive?: boolean; required: boolean; hint: string; body: string }> = {
  approve: { title: "Approve and publish", confirm: "Approve & publish", required: false, hint: "Optional note for the organizer", body: "The hackathon goes live on HackRadar and the organizer is notified." },
  reject: { title: "Reject this hackathon", confirm: "Reject", destructive: true, required: true, hint: "Tell the organizer why it was not approved", body: "The organizer sees your reason and can edit and submit again." },
  request_changes: { title: "Request changes", confirm: "Request changes", required: true, hint: "What should the organizer fix?", body: "The organizer is notified with your message and can resubmit after fixing it." },
  unpublish: { title: "Suspend on HackRadar", confirm: "Suspend", destructive: true, required: true, hint: "Why is it being taken down? The organizer sees this.", body: "The listing is hidden and registration is closed. Existing registrations and the event are kept, and you can restore it later." },
  restore: { title: "Restore to HackRadar", confirm: "Restore", required: false, hint: "Optional note for the organizer", body: "The listing goes back on HackRadar and registration reopens." },
};

function Detail({ id, onBack }: { id: string; onBack: () => void }) {
  const q = useAdminSubmission(id); const { review, verifyOrganizer } = useAdminSubmissionActions(); const { toast } = useToast();
  const { startReview } = useAdminSubmissionActions();
  const [decision, setDecision] = useState<Decision | null>(null); const [verify, setVerify] = useState<boolean | null>(null);
  const [verifyWith, setVerifyWith] = useState(true); const [sections, setSections] = useState<string[]>([]); const [internal, setInternal] = useState("");
  if (q.isLoading) return <LoadingBlock label="Loading submission" />;
  if (q.isError || !q.data) return <ErrorBlock error={q.error} onRetry={() => void q.refetch()} />;
  const { submission: s, problems, organizer_problems: orgProblems, flags, reviewer, owner, organizer: org, other_events, managers, history } = q.data;
  const draft = fromRow(s); const status = s.status as SubmissionStatus;
  const openOrgDoc = async () => { try { window.open(await documentLink(org.supporting_doc_path), "_blank", "noopener,noreferrer"); } catch { toast({ variant: "destructive", title: "Couldn't open the document" }); } };
  const blockers: string[] = [...(orgProblems ?? []), ...(problems ?? [])];
  const openDoc = async () => { try { window.open(await documentLink(s.document_path), "_blank", "noopener,noreferrer"); } catch { toast({ variant: "destructive", title: "Couldn't open the document" }); } };
  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack} className="gap-2"><ArrowLeft className="h-4 w-4" />All submissions</Button>
      <div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-semibold">{s.title || "Untitled"}</h2><SubmissionStatusBadge status={status} /></div>
      {reviewer && inReview(status) && <p className="text-xs text-muted-foreground" data-testid="reviewer">Being reviewed by {reviewer.full_name ?? "an admin"}</p>}
      {flags?.length > 0 && <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm" data-testid="review-flags"><p className="font-medium">Things to check</p><p className="text-xs text-muted-foreground mb-1">Prompts for you, not a verdict.</p><ul className="list-disc pl-5">{flags.map((f: { code: string; text: string }) => <li key={f.code}>{f.text}</li>)}</ul></div>}
      {s.review_note && <p className="text-sm rounded-md bg-muted px-3 py-2"><span className="font-medium">Last decision note:</span> {s.review_note}</p>}

      {inReview(status) && blockers.length > 0 && <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"><p className="font-medium flex items-center gap-1"><AlertTriangle className="h-4 w-4" />Not ready to publish</p><ul className="list-disc pl-5">{blockers.map((p: string) => <li key={p}>{p}</li>)}</ul></div>}

      <div className="flex flex-wrap gap-2" role="group" aria-label="Decision">
        {status === "pending_review" && <Button onClick={() => startReview.mutate(id)} disabled={startReview.isPending} className="gap-1" data-testid="start-review">Start review</Button>}
        {status === "under_review" && <><Button onClick={() => setDecision("approve")} disabled={blockers.length > 0} className="gap-1"><CheckCircle className="h-4 w-4" />Approve & publish</Button><Button variant="outline" onClick={() => setDecision("request_changes")}>Request changes</Button><Button variant="destructive" onClick={() => setDecision("reject")}>Reject</Button></>}
        {s.published_hackathon_id && status === "approved" && <Button variant="destructive" onClick={() => setDecision("unpublish")}>Suspend</Button>}
        {status === "unpublished" && <Button onClick={() => setDecision("restore")} data-testid="restore">Restore</Button>}
        {status === "approved" && s.published_hackathon_id && <p className="text-xs text-muted-foreground self-center">Live. A newer version from the organizer would appear here for review.</p>}
        {s.document_path && <Button variant="outline" onClick={openDoc} className="gap-1"><FileText className="h-4 w-4" />Rules PDF</Button>}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <Card><CardHeader className="pb-2"><CardTitle className="text-base">What participants will see</CardTitle></CardHeader><CardContent><EventPreview d={draft} organizer={org?.org_name ?? "Unknown organizer"} />
          <dl className="mt-4 grid gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-2"><dt>Submitted</dt><dd>{formatWhen(s.submitted_at)}</dd><dt>Registration</dt><dd>{s.registration_mode === "external" ? `external: ${s.external_url}` : "on CONTRIVE8"}</dd><dt>Contact</dt><dd>{s.contact_email ?? "—"}</dd>{draft.eligibility_text && <><dt>Eligibility</dt><dd>{draft.eligibility_text}</dd></>}</dl></CardContent></Card>
        <div className="space-y-4">
          <Card><CardHeader className="pb-2"><CardTitle className="text-base">Organizer</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">
            {org ? <>
              <p className="flex flex-wrap items-center gap-2 font-medium">{org.org_name}{org.is_verified && <Badge className="bg-success/10 text-success border-0 gap-1"><ShieldCheck className="h-3 w-3" />Verified</Badge>}</p>
              <p className="capitalize text-muted-foreground">{org.org_type}{org.city ? ` · ${org.city}` : ""}</p>{org.description && <p className="whitespace-pre-wrap text-muted-foreground">{org.description}</p>}
              {org.website && <a className="inline-flex items-center gap-1 text-primary hover:underline break-all" href={org.website} target="_blank" rel="noopener noreferrer">{org.website}<ExternalLink className="h-3 w-3 shrink-0" /></a>}
              <p className="text-muted-foreground break-all">{[org.contact_name, org.contact_email, org.contact_phone].filter(Boolean).join(" · ")}</p>
              {org.social_links?.length > 0 && <p className="text-xs break-all space-x-2">{org.social_links.map((u: string) => <a key={u} className="text-primary hover:underline" href={u} target="_blank" rel="noopener noreferrer nofollow">{u}</a>)}</p>}
              {org.previous_events && <p className="text-xs text-muted-foreground whitespace-pre-wrap"><span className="font-medium text-foreground">Previous events:</span> {org.previous_events}</p>}
              {org.supporting_doc_path && <Button size="sm" variant="outline" className="gap-1" onClick={openOrgDoc} data-testid="org-doc"><FileText className="h-4 w-4" />{org.supporting_doc_name ?? "Supporting document"}</Button>}
              {org.is_verified && <Button size="sm" variant="outline" className="gap-1" onClick={() => setVerify(false)}>Remove verification</Button>}
            </> : <p className="text-muted-foreground">No organizer profile.</p>}
            <p className="text-xs text-muted-foreground border-t border-border pt-2">Account: {owner?.full_name ?? "—"}{owner?.username ? ` (@${owner.username})` : ""}{owner?.college ? ` · ${owner.college}` : ""}<br />Joined {owner?.created_at ? format(new Date(owner.created_at), "MMM yyyy") : "—"} · {other_events} other approved event{other_events === 1 ? "" : "s"}</p>
            {managers?.length > 0 && <p className="text-xs text-muted-foreground">Co-organizers: {managers.map((m: { full_name?: string; username?: string }) => m.full_name || m.username).join(", ")}</p>}
          </CardContent></Card>
          <Card><CardHeader className="pb-2"><CardTitle className="text-base">Review history</CardTitle></CardHeader><CardContent>{history?.length ? <ul className="space-y-2 text-xs" data-testid="admin-history">{history.map((h: { id: number; action: string; actor: string | null; actor_role: string; created_at: string; message: string | null; internal_note: string | null; sections: string[]; version: number | null }) => <li key={h.id}><span className="font-medium">{h.action.replace(/_/g, " ")}</span> · {h.actor ?? h.actor_role} · {formatWhen(h.created_at)}{h.version ? ` · v${h.version}` : ""}{h.message && <p className="text-muted-foreground">{h.message}</p>}{h.sections?.length > 0 && <p>Sections: {h.sections.map(sectionLabel).join(", ")}</p>}{h.internal_note && <p className="italic text-muted-foreground">Internal: {h.internal_note}</p>}</li>)}</ul> : <p className="text-xs text-muted-foreground">No history yet.</p>}</CardContent></Card>
        </div>
      </div>

      {decision && <ConfirmDialog open onOpenChange={(o) => !o && setDecision(null)} title={`${COPY[decision].title}: “${s.title}”`} description={COPY[decision].body} confirmLabel={COPY[decision].confirm} destructive={COPY[decision].destructive}
        requireReason={COPY[decision].required} reasonHint={COPY[decision].hint} busy={review.isPending}
        onConfirm={(reason) => review.mutate({ id, decision, note: reason || undefined, sections: decision === "request_changes" ? sections : [], internalNote: internal, ...(decision === "approve" && org && !org.is_verified ? { verifyOrganizer: verifyWith } : {}) }, { onSuccess: () => { setDecision(null); setSections([]); setInternal(""); } })}>
        {decision === "approve" && org && !org.is_verified && <label className="flex items-start gap-2 text-sm" data-testid="verify-with-event"><input type="checkbox" className="mt-1" checked={verifyWith} onChange={(e) => setVerifyWith(e.target.checked)} /><span>Also verify <b>{org.org_name}</b> as an organizer. Both are reviewed together; the organizer is never asked to wait for verification.</span></label>}
        {decision === "request_changes" && <fieldset className="space-y-1"><legend className="text-sm font-medium">Which sections need work? (optional)</legend><div className="flex flex-wrap gap-2">{REVIEW_SECTIONS.map((x) => <button type="button" key={x.key} aria-pressed={sections.includes(x.key)} onClick={() => setSections(sections.includes(x.key) ? sections.filter((k) => k !== x.key) : [...sections, x.key])} className={`rounded-full border px-2.5 py-1 text-xs ${sections.includes(x.key) ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>{x.label}</button>)}</div></fieldset>}
        <div className="space-y-1"><label htmlFor="internal-note" className="text-sm font-medium">Internal note (optional, only admins see it)</label><Textarea id="internal-note" rows={2} maxLength={1000} value={internal} onChange={(e) => setInternal(e.target.value)} /></div>
      </ConfirmDialog>}
      {verify !== null && org && <ConfirmDialog open onOpenChange={(o) => !o && setVerify(null)} title={verify ? `Verify ${org.org_name}?` : `Remove verification from ${org.org_name}?`} description="The Verified organizer badge is shown on their events. The change is logged."
        confirmLabel={verify ? "Verify" : "Remove"} requireReason={!verify} reasonHint={verify ? "Optional: how you checked" : "Why?"} busy={verifyOrganizer.isPending} onConfirm={(reason) => verifyOrganizer.mutate({ user: s.owner_id, verified: verify, note: reason || undefined }, { onSuccess: () => setVerify(null) })} />}
    </div>
  );
}

/** The Organizer Portal queue inside Hackathon Management. */
export default function OrganizerSubmissions() {
  const [params, setParams] = useSearchParams(); const open = params.get("review");
  const [status, setStatus] = useState("open"); const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState(""); const [q, setQ] = useState(""); const [sort, setSort] = useState("newest");
  const list = useAdminSubmissions(status, Math.floor(offset / PAGE_SIZE), PAGE_SIZE, q, sort);
  useEffect(() => { setOffset(0); }, [status, q, sort]);
  useEffect(() => { const t = setTimeout(() => setQ(search), 300); return () => clearTimeout(t); }, [search]);
  const close = () => { const p = new URLSearchParams(params); p.delete("review"); setParams(p, { replace: true }); };
  if (open) return <Detail id={open} onBack={close} />;
  const rows = list.data?.rows ?? [];
  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row gap-2">
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by title, organizer or @username" aria-label="Search submissions" className="sm:max-w-xs" />
        <Select value={status} onValueChange={setStatus}><SelectTrigger className="sm:w-52" aria-label="Filter submissions"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="open">Needs review</SelectItem><SelectItem value="pending_review">Pending</SelectItem>{(["under_review", "changes_requested", "approved", "rejected", "unpublished", "draft"] as SubmissionStatus[]).map((x) => <SelectItem key={x} value={x}>{STATUS_META[x].label}</SelectItem>)}<SelectItem value="all">All submissions</SelectItem></SelectContent></Select>
        <Select value={sort} onValueChange={setSort}><SelectTrigger className="sm:w-44" aria-label="Sort submissions"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="newest">Newest first</SelectItem><SelectItem value="oldest">Oldest first</SelectItem><SelectItem value="start_date">Event date</SelectItem><SelectItem value="title">Title A–Z</SelectItem></SelectContent></Select>
      </div>
      {list.isError ? <ErrorBlock error={list.error} onRetry={() => void list.refetch()} /> : list.isLoading ? <LoadingBlock label="Loading submissions" />
        : rows.length === 0 ? <EmptyBlock icon={Trophy} title={status === "open" && !q ? "Nothing is waiting for review" : "No submissions match"} hint="Hackathons that organizers submit from HackRadar appear here." />
        : <div className={list.isFetching ? "opacity-70" : ""}><ul className="space-y-3">{rows.map((r) => (
          <li key={r.id}><Card className="border-border/50"><CardContent className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex-1 min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="font-medium truncate">{r.title || "Untitled"}</h3><SubmissionStatusBadge status={r.status} />{r.organizer?.verified && <Badge className="bg-success/10 text-success border-0 text-xs gap-1"><ShieldCheck className="h-3 w-3" />Verified organizer</Badge>}</div>
              <p className="text-xs text-muted-foreground mt-1">{r.organizer?.name ?? "No organizer profile"}{r.reviewer?.full_name && r.status === "under_review" ? ` · reviewer ${r.reviewer.full_name}` : ""} · @{r.owner?.username ?? "unknown"} · {r.submitted_at ? `submitted ${formatWhen(r.submitted_at)}` : `updated ${formatWhen(r.updated_at)}`} · {r.mode} · {r.registration_mode === "external" ? "external registration" : "registers on CONTRIVE8"}</p></div>
            <Button size="sm" onClick={() => { const p = new URLSearchParams(params); p.set("review", r.id); setParams(p); }}>{r.status === "pending_review" || r.status === "under_review" ? "Review" : "Open"}</Button>
          </CardContent></Card></li>))}</ul><PaginationBar total={list.data?.total ?? 0} offset={offset} size={PAGE_SIZE} shown={rows.length} onPage={setOffset} disabled={list.isFetching} /></div>}
    </div>
  );
}

/** One organizer: everything an admin can see about them, their events, and the button to remove them. */
function OrganizerDetail({ user, onBack }: { user: string; onBack: () => void }) {
  const q = useAdminOrganizer(user); const { deleteOrganizer, verifyOrganizer } = useAdminSubmissionActions(); const { toast } = useToast(); const [params, setParams] = useSearchParams();
  const [removing, setRemoving] = useState(false); const [unverify, setUnverify] = useState(false);
  if (q.isLoading) return <LoadingBlock label="Loading organizer" />;
  if (q.isError || !q.data) return <div className="space-y-3"><Button variant="ghost" size="sm" onClick={onBack} className="gap-2"><ArrowLeft className="h-4 w-4" />All organizers</Button><ErrorBlock error={q.error} onRetry={() => void q.refetch()} /></div>;
  const { organizer: o, owner, events, problems } = q.data; const liveCount = events.filter((e) => e.live).length;
  const openDoc = async () => { try { window.open(await documentLink(o.supporting_doc_path!), "_blank", "noopener,noreferrer"); } catch { toast({ variant: "destructive", title: "Couldn't open the document" }); } };
  const openEvent = (id: string) => { const p = new URLSearchParams(params); p.delete("organizer"); p.set("review", id); setParams(p); };
  return (
    <div className="space-y-4" data-testid="organizer-detail">
      <Button variant="ghost" size="sm" onClick={onBack} className="gap-2"><ArrowLeft className="h-4 w-4" />All organizers</Button>
      <div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-semibold">{o.org_name}</h2><Badge variant="outline" className="capitalize">{o.org_type}</Badge>{o.is_verified && <Badge className="bg-success/10 text-success border-0 gap-1"><ShieldCheck className="h-3 w-3" />Verified</Badge>}</div>
      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <Card><CardHeader className="pb-2"><CardTitle className="text-base">Organizer details</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
          {o.description && <p className="whitespace-pre-wrap text-muted-foreground">{o.description}</p>}
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[9rem_1fr] break-all">
            <dt className="text-muted-foreground">Contact person</dt><dd>{o.contact_name || "—"}</dd><dt className="text-muted-foreground">Email</dt><dd>{o.contact_email || "—"}</dd><dt className="text-muted-foreground">Phone</dt><dd>{o.contact_phone || "—"}</dd>
            <dt className="text-muted-foreground">City</dt><dd>{o.city || "—"}</dd>
            <dt className="text-muted-foreground">Website</dt><dd>{o.website ? <a className="inline-flex items-center gap-1 text-primary hover:underline" href={o.website} target="_blank" rel="noopener noreferrer nofollow">{o.website}<ExternalLink className="h-3 w-3 shrink-0" /></a> : "—"}</dd>
            <dt className="text-muted-foreground">Social links</dt><dd className="space-y-0.5">{o.social_links?.length ? o.social_links.map((u) => <a key={u} className="block text-primary hover:underline" href={u} target="_blank" rel="noopener noreferrer nofollow">{u}</a>) : "—"}</dd>
            <dt className="text-muted-foreground">Previous events</dt><dd className="whitespace-pre-wrap">{o.previous_events || "—"}</dd>
            <dt className="text-muted-foreground">Joined</dt><dd>{formatWhen(o.created_at)}</dd>
          </dl>
          {o.supporting_doc_path && <Button size="sm" variant="outline" className="gap-1" onClick={openDoc} data-testid="org-doc"><FileText className="h-4 w-4" />{o.supporting_doc_name ?? "Supporting document"}</Button>}
          {problems?.length > 0 && <p className="text-xs text-muted-foreground border-t border-border pt-2">Profile still missing: {problems.join("; ")}</p>}
        </CardContent></Card>
        <div className="space-y-4">
          <Card><CardHeader className="pb-2"><CardTitle className="text-base">Account</CardTitle></CardHeader><CardContent className="text-sm text-muted-foreground">{owner?.full_name ?? "—"}{owner?.username ? ` (@${owner.username})` : ""}{owner?.college ? <><br />{owner.college}</> : null}<br />Joined {owner?.created_at ? format(new Date(owner.created_at), "MMM yyyy") : "—"}</CardContent></Card>
          <Card><CardHeader className="pb-2"><CardTitle className="text-base">Hackathons ({events.length})</CardTitle></CardHeader><CardContent>{events.length === 0 ? <p className="text-xs text-muted-foreground">No hackathons yet.</p> : <ul className="space-y-2 text-sm">{events.map((e) => <li key={e.id} className="flex items-center justify-between gap-2"><button type="button" onClick={() => openEvent(e.id)} className="text-left text-primary hover:underline truncate">{e.title || "Untitled"}</button><SubmissionStatusBadge status={e.status} /></li>)}</ul>}</CardContent></Card>
          <Card className="border-destructive/30"><CardHeader className="pb-2"><CardTitle className="text-base">Remove organizer</CardTitle></CardHeader><CardContent className="space-y-2 text-sm"><p className="text-xs text-muted-foreground">Deletes the organizer profile. Their hackathons, applications and review history are kept; events waiting for review go back to drafts. They are told why and can create a new profile.</p>
            {liveCount > 0 && <p className="text-xs text-warning" data-testid="live-warning">{liveCount} hackathon(s) are live on HackRadar. Suspend them first.</p>}
            <div className="flex flex-wrap gap-2"><Button variant="destructive" size="sm" onClick={() => setRemoving(true)} disabled={liveCount > 0} data-testid="delete-organizer" className="gap-1"><Trash2 className="h-4 w-4" />Delete organizer</Button>
              {o.is_verified && <Button variant="outline" size="sm" onClick={() => setUnverify(true)}>Remove verification</Button>}</div></CardContent></Card>
        </div>
      </div>
      {removing && <ConfirmDialog open onOpenChange={(x) => !x && setRemoving(false)} title={`Delete ${o.org_name}?`} description="The organizer profile is deleted and the person is notified with your reason." confirmLabel="Delete organizer" destructive requireReason reasonHint="Why is this organizer being removed? The person sees this." busy={deleteOrganizer.isPending}
        onConfirm={(reason) => deleteOrganizer.mutate({ user, reason }, { onSuccess: () => { setRemoving(false); onBack(); } })} />}
      {unverify && <ConfirmDialog open onOpenChange={(x) => !x && setUnverify(false)} title={`Remove verification from ${o.org_name}?`} description="The Verified badge is removed from their events. The change is logged." confirmLabel="Remove" requireReason reasonHint="Why?" busy={verifyOrganizer.isPending}
        onConfirm={(reason) => verifyOrganizer.mutate({ user, verified: false, note: reason }, { onSuccess: () => setUnverify(false) })} />}
    </div>
  );
}

/** Organizers: a plain list. Click one to see their details; nobody waits for verification (it happens with the first hackathon's review). */
export function OrganizerProfiles() {
  const [params, setParams] = useSearchParams(); const open = params.get("organizer");
  const [offset, setOffset] = useState(0);
  const list = useAdminOrganizers("all", Math.floor(offset / PAGE_SIZE), PAGE_SIZE);
  const rows = list.data?.rows ?? [];
  const show = (id: string | null) => { const p = new URLSearchParams(params); p.set("tab", "organizers"); if (id) p.set("organizer", id); else p.delete("organizer"); setParams(p); };
  if (open) return <OrganizerDetail user={open} onBack={() => show(null)} />;
  return (
    <div className="space-y-4">
      {list.isError ? <ErrorBlock error={list.error} onRetry={() => void list.refetch()} /> : list.isLoading ? <LoadingBlock label="Loading organizers" />
        : rows.length === 0 ? <EmptyBlock icon={ShieldCheck} title="No organizers yet" hint="Organizers appear here as soon as they create a profile." />
        : <div className={list.isFetching ? "opacity-70" : ""}><ul className="space-y-3">{rows.map((o) => (
          <li key={o.user_id}><Card className="border-border/50 cursor-pointer transition-colors hover:bg-muted/30" data-testid="organizer-row"><button type="button" className="w-full text-left" onClick={() => show(o.user_id)} aria-label={`Open ${o.org_name}`}><CardContent className="p-4 space-y-1">
              <div className="flex flex-wrap items-center gap-2"><h3 className="font-medium">{o.org_name}</h3><Badge variant="outline" className="capitalize">{o.org_type}</Badge>{o.is_verified && <Badge className="bg-success/10 text-success border-0 text-xs gap-1"><ShieldCheck className="h-3 w-3" />Verified</Badge>}</div>
              {o.description && <p className="text-sm text-muted-foreground line-clamp-2">{o.description}</p>}
              <p className="text-xs text-muted-foreground break-all">{[o.city, o.contact_email, o.contact_phone].filter(Boolean).join(" · ")}</p>
              <p className="text-xs text-muted-foreground">@{o.owner?.username ?? "unknown"}{o.owner?.college ? ` · ${o.owner.college}` : ""} · joined {formatWhen(o.created_at)} · {o.events} event{o.events === 1 ? "" : "s"} ({o.approved_events} approved)</p>
          </CardContent></button></Card></li>))}</ul><PaginationBar total={list.data?.total ?? 0} offset={offset} size={PAGE_SIZE} shown={rows.length} onPage={setOffset} disabled={list.isFetching} /></div>}
    </div>
  );
}
