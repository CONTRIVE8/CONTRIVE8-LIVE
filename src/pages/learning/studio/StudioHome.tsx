import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { AlertCircle, AlertTriangle, BookOpen, FileEdit, GraduationCap, Layers, Plus, Search, SearchX } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useContentMutations, useCreatorStats, useLearningCreatorStatus, useMyContent, type LearningCardData } from "@/hooks/useLearning";
import { LEARNING_TYPES } from "@/lib/learning";
import { NotCreatorCard } from "@/components/learning/studio/NotCreatorCard";
import { StudioAnalytics } from "@/components/learning/studio/StudioAnalytics";
import { StudioContentTable, type RowHandlers } from "@/components/learning/studio/StudioContentTable";
import { StudioStats } from "@/components/learning/studio/StudioStats";
import { STUDIO_ROOT, studioEditPath } from "@/components/learning/studio/studioModel";

type TabKey = "all" | "published" | "draft" | "needs_changes" | "unpublished" | "archived" | "analytics";
const TABS: { key: TabKey; label: string }[] = [
  { key: "all", label: "All" }, { key: "published", label: "Published" }, { key: "draft", label: "Drafts" },
  { key: "needs_changes", label: "Needs changes" }, { key: "unpublished", label: "Unpublished" }, { key: "archived", label: "Archived" }, { key: "analytics", label: "Analytics" },
];
const EMPTY_COPY: Record<string, string> = {
  published: "Nothing is published yet. Publish a draft and it shows up here.",
  draft: "No drafts. Start something new whenever you're ready.",
  needs_changes: "Nothing needs changes. If a moderator asks for changes, hides or rejects something, it and their reason appear here.",
  unpublished: "Nothing is unpublished.",
  archived: "Nothing is archived.",
};

/** A moderator asked for changes, hid or rejected it: the mentor has to act (or can only read it, when rejected). */
const isModerated = (r: LearningCardData) => !!r.moderation_status && r.moderation_status !== "none";
const matchesTab = (r: LearningCardData, tab: TabKey) => {
  switch (tab) {
    case "all": case "analytics": return true;
    case "needs_changes": return isModerated(r);
    case "unpublished": return r.status === "unpublished" && !isModerated(r);
    default: return r.status === tab;
  }
};
const SORTS = { newest: "Newest first", oldest: "Oldest first", title: "Title A–Z" } as const;
type SortKey = keyof typeof SORTS;

function Tile({ icon: Icon, label, value, accent = false }: { icon: React.ElementType; label: string; value: number; accent?: boolean }) {
  return (
    <Card className={accent ? "border-warning/40 bg-warning/5" : "bg-card/80"}>
      <CardContent className="flex items-center gap-3 p-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><Icon className="h-5 w-5" aria-hidden /></span>
        <div className="min-w-0">
          <p className="text-2xl font-bold leading-none tracking-tight tabular-nums">{value}</p>
          <p className="mt-1 text-xs leading-tight text-muted-foreground">{label}</p>
        </div>
      </CardContent>
    </Card>
  );
}

