import { useEffect, useState } from "react";
import { Gavel, Search, Eye, EyeOff, Trash2, Undo2, CheckCheck, X } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog, EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, PaginationBar, formatWhen } from "@/components/admin/AdminUI";
import { useModerate, useModerationItem, useModerationQueue } from "@/hooks/useAdmin";
import type { ModAction, ModContentType, ModQueueRow, ModState } from "@/lib/adminApi";
import { ACTION_LABEL, CONTENT_LABEL, REASONS, STATE_LABEL, actionExplain, actionsFor, isDestructive, minReason } from "@/lib/moderationUi";

const PAGE = 20;
const stateTone: Record<ModState, string> = { none: "bg-success/10 text-success", hidden: "bg-warning/10 text-warning", removed: "bg-destructive/10 text-destructive" };
const ICON: Record<ModAction, typeof Eye> = { hide: EyeOff, remove: Trash2, restore: Undo2, dismiss: X, resolve: CheckCheck };

function ItemDialog({ type, id, onClose }: { type: ModContentType; id: string; onClose: () => void }) {
  const item = useModerationItem(type, id);
  const moderate = useModerate();
  const [act, setAct] = useState<{ action: ModAction; report?: string } | null>(null);
  const d = item.data;
  const open = d ? d.reports.filter((r) => r.status === "pending" || r.status === "reviewed").length : 0;
  const actions = d ? actionsFor(d.moderation_status, open) : [];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{CONTENT_LABEL[type]} review</DialogTitle>
          <DialogDescription>Reports show why something was reported. Who reported it is never shown.</DialogDescription>
        </DialogHeader>
        {item.error ? <ErrorBlock error={item.error} onRetry={() => void item.refetch()} /> : item.isLoading || !d ? <LoadingBlock rows={3} label="Loading item" /> : (
          <div className="space-y-5">
            <section className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2"><Badge className={`${stateTone[d.moderation_status]} border-0`}>{STATE_LABEL[d.moderation_status]}</Badge>
                <span className="text-sm text-muted-foreground">by {d.owner_name || "Unknown"} · {formatWhen(d.created_at)}</span></div>
              <p className="text-sm whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 max-h-48 overflow-auto">{d.body || "(no text)"}</p>
              {d.moderation_reason && <p className="text-xs text-muted-foreground">Moderator reason: “{d.moderation_reason}”</p>}
            </section>

            <section aria-label="Reports" className="space-y-2">
              <h3 className="text-sm font-semibold">Reports ({d.reports.length})</h3>
              {d.reports.length === 0 ? <p className="text-sm text-muted-foreground">No one has reported this item.</p> : (
                <ul className="space-y-2">{d.reports.map((r) => (
                  <li key={r.id} className="rounded-lg border border-border/60 p-3 text-sm space-y-1">
                    <div className="flex flex-wrap items-center gap-2"><Badge variant="outline" className="capitalize">{r.reason}</Badge><Badge variant={r.status === "pending" || r.status === "reviewed" ? "default" : "secondary"} className="capitalize">{r.status}</Badge>
                      <span className="text-xs text-muted-foreground ml-auto">{formatWhen(r.created_at)}</span></div>
                    {r.details && <p className="break-words">“{r.details}”</p>}
                    {r.resolution && <p className="text-xs text-muted-foreground">Decision: {r.resolution}</p>}
                    {(r.status === "pending" || r.status === "reviewed") && (
                      <div className="flex gap-2 pt-1">
                        <Button size="sm" variant="outline" disabled={moderate.isPending} onClick={() => setAct({ action: "dismiss", report: r.id })}>Dismiss this report</Button>
                        <Button size="sm" variant="outline" disabled={moderate.isPending} onClick={() => setAct({ action: "resolve", report: r.id })}>Resolve this report</Button>
                      </div>)}
                  </li>))}</ul>)}
            </section>

            <section aria-label="History" className="space-y-2">
              <h3 className="text-sm font-semibold">History</h3>
              {d.history.length === 0 ? <p className="text-sm text-muted-foreground">No moderation actions yet.</p> : (
                <ul className="space-y-1.5 text-sm">{d.history.map((h) => (
                  <li key={h.id} className="flex flex-wrap gap-x-2"><b className="capitalize">{h.action}</b><span className="text-muted-foreground">by {h.actor_name || "an admin"} · {formatWhen(h.created_at)}</span>{h.reason && <span className="w-full text-muted-foreground break-words">“{h.reason}”</span>}</li>))}</ul>)}
            </section>

            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              {actions.length === 0 ? <p className="text-sm text-muted-foreground">Nothing to do for this item.</p> : actions.map((a) => {
                const Icon = ICON[a];
                return <Button key={a} variant={isDestructive(a) ? "destructive" : "outline"} disabled={moderate.isPending} onClick={() => setAct({ action: a })}><Icon className="h-4 w-4 mr-1.5" aria-hidden />{ACTION_LABEL[a]}</Button>;
              })}
            </div>
          </div>
        )}
        {act && (
          <ConfirmDialog open onOpenChange={(o) => !o && setAct(null)} busy={moderate.isPending} requireReason destructive={isDestructive(act.action)}
            title={`${ACTION_LABEL[act.action]}?`} confirmLabel={ACTION_LABEL[act.action]} reasonLabel={isDestructive(act.action) || act.action === "restore" ? "Reason (the owner is told)" : "Internal note"}
            description={<span>{actionExplain(act.action, type)} <span className="text-muted-foreground">(at least {minReason(act.action)} characters)</span></span>}
            onConfirm={(reason) => {
              if (reason.length < minReason(act.action)) return;
              moderate.mutate({ type, id, action: act.action, reason, report: act.report }, { onSuccess: () => setAct(null), onError: () => setAct(null) });
            }} />
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function Moderation() {
  const [searchInput, setSearchInput] = useState(""); const [q, setQ] = useState("");
  const [type, setType] = useState("all"); const [status, setStatus] = useState("open"); const [state, setState] = useState("all"); const [reason, setReason] = useState("all");
  const [sort, setSort] = useState("latest_report"); const [dir, setDir] = useState<"asc" | "desc">("desc"); const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<{ type: ModContentType; id: string } | null>(null);
  useEffect(() => { const t = setTimeout(() => { setQ(searchInput); setOffset(0); }, 350); return () => clearTimeout(t); }, [searchInput]);

  const queue = useModerationQueue({ filters: { q, content_type: type, status, moderation: state, reason, only_reported: status !== "all" || state === "all" }, sort, dir, limit: PAGE, offset });
  const rows: ModQueueRow[] = queue.data?.rows ?? [];
  const active = !!q || type !== "all" || status !== "open" || state !== "all" || reason !== "all";
  const reset = () => { setSearchInput(""); setQ(""); setType("all"); setStatus("open"); setState("all"); setReason("all"); setOffset(0); };
  const pick = (set: (v: string) => void) => (v: string) => { set(v); setOffset(0); };

  return (
    <div className="space-y-6">
      <PageHeader icon={Gavel} section="Trust & safety" title="Moderation" description="Reported ideas, posts, comments, SeedShorts and stories. Hiding or removing keeps the original so it can be restored, tells the owner why, and is saved in the activity log. Reporters are never shown." />
      <Card className="border-border/50"><CardContent className="p-4 grid gap-3 md:grid-cols-2 xl:grid-cols-6 items-end">
        <div className="xl:col-span-2 space-y-1.5"><Label htmlFor="mod-q">Search</Label>
          <div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden /><Input id="mod-q" className="pl-9" placeholder="Text or owner name" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} /></div></div>
        <div className="space-y-1.5"><Label>Type</Label><Select value={type} onValueChange={pick(setType)}><SelectTrigger aria-label="Content type"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All types</SelectItem>{(Object.keys(CONTENT_LABEL) as ModContentType[]).map((t) => <SelectItem key={t} value={t}>{CONTENT_LABEL[t]}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-1.5"><Label>Reports</Label><Select value={status} onValueChange={pick(setStatus)}><SelectTrigger aria-label="Report status"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="open">Open reports</SelectItem><SelectItem value="closed">Closed reports</SelectItem><SelectItem value="all">Any</SelectItem></SelectContent></Select></div>
        <div className="space-y-1.5"><Label>State</Label><Select value={state} onValueChange={pick(setState)}><SelectTrigger aria-label="Moderation state"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Any state</SelectItem><SelectItem value="none">Visible</SelectItem><SelectItem value="hidden">Hidden</SelectItem><SelectItem value="removed">Removed</SelectItem></SelectContent></Select></div>
        <div className="space-y-1.5"><Label>Reason</Label><Select value={reason} onValueChange={pick(setReason)}><SelectTrigger aria-label="Report reason"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Any reason</SelectItem>{REASONS.map((r) => <SelectItem key={r} value={r} className="capitalize">{r}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-1.5"><Label>Sort</Label><Select value={`${sort}:${dir}`} onValueChange={(v) => { const [s, d] = v.split(":"); setSort(s); setDir(d as "asc" | "desc"); setOffset(0); }}><SelectTrigger aria-label="Sort"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="latest_report:desc">Newest report</SelectItem><SelectItem value="latest_report:asc">Oldest report</SelectItem><SelectItem value="reports:desc">Most reports</SelectItem><SelectItem value="created_at:desc">Newest content</SelectItem><SelectItem value="moderated_at:desc">Recently moderated</SelectItem></SelectContent></Select></div>
        {active && <Button variant="ghost" className="justify-self-start" onClick={reset}>Clear filters</Button>}
      </CardContent></Card>

      {queue.error ? <ErrorBlock error={queue.error} onRetry={() => void queue.refetch()} />
        : queue.isLoading ? <LoadingBlock label="Loading moderation queue" />
        : rows.length === 0 ? <EmptyBlock icon={Gavel} title={active ? "Nothing matches these filters" : "Nothing needs moderation"} hint={active ? undefined : "Reported content will appear here."} />
        : (
          <div className={queue.isFetching ? "opacity-70 transition-opacity" : ""}>
            <ul className="space-y-3">{rows.map((r) => (
              <li key={`${r.content_type}:${r.content_id}`}>
                <Card className="border-border/50"><CardContent className="p-4 flex flex-col md:flex-row md:items-center gap-3">
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{CONTENT_LABEL[r.content_type]}</Badge><Badge className={`${stateTone[r.moderation_status]} border-0`}>{STATE_LABEL[r.moderation_status]}</Badge>
                      {r.open_reports > 0 && <Badge variant="destructive">{r.open_reports} open</Badge>}<span className="text-xs text-muted-foreground">{r.report_count} {r.report_count === 1 ? "report" : "reports"}{r.latest_reason ? ` · latest: ${r.latest_reason}` : ""}</span></div>
                    <p className="text-sm break-words line-clamp-2">{r.snippet || "(no text)"}</p>
                    <p className="text-xs text-muted-foreground">by {r.owner_name || "Unknown"}{r.latest_report ? ` · reported ${formatWhen(r.latest_report)}` : ""}</p>
                  </div>
                  <Button size="sm" onClick={() => setOpen({ type: r.content_type, id: r.content_id })}><Eye className="h-4 w-4 mr-1.5" aria-hidden />Review</Button>
                </CardContent></Card>
              </li>))}</ul>
            <PaginationBar total={queue.data?.total ?? 0} offset={offset} size={PAGE} shown={rows.length} onPage={setOffset} disabled={queue.isFetching} />
          </div>
        )}
      {open && <ItemDialog type={open.type} id={open.id} onClose={() => setOpen(null)} />}
    </div>
  );
}
