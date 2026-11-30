import { useEffect, useState } from "react";
import { Flag, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useReportIdea } from "@/hooks/useIdeasHub";
import { REPORT_REASONS, friendlyIdeaError, reportProblem } from "@/lib/ideasHub";

interface Props { idea: { id: string; title: string } | null; onClose: () => void }

export function ReportIdeaDialog({ idea, onClose }: Props) {
  const report = useReportIdea();
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => { if (idea) { setReason(""); setDetails(""); setError(null); setSent(false); report.reset(); } }, [idea?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    const problem = reportProblem(reason, details);
    if (problem) { setError(problem); return; }
    setError(null);
    try { await report.mutateAsync({ id: idea!.id, reason, details }); setSent(true); }
    catch (e) { setError(friendlyIdeaError(e, "Couldn't send your report. Please try again.")); }
  };

  return (
    <Dialog open={!!idea} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Flag className="h-5 w-5 text-destructive" /> Report idea</DialogTitle>
          <DialogDescription>{sent ? "Thanks for helping keep Ideas Hub useful." : <>Tell us what's wrong with “{idea?.title}”. Reports are private - the author is not told who reported.</>}</DialogDescription>
        </DialogHeader>
        {sent ? (
          <p className="text-sm text-muted-foreground">Our team will review your report. You don't need to do anything else.</p>
        ) : (
          <div className="space-y-4">
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium mb-2">Reason</legend>
              {REPORT_REASONS.map((r) => (
                <label key={r.value} className="flex items-center gap-2 text-sm cursor-pointer min-h-9">
                  <input type="radio" name="report-reason" value={r.value} checked={reason === r.value} onChange={() => { setReason(r.value); setError(null); }} className="h-4 w-4 accent-primary" />
                  {r.label}
                </label>
              ))}
            </fieldset>
            <div className="space-y-1.5">
              <Label htmlFor="report-details">Details {reason === "other" ? "(required)" : "(optional)"}</Label>
              <Textarea id="report-details" value={details} maxLength={500} onChange={(e) => setDetails(e.target.value)} placeholder="Anything that helps us understand" className="min-h-[80px]" />
              <p className="text-xs text-muted-foreground text-right">{details.length}/500</p>
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </div>
        )}
        <DialogFooter>
          {sent ? <Button onClick={onClose}>Done</Button> : (
            <>
              <Button variant="outline" onClick={onClose}>Cancel</Button>
              <Button variant="destructive" onClick={submit} disabled={report.isPending}>
                {report.isPending ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Sending…</> : "Send report"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