/** /dashboard/learning/studio: a mentor's content library (search, filters), numbers and shortcuts. */
export default function StudioHome() {
  const { isCreator, isLoading: checking } = useLearningCreatorStatus();
  const navigate = useNavigate();
  const [tab, setTab] = useState<TabKey>("all");
  const [q, setQ] = useState("");
  const [type, setType] = useState("all");
  const [category, setCategory] = useState("all");
  const [sort, setSort] = useState<SortKey>("newest");
  const stats = useCreatorStats(isCreator);
  const content = useMyContent(null);
  const { setStatus, removeDraft, duplicate } = useContentMutations();
  const [busyId, setBusyId] = useState<string | null>(null);

  const all = useMemo(() => content.data ?? [], [content.data]);
  const categories = useMemo(() => {
    const m = new Map<string, string>();
    all.forEach((r) => { if (r.category) m.set(r.category.id, r.category.name); });
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [all]);
  const counts = useMemo(() => ({
    total: all.filter((r) => r.status !== "deleted").length,
    published: all.filter((r) => r.status === "published").length,
    drafts: all.filter((r) => r.status === "draft").length,
    needs: all.filter(isModerated).length,
  }), [all]);
  const tabCount = (k: TabKey): number | null => (k === "analytics" || content.data === undefined ? null : all.filter((r) => matchesTab(r, k)).length);

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = all.filter((r) => matchesTab(r, tab)
      && (type === "all" || r.type === type)
      && (category === "all" || r.category?.id === category)
      && (!needle || `${r.title} ${r.description ?? ""} ${(r.topics ?? []).join(" ")} ${(r.skills ?? []).join(" ")}`.toLowerCase().includes(needle)));
    const time = (r: LearningCardData) => new Date(r.updated_at ?? r.published_at ?? 0).getTime();
    return [...list].sort((a, b) => (sort === "title" ? a.title.localeCompare(b.title) : sort === "oldest" ? time(a) - time(b) : time(b) - time(a)));
  }, [all, tab, q, type, category, sort]);
  const filtering = q.trim() !== "" || type !== "all" || category !== "all";

  if (checking) return <div className="mx-auto max-w-6xl space-y-4" aria-busy="true"><Skeleton className="h-32 w-full" /><Skeleton className="h-24 w-full" /><Skeleton className="h-64 w-full" /></div>;
  if (!isCreator) return <NotCreatorCard />;

  const run = async (id: string, work: () => Promise<unknown>) => {
    setBusyId(id);
    try { await work(); } catch { /* the hooks already show the reason */ } finally { setBusyId(null); }
  };
  const handlers: RowHandlers = {
    busyId,
    onSetStatus: (id, status) => run(id, () => setStatus.mutateAsync({ id, status })),
    onDelete: (id) => run(id, () => removeDraft.mutateAsync(id)),
    onDuplicate: (id) => run(id, async () => { const newId = await duplicate.mutateAsync(id); navigate(studioEditPath(newId)); }),
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
        <Card className="relative overflow-hidden border-border/50 bg-card">
          <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-8">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold sm:text-4xl">My Learning Content</h1>
              <p className="mt-1 text-muted-foreground">Create articles, videos, PDFs, quizzes, projects and courses. You publish directly; learners see it as soon as it's live, and a moderator can ask for changes.</p>
            </div>
            <Button asChild size="lg" className="bg-primary w-full text-primary-foreground sm:w-auto"><Link to={`${STUDIO_ROOT}/new`}><Plus className="mr-2 h-5 w-5" />Create Learning Content</Link></Button>
          </CardContent>
        </Card>
      </motion.div>

      {content.isLoading ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy="true">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[74px]" />)}</div>
      ) : (
        <section aria-label="Content overview" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile icon={Layers} label="Total content" value={counts.total} />
          <Tile icon={BookOpen} label="Published" value={counts.published} />
          <Tile icon={FileEdit} label="Drafts" value={counts.drafts} />
          <Tile icon={AlertTriangle} label="Needs changes" value={counts.needs} accent={counts.needs > 0} />
        </section>
      )}

      <Tabs value={tab} onValueChange={(v) => setTab(v as TabKey)} className="space-y-4">
        <div className="-mx-1 overflow-x-auto px-1 pb-1">
          <TabsList className="w-max">
            {TABS.map((t) => {
              const n = tabCount(t.key);
              return <TabsTrigger key={t.key} value={t.key}>{t.label}{n !== null && <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">{n}</span>}</TabsTrigger>;
            })}
          </TabsList>
        </div>

        {tab !== "analytics" && (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_11rem_11rem_10rem]" role="search" aria-label="Filter your content">
            <div className="relative sm:col-span-2 lg:col-span-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your content" aria-label="Search your content" className="pl-9" maxLength={100} />
            </div>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger aria-label="Filter by type"><SelectValue placeholder="All types" /></SelectTrigger>
              <SelectContent><SelectItem value="all">All types</SelectItem>{LEARNING_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger aria-label="Filter by category"><SelectValue placeholder="All categories" /></SelectTrigger>
              <SelectContent><SelectItem value="all">All categories</SelectItem>{categories.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
              <SelectTrigger aria-label="Sort"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(SORTS) as SortKey[]).map((k) => <SelectItem key={k} value={k}>{SORTS[k]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}

        <TabsContent value={tab} className="mt-0">
        {tab === "analytics" ? (
          <div className="space-y-4">
            {stats.isError
              ? <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertTitle>Couldn't load your numbers</AlertTitle>
                  <AlertDescription className="flex flex-wrap items-center gap-3">Check your connection and try again.<Button size="sm" variant="outline" onClick={() => stats.refetch()}>Retry</Button></AlertDescription></Alert>
              : <StudioStats stats={stats.data} loading={stats.isLoading} />}
            {stats.data ? <StudioAnalytics stats={stats.data} /> : stats.isLoading ? <Skeleton className="h-64 w-full" /> : null}
          </div>
        ) : content.isLoading ? (
          <div className="space-y-3" aria-busy="true"><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-full" /></div>
        ) : content.isError ? (
          <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertTitle>Couldn't load your content</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center gap-3">Check your connection and try again.<Button size="sm" variant="outline" onClick={() => content.refetch()}>Retry</Button></AlertDescription></Alert>
        ) : items.length === 0 ? (
          <Card><CardContent className="flex flex-col items-center gap-3 p-10 text-center">
            {tab === "all" && !filtering ? <GraduationCap className="h-10 w-10 text-primary" aria-hidden /> : <SearchX className="h-10 w-10 text-muted-foreground" aria-hidden />}
            <h2 className="text-lg font-semibold">{filtering ? "No matches" : tab === "all" ? "Share what you know" : "Nothing here"}</h2>
            <p className="max-w-md text-sm text-muted-foreground">{filtering ? "Nothing in this tab matches your search or filters." : tab === "all" ? "Create your first article, video, quiz or course. It only takes a few minutes, and you can save a draft at any step." : EMPTY_COPY[tab]}</p>
            {filtering
              ? <Button variant="outline" onClick={() => { setQ(""); setType("all"); setCategory("all"); }}>Clear filters</Button>
              : <Button asChild><Link to={`${STUDIO_ROOT}/new`}><Plus className="mr-2 h-4 w-4" />Create Learning Content</Link></Button>}
          </CardContent></Card>
        ) : (
          <StudioContentTable items={items} handlers={handlers} />
        )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
