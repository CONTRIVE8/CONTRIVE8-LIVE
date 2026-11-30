import { useEffect, useState } from "react";
import { CheckCircle2, EyeOff, Loader2, Lock, Share2 } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useIdeaById } from "@/hooks/useIdeasHub";
import type { IdeaWorkspace } from "@/hooks/useIdeaWorkspace";
import { IDEA_DOMAINS, friendlyIdeaError, ideaProblems, shareDraftFromWorkspace, type ShareDraft } from "@/lib/ideasHub";

interface Props {
  open: boolean;
  onClose: () => void;
  workspace: IdeaWorkspace;
  details: Record<string, Record<string, unknown>> | undefined;
  share: { mutateAsync: (d: ShareDraft & { publish: boolean }) => Promise<{ idea_id: string; is_published: boolean }>; isPending: boolean };
}

/**
 * Publishing a workspace to Ideas Hub. Only the fields in this preview are shared; tasks, notes, documents, validations, pitch decks and
 * feedback stay private. Nothing is posted until the owner presses the button, and a draft can be saved without making it public.
 */
export function ShareToHubDialog({ open, onClose, workspace, details, share }: Props) {
  const existing = useIdeaById(open ? workspace.published_idea_id : null);
  const [draft, setDraft] = useState<ShareDraft>(() => shareDraftFromWorkspace(workspace, details));
  const [publish, setPublish] = useState(true);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ idea_id: string; is_published: boolean } | null>(null);
  const set = (k: keyof ShareDraft) => (v: string) => setDraft((d) => ({ ...d, [k]: v }));

  useEffect(() => {
    if (!open) return;
    setError(null); setResult(null); setConfirmed(false); setPublish(true);
    const e = existing.data;
    setDraft(e
      ? { title: e.title, description: e.description, domain: e.domain, target_market: e.target_market ?? "", problem_statement: e.problem_statement ?? "", solution: e.solution ?? "" }
      : shareDraftFromWorkspace(workspace, details));
  }, [open, existing.data?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const already = !!workspace.published_idea_id;
  const submit = async () => {
    const problems = ideaProblems(draft);
    if (problems.length) { setError(problems[0]); return; }
    if (publish && !confirmed) { setError("Please confirm that you want this to be public."); return; }
    setError(null);
    try { setResult(await share.mutateAsync({ ...draft, publish })); } catch (e) { setError(friendlyIdeaError(e)); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Share2 className="h-5 w-5 text-primary" /> {already ? "Update on Ideas Hub" : "Share to Ideas Hub"}</DialogTitle>
          <DialogDescription>{result ? "Done." : "Review exactly what will appear on Ideas Hub. You can edit it before sharing."}</DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-3 py-2" role="status">
            <p className="flex items-center gap-2 font-medium">
              {result.is_published ? <><CheckCircle2 className="h-5 w-5 text-success" /> Your idea is live on Ideas Hub.</> : <><EyeOff className="h-5 w-5" /> Saved as a draft - only you can see it.</>}
            </p>
            <Button asChild variant="outline"><Link to={`/dashboard/ideas/${result.idea_id}`} onClick={onClose}>View in Ideas Hub</Link></Button>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="share-title">Title *</Label>
              <Input id="share-title" maxLength={120} value={draft.title} onChange={(e) => set("title")(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="share-description">Description *</Label>
              <Textarea id="share-description" maxLength={4000} value={draft.description} onChange={(e) => set("description")(e.target.value)} className="min-h-[90px]" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="share-domain">Domain *</Label>
                <Select value={draft.domain} onValueChange={set("domain")}>
                  <SelectTrigger id="share-domain"><SelectValue /></SelectTrigger>
                  <SelectContent>{[...new Set([...IDEA_DOMAINS, draft.domain].filter(Boolean))].map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="share-market">Target market</Label>
                <Input id="share-market" value={draft.target_market} onChange={(e) => set("target_market")(e.target.value)} />
              </div>
            </div>
            <div className="space-y-2"><Label htmlFor="share-problem">Problem</Label><Textarea id="share-problem" value={draft.problem_statement} onChange={(e) => set("problem_statement")(e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="share-solution">Solution</Label><Textarea id="share-solution" value={draft.solution} onChange={(e) => set("solution")(e.target.value)} /></div>

            <div className="rounded-lg border border-border/60 bg-secondary/30 p-3 text-sm flex gap-2">
              <Lock className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
              <p className="text-muted-foreground"><strong className="text-foreground">Stays private:</strong> your tasks, notes, uploaded documents, AI validations, pitch decks, investor shares and feedback. Only the fields above are shared.</p>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium mb-1">Visibility</legend>
              <label className="flex items-start gap-2 text-sm cursor-pointer"><input type="radio" name="share-visibility" checked={publish} onChange={() => setPublish(true)} className="mt-1 h-4 w-4 accent-primary" /><span><strong>Publish now</strong> - everyone on Contriver can see, vote on and comment on it.</span></label>
              <label className="flex items-start gap-2 text-sm cursor-pointer"><input type="radio" name="share-visibility" checked={!publish} onChange={() => setPublish(false)} className="mt-1 h-4 w-4 accent-primary" /><span><strong>Save as a draft</strong> - only you can see it. Publish later from Ideas Hub.</span></label>
            </fieldset>
            {publish && (
              <label className="flex items-start gap-2 text-sm cursor-pointer">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-1 h-4 w-4 accent-primary" />
                <span>I understand this idea will be public and shown under my name.</span>
              </label>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </div>
        )}

        <DialogFooter>
          {result ? <Button onClick={onClose}>Close</Button> : (
            <>
              <Button variant="outline" onClick={onClose}>Cancel</Button>
              <Button onClick={submit} disabled={share.isPending}>
                {share.isPending ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Saving…</> : publish ? (already ? "Update & publish" : "Publish to Ideas Hub") : "Save draft"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
