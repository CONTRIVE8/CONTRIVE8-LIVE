import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Brain, Lightbulb, Loader2, Plus, RefreshCw, Search, UserRound, X, BrainCircuit } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ShareDialog } from "@/components/social/ShareDialog";
import { IdeaCard, type IdeaActions } from "@/components/ideas/IdeaCard";
import { IdeaDetail } from "@/components/ideas/IdeaDetail";
import { AiGenerateDialog, AiSuggestionsTray } from "@/components/ideas/AiSuggestions";
import { PostIdeaDialog } from "@/components/ideas/PostIdeaDialog";
import { ReportIdeaDialog } from "@/components/ideas/ReportIdeaDialog";
import { BudgetDialog } from "@/components/ideas/BudgetDialog";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useBudgetEstimate, useIdeaAi } from "@/hooks/useIdeaAi";
import { useHubFacets, useHubFeed, useIdeaById, useIdeaEngagement, useSetPublished, useStartWorkspace } from "@/hooks/useIdeasHub";
import {
  DEFAULT_FILTERS, SORT_OPTIONS, emptyState, friendlyIdeaError, hasActiveFilters,
  type AiIdea, type HubFilters, type HubIdea, type IdeaSort,
} from "@/lib/ideasHub";

const SEARCH_DEBOUNCE_MS = 300;

