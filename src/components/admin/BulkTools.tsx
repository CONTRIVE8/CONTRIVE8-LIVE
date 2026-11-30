// Shared pieces for lists with bulk actions: the selection bar, page-size picker and the per-record result report.
import type { ReactNode } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { BulkResult } from "@/lib/adminApi";

export const PAGE_SIZES = [10, 25, 50] as const;

export function PageSizePicker({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
      <SelectTrigger className="w-28" aria-label="Rows per page"><SelectValue /></SelectTrigger>
      <SelectContent>{PAGE_SIZES.map((n) => <SelectItem key={n} value={String(n)}>{n} / page</SelectItem>)}</SelectContent>
    </Select>
  );
}

/** Appears when something is selected. `children` are the action buttons. */
export function BulkBar({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <div role="region" aria-label="Bulk actions" className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-md border border-primary/30 bg-background p-3 shadow-lg">
      <p className="text-sm font-medium mr-auto" aria-live="polite">{count} selected</p>
      {children}
      <Button variant="ghost" size="sm" onClick={onClear}>Clear selection</Button>
    </div>
  );
}

/** What happened to each record: the server reports every one, so a partial failure is never hidden. */
export function BulkResultDialog({ result, names, onClose }: { result: BulkResult | null; names: Map<string, string>; onClose: () => void }) {
  if (!result) return null;
  const failed = result.results.filter((r) => !r.ok);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{failed.length === 0 ? "All done" : `${result.succeeded} of ${result.requested} updated`}</DialogTitle>
          <DialogDescription>{failed.length === 0 ? "Every selected record was updated." : `${failed.length} could not be changed. The others were updated and are not affected.`}</DialogDescription>
        </DialogHeader>
        <ul className="space-y-1.5 text-sm" aria-label="Results">
          {result.results.map((r) => (
            <li key={r.id} className="flex items-start gap-2">
              {r.ok ? <CheckCircle2 className="h-4 w-4 mt-0.5 text-success shrink-0" aria-label="Updated" /> : <XCircle className="h-4 w-4 mt-0.5 text-destructive shrink-0" aria-label="Failed" />}
              <span className="min-w-0 break-words"><b>{names.get(r.id) ?? r.id.slice(0, 8)}</b>{r.error ? <span className="text-muted-foreground">, {r.error}</span> : null}</span>
            </li>
          ))}
        </ul>
        <Button onClick={onClose}>Close</Button>
      </DialogContent>
    </Dialog>
  );
}

/** Toggles ids in a Set (immutably). */
export function toggleId(set: Set<string>, id: string): Set<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id); else next.add(id);
  return next;
}
