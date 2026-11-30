import { useEffect, useState } from "react";
import { Brain, Lightbulb, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { type PublishInput, usePublishIdea } from "@/hooks/useIdeasHub";
import { IDEA_DOMAINS, friendlyIdeaError, ideaProblems } from "@/lib/ideasHub";

const EMPTY: PublishInput = { title: "", description: "", domain: "EdTech", target_market: "", problem_statement: "", solution: "" };

interface Props {
  open: boolean;
  onClose: () => void;
  /** Starting values - used when an AI suggestion is reviewed before publishing. */
  initial?: Partial<PublishInput> | null;
  onPublished?: () => void;
}

/** The one place an idea is posted. Whoever clicks "Publish" here is the author; an AI suggestion keeps its label because the person chose to post it. */
export function PostIdeaDialog({ open, onClose, initial, onPublished }: Props) {
  const publish = usePublishIdea();
  const [form, setForm] = useState<PublishInput>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const isAi = !!initial?.is_ai_generated;
  const set = (k: keyof PublishInput) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => { if (open) { setForm({ ...EMPTY, ...initial }); setError(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    const problems = ideaProblems(form);
    if (problems.length) { setError(problems[0]); return; }
    setError(null);
    try { await publish.mutateAsync({ ...form, is_ai_generated: isAi }); onPublished?.(); onClose(); }
    catch (e) { setError(friendlyIdeaError(e)); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">{isAi ? <Brain className="h-5 w-5 text-primary" /> : <Lightbulb className="h-5 w-5 text-primary" />} {isAi ? "Review before publishing" : "Submit Your Idea"}</DialogTitle>
          <DialogDescription>
            {isAi ? "This idea was written by AI. Edit anything you like - it is published under your name, with an “AI Generated” label, only when you press Publish."
              : "Share your idea with the community. It appears on Ideas Hub as soon as you publish."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="idea-title">Title *</Label>
            <Input id="idea-title" maxLength={120} placeholder="A catchy title for your idea" value={form.title} onChange={(e) => set("title")(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="idea-description">Description *</Label>
            <Textarea id="idea-description" maxLength={4000} placeholder="Describe your idea in detail..." value={form.description} onChange={(e) => set("description")(e.target.value)} className="min-h-[100px]" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="idea-domain">Domain *</Label>
              <Select value={form.domain} onValueChange={set("domain")}>
                <SelectTrigger id="idea-domain"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[...new Set([...IDEA_DOMAINS, form.domain].filter(Boolean))].map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="idea-market">Target Market</Label>
              <Input id="idea-market" placeholder="e.g., College students" value={form.target_market ?? ""} onChange={(e) => set("target_market")(e.target.value)} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="idea-problem">Problem Statement</Label>
            <Textarea id="idea-problem" placeholder="What problem does this solve?" value={form.problem_statement ?? ""} onChange={(e) => set("problem_statement")(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="idea-solution">Proposed Solution</Label>
            <Textarea id="idea-solution" placeholder="How does your idea solve this problem?" value={form.solution ?? ""} onChange={(e) => set("solution")(e.target.value)} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={publish.isPending}>
            {publish.isPending ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Publishing…</> : <><Plus className="h-4 w-4 mr-2" /> Publish</>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