export default function IdeasHub() {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { ideaId: routeIdeaId } = useParams<{ ideaId?: string }>();
  const [params, setParams] = useSearchParams();
  const selectedId = routeIdeaId ?? params.get("idea");

  const [filters, setFilters] = useState<HubFilters>(DEFAULT_FILTERS);
  const [searchText, setSearchText] = useState("");
  const [showPost, setShowPost] = useState(false);
  const [showGenerate, setShowGenerate] = useState(false);
  const [reviewing, setReviewing] = useState<AiIdea | null>(null);
  const [reporting, setReporting] = useState<HubIdea | null>(null);
  const [sharing, setSharing] = useState<HubIdea | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);

  // ---- data ------------------------------------------------------------------------------------------------------------------------
  const feed = useHubFeed(filters);
  const facets = useHubFacets();
  const { vote, like, save } = useIdeaEngagement();
  const setPublished = useSetPublished();
  const startWorkspace = useStartWorkspace();
  const ai = useIdeaAi();
  const budget = useBudgetEstimate();

  const detail = useIdeaById(selectedId);
  const selected: HubIdea | null = useMemo(
    () => (selectedId ? feed.ideas.find((i) => i.id === selectedId) ?? detail.data ?? null : null),
    [selectedId, feed.ideas, detail.data],
  );

  // typing searches the whole database after a short pause; it never calls the AI
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.query === searchText ? f : { ...f, query: searchText })), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [searchText]);

  // infinite scroll
  const observer = useRef<IntersectionObserver | null>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = feed;
  const sentinel = useCallback((node: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!node || typeof IntersectionObserver === "undefined") return;
    observer.current = new IntersectionObserver((e) => { if (e[0].isIntersecting && hasNextPage && !isFetchingNextPage) void fetchNextPage(); }, { rootMargin: "300px" });
    observer.current.observe(node);
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  // ---- filters ---------------------------------------------------------------------------------------------------------------------
  const patch = (p: Partial<HubFilters>) => setFilters((f) => ({ ...f, ...p }));
  const clearFilters = () => { setSearchText(""); setFilters({ ...DEFAULT_FILTERS, sort: filters.sort }); };
  const domainOptions = facets.data?.domains ?? [];
  const authorOptions = useMemo(() => {
    const list = (facets.data?.authors ?? []).map((a) => ({ id: a.id, name: a.full_name || "Anonymous", count: a.count }));
    if (filters.author && !list.some((a) => a.id === filters.author!.id)) list.unshift({ id: filters.author.id, name: filters.author.name, count: 0 });
    return list;
  }, [facets.data, filters.author]);

  // ---- actions ---------------------------------------------------------------------------------------------------------------------
  const open = (i: HubIdea) => setParams((p) => { const n = new URLSearchParams(p); n.set("idea", i.id); return n; });
  const closeDetail = () => {
    if (routeIdeaId) { navigate("/dashboard/ideas"); return; }
    setParams((p) => { const n = new URLSearchParams(p); n.delete("idea"); return n; });
  };

  const copy = async (i: HubIdea) => {
    const text = [i.title, "", i.description, i.problem_statement ? `\nProblem: ${i.problem_statement}` : "", i.solution ? `\nSolution: ${i.solution}` : "", i.target_market ? `\nTarget Market: ${i.target_market}` : ""].filter(Boolean).join("\n");
    try { await navigator.clipboard.writeText(text); toast({ title: "Copied to clipboard" }); } catch { toast({ title: "Couldn't copy", variant: "destructive" }); }
  };

  const actions: IdeaActions = {
    onOpen: open,
    onVote: (i, type) => vote.mutate({ idea: i, type }),
    onLike: (i) => like.mutate({ idea: i, liked: !i.liked }),
    onSave: (i) => save.mutate({ idea: i, saved: !i.saved }),
    onShare: setSharing,
    onCopy: copy,
    onBudget: (i) => void budget.run(i),
    onReport: setReporting,
    onStartWorkspace: (i) => { setStartingId(i.id); startWorkspace.mutate(i.id, { onSuccess: (r) => navigate(`/dashboard/workspace/${r.workspace_id}`), onSettled: () => setStartingId(null) }); },
    onOpenWorkspace: (id) => navigate(`/dashboard/workspace/${id}`),
    onPublish: (i, published) => setPublished.mutate({ id: i.id, published }),
    onFilterAuthor: (a) => { patch({ author: a, mine: false }); window.scrollTo?.({ top: 0, behavior: "smooth" }); },
  };

  // The AI runs ONLY from these two explicit requests.
  const getAiIdeas = (input: Parameters<typeof ai.generate>[0]) => ai.generate(input);
  const generateForSearch = () => {
    const q = searchText.trim();
    if (q) void ai.generate({ domain: q, problem: q, count: 3 });
  };

  // ---- render ----------------------------------------------------------------------------------------------------------------------
  if (selectedId) {
    if (!selected) {
      return (
        <div className="fixed inset-0 z-50 bg-background flex items-center justify-center p-6">
          {detail.isLoading ? <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" aria-label="Loading idea" /> : (
            <div className="text-center space-y-3 max-w-sm">
              <Lightbulb className="h-10 w-10 text-muted-foreground mx-auto" />
              <h2 className="text-lg font-semibold">{detail.isError ? "Couldn't load this idea" : "This idea isn't available"}</h2>
              <p className="text-sm text-muted-foreground">{detail.isError ? friendlyIdeaError(detail.error) : "It may have been removed or made private by its author."}</p>
              <div className="flex gap-2 justify-center">
                {detail.isError && <Button variant="outline" onClick={() => detail.refetch()}><RefreshCw className="h-4 w-4 mr-2" /> Retry</Button>}
                <Button onClick={closeDetail}>Back to Ideas Hub</Button>
              </div>
            </div>
          )}
        </div>
      );
    }
    return (
      <>
        <IdeaDetail idea={selected} currentUserId={user?.id} onBack={closeDetail} startingWorkspace={startingId === selected.id} {...actions} />
        {sharing && <ShareDialog open onOpenChange={(o) => { if (!o) setSharing(null); }} title={sharing.title} url={`${window.location.origin}/dashboard/ideas/${sharing.id}`} />}
        <ReportIdeaDialog idea={reporting} onClose={() => setReporting(null)} />
        <BudgetDialog estimate={budget.estimate} onClose={budget.close} />
      </>
    );
  }

  const empty = emptyState(filters);
  const showEmpty = !feed.isLoading && !feed.isError && feed.ideas.length === 0;

  return (
    <div className="space-y-6">
      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-foreground flex items-center gap-2"><Lightbulb className="h-8 w-8 text-primary" /> Ideas Hub</h1>
          <p className="text-muted-foreground mt-1">Discover ideas, vote on the best ones and turn them into workspaces</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setShowGenerate(true)} disabled={ai.isGenerating} className="gap-2">
            {ai.isGenerating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Brain className="h-4 w-4" />} Get AI Ideas
          </Button>
          <Button onClick={() => setShowPost(true)} className="bg-primary text-primary-foreground shadow-glow"><Plus className="h-4 w-4 mr-2" /> Submit Idea</Button>
        </div>
      </motion.div>

      {/* search + sort */}
      <div className="flex flex-col lg:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input type="search" aria-label="Search ideas" placeholder="Search titles, descriptions, domains, authors…" value={searchText} onChange={(e) => setSearchText(e.target.value)} className="pl-10 pr-10" />
          {searchText && (
            <button type="button" aria-label="Clear search" onClick={() => setSearchText("")} className="absolute right-2 top-1/2 -translate-y-1/2 h-7 w-7 inline-flex items-center justify-center rounded hover:bg-secondary"><X className="h-4 w-4" /></button>
          )}
        </div>
        {searchText.trim() && (
          <Button variant="outline" className="gap-2 shrink-0" onClick={generateForSearch} disabled={ai.isGenerating}>
            {ai.isGenerating ? <Loader2 className="h-4 w-4 animate-spin" /> : <BrainCircuit className="h-4 w-4" />} Generate AI ideas for “{searchText.trim().slice(0, 24)}{searchText.trim().length > 24 ? "…" : ""}”
          </Button>
        )}
        <Select value={filters.sort} onValueChange={(v) => patch({ sort: v as IdeaSort })}>
          <SelectTrigger className="w-full lg:w-[160px]" aria-label="Sort ideas"><SelectValue /></SelectTrigger>
          <SelectContent>{SORT_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value} title={o.hint}>{o.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>

      {/* filters */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by domain">
          <button type="button" aria-pressed={filters.domain === "all"} onClick={() => patch({ domain: "all" })}
            className={`rounded-full px-4 h-9 text-sm border transition-colors ${filters.domain === "all" ? "bg-primary text-primary-foreground border-primary" : "hover:bg-secondary"}`}>All</button>
          {domainOptions.map((d) => (
            <button key={d.domain} type="button" aria-pressed={filters.domain === d.domain} onClick={() => patch({ domain: d.domain })}
              className={`rounded-full px-4 h-9 text-sm border transition-colors ${filters.domain === d.domain ? "bg-primary text-primary-foreground border-primary" : "hover:bg-secondary"}`}>{d.domain} <span className="opacity-60">{d.count}</span></button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant={filters.mine ? "default" : "outline"} size="sm" aria-pressed={filters.mine} onClick={() => patch({ mine: !filters.mine, author: null })} className="gap-2">
            <UserRound className="h-4 w-4" /> My Posted Ideas
          </Button>
          <Select value={filters.author?.id ?? "all"} onValueChange={(v) => { const a = authorOptions.find((x) => x.id === v); patch({ author: a ? { id: a.id, name: a.name } : null, mine: false }); }} disabled={filters.mine}>
            <SelectTrigger className="w-[200px] h-9" aria-label="Filter by author"><SelectValue placeholder="All authors" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All authors</SelectItem>
              {authorOptions.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}{a.count ? ` (${a.count})` : ""}</SelectItem>)}
            </SelectContent>
          </Select>
          {hasActiveFilters(filters) && <Button variant="ghost" size="sm" onClick={clearFilters}><X className="h-4 w-4 mr-1" /> Clear filters</Button>}
          <p className="ml-auto text-sm text-muted-foreground" aria-live="polite">
            {feed.isLoading ? "Loading…" : feed.isError ? "" : `${feed.total} ${feed.total === 1 ? "idea" : "ideas"}${hasActiveFilters(filters) ? " found" : ""}`}
          </p>
        </div>
      </div>

      {ai.isGenerating && (
        <div className="flex items-center justify-center gap-3 py-4 text-muted-foreground" role="status"><Loader2 className="h-5 w-5 animate-spin" /> Generating ideas…</div>
      )}
      <AiSuggestionsTray ideas={ai.suggestions} title={ai.lastDomain ? `AI suggestions for “${ai.lastDomain}”` : "AI suggestions"}
        onReview={setReviewing} onDiscard={ai.discard} onClear={ai.clear} />

      {/* list */}
      {feed.isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" aria-busy="true" aria-label="Loading ideas">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-72 rounded-md" />)}
        </div>
      ) : feed.isError ? (
        <div className="text-center py-12 space-y-3" role="alert">
          <Lightbulb className="h-10 w-10 text-muted-foreground mx-auto" />
          <h3 className="text-lg font-semibold">Couldn't load ideas</h3>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">{friendlyIdeaError(feed.error)}</p>
          <Button variant="outline" onClick={() => feed.refetch()}><RefreshCw className="h-4 w-4 mr-2" /> Try again</Button>
        </div>
      ) : showEmpty ? (
        <div className="text-center py-12 space-y-3">
          <BrainCircuit className="h-12 w-12 text-muted-foreground mx-auto" />
          <h3 className="text-lg font-semibold">{empty.title}</h3>
          <p className="text-muted-foreground">{empty.body}</p>
          <div className="flex flex-wrap gap-2 justify-center">
            {empty.action === "clear" ? <Button variant="outline" onClick={clearFilters}>Clear filters</Button> : <Button onClick={() => setShowPost(true)}>Submit an idea</Button>}
            {searchText.trim() && <Button variant="outline" onClick={generateForSearch} disabled={ai.isGenerating}><BrainCircuit className="h-4 w-4 mr-2" /> Generate AI ideas for “{searchText.trim()}”</Button>}
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {feed.ideas.map((idea) => (
              <IdeaCard key={idea.id} idea={idea} currentUserId={user?.id} startingWorkspace={startingId === idea.id} budgetBusy={budget.busyId === idea.id} {...actions} />
            ))}
          </div>
          {feed.hasNextPage && (
            <div ref={sentinel} className="flex justify-center py-6">
              {feed.isFetchingNextPage ? <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading more" /> : <Button variant="outline" onClick={() => feed.fetchNextPage()}>Load more</Button>}
            </div>
          )}
        </>
      )}

      <PostIdeaDialog open={showPost} onClose={() => setShowPost(false)} />
      <PostIdeaDialog open={!!reviewing} onClose={() => setReviewing(null)}
        initial={reviewing ? { title: reviewing.title, description: reviewing.description, domain: reviewing.domain, target_market: reviewing.target_market, problem_statement: reviewing.problem_statement, solution: reviewing.solution, is_ai_generated: true } : null}
        onPublished={() => { if (reviewing) ai.discard(reviewing.key); }} />
      <AiGenerateDialog open={showGenerate} onClose={() => setShowGenerate(false)} busy={ai.isGenerating} onGenerate={getAiIdeas} defaultDomain={filters.domain !== "all" ? filters.domain : undefined} />
      <ReportIdeaDialog idea={reporting} onClose={() => setReporting(null)} />
      <BudgetDialog estimate={budget.estimate} onClose={budget.close} />
      {sharing && <ShareDialog open onOpenChange={(o) => { if (!o) setSharing(null); }} title={sharing.title} url={`${window.location.origin}/dashboard/ideas/${sharing.id}`} />}
    </div>
  );
}
