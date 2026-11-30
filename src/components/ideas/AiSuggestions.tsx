import { useState } from "react";
import { Brain, Loader2, Trash2, Pencil, X, BrainCircuit } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { IDEA_DOMAINS, type AiIdea } from "@/lib/ideasHub";
import type { GenerateInput } from "@/hooks/useIdeaAi";
import { domainColor } from "./ideaUi";

interface GenerateProps {
  open: boolean; onClose: () => void; busy: boolean;
  onGenerate: (i: GenerateInput) => Promise<unknown>;
  defaultDomain?: string;
}

/** The form behind "Get AI Ideas". Nothing is requested until the button inside it is pressed. */
export function AiGenerateDialog({ open, onClose, busy, onGenerate, defaultDomain }: GenerateProps) {
  const [domain, setDomain] = useState(defaultDomain && (IDEA_DOMAINS as readonly string[]).includes(defaultDomain) ? defaultDomain : "EdTech");
  const [problem, setProblem] = useState("");
  const [budget, setBudget] = useState("");
  const go = async () => { const r = await onGenerate({ domain, problem, budget, count: 3 }); if (r === "ok") onClose(); };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Brain className="h-5 w-5 text-primary" /> Get AI Ideas</DialogTitle>
          <DialogDescription>AI will suggest a few ideas for you to review. Nothing is posted until you choose to publish it.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="ai-domain">Domain</Label>
            <Select value={domain} onValueChange={setDomain}>
              <SelectTrigger id="ai-domain"><SelectValue /></SelectTrigger>
              <SelectContent>{IDEA_DOMAINS.filter((d) => d !== "General").map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-problem">Problem area (optional)</Label>
            <Input id="ai-problem" placeholder="e.g., student engagement" value={problem} onChange={(e) => setProblem(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-budget">Budget (optional)</Label>
            <Input id="ai-budget" placeholder="e.g., ₹50,000 bootstrap" value={budget} onChange={(e) => setBudget(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={go} disabled={busy}>
            {busy ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Generating…</> : <><BrainCircuit className="h-4 w-4 mr-2" /> Generate ideas</>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface TrayProps {
  ideas: AiIdea[]; title?: string;
  onReview: (i: AiIdea) => void;     // opens the edit-and-publish dialog
  onDiscard: (key: string) => void;
  onClear: () => void;
}

/** AI suggestions waiting for a decision. They exist only in this browser tab until the person publishes one. */
export function AiSuggestionsTray({ ideas, title = "AI suggestions", onReview, onDiscard, onClear }: TrayProps) {
  if (!ideas.length) return null;
  return (
    <section aria-label="AI suggestions" className="rounded-md border border-primary/30 bg-primary/5 p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold flex items-center gap-2"><BrainCircuit className="h-4 w-4 text-primary" /> {title}</h2>
          <p className="text-xs text-muted-foreground">Previews only - not posted yet. Review, edit, publish or discard each one.</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClear} aria-label="Dismiss all suggestions"><X className="h-4 w-4 mr-1" /> Dismiss all</Button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {ideas.map((i) => (
          <Card key={i.key} className="border-border/50 flex flex-col" data-testid="ai-preview">
            <CardHeader className="pb-2 space-y-2">
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="outline" className={domainColor(i.domain)}>{i.domain}</Badge>
                <Badge variant="secondary" className="bg-primary/10 text-primary border-0 gap-1"><Brain className="h-3 w-3" /> AI Generated</Badge>
              </div>
              <h3 className="font-semibold leading-snug">{i.title}</h3>
            </CardHeader>
            <CardContent className="flex-1 pb-3"><p className="text-sm text-muted-foreground line-clamp-4">{i.description}</p></CardContent>
            <CardFooter className="gap-2 pt-0 flex-wrap">
              <Button size="sm" onClick={() => onReview(i)}><Pencil className="h-3.5 w-3.5 mr-1.5" /> Review &amp; publish</Button>
              <Button size="sm" variant="ghost" onClick={() => onDiscard(i.key)} aria-label={`Discard ${i.title}`}><Trash2 className="h-3.5 w-3.5 mr-1.5" /> Discard</Button>
            </CardFooter>
          </Card>
        ))}
      </div>
    </section>
  );
}
