import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Bookmark, Check, FolderPlus, ImageIcon, Loader2, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSavedActions, useSavedCollections, useSavedItems, type SavedCollection } from "@/hooks/useSavedItems";
import { SAVED_FILTERS, collectionNameError, filterSaved, type SavedFilter, type SavedItem } from "@/lib/savedItems";
import { cn } from "@/lib/utils";

/**
 * ONE Saved screen. It lists everything in `saved_posts` - the same records Home and SeedShorts write - so a save from either
 * shows up here, and unsaving here clears the saved state in both.
 */
export function SavedContent({ embedded = false }: { embedded?: boolean }) {
  const navigate = useNavigate();
  const items = useSavedItems();
  const cols = useSavedCollections();
  const act = useSavedActions();
  const [filter, setFilter] = useState<SavedFilter>("all");
  const [manage, setManage] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [open, setOpen] = useState<null | "manage" | "add">(null);
  const [activeCol, setActiveCol] = useState<string | null>(null);

  const all = useMemo(
    () => (items.data?.pages ?? []).flatMap((p) => p.items),
    [items.data]
  );
  const unavailable = (items.data?.pages ?? []).reduce((sum, page) => sum + page.unavailable, 0);
  const collections = cols.data ?? [];
  const collection = collections.find((c) => c.id === activeCol) ?? null;
  const visible = useMemo(() => {
    if (collection) { const ids = new Set(collection.itemIds); return all.filter((i) => ids.has(i.savedId)); }
    return filterSaved(all, filter);
  }, [all, collection, filter]);

  const stopManage = () => { setManage(false); setPicked([]); };
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const showingCollections = filter === "collections" && !collection;

  return (
    <div className={cn("mx-auto w-full max-w-3xl", !embedded && "px-0")}>
      <header className="flex items-center gap-2 py-2">
        {!embedded && <Button type="button" variant="ghost" size="icon" aria-label="Back" onClick={() => (collection ? setActiveCol(null) : navigate(-1))}><ArrowLeft className="h-5 w-5" /></Button>}
        {embedded && collection && <Button type="button" variant="ghost" size="icon" aria-label="Back to collections" onClick={() => setActiveCol(null)}><ArrowLeft className="h-5 w-5" /></Button>}
        <h1 className="flex-1 truncate text-lg font-bold">{collection ? collection.name : "Saved"}</h1>
        {collection ? <CollectionMenu collection={collection} onDeleted={() => setActiveCol(null)} /> :
          <Button type="button" variant="ghost" size="icon" aria-label="New collection" onClick={() => setOpen("manage")}><Plus className="h-5 w-5" /></Button>}
      </header>

      {!collection && (
        <div role="tablist" aria-label="Saved filters" className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-3">
          {SAVED_FILTERS.map((f) => (
            <button key={f.key} type="button" role="tab" aria-selected={filter === f.key} onClick={() => { setFilter(f.key); stopManage(); }}
              className={cn("shrink-0 rounded-full border px-4 py-1.5 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                filter === f.key ? "border-primary bg-primary text-primary-foreground" : "border-border/60 bg-card/60 text-muted-foreground hover:text-foreground")}>{f.label}</button>
          ))}
        </div>
      )}

      {(items.isLoading && !items.data) || cols.isLoading ? (
        <div className="grid grid-cols-3 gap-0.5 sm:gap-1">{Array.from({ length: 9 }, (_, i) => <Skeleton key={i} className="aspect-[3/4] rounded-none" />)}</div>
      ) : items.isError ? (
        <p className="py-10 text-center text-sm text-destructive">Couldn't load your saved items. <button className="underline" onClick={() => items.refetch()}>Retry</button></p>
      ) : showingCollections ? (
        <CollectionsGrid collections={collections} all={all} onOpen={setActiveCol} onNew={() => setOpen("manage")} />
      ) : (
        <>
          <div className="flex items-center justify-between py-2">
            <h2 className="text-sm font-semibold">{collection ? `${visible.length} ${visible.length === 1 ? "item" : "items"}` : "Reels and posts"}</h2>
            {visible.length > 0 && <button type="button" className="text-sm font-semibold text-primary" onClick={() => (manage ? stopManage() : setManage(true))}>{manage ? "Done" : "Manage"}</button>}
          </div>
          {unavailable > 0 && (
            <p className="pb-2 text-xs text-muted-foreground">
              {items.hasNextPage ? "Some saved items may no longer be available."
                : unavailable === 1 ? "1 saved item is no longer available."
                : `${unavailable} saved items are no longer available.`}
            </p>
          )}
          {visible.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-14 text-center"><Bookmark className="h-10 w-10 text-muted-foreground" />
              <p className="font-semibold">{collection ? "Nothing in this collection yet" : filter === "all" ? "Nothing saved yet" : `No saved ${filter}`}</p>
              <p className="max-w-xs text-sm text-muted-foreground">{collection ? "Use Manage on the All tab to add saved items here." : "Save posts from Home and reels from SeedShorts to find them here. Only you can see this."}</p>
              {!collection && <Button variant="outline" asChild><Link to="/dashboard/shorts">Explore SeedShorts</Link></Button>}
            </div>
          ) : (
            <ul className="grid grid-cols-3 gap-0.5 sm:gap-1" aria-label="Saved items">
              {visible.map((it) => <Tile key={it.savedId} item={it} manage={manage} selected={picked.includes(it.savedId)} onToggle={() => toggle(it.savedId)} />)}
            </ul>
          )}
          {items.hasNextPage && !collection && (
            <div className="flex justify-center pt-3">
              <Button type="button" variant="outline" size="sm"
                      onClick={() => void items.fetchNextPage()}
                      disabled={items.isFetchingNextPage}>
                {items.isFetchingNextPage ? (
                  <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading saved items...</>
                ) : (
                  "Load more saved items"
                )}
              </Button>
            </div>
          )}
        </>
      )}

      {manage && picked.length > 0 && (
        <div className="sticky bottom-2 z-10 mt-3 flex items-center gap-2 rounded-lg border border-border/60 bg-card p-2 shadow-lg" role="toolbar" aria-label="Manage selected">
          <span className="px-2 text-sm font-medium">{picked.length} selected</span>
          <div className="ml-auto flex gap-2">
            {collection
              ? <Button size="sm" variant="outline" disabled={act.removeFromCollection.isPending} onClick={() => act.removeFromCollection.mutate({ collectionId: collection.id, savedIds: picked }, { onSuccess: stopManage })}>Remove from collection</Button>
              : <Button size="sm" variant="outline" onClick={() => setOpen("add")}><FolderPlus className="mr-1 h-4 w-4" />Add to collection</Button>}
            <Button size="sm" variant="destructive" disabled={act.unsave.isPending} onClick={() => act.unsave.mutate(picked, { onSuccess: stopManage })}>Unsave</Button>
          </div>
        </div>
      )}

      <CollectionsDialog open={open === "manage"} onClose={() => setOpen(null)} collections={collections} />
      <AddToDialog open={open === "add"} onClose={() => setOpen(null)} collections={collections}
        onPick={(collectionId) => act.addToCollection.mutate({ collectionId, savedIds: picked }, { onSuccess: () => { setOpen(null); stopManage(); } })} />
    </div>
  );
}

function Tile({ item, manage, selected, onToggle }: { item: SavedItem; manage: boolean; selected: boolean; onToggle: () => void }) {
  const act = useSavedActions();
  const body = (
    <>
      {item.thumbnail ? <img src={item.thumbnail} alt="" loading="lazy" className="h-full w-full object-cover" />
        : <div className="flex h-full w-full items-center justify-center bg-primary/25">{item.kind === "reel" ? <Play className="h-7 w-7 text-foreground/60" /> : <ImageIcon className="h-7 w-7 text-foreground/60" />}</div>}
      {item.kind === "reel" && <Play className="absolute right-1.5 top-1.5 h-4 w-4 fill-white text-white drop-shadow" aria-hidden />}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-1.5"><p className="truncate text-[11px] font-medium text-white">{item.title}</p></div>
    </>
  );
  const label = `${item.kind === "reel" ? "Reel" : "Post"}: ${item.title}`;
  return (
    <li className="relative aspect-[3/4] overflow-hidden bg-muted">
      {manage ? (
        <button type="button" aria-pressed={selected} aria-label={`Select ${label}`} onClick={onToggle} className="absolute inset-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {body}
          <span className={cn("absolute left-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white", selected ? "bg-primary" : "bg-black/30")}>{selected && <Check className="h-3 w-3 text-white" />}</span>
          {selected && <span className="absolute inset-0 bg-primary/25" />}
        </button>
      ) : (
        <>
          <Link to={item.href} aria-label={`Open ${label}`} className="absolute inset-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">{body}</Link>
          <button type="button" aria-label={`Remove ${item.title} from saved`} disabled={act.unsave.isPending} onClick={() => act.unsave.mutate([item.savedId])}
            className="absolute bottom-7 right-1.5 rounded-full bg-black/60 p-1.5 text-white hover:bg-black/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"><Bookmark className="h-3.5 w-3.5 fill-current" /></button>
        </>
      )}
    </li>
  );
}

function CollectionsGrid({ collections, all, onOpen, onNew }: { collections: SavedCollection[]; all: SavedItem[]; onOpen: (id: string) => void; onNew: () => void }) {
  if (collections.length === 0) {
    return <div className="flex flex-col items-center gap-2 py-14 text-center"><FolderPlus className="h-10 w-10 text-muted-foreground" /><p className="font-semibold">No collections yet</p>
      <p className="max-w-xs text-sm text-muted-foreground">Group what you save into collections like "Hackathons" or "Design".</p><Button onClick={onNew}>New collection</Button></div>;
  }
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Collections">
      {collections.map((c) => {
        const first = all.find((i) => c.itemIds.includes(i.savedId) && i.thumbnail);
        const n = all.filter((i) => c.itemIds.includes(i.savedId)).length;
        return (
          <li key={c.id}>
            <button type="button" onClick={() => onOpen(c.id)} className="w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <div className="aspect-square overflow-hidden rounded-lg bg-muted">{first?.thumbnail ? <img src={first.thumbnail} alt="" loading="lazy" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center bg-primary/25"><Bookmark className="h-8 w-8 text-foreground/60" /></div>}</div>
              <p className="mt-1.5 truncate text-sm font-semibold">{c.name}</p><p className="text-xs text-muted-foreground">{n} {n === 1 ? "item" : "items"}</p>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function NewCollectionForm({ collections, onCreated }: { collections: SavedCollection[]; onCreated?: (c: { id: string }) => void }) {
  const act = useSavedActions();
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const bad = collectionNameError(name, collections.map((c) => c.name));
    setErr(bad);
    if (bad) return;
    act.createCollection.mutate(name, { onSuccess: (c) => { setName(""); onCreated?.(c); } });
  };
  return (
    <form onSubmit={submit} className="space-y-1">
      <div className="flex gap-2"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Collection name" aria-label="Collection name" maxLength={60} />
        <Button type="submit" disabled={act.createCollection.isPending}>Create</Button></div>
      {err && <p role="alert" className="text-xs text-destructive">{err}</p>}
    </form>
  );
}

function CollectionsDialog({ open, onClose, collections }: { open: boolean; onClose: () => void; collections: SavedCollection[] }) {
  const act = useSavedActions();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Collections</DialogTitle><DialogDescription>Create a collection, then use Manage to add saved items to it.</DialogDescription></DialogHeader>
        <NewCollectionForm collections={collections} />
        <ul className="max-h-60 space-y-1 overflow-y-auto">
          {collections.map((c) => (
            <li key={c.id} className="flex items-center justify-between rounded-lg px-2 py-1.5 hover:bg-muted/50"><span className="truncate text-sm">{c.name} <span className="text-muted-foreground">· {c.itemIds.length}</span></span>
              <Button type="button" variant="ghost" size="icon" aria-label={`Delete collection ${c.name}`} onClick={() => act.deleteCollection.mutate(c.id)}><Trash2 className="h-4 w-4" /></Button></li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

function AddToDialog({ open, onClose, collections, onPick }: { open: boolean; onClose: () => void; collections: SavedCollection[]; onPick: (id: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Add to collection</DialogTitle><DialogDescription>Pick a collection, or make a new one.</DialogDescription></DialogHeader>
        <ul className="max-h-60 space-y-1 overflow-y-auto">
          {collections.map((c) => <li key={c.id}><button type="button" onClick={() => onPick(c.id)} className="w-full rounded-lg px-2 py-2 text-left text-sm hover:bg-muted/50">{c.name}</button></li>)}
        </ul>
        <NewCollectionForm collections={collections} onCreated={(c) => onPick(c.id)} />
      </DialogContent>
    </Dialog>
  );
}

function CollectionMenu({ collection, onDeleted }: { collection: SavedCollection; onDeleted: () => void }) {
  const act = useSavedActions();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(collection.name);
  return (
    <div className="flex items-center gap-1">
      <Button type="button" variant="ghost" size="icon" aria-label="Rename collection" onClick={() => setRenaming(true)}><Pencil className="h-4 w-4" /></Button>
      <Button type="button" variant="ghost" size="icon" aria-label="Delete collection" onClick={() => act.deleteCollection.mutate(collection.id, { onSuccess: onDeleted })}><Trash2 className="h-4 w-4" /></Button>
      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent>
          <DialogHeader><DialogTitle>Rename collection</DialogTitle><DialogDescription>Items inside stay saved.</DialogDescription></DialogHeader>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!name.trim() || name.trim().length > 60) return; act.renameCollection.mutate({ id: collection.id, name }, { onSuccess: () => setRenaming(false) }); }}>
            <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Collection name" maxLength={60} /><Button type="submit">Save</Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
