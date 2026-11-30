import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { GraduationCap, MessageSquareHeart, Rocket, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, PaginationBar, StatTile } from "@/components/admin/AdminUI";
import { AdminFeedbackDetail } from "@/components/feedback/AdminFeedbackDetail";
import { FeedbackIdentity, RatingStars, StatusBadge } from "@/components/feedback/FeedbackBits";
import { useAdminFeedbackList, useFeedbackAnalytics } from "@/hooks/usePlatformFeedback";
import {
  EMPTY_FILTERS, FEEDBACK_TYPES, SORTS, STATUSES, categoriesFor, categoryLabel, hasActiveFilters, typeLabel, whenFull,
  type FeedbackAudience, type FeedbackRow, type WorkspaceFilters,
} from "@/lib/platformFeedback";

const PAGE = 20;
const COPY: Record<FeedbackAudience, { title: string; description: string; icon: typeof Rocket; empty: string }> = {
  student: { title: "Student/Innovator Feedback", icon: Rocket, description: "Feedback from students and innovators about CONTRIVE8's innovation-building experience.", empty: "No student or innovator feedback yet" },
  mentor: { title: "Mentor Feedback", icon: GraduationCap, description: "Feedback from verified mentors about mentoring, guidance, learning and mentor tools.", empty: "No mentor feedback yet" },
};

function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

