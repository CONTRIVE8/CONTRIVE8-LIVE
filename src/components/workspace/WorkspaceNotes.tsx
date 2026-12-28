import { useEffect, useMemo, useRef, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Plus, Trash2, Search as SearchIcon, FileText, Lock, Users, AlertTriangle, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useIdeaNotes, type IdeaNote } from "@/hooks/useIdeaNotes";
import { useAuth } from "@/contexts/AuthContext";
import { isConflictError } from "@/lib/teamWorkspace";
import { cn } from "@/lib/utils";

interface Props {
  workspaceId: string;
  /** false for viewers and archived workspaces: notes are readable, nothing can be changed */
  canEdit?: boolean;
  /** user id -> display name (to say whose note it is) */
  nameOf?: (userId: string | null | undefined) => string | null;
}

/**
 * Private notes are only mine; "shared" notes belong to the team (editors can improve them, the author decides whether a note is shared).
 * Autosave carries the note's version. If a teammate saved a shared note while I was typing, I'm asked instead of silently overwriting them.
 */
export function WorkspaceNotes({ workspaceId, canEdit = true, nameOf }: Props) {
  const { user } = useAuth();
  const { list, create, update, remove } = useIdeaNotes(workspaceId);
  const notes = useMemo(() => list.data ?? [], [list.data]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydratedFor = useRef<string | null>(null);
  const baseVersion = useRef<number | null>(null);
  const latest = useRef({ title: "", content: "" });

  const active = useMemo(() => notes.find((n) => n.id === activeId) ?? null, [notes, activeId]);
  const mine = !!active && active.user_id === user?.id;
  const editable = canEdit && !!active && (mine || active.visibility === "shared");

  useEffect(() => { if (!activeId && notes.length > 0) setActiveId(notes[0].id); }, [notes, activeId]);
  useEffect(() => { if (activeId && !list.isLoading && !notes.some((n) => n.id === activeId)) { setActiveId(null); hydratedFor.current = null; } }, [notes, activeId, list.isLoading]);

  // first time a note is shown, and whenever a teammate's newer version arrives while I have no unsaved edits
  useEffect(() => {
    if (!active) return;
    if (hydratedFor.current !== active.id) {
      setTitle(active.title); setContent(active.content); latest.current = { title: active.title, content: active.content };
      baseVersion.current = active.version ?? null; hydratedFor.current = active.id; setDirty(false); setConflict(false); setConfirmDelete(false);
    } else if ((active.version ?? null) !== baseVersion.current) {
      if (!dirty) { setTitle(active.title); setContent(active.content); latest.current = { title: active.title, content: active.content }; baseVersion.current = active.version ?? null; }
      else if (!update.isPending) setConflict(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);

  const flush = async (version: number | null, force = false) => {
    if (!active || (conflict && !force)) return;
    try {
      const row = await update.mutateAsync({ id: active.id, patch: { title: latest.current.title, content: latest.current.content }, version });
      baseVersion.current = row.version ?? null;
      setDirty(false); setConflict(false);
    } catch (e) { if (isConflictError(e)) setConflict(true); }
  };
  const scheduleSave = () => {
    if (!active || !editable) return;
    setDirty(true);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { void flush(baseVersion.current); }, 600);
  };

  const filtered = notes.filter((n) => {
    const q = search.trim().toLowerCase();
    return !q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q);
  });

  const handleCreate = async () => {
    try { const created = await create.mutateAsync({ title: "Untitled note", content: "" }); setActiveId(created.id); hydratedFor.current = null; } catch { /* toast shown */ }
  };
  const handleDelete = async () => {
    if (!active) return;
    try { await remove.mutateAsync(active.id); setActiveId(null); hydratedFor.current = null; setConfirmDelete(false); } catch { /* toast shown */ }
  };
  const toggleShared = async (shared: boolean) => {
    if (!active) return;
    try { const row = await update.mutateAsync({ id: active.id, patch: { visibility: shared ? "shared" : "private" } }); baseVersion.current = row.version ?? baseVersion.current; } catch { /* toast / refetch handled */ }
  };
  const loadTheirs = () => {
    if (!active) return;
    setTitle(active.title); setContent(active.content); latest.current = { title: active.title, content: active.content };
    baseVersion.current = active.version ?? null; setDirty(false); setConflict(false);
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-[280px_1fr] gap-4 h-[calc(100vh-16rem)] min-h-[480px]">
      <div className="border rounded-md bg-card flex flex-col min-h-0">
        <div className="p-3 border-b space-y-2">
          {canEdit && <Button onClick={handleCreate} size="sm" className="w-full justify-start gap-2" disabled={create.isPending}><Plus className="h-4 w-4" /> New note</Button>}
          <div className="relative">
            <SearchIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search notes" aria-label="Search notes" className="pl-8 h-8 text-sm" />
          </div>
        </div>
        <ScrollArea className="flex-1">
          <div className="p-2 space-y-1">
            {filtered.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">No notes yet</p>
            ) : filtered.map((n) => (
              <button key={n.id} onClick={() => { setActiveId(n.id); hydratedFor.current = null; }}
                className={cn("w-full text-left rounded-lg px-2.5 py-2 text-sm transition-colors", n.id === activeId ? "bg-accent" : "hover:bg-accent/50")}>
                <div className="font-medium truncate flex items-center gap-1.5">
                  {n.visibility === "shared" ? <Users className="h-3 w-3 shrink-0 text-primary" aria-label="Shared" /> : <Lock className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Private" />}
                  <span className="truncate">{n.title || "Untitled"}</span>
                </div>
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  {n.user_id !== user?.id && nameOf?.(n.user_id) ? `${nameOf(n.user_id)} · ` : ""}{formatDistanceToNow(new Date(n.updated_at), { addSuffix: true })}
                </div>
              </button>
            ))}
          </div>
        </ScrollArea>
      </div>

      <div className="border rounded-md bg-card flex flex-col min-h-0">
        {active ? (
          <>
            <div className="p-3 border-b flex items-center gap-2 flex-wrap">
              <Input value={title} readOnly={!editable} aria-label="Note title"
                onChange={(e) => { setTitle(e.target.value); latest.current.title = e.target.value; scheduleSave(); }}
                placeholder="Note title" className="border-0 shadow-none text-base font-semibold focus-visible:ring-0 flex-1 min-w-[160px]" />
              {mine && canEdit && (
                <div className="flex items-center gap-2">
                  <Switch id="note-shared" checked={active.visibility === "shared"} onCheckedChange={toggleShared} disabled={update.isPending} />
                  <Label htmlFor="note-shared" className="text-xs">Share with team</Label>
                </div>
              )}
              {!mine && <Badge variant="secondary" className="gap-1"><Users className="h-3 w-3" /> Shared by {nameOf?.(active.user_id) ?? "a teammate"}</Badge>}
              {mine && canEdit && (confirmDelete ? (
                <div className="flex gap-1"><Button variant="destructive" size="sm" onClick={handleDelete} disabled={remove.isPending}>Delete</Button><Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>Keep</Button></div>
              ) : <Button variant="ghost" size="icon" aria-label="Delete note" onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4 text-muted-foreground" /></Button>)}
            </div>
            {conflict && (
              <div className="m-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm space-y-2" role="alert" data-testid="note-conflict">
                <p className="flex items-start gap-2"><AlertTriangle className="h-4 w-4 mt-0.5 text-warning shrink-0" /> {nameOf?.(active.updated_by) ?? "A teammate"} changed this note while you were typing. Nothing was overwritten.</p>
                <div className="flex gap-2 flex-wrap"><Button size="sm" variant="outline" onClick={loadTheirs}>Load their version</Button><Button size="sm" onClick={() => flush(active.version ?? null, true)}>Overwrite with mine</Button></div>
              </div>
            )}
            {!editable && <p className="mx-3 mt-3 text-xs text-muted-foreground flex items-center gap-1.5"><Eye className="h-3.5 w-3.5" /> Read only</p>}
            <Textarea value={content} readOnly={!editable} aria-label="Note content"
              onChange={(e) => { setContent(e.target.value); latest.current.content = e.target.value; scheduleSave(); }}
              placeholder="Start writing… (supports markdown)"
              className="flex-1 resize-none border-0 focus-visible:ring-0 focus-visible:ring-offset-0 p-4 text-sm leading-relaxed" />
            <div className="px-4 py-2 border-t text-[11px] text-muted-foreground flex items-center justify-between">
              <span>{!editable ? "Read only" : update.isPending ? "Saving…" : dirty ? "Unsaved changes" : "Auto-saves as you type"}</span>
              <span>{content.length} chars</span>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground text-sm gap-2">
            <FileText className="h-8 w-8 opacity-40" />
            <p>{canEdit ? "Select or create a note to get started." : "No notes to show."}</p>
            {canEdit && <Button size="sm" onClick={handleCreate}><Plus className="h-4 w-4 mr-2" /> New note</Button>}
          </div>
        )}
      </div>
    </div>
  );
}
