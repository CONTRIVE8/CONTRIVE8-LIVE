import { useEffect, useState } from "react";
import { Trophy, CheckCircle, Calendar, MapPin, Search } from "lucide-react";
import { format } from "date-fns";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog, EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, PaginationBar } from "@/components/admin/AdminUI";
import { useBulkHackathons, useHackathonList } from "@/hooks/useAdmin";
import { Checkbox } from "@/components/ui/checkbox";
import { BulkBar, BulkResultDialog, PageSizePicker, toggleId } from "@/components/admin/BulkTools";
import { ExportCsvButton } from "@/components/admin/ExportCsvButton";
import type { BulkResult, HackathonBulkAction } from "@/lib/adminApi";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSearchParams } from "react-router-dom";
import OrganizerSubmissions, { OrganizerProfiles } from "@/components/admin/OrganizerSubmissions";

const SORTS = [
  { v: "start_date", label: "Start date" }, { v: "title", label: "Title" }, { v: "organizer", label: "Organizer" },
  { v: "created_at", label: "Added" }, { v: "updated_at", label: "Updated" }, { v: "status", label: "Status" },
] as const;
type Bulk = { action: HackathonBulkAction; destructive: boolean; needsReason: boolean; label: string; explain: string };
const BULK: Bulk[] = [
  { action: "verify", label: "Verify", destructive: false, needsReason: false, explain: "Shows the verified badge to everyone." },
  { action: "unverify", label: "Remove verification", destructive: true, needsReason: true, explain: "The verified badge is removed." },
  { action: "archive", label: "Archive", destructive: true, needsReason: true, explain: "Archived hackathons leave HackRadar listings. They can be restored." },
  { action: "restore", label: "Restore", destructive: false, needsReason: false, explain: "Archived hackathons become active again." },
];

