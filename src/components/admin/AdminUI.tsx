// Shared building blocks for the admin screens: header + breadcrumb, loading / error / empty states, pagination,
// and a confirmation dialog that can require a written reason (the reason is checked here AND again by the database).
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2, RefreshCw, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { pageCount, rangeLabel, reasonOk } from "@/lib/adminUtils";

export function PageHeader({ title, description, icon: Icon, actions, section }: { title: string; description?: string; icon?: LucideIcon; actions?: ReactNode; section?: string }) {
  return (
    <header className="space-y-3">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem><BreadcrumbLink asChild><Link to="/admin">Admin</Link></BreadcrumbLink></BreadcrumbItem>
          {section && (<><BreadcrumbSeparator /><BreadcrumbItem><span className="text-muted-foreground">{section}</span></BreadcrumbItem></>)}
          <BreadcrumbSeparator />
          <BreadcrumbItem><BreadcrumbPage>{title}</BreadcrumbPage></BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          {Icon && <div className="p-3 rounded-md bg-primary/10 text-primary shrink-0"><Icon className="h-6 w-6" aria-hidden /></div>}
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold text-foreground break-words">{title}</h1>
            {description && <p className="text-sm text-muted-foreground mt-0.5">{description}</p>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

export function LoadingBlock({ rows = 4, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-live="polite" aria-label={label} className="space-y-3">
      {Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-14 w-full rounded-md" />)}
      <span className="sr-only">{label}…</span>
    </div>
  );
}

export function ErrorBlock({ error, onRetry, title = "We couldn't load this" }: { error: unknown; onRetry?: () => void; title?: string }) {
  const text = error instanceof Error ? error.message : "Something went wrong";
  return (
    <Card role="alert" className="border-destructive/30 bg-destructive/5">
      <CardContent className="p-6 flex flex-col sm:flex-row sm:items-center gap-4">
        <AlertTriangle className="h-6 w-6 text-destructive shrink-0" aria-hidden />
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-foreground">{title}</p>
          <p className="text-sm text-muted-foreground break-words">{text}</p>
        </div>
        {onRetry && <Button variant="outline" onClick={onRetry}><RefreshCw className="h-4 w-4 mr-2" />Try again</Button>}
      </CardContent>
    </Card>
  );
}

export function EmptyBlock({ icon: Icon, title, hint }: { icon?: LucideIcon; title: string; hint?: string }) {
  return (
    <div className="text-center py-14 px-4 rounded-lg border border-dashed border-border/60">
      {Icon && <Icon className="h-10 w-10 mx-auto text-muted-foreground/50 mb-3" aria-hidden />}
      <p className="font-medium text-foreground">{title}</p>
      {hint && <p className="text-sm text-muted-foreground mt-1">{hint}</p>}
    </div>
  );
}

export function StatTile({ label, value, hint, icon: Icon, loading }: { label: string; value: ReactNode; hint?: string; icon?: LucideIcon; loading?: boolean }) {
  return (
    <Card className="border-border/50">
      <CardContent className="p-5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{label}</p>
          {Icon && <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />}
        </div>
        <p className="text-3xl font-bold mt-2 tabular-nums">{loading ? <Skeleton className="h-8 w-16" /> : value}</p>
        {hint && <p className="text-xs text-muted-foreground mt-1">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export function PaginationBar({ total, offset, size, shown, onPage, disabled }: { total: number; offset: number; size: number; shown: number; onPage: (offset: number) => void; disabled?: boolean }) {
  const pages = pageCount(total, size);
  const page = Math.floor(offset / size) + 1;
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3 pt-3">
      <p className="text-sm text-muted-foreground" aria-live="polite">{rangeLabel(total, offset, shown)}</p>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={disabled || page <= 1} onClick={() => onPage(Math.max(0, offset - size))} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></Button>
        <span className="text-sm tabular-nums">Page {page} of {pages}</span>
        <Button variant="outline" size="sm" disabled={disabled || page >= pages} onClick={() => onPage(offset + size)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></Button>
      </div>
    </nav>
  );
}

/**
 * Asks "are you sure?", optionally requiring a written reason. The confirm button stays disabled until the reason is long
 * enough, and while the request is running (so a double click cannot send it twice). The caller closes it on success.
 */
export function ConfirmDialog({
  open, onOpenChange, title, description, confirmLabel = "Confirm", destructive, requireReason, reasonLabel = "Reason", reasonHint,
  busy, onConfirm, children, confirmDisabled,
}: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode; confirmLabel?: string; destructive?: boolean;
  requireReason?: boolean; reasonLabel?: string; reasonHint?: string; busy?: boolean; onConfirm: (reason: string) => void; children?: ReactNode;
  /** keeps the confirm button off until an extra check (e.g. a typed word) passes */
  confirmDisabled?: boolean;
}) {
  const [reason, setReason] = useState("");
  useEffect(() => { if (open) setReason(""); }, [open]);
  const ready = (!requireReason || reasonOk(reason)) && !confirmDisabled;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription asChild><div>{description}</div></DialogDescription>}
        </DialogHeader>
        {children}
        {(requireReason || reasonHint) && (
          <div className="space-y-2">
            <Label htmlFor="admin-reason">{reasonLabel}{requireReason ? " (required)" : " (optional)"}</Label>
            <Textarea id="admin-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={3} placeholder={reasonHint ?? "Write a short reason. It is saved in the activity log."} />
          </div>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant={destructive ? "destructive" : "default"} disabled={!ready || busy} onClick={() => onConfirm(reason.trim())}>
            {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}{confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
