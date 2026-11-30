import { Copy, DollarSign } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import type { BudgetEstimate } from "@/hooks/useIdeaAi";

export function BudgetDialog({ estimate, onClose }: { estimate: BudgetEstimate | null; onClose: () => void }) {
  const { toast } = useToast();
  const copy = async () => {
    if (!estimate) return;
    const text = `Budget Estimate: ${estimate.ideaTitle}\n\nTotal: ${estimate.totalEstimate}\nTimeline: ${estimate.timeline || "N/A"}\n\n${(estimate.breakdown ?? []).map((b) => `${b.category}: ${b.estimate}${b.details ? ` - ${b.details}` : ""}`).join("\n")}`;
    try { await navigator.clipboard.writeText(text); toast({ title: "Budget estimate copied" }); } catch { toast({ title: "Couldn't copy", variant: "destructive" }); }
  };
  return (
    <Dialog open={!!estimate} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><DollarSign className="h-5 w-5 text-success" /> Budget Estimate</DialogTitle>
          <DialogDescription>AI-generated estimate for: <span className="font-medium text-foreground">{estimate?.ideaTitle}</span>. It is a rough guide, not a quote.</DialogDescription>
        </DialogHeader>
        {estimate && (
          <div className="space-y-5 py-2">
            <div className="bg-success/10 border border-success/20 rounded-md p-5 text-center">
              <p className="text-sm text-muted-foreground mb-1">Estimated Total Budget</p>
              <p className="text-2xl font-bold text-success ">{estimate.totalEstimate}</p>
              {estimate.timeline && <p className="text-sm text-muted-foreground mt-1">Timeline: {estimate.timeline}</p>}
            </div>
            {!!estimate.breakdown?.length && (
              <div className="space-y-2">
                <h4 className="font-semibold text-sm">Cost Breakdown</h4>
                <div className="border border-border/50 rounded-lg overflow-x-auto">
                  <table className="w-full text-sm">
                    <tbody>
                      {estimate.breakdown.map((b, i) => (
                        <tr key={i} className="border-t border-border/30 first:border-0">
                          <td className="px-4 py-3"><p className="font-medium">{b.category}</p>{b.details && <p className="text-xs text-muted-foreground mt-0.5">{b.details}</p>}</td>
                          <td className="px-4 py-3 text-right font-medium whitespace-nowrap">{b.estimate}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {!!estimate.assumptions?.length && (
              <div className="space-y-2"><h4 className="font-semibold text-sm">Key Assumptions</h4>
                <ul className="space-y-1">{estimate.assumptions.map((a, i) => <li key={i} className="text-sm text-muted-foreground flex gap-2"><span className="text-primary">•</span>{a}</li>)}</ul></div>
            )}
            {!!estimate.costSavingTips?.length && (
              <div className="space-y-2"><h4 className="font-semibold text-sm">Cost Saving Tips</h4>
                <ul className="space-y-1">{estimate.costSavingTips.map((a, i) => <li key={i} className="text-sm text-muted-foreground flex gap-2"><span className="text-success">✓</span>{a}</li>)}</ul></div>
            )}
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" size="sm" onClick={copy}><Copy className="h-4 w-4 mr-1" /> Copy</Button>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