function Listings() {
  const [searchInput, setSearchInput] = useState(""); const [q, setQ] = useState("");
  const [verified, setVerified] = useState("all"); const [status, setStatus] = useState("all"); const [lifecycle, setLifecycle] = useState("all"); const [mode, setMode] = useState("all");
  const [sort, setSort] = useState<string>("start_date"); const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [size, setSize] = useState<number>(25); const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<Bulk | null>(null);
  const [result, setResult] = useState<BulkResult | null>(null);
  useEffect(() => { const t = setTimeout(() => { setQ(searchInput); setOffset(0); }, 350); return () => clearTimeout(t); }, [searchInput]);

  const filters = { q, verified, status, lifecycle, mode };
  const { data, isLoading, isFetching, error, refetch } = useHackathonList({ filters, sort, dir, limit: size, offset });
  const rows = data?.rows ?? [];
  const active = !!q || verified !== "all" || status !== "all" || lifecycle !== "all" || mode !== "all";
  const bulkMut = useBulkHackathons();
  const names = new Map(rows.map((h) => [h.id, h.title]));
  const allOnPage = rows.length > 0 && rows.every((h) => selected.has(h.id));
  const reset = () => { setSearchInput(""); setQ(""); setVerified("all"); setStatus("all"); setLifecycle("all"); setMode("all"); setOffset(0); setSelected(new Set()); };
  const change = (set: (v: string) => void) => (v: string) => { set(v); setOffset(0); setSelected(new Set()); };

  return (
    <div className="space-y-4">
      <Card className="border-border/50"><CardContent className="p-4 space-y-3">
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1"><Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden /><Input aria-label="Search hackathons" placeholder="Search title, organizer, city, theme or source" className="pl-9" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} /></div>
          <ExportCsvButton dataset="hackathons" filters={filters} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <Select value={verified} onValueChange={change(setVerified)}><SelectTrigger aria-label="Verification"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Any verification</SelectItem><SelectItem value="true">Verified</SelectItem><SelectItem value="false">Not verified</SelectItem></SelectContent></Select>
          <Select value={status} onValueChange={change(setStatus)}><SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Any status</SelectItem><SelectItem value="upcoming">Upcoming</SelectItem><SelectItem value="live">Live</SelectItem><SelectItem value="completed">Completed</SelectItem></SelectContent></Select>
          <Select value={lifecycle} onValueChange={change(setLifecycle)}><SelectTrigger aria-label="Lifecycle"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Any lifecycle</SelectItem><SelectItem value="active">Active</SelectItem><SelectItem value="stale">Stale</SelectItem><SelectItem value="archived">Archived</SelectItem></SelectContent></Select>
          <Select value={mode} onValueChange={change(setMode)}><SelectTrigger aria-label="Mode"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Online or offline</SelectItem><SelectItem value="online">Online</SelectItem><SelectItem value="offline">Offline</SelectItem><SelectItem value="hybrid">Hybrid</SelectItem></SelectContent></Select>
          <Select value={sort} onValueChange={(v) => { setSort(v); setOffset(0); }}><SelectTrigger aria-label="Sort by"><SelectValue /></SelectTrigger><SelectContent>{SORTS.map((x) => <SelectItem key={x.v} value={x.v}>Sort: {x.label}</SelectItem>)}</SelectContent></Select>
          <div className="flex gap-2"><Button type="button" variant="outline" className="flex-1" aria-label={dir === "asc" ? "Ascending, switch to descending" : "Descending, switch to ascending"} onClick={() => { setDir(dir === "asc" ? "desc" : "asc"); setOffset(0); }}>{dir === "asc" ? "Ascending" : "Descending"}</Button><PageSizePicker value={size} onChange={(n) => { setSize(n); setOffset(0); setSelected(new Set()); }} /></div>
        </div>
        {active && <Button variant="ghost" size="sm" onClick={reset}>Clear filters</Button>}
      </CardContent></Card>

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        {BULK.map((b) => <Button key={b.action} size="sm" variant={b.destructive ? "destructive" : "outline"} disabled={bulkMut.isPending} onClick={() => setBulk(b)}>{b.label}</Button>)}
      </BulkBar>

      {error ? <ErrorBlock error={error} onRetry={() => void refetch()} /> : isLoading ? <LoadingBlock label="Loading hackathons" />
        : rows.length === 0 ? <EmptyBlock icon={Trophy} title={active ? "No hackathons match" : "No hackathons listed yet"} hint={!active ? "Run HackRadar ingestion or wait for members to submit events." : "Try fewer filters."} />
        : (
          <div className={isFetching ? "opacity-70 transition-opacity" : ""}>
            <label className="flex items-center gap-2 text-sm text-muted-foreground mb-2"><Checkbox checked={allOnPage} onCheckedChange={(c) => setSelected(c ? new Set([...selected, ...rows.map((h) => h.id)]) : new Set([...selected].filter((id) => !rows.some((h) => h.id === id))))} aria-label="Select all on this page" />Select all on this page</label>
            <ul className="space-y-3">{rows.map((h) => (
              <li key={h.id}><Card className="border-border/50"><CardContent className="p-4 flex items-start gap-3">
                <Checkbox className="mt-1" checked={selected.has(h.id)} onCheckedChange={() => setSelected(toggleId(selected, h.id))} aria-label={`Select ${h.title}`} />
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-medium break-words">{h.title}</h3>
                    {h.is_verified && <Badge className="bg-success/10 text-success border-0 text-xs gap-1"><CheckCircle className="h-3 w-3" />Verified</Badge>}
                    <Badge variant="secondary" className="capitalize text-xs">{h.status}</Badge>
                    {h.lifecycle !== "active" && <Badge variant="outline" className="capitalize text-xs">{h.lifecycle}</Badge>}
                    {h.source && h.source !== "user" && <Badge variant="outline" className="text-xs">via {h.source}</Badge>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-xs text-muted-foreground">
                    {h.start_date && <span className="flex items-center gap-1"><Calendar className="h-3 w-3" />{format(new Date(h.start_date), "MMM d, yyyy")}</span>}
                    {(h.city || h.country || h.mode) && <span className="flex items-center gap-1"><MapPin className="h-3 w-3" />{[h.mode, h.city, h.country].filter(Boolean).join(" · ")}</span>}
                    {h.organizer && <span>by {h.organizer}</span>}
                  </div>
                </div>
              </CardContent></Card></li>))}
            </ul>
            <PaginationBar total={data?.total ?? 0} offset={offset} size={size} shown={rows.length} onPage={(o) => { setOffset(o); }} disabled={isFetching} />
          </div>
        )}

      {bulk && <ConfirmDialog open onOpenChange={(o) => !o && setBulk(null)} busy={bulkMut.isPending} requireReason={bulk.needsReason} destructive={bulk.destructive}
        title={`${bulk.label} ${selected.size} ${selected.size === 1 ? "hackathon" : "hackathons"}?`} confirmLabel={bulk.label}
        reasonHint={bulk.needsReason ? "Why? (saved in the activity log for each hackathon)" : "Optional note"}
        description={<span>{bulk.explain} Each hackathon is changed on its own; if some cannot be changed you will see exactly which and why. {selected.size > 50 ? <b>This affects many records.</b> : null}</span>}
        onConfirm={(reason) => bulkMut.mutate({ ids: [...selected], action: bulk.action, reason: reason || undefined }, { onSuccess: (r) => { setBulk(null); setResult(r); setSelected(new Set(r.results.filter((x) => !x.ok).map((x) => x.id))); }, onError: () => setBulk(null) })} />}
      <BulkResultDialog result={result} names={names} onClose={() => setResult(null)} />
    </div>
  );
}

/** Hackathon Management: the Organizer Portal review queue first, then the listings that came from HackRadar. */
export default function HackathonManagement() {
  const [params, setParams] = useSearchParams();
  const t = params.get("tab"); const tab = params.get("review") ? "submissions" : t === "listings" || t === "organizers" ? t : "submissions";
  const setTab = (t: string) => { const p = new URLSearchParams(); p.set("tab", t); setParams(p); };
  return (
    <div className="space-y-6">
      <PageHeader icon={Trophy} section="Management" title="Hackathon Management" description="Review hackathons that organizers host through HackRadar. An organizer is verified together with their first hackathon, in the same review, never in a separate queue." />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap h-auto"><TabsTrigger value="submissions">Hackathon submissions</TabsTrigger><TabsTrigger value="organizers">Organizers</TabsTrigger><TabsTrigger value="listings">HackRadar listings</TabsTrigger></TabsList>
        <TabsContent value="submissions" className="mt-4"><OrganizerSubmissions /></TabsContent>
        <TabsContent value="organizers" className="mt-4"><OrganizerProfiles /></TabsContent>
        <TabsContent value="listings" className="mt-4"><Listings /></TabsContent>
      </Tabs>
    </div>
  );
}
