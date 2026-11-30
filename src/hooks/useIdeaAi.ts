import { useCallback, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { AI_CACHE_MS, AI_COOLDOWN_MS, type AiIdea, aiRequestKey, friendlyIdeaError, normalizeAiIdeas } from "@/lib/ideasHub";
import { rateLimitMessage } from "@/lib/rateLimit";

/** The edge function answers errors with a JSON body; supabase-js only gives a generic message, so read the real one. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function invokeError(error: any): Promise<Error> {
  try {
    const body = await error?.context?.json?.();
    if (body?.error) return Object.assign(new Error(rateLimitMessage(error.context?.status, body, error.context?.headers?.get?.("Retry-After")) ?? body.error), { status: error.context?.status });
  } catch { /* fall through */ }
  return error instanceof Error ? error : new Error(String(error?.message ?? error));
}

// Answers are remembered for a while so the same request never costs two AI calls (also across page visits).
const cache = new Map<string, { at: number; value: unknown }>();
const fresh = (k: string) => { const c = cache.get(k); return c && Date.now() - c.at < AI_CACHE_MS ? c.value : undefined; };
export function clearAiCache() { cache.clear(); }

export interface GenerateInput { domain: string; problem?: string; budget?: string; count?: number }

/**
 * AI idea suggestions. Nothing here talks to the ideas table: results are previews held in memory until the person publishes one
 * (usePublishIdea). Generation happens only when generate() is called from a click, never on load.
 */
export function useIdeaAi() {
  const { toast } = useToast();
  const [suggestions, setSuggestions] = useState<AiIdea[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastDomain, setLastDomain] = useState("");
  const inFlight = useRef(false);
  const lastCall = useRef(0);

  const generate = useCallback(async (input: GenerateInput): Promise<"ok" | "busy" | "cooldown" | "empty" | "error"> => {
    const domain = input.domain.trim();
    if (!domain) return "empty";
    if (inFlight.current) return "busy";                       // a second click while the first is running does nothing
    const key = aiRequestKey(domain, input.problem, input.budget);
    const cached = fresh(key) as AiIdea[] | undefined;
    if (cached) { setSuggestions(cached); setLastDomain(domain); setError(null); return "ok"; }   // same request -> no new AI call
    const wait = lastCall.current + AI_COOLDOWN_MS - Date.now();
    if (wait > 0) {
      toast({ title: "Give it a moment", description: `You can generate again in ${Math.ceil(wait / 1000)} seconds.` });
      return "cooldown";
    }
    inFlight.current = true; lastCall.current = Date.now(); setIsGenerating(true); setError(null);
    try {
      const { data, error: err } = await supabase.functions.invoke("idea-generator", {
        body: { domain, problemArea: input.problem?.trim() || undefined, budgetConstraints: input.budget?.trim() || undefined, count: Math.min(5, input.count ?? 3) },
      });
      if (err) throw await invokeError(err);
      if (data?.error) throw new Error(data.error);
      const ideas = normalizeAiIdeas(data, domain);
      if (!ideas.length) throw new Error("The AI didn't return any usable ideas. Try rephrasing, or try again in a moment.");
      cache.set(key, { at: Date.now(), value: ideas });
      setSuggestions(ideas); setLastDomain(domain);
      return "ok";
    } catch (e) {
      const msg = friendlyIdeaError(e, "Could not generate ideas. Please try again.");
      setError(msg);
      toast({ title: "AI ideas unavailable", description: msg, variant: "destructive" });
      return "error";
    } finally {
      inFlight.current = false; setIsGenerating(false);
    }
  }, [toast]);

  const discard = useCallback((key: string) => setSuggestions((s) => s.filter((i) => i.key !== key)), []);
  const edit = useCallback((key: string, patch: Partial<AiIdea>) => setSuggestions((s) => s.map((i) => (i.key === key ? { ...i, ...patch } : i))), []);
  const clear = useCallback(() => { setSuggestions([]); setError(null); }, []);

  return { suggestions, isGenerating, error, lastDomain, generate, discard, edit, clear };
}

export interface BudgetEstimate {
  totalEstimate: string; timeline?: string; ideaTitle: string;
  breakdown?: { category: string; estimate: string; details?: string }[]; assumptions?: string[]; costSavingTips?: string[];
}

/** AI budget estimate for one idea - one request at a time, remembered per idea so reopening it is free. */
export function useBudgetEstimate() {
  const { toast } = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<BudgetEstimate | null>(null);
  const inFlight = useRef(false);

  const run = useCallback(async (idea: { id: string; title: string; description: string; problem_statement?: string | null; solution?: string | null; target_market?: string | null; domain: string }) => {
    if (inFlight.current) return;
    const key = `budget|${idea.id}`;
    const cached = fresh(key) as BudgetEstimate | undefined;
    if (cached) { setEstimate(cached); return; }
    inFlight.current = true; setBusyId(idea.id);
    try {
      const { data, error } = await supabase.functions.invoke("idea-generator", {
        body: { mode: "estimate_budget", idea: { title: idea.title, description: idea.description, problem_statement: idea.problem_statement, solution: idea.solution, target_market: idea.target_market, domain: idea.domain } },
      });
      if (error) throw await invokeError(error);
      if (data?.error) throw new Error(data.error);
      const value = { ...data, ideaTitle: idea.title } as BudgetEstimate;
      cache.set(key, { at: Date.now(), value });
      setEstimate(value);
    } catch (e) {
      toast({ title: "Budget estimate failed", description: friendlyIdeaError(e), variant: "destructive" });
    } finally {
      inFlight.current = false; setBusyId(null);
    }
  }, [toast]);

  return { estimate, busyId, run, close: () => setEstimate(null) };
}
