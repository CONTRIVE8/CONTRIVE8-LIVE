import { useEffect, useState } from "react";
import { AlertCircle, ArrowDown, ArrowUp, Info, Loader2, Plus, Save, Search, Trash2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { TypeIcon } from "@/components/learning/TypeIcon";
import { useContainerItems, usePickableContent } from "@/hooks/useLearning";
import { formatDuration, typeLabel } from "@/lib/learning";
import { StatusBadge } from "./StatusBadge";

interface PickedItem { child_id: string; title: string; type: string; status: string; duration_minutes: number | null; section: string; is_required: boolean }

function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** Choose and order the lessons of a course or path. Nothing is stored until "Save items". */
export function ItemsPicker({ parentId, kind, disabled = false, onDirtyChange }: { parentId: string; kind: "course" | "path"; disabled?: boolean; onDirtyChange?: (dirty: boolean) => void }) {
  const { data, isLoading, isError, refetch, setItems } = useContainerItems(parentId);
  const [items, setLocal] = useState<PickedItem[]>([]);
  const [dirty, setDirty] = useState(false);
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const pickable = usePickableContent(kind, debounced);

  // take the saved list once, and again after a save; never overwrite unsaved edits
  useEffect(() => {
    if (!data || dirty) return;
    setLocal(data.map((r) => ({
      child_id: r.child_id, title: r.child?.title ?? "Unavailable item", type: r.child?.type ?? "article", status: r.child?.status ?? "draft",
      duration_minutes: r.child?.duration_minutes ?? null, section: r.section ?? "", is_required: r.is_required,
    })));
  }, [data, dirty]);

  const edit = (next: PickedItem[]) => { setLocal(next); setDirty(true); };
  const update = (id: string, p: Partial<PickedItem>) => edit(items.map((it) => (it.child_id === id ? { ...it, ...p } : it)));
  const move = (i: number, dir: -1 | 1) => {
    const t = i + dir;
    if (t < 0 || t >= items.length) return;
    const next = items.slice();
    [next[i], next[t]] = [next[t], next[i]];
    edit(next);
  };

  const chosen = new Set(items.map((i) => i.child_id));
  const candidates = (pickable.data ?? []).filter((c) => !chosen.has(c.id));
  const unpublished = items.filter((i) => i.status !== "published");
  const totalMinutes = items.reduce((s, i) => s + (i.duration_minutes ?? 0), 0);

  const save = async () => {
    try {
      await setItems.mutateAsync(items.map((i) => ({ child_id: i.child_id, section: i.section.trim() || null, is_required: i.is_required })));
      setDirty(false);
    } catch { /* toasted by the hook */ }
  };

  return (
    <section className="space-y-5" aria-labelledby="items-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id="items-heading" className="text-base font-semibold">{kind === "course" ? "Lessons in this course" : "Steps in this path"} <span className="text-muted-foreground">({items.length})</span></h3>
          {totalMinutes > 0 && <p className="text-xs text-muted-foreground">About {formatDuration(totalMinutes)} in total</p>}
        </div>
        <Button type="button" onClick={save} disabled={disabled || !dirty || setItems.isPending}>
          {setItems.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Save items
        </Button>
      </div>

      {dirty && <p className="text-xs font-medium text-warning " role="status">You have unsaved changes to this list.</p>}

      {unpublished.length > 0 && (
        <Alert><Info className="h-4 w-4" /><AlertTitle>Some items aren't published yet</AlertTitle>
          <AlertDescription>Drafts and unpublished items must be published before learners can see them: {unpublished.map((u) => u.title).join(", ")}.</AlertDescription></Alert>
      )}

      {isLoading && <div className="space-y-2" aria-busy="true"><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>}
      {isError && (
        <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertTitle>Couldn't load the items</AlertTitle>
          <AlertDescription className="flex items-center gap-3">Check your connection and try again.<Button size="sm" variant="outline" onClick={() => refetch()}>Retry</Button></AlertDescription></Alert>
      )}
      {!isLoading && !isError && items.length === 0 && (
        <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">Nothing here yet. Search below and add the first item.</div>
      )}

      <ol className="space-y-2">
        {items.map((it, i) => (
          <li key={it.child_id} className="rounded-md border border-border/60 bg-card p-3">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary" aria-hidden>{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-medium">{it.title}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1"><TypeIcon type={it.type} className="h-3.5 w-3.5" />{typeLabel(it.type)}</span>
                  {it.duration_minutes ? <span>{formatDuration(it.duration_minutes)}</span> : null}
                  <StatusBadge status={it.status} />
                </div>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move ${it.title} up`} disabled={disabled || i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move ${it.title} down`} disabled={disabled || i === items.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-destructive" aria-label={`Remove ${it.title}`} disabled={disabled} onClick={() => edit(items.filter((x) => x.child_id !== it.child_id))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </div>
            <div className="mt-3 grid items-end gap-3 pl-9 sm:grid-cols-[1fr_auto]">
              <div className="space-y-1">
                <Label htmlFor={`section-${it.child_id}`} className="text-xs">Section label (optional)</Label>
                <Input id={`section-${it.child_id}`} className="h-9" maxLength={80} placeholder="e.g. Week 1" value={it.section} disabled={disabled} onChange={(e) => update(it.child_id, { section: e.target.value })} />
              </div>
              <div className="flex items-center gap-2 pb-1.5">
                <Switch id={`req-${it.child_id}`} checked={it.is_required} disabled={disabled} onCheckedChange={(v) => update(it.child_id, { is_required: v })} />
                <Label htmlFor={`req-${it.child_id}`} className="text-sm font-normal">Required</Label>
              </div>
            </div>
          </li>
        ))}
      </ol>

      <div className="space-y-3 rounded-md border bg-muted/20 p-3 sm:p-4">
        <div className="space-y-2">
          <Label htmlFor="picker-search">Add content</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="picker-search" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search your content and other mentors' published content" disabled={disabled} />
          </div>
          <p className="text-xs text-muted-foreground">{kind === "course" ? "Courses hold lessons, quizzes, tests and projects." : "Paths hold courses and individual lessons."}</p>
        </div>
        {pickable.isLoading && <div className="space-y-2" aria-busy="true"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>}
        {pickable.isError && <p role="alert" className="text-sm text-destructive">Couldn't search right now. <button type="button" className="underline" onClick={() => pickable.refetch()}>Try again</button></p>}
        {!pickable.isLoading && !pickable.isError && candidates.length === 0 && <p className="text-sm text-muted-foreground">{debounced.trim() ? "Nothing matches that search." : "No more content to add."}</p>}
        <ul className="max-h-80 space-y-1.5 overflow-y-auto" aria-label="Content you can add">
          {candidates.map((c) => (
            <li key={c.id} className="flex items-center gap-3 rounded-lg border bg-card p-2">
              <TypeIcon type={c.type} className="h-4 w-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{c.title}</p>
                <p className="text-xs text-muted-foreground">{typeLabel(c.type)}{c.duration_minutes ? ` · ${formatDuration(c.duration_minutes)}` : ""}</p>
              </div>
              <StatusBadge status={c.status} className="hidden sm:inline-flex" />
              <Button type="button" size="sm" variant="outline" disabled={disabled} aria-label={`Add ${c.title}`}
                onClick={() => edit([...items, { child_id: c.id, title: c.title, type: c.type, status: c.status, duration_minutes: c.duration_minutes, section: "", is_required: true }])}>
                <Plus className="mr-1 h-4 w-4" />Add
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
