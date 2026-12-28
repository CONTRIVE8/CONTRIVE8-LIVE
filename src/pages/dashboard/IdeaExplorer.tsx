import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Loader2, RefreshCw, Brain, Users, TrendingUp, Sword, Lightbulb, ChevronDown, ChevronUp, ArrowRight, BrainCircuit } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ExplorerHistory } from "@/components/ideas/ExplorerHistory";
import { useExploration, useSaveExploration, type Exploration } from "@/hooks/useIdeaExplorations";
import { QUICK_QUESTIONS, deriveTitle, isCompleteAnalysis, toDirections, toSections, withFocus } from "@/lib/ideaExplorer";
import { useIdeaWorkspaces } from "@/hooks/useIdeaWorkspace";

const ICONS: Record<string, React.ElementType> = {
  problem_space: Brain, target_audiences: Users, market_opportunities: TrendingUp, competitor_landscape: Sword, business_possibilities: Lightbulb,
};

export default function IdeaExplorer() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { createWorkspace } = useIdeaWorkspaces();
  const save = useSaveExploration();
  const [params, setParams] = useSearchParams();
  const openId = params.get("h");
  const [tab, setTab] = useState<"explore" | "history">("explore");
  const [input, setInput] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const [isExploring, setIsExploring] = useState(false);
  const [analysis, setAnalysis] = useState<unknown | null>(null);
  const [unsaved, setUnsaved] = useState<{ analysis: unknown; input: string; focus: string | null } | null>(null);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const stored = useExploration(openId);

  const sections = analysis ? toSections(analysis) : null;
  const directions = analysis ? toDirections(analysis) : [];

  // Opening a history item (or refreshing on ?h=<id>) restores the stored input and result. No AI request is made.
  const restore = (e: Exploration) => {
    setInput(e.original_input); setFocus(e.exploration_type); setAnalysis(e.analysis); setUnsaved(null); setExpanded({}); setTab("explore");
  };
  useEffect(() => { if (stored.data) restore(stored.data); }, [stored.data?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const persist = async (a: unknown, inputText: string, f: string | null) => {
    try {
      const row = await save.mutateAsync({ original_input: inputText, title: deriveTitle(inputText), analysis: a, exploration_type: f });
      setUnsaved(null);
      setParams((p) => { const n = new URLSearchParams(p); n.set("h", row.id); return n; }, { replace: true });
    } catch {
      setUnsaved({ analysis: a, input: inputText, focus: f });
      toast({ variant: "destructive", title: "Couldn't save to history", description: "Your analysis is shown below. Use “Save to history” to retry." });
    }
  };

  const explore = async () => {
    if (!input.trim()) return;
    const submitted = input.trim();
    setIsExploring(true);
    setAnalysis(null);
    setUnsaved(null);
    setParams((p) => { const n = new URLSearchParams(p); n.delete("h"); return n; }, { replace: true });
    try {
      const { data, error } = await supabase.functions.invoke("idea-explorer", {
        body: { idea: withFocus(submitted, focus) },
      });
      if (error) throw error;
      if (!isCompleteAnalysis(data)) throw new Error("The analysis came back empty. Please try again.");
      setAnalysis(data);
      setIsExploring(false);
      await persist(data, submitted, focus); // only a complete, successful result is ever saved
    } catch (e) {
      toast({ title: "Exploration failed", description: e.message, variant: "destructive" });
    } finally {
      setIsExploring(false);
    }
  };

  const convertToWorkspace = async (direction?: ReturnType<typeof toDirections>[number]) => {
    const name = direction?.title || input.trim().slice(0, 100);
    const result = await createWorkspace.mutateAsync({
      idea_name: name,
      one_liner: direction?.description || input.trim(),
      domain: "General",
    });
    navigate(`/dashboard/workspace/${result.id}`);
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div>
        <h1 className="text-3xl font-bold text-foreground">Idea Explorer</h1>
        <p className="text-muted-foreground mt-1">
          Explore and expand your idea before building. Get AI-powered structured insights.
        </p>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as "explore" | "history")}>
        <TabsList>
          <TabsTrigger value="explore">Explore</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="history" className="mt-4">
          <ExplorerHistory
            onGoExplore={() => setTab("explore")}
            onOpen={(e) => { restore(e); setParams((p) => { const n = new URLSearchParams(p); n.set("h", e.id); return n; }, { replace: true }); }}
          />
        </TabsContent>
        <TabsContent value="explore" className="mt-4 space-y-6">
      {openId && stored.isLoading && <div className="flex justify-center py-6" role="status"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
      {openId && !stored.isLoading && (stored.isError || stored.data === null) && (
        <Card className="border-border/50 bg-card/80"><CardContent className="flex items-center justify-between gap-3 py-4 text-sm text-muted-foreground">
          <span>{stored.isError ? "We couldn't load that exploration." : "That exploration is no longer in your history."}</span>
          {stored.isError ? <Button size="sm" variant="outline" onClick={() => stored.refetch()}><RefreshCw className="mr-2 h-4 w-4" />Try again</Button>
            : <Button size="sm" variant="outline" onClick={() => setParams({}, { replace: true })}>Dismiss</Button>}
        </CardContent></Card>
      )}
      {/* Input */}
      <Card className="bg-card/80 border-border/50">
        <CardContent className="pt-6 space-y-4">
          <Textarea
            placeholder="Describe your idea... e.g. 'An app that helps students find affordable housing near universities'"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            rows={4}
            className="bg-background text-base"
          />
          <div className="flex items-center gap-3">
            <Button onClick={explore} disabled={!input.trim() || isExploring} className="bg-primary text-primary-foreground">
              {isExploring ? (
                <><Loader2 className="h-4 w-4 animate-spin mr-2" />Exploring...</>
              ) : (
                <><BrainCircuit className="h-4 w-4 mr-2" />Explore Idea</>
              )}
            </Button>
            <div className="flex flex-wrap gap-2 text-sm" role="group" aria-label="Quick questions">
              {QUICK_QUESTIONS.map((qq) => (
                <button key={qq} type="button" aria-pressed={focus === qq} onClick={() => setFocus(focus === qq ? null : qq)} disabled={isExploring}
                  className={`rounded-full border px-3 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${focus === qq ? "border-primary bg-primary/10 text-primary" : "border-border/60 text-muted-foreground hover:text-foreground"}`}>
                  {qq}
                </button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Results */}
      <AnimatePresence>
        {sections && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="space-y-4"
          >
            {unsaved && (
              <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-secondary/30 p-3 text-sm">
                <span>This analysis isn't saved to your history yet.</span>
                <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => persist(unsaved.analysis, unsaved.input, unsaved.focus)}>
                  {save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Save to history
                </Button>
              </div>
            )}
            {sections.filter((sec) => sec.items.length > 0).map((section, i) => {
              const Icon = ICONS[section.key] ?? Lightbulb;
              const isExpanded = expanded[i] !== false;
              return (
                <Card key={i} className="bg-card/80 border-border/50">
                  <CardHeader
                    className="cursor-pointer flex flex-row items-center justify-between"
                    onClick={() => setExpanded(p => ({ ...p, [i]: !isExpanded }))}
                  >
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Icon className="h-5 w-5 text-primary" />
                      {section.title}
                      <Badge variant="secondary" className="ml-2">{section.items.length}</Badge>
                    </CardTitle>
                    {isExpanded ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
                  </CardHeader>
                  {isExpanded && (
                    <CardContent>
                      <ul className="space-y-2">
                        {section.items.map((item, j) => (
                          <li key={j} className="flex items-start gap-2 text-sm">
                            <span className="text-primary mt-1">•</span>
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  )}
                </Card>
              );
            })}

            {/* Directions */}
            {directions.length > 0 && (
              <Card className="bg-card/80 border-border/50">
                <CardHeader>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <ArrowRight className="h-5 w-5 text-accent" />
                    Possible Directions
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {directions.map((dir, i) => (
                    <div key={i} className="p-4 rounded-lg bg-secondary/30 hover:bg-secondary/50 transition-colors">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h4 className="font-semibold">{dir.title}</h4>
                          <p className="text-sm text-muted-foreground mt-1">{dir.description}</p>
                        </div>
                        <Button size="sm" onClick={() => convertToWorkspace(dir)}>
                          Build This
                        </Button>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* Convert to workspace */}
            <div className="flex justify-center">
              <Button variant="outline" onClick={() => convertToWorkspace()}>
                <Lightbulb className="h-4 w-4 mr-2" />
                Save as Draft & Open Workspace
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
        </TabsContent>
      </Tabs>
    </div>
  );
}
