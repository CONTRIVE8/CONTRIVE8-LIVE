import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CardGrid } from "@/components/learning/LearningCard";
import { EmptyState, ErrorState, GridSkeleton } from "@/components/learning/states";
import { useCategories, useLearningList } from "@/hooks/useLearning";
import { DIFFICULTIES, LEARNING_TYPES } from "@/lib/learning";

export type BrowseKind = "courses" | "videos" | "resources" | "tests" | "paths";
const KIND: Record<BrowseKind, { title: string; types: string[]; blurb: string }> = {
  courses: { title: "Courses", types: ["course"], blurb: "Structured lessons with progress tracking and certificates." },
  videos: { title: "Videos", types: ["video", "short_video"], blurb: "Watch lessons and quick tips from mentors." },
  resources: { title: "Resources", types: ["pdf", "article", "image", "link"], blurb: "PDFs, articles, infographics and curated links." },
  tests: { title: "Tests & quizzes", types: ["quiz", "test", "assignment", "project"], blurb: "Check your understanding and build real work." },
  paths: { title: "Learning paths", types: ["path"], blurb: "Guided routes through several courses and lessons." },
};
const PAGE = 24;
const ANY = "any";
const DURATIONS = [{ v: "15", l: "Under 15 min" }, { v: "30", l: "Under 30 min" }, { v: "60", l: "Under 1 hour" }, { v: "180", l: "Under 3 hours" }];

export default function LearningBrowse({ kind }: { kind: BrowseKind }) {
  const [params, setParams] = useSearchParams();
  const cfg = KIND[kind];
  const typeParam = params.get("type");
  const types = useMemo(() => (typeParam && cfg.types.includes(typeParam) ? [typeParam] : cfg.types), [typeParam, cfg]);
  const page = Math.max(0, Number(params.get("page") ?? 0) || 0);
  const cats = useCategories();
  const list = useLearningList({
    types, category: params.get("category"), difficulty: params.get("difficulty"), maxMinutes: params.get("max") ? Number(params.get("max")) : null,
    skill: params.get("skill"), sort: (params.get("sort") as "recent" | "popular" | "trending" | "title") || "recent", limit: PAGE, offset: page * PAGE,
  });
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (!v || v === ANY) n.delete(k); else n.set(k, v); n.delete("page"); setParams(n, { replace: true }); };
  const filtered = ["category", "difficulty", "max", "skill", "type"].some((k) => params.get(k));
  const total = list.data?.total ?? 0;

  return (
    <div className="space-y-5">
      <div><h2 className="text-xl font-semibold">{cfg.title}</h2><p className="text-sm text-muted-foreground">{cfg.blurb}</p></div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
        {cfg.types.length > 1 && (
          <Select value={typeParam ?? ANY} onValueChange={(v) => set("type", v)}>
            <SelectTrigger className="w-40" aria-label="Type"><SelectValue placeholder="Type" /></SelectTrigger>
            <SelectContent><SelectItem value={ANY}>All types</SelectItem>{cfg.types.map((t) => <SelectItem key={t} value={t}>{LEARNING_TYPES.find((x) => x.value === t)?.label}</SelectItem>)}</SelectContent>
          </Select>
        )}
        <Select value={params.get("category") ?? ANY} onValueChange={(v) => set("category", v)}>
          <SelectTrigger className="w-44" aria-label="Topic"><SelectValue placeholder="Topic" /></SelectTrigger>
          <SelectContent><SelectItem value={ANY}>All topics</SelectItem>{(cats.data ?? []).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={params.get("difficulty") ?? ANY} onValueChange={(v) => set("difficulty", v)}>
          <SelectTrigger className="w-40" aria-label="Difficulty"><SelectValue placeholder="Difficulty" /></SelectTrigger>
          <SelectContent><SelectItem value={ANY}>Any level</SelectItem>{DIFFICULTIES.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={params.get("max") ?? ANY} onValueChange={(v) => set("max", v)}>
          <SelectTrigger className="w-40" aria-label="Duration"><SelectValue placeholder="Duration" /></SelectTrigger>
          <SelectContent><SelectItem value={ANY}>Any length</SelectItem>{DURATIONS.map((d) => <SelectItem key={d.v} value={d.v}>{d.l}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={params.get("sort") ?? "recent"} onValueChange={(v) => set("sort", v === "recent" ? null : v)}>
          <SelectTrigger className="w-40" aria-label="Sort"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="recent">Recently added</SelectItem><SelectItem value="popular">Most popular</SelectItem><SelectItem value="trending">Trending</SelectItem><SelectItem value="title">A to Z</SelectItem></SelectContent>
        </Select>
        {params.get("skill") && <Button variant="secondary" size="sm" onClick={() => set("skill", null)}>Skill: {params.get("skill")}<X className="ml-1 h-3 w-3" /></Button>}
        {filtered && <Button variant="ghost" size="sm" onClick={() => setParams({}, { replace: true })}>Clear filters</Button>}
      </div>
      {list.isLoading ? <GridSkeleton /> : list.isError ? <ErrorState retry={() => void list.refetch()} />
        : !list.data?.items.length ? <EmptyState title={filtered ? "Nothing matches these filters" : `No ${cfg.title.toLowerCase()} yet`} hint={filtered ? "Try removing a filter." : "Mentors haven't published any yet. Check back soon."} />
        : <>
          <p className="text-sm text-muted-foreground" aria-live="polite">{total} result{total === 1 ? "" : "s"}</p>
          <CardGrid items={list.data.items} />
          {total > PAGE && (
            <div className="flex items-center justify-center gap-3 pt-2">
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => { const n = new URLSearchParams(params); n.set("page", String(page - 1)); setParams(n); window.scrollTo({ top: 0 }); }}>Previous</Button>
              <span className="text-sm text-muted-foreground">Page {page + 1} of {Math.ceil(total / PAGE)}</span>
              <Button variant="outline" size="sm" disabled={(page + 1) * PAGE >= total} onClick={() => { const n = new URLSearchParams(params); n.set("page", String(page + 1)); setParams(n); window.scrollTo({ top: 0 }); }}>Next</Button>
            </div>
          )}
        </>}
    </div>
  );
}
