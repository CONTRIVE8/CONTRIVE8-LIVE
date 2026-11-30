import { useState } from "react";
import { ArrowDown, ArrowUp, Check, Loader2, Pencil, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { useCategories, useCategoryAdmin, type LearningCategory } from "@/hooks/useLearning";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./adminShared";

export function CategoriesTab() {
  const { data, isLoading, isError, error, refetch } = useCategories(true);
  const { create, update } = useCategoryAdmin();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const cats = data ?? [];
  const busy = create.isPending || update.isPending;

  const add = () => {
    if (!name.trim()) return;
    const next = cats.length ? Math.max(...cats.map((c) => c.sort_order)) + 1 : 0;
    create.mutate({ name, description, sort_order: next }, { onSuccess: () => { setName(""); setDescription(""); } });
  };

  const move = (i: number, dir: -1 | 1) => {
    const a = cats[i]; const b = cats[i + dir];
    if (!a || !b) return;
    let na = b.sort_order;
    const nb = a.sort_order;
    if (na === nb) { na = dir === -1 ? na - 1 : na + 1; }
    update.mutate({ id: a.id, patch: { sort_order: na } });
    update.mutate({ id: b.id, patch: { sort_order: nb } });
  };

  const saveName = (c: LearningCategory) => {
    if (!draft.trim()) return;
    update.mutate({ id: c.id, patch: { name: draft.trim() } }, { onSuccess: () => setEditing(null) });
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-base">New category</CardTitle></CardHeader>
        <CardContent>
          <form className="grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); add(); }}>
            <div className="space-y-1.5"><Label htmlFor="cat-name">Name</Label><Input id="cat-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="cat-desc">Description (optional)</Label><Input id="cat-desc" value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} /></div>
            <Button type="submit" disabled={!name.trim() || create.isPending}>
              {create.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden /> : <Plus className="h-4 w-4 mr-2" aria-hidden />}Add
            </Button>
          </form>
        </CardContent>
      </Card>

      {isLoading ? <LoadingBlock label="Loading categories" />
        : isError ? <ErrorBlock error={error} onRetry={() => refetch()} />
        : cats.length === 0 ? <EmptyBlock>No categories yet. Add the first one above.</EmptyBlock>
        : (
          <ul className="space-y-2">
            {cats.map((c, i) => (
              <li key={c.id}>
                <Card><CardContent className="p-3 flex flex-wrap items-center gap-3">
                  <div className="flex flex-col">
                    <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={`Move ${c.name} up`} disabled={i === 0 || busy} onClick={() => move(i, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
                    <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={`Move ${c.name} down`} disabled={i === cats.length - 1 || busy} onClick={() => move(i, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
                  </div>
                  <div className="flex-1 min-w-[180px]">
                    {editing === c.id ? (
                      <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); saveName(c); }}>
                        <Input aria-label={`Rename ${c.name}`} value={draft} maxLength={60} autoFocus onChange={(e) => setDraft(e.target.value)} />
                        <Button type="submit" size="icon" variant="ghost" aria-label="Save name" disabled={!draft.trim() || update.isPending}><Check className="h-4 w-4" /></Button>
                        <Button type="button" size="icon" variant="ghost" aria-label="Cancel rename" onClick={() => setEditing(null)}><X className="h-4 w-4" /></Button>
                      </form>
                    ) : (
                      <>
                        <p className="font-medium flex items-center gap-2 break-words">{c.name}{!c.is_active && <Badge variant="outline">Disabled</Badge>}</p>
                        {c.description && <p className="text-xs text-muted-foreground break-words">{c.description}</p>}
                      </>
                    )}
                  </div>
                  {editing !== c.id && (
                    <Button variant="ghost" size="icon" aria-label={`Rename ${c.name}`} onClick={() => { setEditing(c.id); setDraft(c.name); }}><Pencil className="h-4 w-4" /></Button>
                  )}
                  <div className="flex items-center gap-2">
                    <Switch id={`cat-active-${c.id}`} checked={c.is_active} disabled={update.isPending} onCheckedChange={(v) => update.mutate({ id: c.id, patch: { is_active: v } })} />
                    <Label htmlFor={`cat-active-${c.id}`} className="text-sm">{c.is_active ? "Enabled" : "Disabled"}</Label>
                  </div>
                </CardContent></Card>
              </li>
            ))}
          </ul>
        )}
      <p className="text-xs text-muted-foreground">Categories are never deleted. Disable one to hide it from new content.</p>
    </div>
  );
}
