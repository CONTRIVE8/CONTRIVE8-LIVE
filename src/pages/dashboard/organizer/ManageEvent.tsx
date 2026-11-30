import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, Bookmark, CheckCheck, Download, Eye, Loader2, Megaphone, MousePointerClick, Trash2, Trophy, UserCheck, Users, UserX, Search, Plus, ChevronDown, ChevronUp, Hourglass } from "lucide-react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AppStatusBadge, SubmissionStatusBadge } from "@/components/organizer/StatusBadge";
import { useAnnouncements, useEventApplications, useEventControls, useEventManagers, useEventStats, useEventTeams, useResults, useSubmission, type ResultRow } from "@/hooks/useOrganizer";
import { applicationsCsv, filterApplications, type AppStatus, type ApplicationRow, type Question } from "@/lib/organizerRules";
import { useAuth } from "@/contexts/AuthContext";

const toLocalInput = (iso?: string | null) => { if (!iso) return ""; const d = new Date(iso); const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const Stat = ({ icon: I, label, value }: { icon: React.ElementType; label: string; value: React.ReactNode }) => <Card><CardContent className="p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground"><I className="h-3.5 w-3.5" aria-hidden />{label}</div><p className="mt-1 text-2xl font-bold">{value}</p></CardContent></Card>;
const Loading = () => <div className="flex justify-center py-10" aria-busy="true"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
const Failed = ({ onRetry, what }: { onRetry: () => void; what: string }) => <div className="text-center py-8 space-y-2"><AlertTriangle className="h-7 w-7 mx-auto text-muted-foreground" /><p className="text-sm">Couldn't load {what}.</p><Button size="sm" variant="outline" onClick={onRetry}>Retry</Button></div>;

function Overview({ hid }: { hid: string }) {
  const stats = useEventStats(hid); const { registration } = useEventControls(hid);
  const [open, setOpen] = useState<boolean | null>(null); const [deadline, setDeadline] = useState<string | null>(null); const [cap, setCap] = useState<string | null>(null);
  if (stats.isLoading) return <Loading />; if (stats.isError || !stats.data) return <Failed what="the numbers" onRetry={() => void stats.refetch()} />;
  const s = stats.data; const by = s.by_status ?? {};
  const o = open ?? s.registration_open; const dl = deadline ?? toLocalInput(s.registration_deadline); const c = cap ?? (s.capacity ? String(s.capacity) : "");
  const max = Math.max(1, ...s.daily.map((x) => x.n));
  const save = () => registration.mutate({ deadline: dl ? new Date(dl).toISOString() : null, open: o, capacity: c.trim() ? Number(c) : null }, { onSuccess: () => { setOpen(null); setDeadline(null); setCap(null); } });
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat icon={Users} label="Participants" value={`${s.participants}${s.capacity ? ` / ${s.capacity}` : ""}`} /><Stat icon={Hourglass} label="To review" value={by.submitted ?? 0} />
        <Stat icon={Eye} label="Page views" value={s.views} /><Stat icon={Bookmark} label="Saves" value={s.saves} />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><Stat icon={UserCheck} label="Shortlisted" value={by.shortlisted ?? 0} /><Stat icon={CheckCheck} label="Accepted" value={by.accepted ?? 0} /><Stat icon={Users} label="Solo / Teams" value={`${s.solo} / ${s.teams}`} /><Stat icon={MousePointerClick} label="Register clicks" value={s.register_clicks} /></div>
      <Card><CardHeader className="pb-2"><CardTitle className="text-base">Registrations, last 30 days</CardTitle></CardHeader><CardContent>
        {s.daily.length === 0 ? <p className="text-sm text-muted-foreground">No registrations in the last 30 days.</p> : <div className="flex items-end gap-1 h-24" role="img" aria-label={`Daily registrations: ${s.daily.map((x) => `${x.day}: ${x.n}`).join(", ")}`}>{s.daily.map((x) => <div key={x.day} className="flex-1 min-w-[6px] rounded-t bg-primary/70" style={{ height: `${Math.max(8, (x.n / max) * 100)}%` }} title={`${x.day}: ${x.n}`} />)}</div>}</CardContent></Card>
      <Card><CardHeader className="pb-2"><CardTitle className="text-base">Registration & deadline</CardTitle></CardHeader><CardContent className="space-y-4">
        <label className="flex items-center justify-between rounded-lg border border-border p-3 text-sm"><span><span className="font-medium">Registration is {o ? "open" : "closed"}</span><span className="block text-xs text-muted-foreground">Close it early, or reopen it, without a new review.</span></span><Switch checked={o} onCheckedChange={setOpen} aria-label="Registration open" /></label>
        <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-1.5"><Label htmlFor="m-dl">Registration deadline</Label><Input id="m-dl" type="datetime-local" value={dl} onChange={(e) => setDeadline(e.target.value)} /><p className="text-xs text-muted-foreground">Cannot be later than the event end.</p></div>
          <div className="space-y-1.5"><Label htmlFor="m-cap">Capacity (people)</Label><Input id="m-cap" type="number" min={1} value={c} onChange={(e) => setCap(e.target.value)} placeholder="No limit" /><p className="text-xs text-muted-foreground">Cannot be lower than who has registered.</p></div></div>
        <Button onClick={save} disabled={registration.isPending || (open === null && deadline === null && cap === null)}>{registration.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save settings</Button>
      </CardContent></Card>
    </div>
  );
}

function ReviewDialog({ open, count, status, onClose, onConfirm, busy }: { open: boolean; count: number; status: AppStatus; onClose: () => void; onConfirm: (note: string) => void; busy: boolean }) {
  const [note, setNote] = useState("");
  const label = { shortlisted: "Shortlist", rejected: "Reject", accepted: "Accept", waitlisted: "Waitlist", submitted: "Reset" }[status as string] ?? "Update";
  return <Dialog open={open} onOpenChange={(o) => !o && onClose()}><DialogContent><DialogHeader><DialogTitle>{label} {count} application{count === 1 ? "" : "s"}?</DialogTitle><DialogDescription>Each applicant, and every member of a team, is notified. An optional note is shown to them.</DialogDescription></DialogHeader>
    <Textarea aria-label="Note to applicants" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder={status === "rejected" ? "Why? (optional, but kind)" : "Optional note"} />
    <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant={status === "rejected" ? "destructive" : "default"} disabled={busy} onClick={() => onConfirm(note)}>{busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}{label}</Button></DialogFooter></DialogContent></Dialog>;
}

function Applications({ hid, questions, title }: { hid: string; questions: Question[]; title: string }) {
  const { applications, isLoading, isError, refetch, review } = useEventApplications(hid);
  const [status, setStatus] = useState<AppStatus | "all">("all"); const [q, setQ] = useState(""); const [sel, setSel] = useState<string[]>([]); const [openId, setOpenId] = useState<string | null>(null);
  const [pending, setPending] = useState<{ ids: string[]; status: AppStatus } | null>(null);
  const rows = useMemo(() => filterApplications(applications, { status, q }), [applications, status, q]);
  if (isLoading) return <Loading />; if (isError) return <Failed what="applications" onRetry={() => void refetch()} />;
  const exportCsv = () => {
    const blob = new Blob(["﻿" + applicationsCsv(rows, questions)], { type: "text/csv;charset=utf-8" }); const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = `${title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "hackathon"}-applications.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const allSel = rows.length > 0 && rows.every((r) => sel.includes(r.id));
  const act = (ids: string[], s: AppStatus) => setPending({ ids, status: s });
  const counts = applications.reduce<Record<string, number>>((m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }), {});
  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row gap-3 lg:items-center">
        <div className="relative flex-1"><Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden /><Input aria-label="Search applicants" className="pl-9" placeholder="Search name, username, team or college" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select aria-label="Filter by status" className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={status} onChange={(e) => setStatus(e.target.value as AppStatus | "all")}>
          <option value="all">All ({applications.length})</option>{(["submitted", "shortlisted", "waitlisted", "accepted", "rejected", "withdrawn"] as AppStatus[]).map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)} ({counts[s] ?? 0})</option>)}</select>
        <Button variant="outline" onClick={exportCsv} disabled={rows.length === 0} className="gap-2"><Download className="h-4 w-4" />Export CSV</Button>
      </div>
      {sel.length > 0 && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2 text-sm" role="region" aria-label="Bulk actions"><span className="px-2 font-medium">{sel.length} selected</span><Button size="sm" onClick={() => act(sel, "shortlisted")}>Shortlist</Button><Button size="sm" variant="outline" onClick={() => act(sel, "accepted")}>Accept</Button><Button size="sm" variant="outline" onClick={() => act(sel, "waitlisted")}>Waitlist</Button><Button size="sm" variant="destructive" onClick={() => act(sel, "rejected")}>Reject</Button><Button size="sm" variant="ghost" onClick={() => setSel([])}>Clear</Button></div>}
      {applications.length === 0 ? <Card className="border-dashed"><CardContent className="p-10 text-center text-sm text-muted-foreground">No one has registered yet. Share your event page to get registrations.</CardContent></Card>
        : rows.length === 0 ? <p className="text-sm text-muted-foreground text-center py-8">No applications match.</p>
        : <>
          <label className="flex items-center gap-2 text-xs text-muted-foreground px-1"><Checkbox checked={allSel} onCheckedChange={(v) => setSel(v ? rows.map((r) => r.id) : [])} aria-label="Select all shown" />Select all shown ({rows.length})</label>
          <ul className="space-y-2">{rows.map((r: ApplicationRow) => {
            const isOpen = openId === r.id; const name = r.applicant.full_name || r.applicant.username || "Unnamed";
            return <li key={r.id}><Card data-testid="application-row"><CardContent className="p-3 sm:p-4 space-y-2">
              <div className="flex items-start gap-3"><Checkbox className="mt-1" checked={sel.includes(r.id)} onCheckedChange={(v) => setSel(v ? [...sel, r.id] : sel.filter((x) => x !== r.id))} aria-label={`Select ${name}`} disabled={r.status === "withdrawn"} />
                <div className="flex-1 min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-medium truncate">{r.team_name ? `${r.team_name}` : name}</span>{r.team_name && <Badge variant="outline">Team · {r.participants}</Badge>}<AppStatusBadge status={r.status} /></div>
                  <p className="text-xs text-muted-foreground truncate">{r.team_name ? `Owner ${name}` : [r.applicant.username && `@${r.applicant.username}`, r.applicant.college].filter(Boolean).join(" · ")} · applied {format(new Date(r.created_at), "MMM d")}</p></div>
                <Button variant="ghost" size="icon" onClick={() => setOpenId(isOpen ? null : r.id)} aria-expanded={isOpen} aria-label={isOpen ? "Hide details" : "Show details"}>{isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</Button></div>
              {isOpen && <div className="rounded-lg bg-muted/40 p-3 text-sm space-y-2">
                {r.applicant.headline && <p className="text-muted-foreground">{r.applicant.headline}</p>}
                {r.members.length > 0 && <p><span className="font-medium">Members:</span> {r.members.map((m) => m.full_name || m.username).join(", ")}</p>}
                {r.contact && <p><span className="font-medium">Contact:</span> {r.contact}</p>}
                {questions.map((qq) => <p key={qq.id}><span className="font-medium">{qq.label}:</span> {r.answers?.[qq.id] || <span className="text-muted-foreground">—</span>}</p>)}
                {r.reviewer_note && <p><span className="font-medium">Your note:</span> {r.reviewer_note}</p>}
              </div>}
              {r.status !== "withdrawn" && <div className="flex flex-wrap gap-2 pl-7">
                {r.status !== "shortlisted" && <Button size="sm" variant="outline" className="gap-1" onClick={() => act([r.id], "shortlisted")}><UserCheck className="h-3.5 w-3.5" />Shortlist</Button>}
                {r.status !== "accepted" && <Button size="sm" variant="outline" onClick={() => act([r.id], "accepted")}>Accept</Button>}
                {r.status !== "waitlisted" && <Button size="sm" variant="ghost" onClick={() => act([r.id], "waitlisted")}>Waitlist</Button>}
                {r.status !== "rejected" && <Button size="sm" variant="ghost" className="text-destructive gap-1" onClick={() => act([r.id], "rejected")}><UserX className="h-3.5 w-3.5" />Reject</Button>}
              </div>}
            </CardContent></Card></li>;
          })}</ul></>}
      {pending && <ReviewDialog open count={pending.ids.length} status={pending.status} busy={review.isPending} onClose={() => setPending(null)} onConfirm={(note) => review.mutate({ ids: pending.ids, status: pending.status, note }, { onSuccess: () => { setPending(null); setSel([]); } })} />}
    </div>
  );
}

function Teams({ hid }: { hid: string }) {
  const t = useEventTeams(hid);
  if (t.isLoading) return <Loading />; if (t.isError) return <Failed what="teams" onRetry={() => void t.refetch()} />;
  if (!t.data?.length) return <Card className="border-dashed"><CardContent className="p-10 text-center text-sm text-muted-foreground">No teams yet. Teams appear here as participants create them on your event page.</CardContent></Card>;
  return <ul className="grid gap-3 sm:grid-cols-2">{t.data.map((x) => <li key={x.id}><Card><CardContent className="p-4 space-y-2">
    <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{x.name}</span><Badge variant="outline">{x.size}/{x.max_size}</Badge>{x.application_status ? <AppStatusBadge status={x.application_status as AppStatus} /> : <Badge variant="secondary">Not registered</Badge>}</div>
    <p className="text-xs text-muted-foreground">Owner: {x.owner?.full_name || x.owner?.username || "—"}</p>
    <p className="text-sm">{x.members.map((m) => m.full_name || m.username).join(", ")}</p></CardContent></Card></li>)}</ul>;
}

function Announcements({ hid }: { hid: string }) {
  const list = useAnnouncements(hid); const { announce, removeAnnouncement } = useEventControls(hid);
  const [title, setTitle] = useState(""); const [body, setBody] = useState("");
  const ok = title.trim().length >= 3 && body.trim().length >= 3;
  return <div className="space-y-4">
    <Card><CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><Megaphone className="h-4 w-4" />Post an announcement</CardTitle></CardHeader><CardContent className="space-y-3">
      <Input aria-label="Announcement title" placeholder="Title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /><Textarea aria-label="Announcement message" rows={4} maxLength={4000} placeholder="Message to everyone registered" value={body} onChange={(e) => setBody(e.target.value)} />
      <div className="flex items-center justify-between gap-2"><p className="text-xs text-muted-foreground">Shown on the event page. Everyone registered (and their team members) is notified.</p><Button disabled={!ok || announce.isPending} onClick={() => announce.mutate({ title, body }, { onSuccess: () => { setTitle(""); setBody(""); } })}>{announce.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Post</Button></div></CardContent></Card>
    {list.isLoading ? <Loading /> : list.isError ? <Failed what="announcements" onRetry={() => void list.refetch()} /> : (list.data?.length ?? 0) === 0 ? <p className="text-sm text-muted-foreground text-center">No announcements yet.</p>
      : <ul className="space-y-2">{list.data!.map((a) => <li key={a.id}><Card><CardContent className="p-3 flex items-start gap-3"><div className="flex-1 min-w-0"><p className="font-medium">{a.title}</p><p className="text-sm text-muted-foreground whitespace-pre-wrap">{a.body}</p><p className="text-xs text-muted-foreground mt-1">{format(new Date(a.created_at), "MMM d, yyyy h:mm a")}</p></div><Button variant="ghost" size="icon" aria-label={`Delete announcement ${a.title}`} onClick={() => removeAnnouncement.mutate(a.id)}><Trash2 className="h-4 w-4" /></Button></CardContent></Card></li>)}</ul>}
  </div>;
}

function Results({ hid, published }: { hid: string; published: boolean }) {
  const res = useResults(hid); const { results } = useEventControls(hid);
  const [rows, setRows] = useState<ResultRow[] | null>(null);
  if (res.isLoading) return <Loading />; if (res.isError) return <Failed what="results" onRetry={() => void res.refetch()} />;
  const cur = rows ?? res.data ?? [];
  const edit = (i: number, p: Partial<ResultRow>) => setRows(cur.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const valid = cur.every((r) => r.title.trim() && r.winner.trim());
  const save = (publish: boolean) => results.mutate({ rows: cur.map((r, i) => ({ rank: r.rank || i + 1, title: r.title.trim(), winner: r.winner.trim(), team_name: r.team_name?.trim() || null, prize: r.prize?.trim() || null, note: r.note?.trim() || null })), publish }, { onSuccess: () => setRows(null) });
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-2 justify-between"><p className="text-sm text-muted-foreground">{published ? "Results are public on your event page." : "Drafts are only visible to you until you publish."}</p><Badge variant={published ? "default" : "secondary"}>{published ? "Published" : "Draft"}</Badge></div>
    {cur.map((r, i) => <Card key={i}><CardContent className="p-3 grid gap-2 sm:grid-cols-[4rem_1fr_1fr_auto]"><Input aria-label={`Result ${i + 1} rank`} type="number" min={1} max={100} value={r.rank} onChange={(e) => edit(i, { rank: Number(e.target.value) })} /><Input aria-label={`Result ${i + 1} title`} placeholder="Winner / Runner-up / Best design" maxLength={80} value={r.title} onChange={(e) => edit(i, { title: e.target.value })} /><Input aria-label={`Result ${i + 1} winner`} placeholder="Winner name" maxLength={120} value={r.winner} onChange={(e) => edit(i, { winner: e.target.value })} /><Button variant="ghost" size="icon" aria-label={`Remove result ${i + 1}`} onClick={() => setRows(cur.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
      <Input className="sm:col-start-2" aria-label={`Result ${i + 1} team`} placeholder="Team (optional)" maxLength={120} value={r.team_name ?? ""} onChange={(e) => edit(i, { team_name: e.target.value })} /><Input aria-label={`Result ${i + 1} prize`} placeholder="Prize (optional)" maxLength={120} value={r.prize ?? ""} onChange={(e) => edit(i, { prize: e.target.value })} /></CardContent></Card>)}
    <div className="flex flex-wrap gap-2"><Button variant="outline" className="gap-1" disabled={cur.length >= 100} onClick={() => setRows([...cur, { rank: cur.length + 1, title: "", winner: "" }])}><Plus className="h-4 w-4" />Add a result</Button>
      <Button variant="secondary" disabled={!valid || results.isPending || (rows === null)} onClick={() => save(published)}>Save {published ? "changes" : "draft"}</Button>
      {!published && <Button disabled={!valid || cur.length === 0 || results.isPending} onClick={() => save(true)} className="gap-1"><Trophy className="h-4 w-4" />Publish results</Button>}
      {published && <Button variant="outline" disabled={results.isPending} onClick={() => results.mutate({ rows: cur, publish: false })}>Unpublish</Button>}</div>
  </div>;
}

function Organizers({ sid }: { sid: string }) {
  const { managers, isLoading, add, remove } = useEventManagers(sid); const [u, setU] = useState("");
  return <div className="space-y-4"><Card><CardContent className="p-4 space-y-2"><Label htmlFor="co-user">Add a co-organizer by username</Label><div className="flex gap-2"><Input id="co-user" placeholder="@username" value={u} onChange={(e) => setU(e.target.value)} /><Button disabled={!u.trim() || add.isPending} onClick={() => add.mutate(u, { onSuccess: () => setU("") })}>Add</Button></div>
    <p className="text-xs text-muted-foreground">Co-organizers can review applications, post announcements and manage results. They cannot edit the event details or add more organizers.</p></CardContent></Card>
    {isLoading ? <Loading /> : managers.length === 0 ? <p className="text-sm text-muted-foreground text-center">No co-organizers yet.</p> : <ul className="space-y-2">{managers.map((m) => <li key={m.user_id}><Card><CardContent className="p-3 flex items-center justify-between gap-2"><span>{m.full_name || m.username}{m.username && <span className="text-xs text-muted-foreground"> @{m.username}</span>}</span><Button variant="ghost" size="sm" onClick={() => remove.mutate(m.user_id)}>Remove</Button></CardContent></Card></li>)}</ul>}</div>;
}

/** /dashboard/organizer/:id — run one event. Everything here is enforced again in the database. */
export default function ManageEvent() {
  const { id } = useParams(); const { user } = useAuth();
  const sub = useSubmission(id); const stats = useEventStats(sub.data?.published_hackathon_id ?? undefined);
  if (sub.isLoading) return <div className="flex justify-center py-20" aria-busy="true"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>;
  if (sub.isError || !sub.data) return <div className="max-w-xl mx-auto text-center py-16 space-y-3"><AlertTriangle className="h-10 w-10 mx-auto text-muted-foreground" /><p>{(sub.error as Error)?.message || "Not found."}</p><Button asChild variant="outline"><Link to="/dashboard/organizer">Back to My Hackathons</Link></Button></div>;
  const s = sub.data; const hid = s.published_hackathon_id; const isOwner = !!user && s.owner_id === user.id;
  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <Button variant="ghost" size="sm" asChild className="gap-2"><Link to="/dashboard/organizer"><ArrowLeft className="h-4 w-4" />My Hackathons</Link></Button>
      <div className="flex flex-wrap items-center gap-3"><h1 className="text-2xl sm:text-3xl font-bold">{s.draft.title || "Untitled"}</h1><SubmissionStatusBadge status={s.status} />
        {hid && <Button asChild size="sm" variant="outline"><Link to={`/dashboard/hackathon/${hid}`}>Public page</Link></Button>}{isOwner && s.status !== "pending_review" && <Button asChild size="sm" variant="outline"><Link to={`/dashboard/organizer/${s.id}/edit`}>Edit details</Link></Button>}</div>
      {s.review_note && ["rejected", "changes_requested", "unpublished"].includes(s.status) && <div role="alert" className="rounded-md border border-warning/40 bg-warning/10 p-4 text-sm"><p className="font-medium">Message from the admins</p><p>{s.review_note}</p></div>}
      {!hid ? <Card className="border-dashed"><CardContent className="p-10 text-center text-sm text-muted-foreground">This hackathon is not live yet. Registrations, analytics and announcements appear here once an admin approves it.</CardContent></Card> : (
        <Tabs defaultValue="overview">
          <TabsList className="flex w-full overflow-x-auto justify-start h-auto flex-wrap sm:flex-nowrap"><TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="applications">Applications{stats.data?.by_status?.submitted ? <Badge className="ml-1.5 h-5 px-1.5">{stats.data.by_status.submitted}</Badge> : null}</TabsTrigger><TabsTrigger value="teams">Teams</TabsTrigger><TabsTrigger value="announcements">Announcements</TabsTrigger><TabsTrigger value="results">Results</TabsTrigger>{isOwner && <TabsTrigger value="organizers">Organizers</TabsTrigger>}</TabsList>
          <TabsContent value="overview" className="mt-4"><Overview hid={hid} /></TabsContent>
          <TabsContent value="applications" className="mt-4"><Applications hid={hid} questions={s.draft.custom_questions} title={s.draft.title} /></TabsContent>
          <TabsContent value="teams" className="mt-4"><Teams hid={hid} /></TabsContent>
          <TabsContent value="announcements" className="mt-4"><Announcements hid={hid} /></TabsContent>
          <TabsContent value="results" className="mt-4"><Results hid={hid} published={!!stats.data?.results_published} /></TabsContent>
          {isOwner && <TabsContent value="organizers" className="mt-4"><Organizers sid={s.id} /></TabsContent>}
        </Tabs>)}
    </div>
  );
}