function FilterSelect({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange: (v: string) => void; options: { key: string; label: string }[] }) {
  return (
    <div className="min-w-36 flex-1 space-y-1">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id}><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="all">All</SelectItem>{options.map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

function FeedbackItem({ f, onOpen }: { f: FeedbackRow; onOpen: () => void }) {
  return (
    <li className="rounded-lg border bg-card p-4 transition-colors hover:border-primary/40">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {f.person && <FeedbackIdentity person={f.person} role={f.role} />}
        <div className="flex flex-wrap items-center gap-2"><RatingStars value={f.rating} /><StatusBadge status={f.status} /></div>
      </div>
      <button type="button" onClick={onOpen} className="mt-3 block w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Open feedback: ${f.title}`}>
        <p className="break-words font-semibold">{f.title}</p>
        <p className="mt-1 line-clamp-2 break-words text-sm text-muted-foreground">{f.message}</p>
        {f.improvement_suggestion && <p className="mt-1 line-clamp-1 break-words text-xs text-muted-foreground"><span className="font-medium">Improve first:</span> {f.improvement_suggestion}</p>}
      </button>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{categoryLabel(f.category, f.audience)} · {typeLabel(f.feedback_type)}</span>
        <span className="flex items-center gap-3">
          <span>{f.reply_count > 0 ? `${f.reply_count} ${f.reply_count === 1 ? "reply" : "replies"}` : "No reply yet"}</span>
          <time dateTime={f.created_at} title={whenFull(f.created_at)}>{whenFull(f.created_at)}</time>
          <Button size="sm" variant="outline" onClick={onOpen}>Open</Button>
        </span>
      </div>
    </li>
  );
}

function Submissions({ audience }: { audience: FeedbackAudience }) {
  const [filters, setFilters] = useState<WorkspaceFilters>(EMPTY_FILTERS);
  const [offset, setOffset] = useState(0);
  const [params, setParams] = useSearchParams();
  const open = params.get("open");
  const debouncedSearch = useDebounced(filters.search);
  const applied = useMemo(() => ({ ...filters, search: debouncedSearch }), [filters, debouncedSearch]);
  const q = useAdminFeedbackList(audience, applied, PAGE, offset);
  const set = <K extends keyof WorkspaceFilters>(k: K, v: WorkspaceFilters[K]) => { setFilters((f) => ({ ...f, [k]: v })); setOffset(0); };
  const rows = q.data?.rows ?? [];
  const copy = COPY[audience];
  const filtered = hasActiveFilters(applied);

  return (
    <div className="space-y-4">
      <Card><CardContent className="space-y-3 p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input aria-label="Search by name, username or title" className="pl-9" placeholder="Search by name, @username or title" value={filters.search} onChange={(e) => set("search", e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-3">
          <FilterSelect id="f-rating" label="Rating" value={filters.rating} onChange={(v) => set("rating", v)} options={[5, 4, 3, 2, 1].map((n) => ({ key: String(n), label: `${n} star${n > 1 ? "s" : ""}` }))} />
          <FilterSelect id="f-category" label="Category" value={filters.category} onChange={(v) => set("category", v)} options={categoriesFor(audience)} />
          <FilterSelect id="f-type" label="Feedback type" value={filters.type} onChange={(v) => set("type", v)} options={FEEDBACK_TYPES} />
          <FilterSelect id="f-status" label="Status" value={filters.status} onChange={(v) => set("status", v)} options={STATUSES} />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1"><Label htmlFor="f-from" className="text-xs">From</Label><Input id="f-from" type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => set("from", e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="f-to" className="text-xs">To</Label><Input id="f-to" type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => set("to", e.target.value)} /></div>
          <div className="min-w-40 space-y-1">
            <Label htmlFor="f-sort" className="text-xs">Sort by</Label>
            <Select value={filters.sort} onValueChange={(v) => set("sort", v as WorkspaceFilters["sort"])}>
              <SelectTrigger id="f-sort"><SelectValue /></SelectTrigger>
              <SelectContent>{SORTS.map((s) => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {filtered && <Button variant="ghost" onClick={() => { setFilters(EMPTY_FILTERS); setOffset(0); }}><X className="mr-1 h-4 w-4" aria-hidden />Clear filters</Button>}
        </div>
      </CardContent></Card>

      {q.isLoading ? <LoadingBlock label="Loading feedback" />
        : q.isError ? <ErrorBlock error={q.error} onRetry={() => q.refetch()} title="We couldn't load the feedback" />
        : rows.length === 0 ? <EmptyBlock icon={MessageSquareHeart} title={filtered ? "No feedback matches these filters" : copy.empty} hint={filtered ? "Try clearing a filter or widening the dates." : "New submissions will appear here as soon as they are sent."} />
        : (
          <>
            <ul className="space-y-3" aria-label={`${copy.title} submissions`}>{rows.map((f) => <FeedbackItem key={f.id} f={f} onOpen={() => setParams({ open: f.id })} />)}</ul>
            <PaginationBar total={q.data?.total ?? 0} offset={offset} size={PAGE} shown={rows.length} onPage={setOffset} disabled={q.isFetching} />
          </>
        )}
      <AdminFeedbackDetail id={open} onClose={() => setParams({})} />
    </div>
  );
}

function ChartCard({ title, children, empty }: { title: string; children: React.ReactNode; empty: boolean }) {
  return (
    <Card><CardHeader className="pb-2"><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent>{empty ? <p className="py-10 text-center text-sm text-muted-foreground">Nothing to chart yet.</p> : <div className="h-64">{children}</div>}</CardContent></Card>
  );
}

function Analytics({ audience }: { audience: FeedbackAudience }) {
  const [days, setDays] = useState("90");
  const q = useFeedbackAnalytics(audience, Number(days));
  if (q.isLoading) return <LoadingBlock label="Loading analytics" />;
  if (q.isError || !q.data) return <ErrorBlock error={q.error} onRetry={() => q.refetch()} title="We couldn't load the analytics" />;
  const a = q.data;
  const count = (arr: { status?: string; count: number }[], key: string) => arr.find((x) => x.status === key)?.count ?? 0;
  const bug = a.types.find((t) => t.type === "bug")?.count ?? 0;
  const feat = a.types.find((t) => t.type === "feature_request")?.count ?? 0;
  const cats = a.categories.slice(0, 8).map((c) => ({ name: categoryLabel(c.category, audience), count: c.count }));
  const trend = a.trend.map((t) => ({ day: t.day.slice(5), count: t.count }));
  const noData = a.total === 0;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-end gap-2">
        <Label htmlFor="an-days" className="text-xs">Trend window</Label>
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger id="an-days" className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="30">Last 30 days</SelectItem><SelectItem value="90">Last 90 days</SelectItem><SelectItem value="180">Last 180 days</SelectItem></SelectContent>
        </Select>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Submissions" value={a.total} />
        <StatTile label="Average rating" value={a.avg_rating != null ? Number(a.avg_rating).toFixed(2) : "No ratings"} />
        <StatTile label="New (unread)" value={count(a.statuses, "new")} hint={`${count(a.statuses, "resolved")} resolved`} />
        <StatTile label="Bugs vs requests" value={`${bug} / ${feat}`} hint="Bug reports / feature requests" />
      </div>
      {noData ? <EmptyBlock icon={MessageSquareHeart} title="No data to analyse yet" hint="Charts appear after the first submission." /> : (
        <div className="grid gap-4 lg:grid-cols-2">
          <ChartCard title="Rating distribution" empty={false}>
            <ResponsiveContainer width="100%" height="100%"><BarChart data={a.rating_distribution.map((r) => ({ name: `${r.rating}★`, count: r.count }))}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="count" fill="hsl(var(--primary))" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer>
          </ChartCard>
          <ChartCard title={audience === "mentor" ? "Most-reported mentor workflows" : "Most-reported features"} empty={cats.length === 0}>
            <ResponsiveContainer width="100%" height="100%"><BarChart layout="vertical" data={cats} margin={{ left: 24 }}><CartesianGrid strokeDasharray="3 3" horizontal={false} /><XAxis type="number" allowDecimals={false} /><YAxis type="category" dataKey="name" width={150} tick={{ fontSize: 11 }} /><Tooltip /><Bar dataKey="count" fill="hsl(var(--primary))" radius={[0, 6, 6, 0]} /></BarChart></ResponsiveContainer>
          </ChartCard>
          <ChartCard title="Feedback by type" empty={a.types.length === 0}>
            <ResponsiveContainer width="100%" height="100%"><BarChart data={a.types.map((t) => ({ name: typeLabel(t.type), count: t.count }))}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="count" fill="hsl(var(--primary))" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer>
          </ChartCard>
          <ChartCard title={`Submissions over the last ${a.days} days`} empty={trend.every((t) => t.count === 0)}>
            <ResponsiveContainer width="100%" height="100%"><LineChart data={trend}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="day" tick={{ fontSize: 11 }} minTickGap={24} /><YAxis allowDecimals={false} /><Tooltip /><Line type="monotone" dataKey="count" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} /></LineChart></ResponsiveContainer>
          </ChartCard>
        </div>
      )}
    </div>
  );
}

/** One audience's workspace. The audience comes from the route and is sent to the database, which only ever returns that audience's rows. */
export default function FeedbackWorkspace({ audience }: { audience: FeedbackAudience }) {
  const copy = COPY[audience];
  return (
    <div className="space-y-6">
      <PageHeader title={copy.title} description={copy.description} icon={copy.icon} section="Feedback Center" />
      <Tabs defaultValue="submissions">
        <TabsList><TabsTrigger value="submissions">Submissions</TabsTrigger><TabsTrigger value="analytics">Analytics</TabsTrigger></TabsList>
        <TabsContent value="submissions" className="pt-4"><Submissions audience={audience} /></TabsContent>
        <TabsContent value="analytics" className="pt-4"><Analytics audience={audience} /></TabsContent>
      </Tabs>
    </div>
  );
}
