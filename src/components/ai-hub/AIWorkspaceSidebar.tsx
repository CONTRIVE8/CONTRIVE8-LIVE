import { phase1Enabled } from "@/lib/phase1Availability";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FolderInput, HelpCircle, MoreHorizontal, Pencil, Pin, PinOff, Plus, Search as SearchIcon, Settings, Share2, Star, Trash2, X, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useAIConversations, type AIConversation } from "@/hooks/useAIConversations";
import { AI_MODULES, WORKSPACE_MODULES, getModule, groupByDate, workspaceModuleOf } from "@/lib/aiModules";
import { cn } from "@/lib/utils";
import { useAIProjectScope } from "@/hooks/useAIProjectScope";
import { canMoveToProject, conversationPath, draftChatPath } from "@/lib/aiProjects";
import { AIProjectsSection } from "./AIProjectsSection";
import { WorkspaceContextPicker } from "./WorkspaceContextPicker";

const MODULES_KEY = "contrivers.ai.modulesBar";

interface Props { moduleKey: string; conversationId: string | null; compact?: boolean; onNavigate?: () => void }

/** Conversations, modules and account links. Used as the desktop sidebar, its compact form, and inside the mobile drawer. */
export function AIWorkspaceSidebar({ moduleKey, conversationId, compact = false, onNavigate }: Props) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { profile } = useAuth();
  const [search, setSearch] = useState("");
  const scope = useAIProjectScope(moduleKey, conversationId);
  const { list, update, remove } = useAIConversations(undefined, search, scope.project?.id);
  const [moving, setMoving] = useState<AIConversation | null>(null);
  const general = moduleKey === "general";
  const freshPath = general ? draftChatPath(scope.project?.id) : `/dashboard/ai/${moduleKey}`;
  const [renaming, setRenaming] = useState<AIConversation | null>(null);
  const [title, setTitle] = useState("");
  const [deleting, setDeleting] = useState<AIConversation | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const active = workspaceModuleOf(moduleKey);
  const groups = useMemo(() => groupByDate((list.data ?? []).filter((c) => !scope.project || c.project_id === scope.project.id)), [list.data, scope.project]);
  const go = (to: string) => { navigate(to); onNavigate?.(); };

  const doRename = async () => {
    if (!renaming) return; const next = title.trim();
    if (!next) return;
    try { await update.mutateAsync({ id: renaming.id, patch: { title: next.slice(0, 120) } }); setRenaming(null); }
    catch { toast({ title: "Couldn't rename the chat", variant: "destructive" }); }
  };
  const doDelete = async () => {
    if (!deleting) return;
    try { await remove.mutateAsync(deleting.id); if (conversationId === deleting.id) go(freshPath); toast({ title: "Chat deleted" }); }
    catch { toast({ title: "Couldn't delete the chat", variant: "destructive" }); }
    setDeleting(null);
  };
  const doMove = async (projectId: string | null) => {
    if (!moving || !canMoveToProject(moving)) return;
    try {
      await update.mutateAsync({ id: moving.id, patch: { project_id: projectId } });
      setMoving(null);
      toast({ title: projectId ? "Chat moved to project" : "Chat moved to general history" });
    } catch { toast({ title: "Couldn't move chat", variant: "destructive" }); }
  };
  const doShare = async (c: AIConversation) => {
    try {
      const slug = c.share_slug ?? crypto.randomUUID();
      await update.mutateAsync({ id: c.id, patch: { is_shared: true, share_slug: slug } });
      const url = `${window.location.origin}/share/chat/${slug}`;
      await navigator.clipboard.writeText(url); toast({ title: "Share link copied", description: url });
    } catch { toast({ title: "Couldn't create a share link", variant: "destructive" }); }
  };

  const [modulesOpen, setModulesOpen] = useState<boolean>(() => { try { const v = localStorage.getItem(MODULES_KEY); return v ? v !== "closed" : !general; } catch { return !general; } });
  useEffect(() => { try { localStorage.setItem(MODULES_KEY, modulesOpen ? "open" : "closed"); } catch { /* storage unavailable */ } }, [modulesOpen]);

  const ModuleLink = ({ id }: { id: string }) => {
    const wm = WORKSPACE_MODULES.find((m) => m.id === id)!; const m = getModule(wm.keys[0]); const Icon = m.icon; const on = !general && active.id === id;
    const link = (
      <Link to={wm.href ?? `/dashboard/ai/${wm.keys[0]}`} onClick={onNavigate} aria-current={on ? "page" : undefined} aria-label={compact ? wm.label : undefined}
        className={cn("flex items-center gap-2.5 rounded-lg text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", compact ? "h-9 w-9 justify-center" : "px-2.5 py-2",
          on ? "bg-accent text-foreground font-medium" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground")}>
        <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden />{!compact && <span className="truncate">{wm.label}</span>}
      </Link>
    );
    return <Tooltip><TooltipTrigger asChild>{link}</TooltipTrigger><TooltipContent side="right">{wm.label}</TooltipContent></Tooltip>;
  };

  const initials = (profile?.full_name ?? "U").split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();

  return (
    <TooltipProvider delayDuration={200}>
      <div className={cn("flex h-full min-h-0 flex-col overflow-y-auto", compact ? "items-center w-14" : "w-full")}>
        <Link to="/dashboard" aria-label="Back to dashboard" className="flex h-16 shrink-0 items-center gap-2 px-4 font-semibold hover:text-emerald-300"><span aria-hidden>←</span>{!compact && "CONTRIVE8"}</Link>
        <div className={cn("shrink-0 space-y-2 p-3", compact && "px-2 flex flex-col items-center")}>
          <Tooltip><TooltipTrigger asChild>
            <Button onClick={() => go(freshPath)} variant={compact ? "ghost" : "outline"} size={compact ? "icon" : "default"} className={cn(!compact && "w-full justify-start gap-2 rounded-md h-9 text-[13px]")} aria-label="New chat">
              <Plus className="h-[18px] w-[18px]" />{!compact && "New chat"}</Button></TooltipTrigger><TooltipContent side="right">New chat</TooltipContent></Tooltip>
          {!compact && (
            <div className="relative">
              <SearchIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" aria-hidden />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search chats" aria-label="Search chats" className="h-9 pl-8 pr-8 text-[13px] rounded-md" />
              {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" /></button>}
            </div>
          )}
          {!compact && !general && <WorkspaceContextPicker className="w-full justify-start" />}
        </div>

        {phase1Enabled && !compact && <AIProjectsSection scope={scope} go={go} />}

        {/* modules remain available as secondary navigation */}
        <nav aria-label="CONTRIVER AI modules" className={cn("shrink-0 px-3 pb-2", compact && "px-2 space-y-1 flex flex-col items-center")}>
          {!compact && (
            <button type="button" onClick={() => setModulesOpen((v) => !v)} aria-expanded={modulesOpen} aria-controls="ai-module-list"
              className="flex w-full items-center justify-between rounded-md px-2 pb-1 pt-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span>{general ? "Startup tools" : "CONTRIVER AI modules"}</span>
              <span className="flex items-center gap-1.5">
                {!modulesOpen && !general && <span className="max-w-[120px] truncate normal-case tracking-normal text-[11px] text-foreground/70">{WORKSPACE_MODULES.find((m) => m.id === active.id)?.label}</span>}
                <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", !modulesOpen && "-rotate-90")} aria-hidden />
                <span className="sr-only">{modulesOpen ? "Collapse modules" : "Expand modules"}</span>
              </span>
            </button>
          )}
          {(compact || modulesOpen) && <div id="ai-module-list" className={cn(!compact && "space-y-0.5")}>{WORKSPACE_MODULES.map((m) => <ModuleLink key={m.id} id={m.id} />)}</div>}
        </nav>

        {/* history: the only part that grows and scrolls */}
        {!compact ? (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2" aria-label="Recent conversations">
            {list.isLoading && <p className="px-3 py-4 text-xs text-muted-foreground">Loading chats…</p>}
            {list.isError && <p role="alert" className="px-3 py-4 text-xs text-destructive">Couldn't load chats. <button className="underline" onClick={() => list.refetch()}>Retry</button></p>}
            {!list.isLoading && !list.isError && groups.length === 0 && <p className="px-3 py-6 text-center text-xs text-muted-foreground">{search ? "No chats match your search." : "No chats yet. Start one above."}</p>}
            {groups.map(({ group, items }) => (
              <section key={group} className="mb-2">
                <h3 className="sticky top-0 z-10 bg-background px-2.5 py-1 text-[11px] font-medium text-muted-foreground">{group}</h3>
                <ul>{items.map((c) => {
                  const on = c.id === conversationId; const Icon = getModule(c.module_type).icon;
                  return (
                    <li key={c.id} className={cn("group flex items-center rounded-lg", on ? "bg-accent" : "hover:bg-accent/50")}>
                      <Link to={conversationPath(c)} onClick={onNavigate} aria-current={on ? "page" : undefined} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="truncate">{c.title || "Untitled"}</span>
                        {c.is_favorite && <Star className="h-3 w-3 shrink-0 fill-warning text-warning" aria-label="Favorite" />}
                      </Link>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`Options for ${c.title || "chat"}`} className="mr-1 h-7 w-7 shrink-0 md:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44">
                          <DropdownMenuItem onClick={() => { setRenaming(c); setTitle(c.title); }}><Pencil className="mr-2 h-3.5 w-3.5" />Rename</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => update.mutate({ id: c.id, patch: { is_pinned: !c.is_pinned } })}>{c.is_pinned ? <PinOff className="mr-2 h-3.5 w-3.5" /> : <Pin className="mr-2 h-3.5 w-3.5" />}{c.is_pinned ? "Unpin" : "Pin"}</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => update.mutate({ id: c.id, patch: { is_favorite: !c.is_favorite } })}><Star className="mr-2 h-3.5 w-3.5" />{c.is_favorite ? "Remove favorite" : "Favorite"}</DropdownMenuItem>
                          {phase1Enabled && canMoveToProject(c) && <DropdownMenuItem onClick={() => setMoving(c)}><FolderInput className="mr-2 h-3.5 w-3.5" />Move to project</DropdownMenuItem>}
                          {!c.project_id && <DropdownMenuItem onClick={() => doShare(c)}><Share2 className="mr-2 h-3.5 w-3.5" />Share link</DropdownMenuItem>}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onClick={() => setDeleting(c)} className="text-destructive focus:text-destructive"><Trash2 className="mr-2 h-3.5 w-3.5" />Delete</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </li>
                  );
                })}</ul>
              </section>
            ))}
          </div>
        ) : <div className="flex-1" />}

        {/* account: always visible */}
        <div className={cn("shrink-0 border-t p-2", compact ? "flex flex-col items-center gap-1" : "space-y-0.5")}>
          {[{ icon: Settings, label: "Settings", action: () => go("/dashboard/settings") }, { icon: HelpCircle, label: "Help", action: () => setHelpOpen(true) }].map(({ icon: Icon, label, action }) => (
            <Tooltip key={label}><TooltipTrigger asChild>
              <button type="button" onClick={action} aria-label={compact ? label : undefined} className={cn("flex items-center gap-2.5 rounded-lg text-[13px] text-muted-foreground hover:bg-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", compact ? "h-9 w-9 justify-center" : "w-full px-2.5 py-2")}><Icon className="h-[18px] w-[18px]" />{!compact && label}</button>
            </TooltipTrigger><TooltipContent side="right">{label}</TooltipContent></Tooltip>
          ))}
          <Tooltip><TooltipTrigger asChild>
            <Link to="/dashboard/profile" onClick={onNavigate} aria-label={compact ? "Profile" : undefined} className={cn("flex items-center gap-2.5 rounded-lg hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", compact ? "h-9 w-9 justify-center" : "px-2 py-1.5")}>
              <Avatar className="h-6 w-6"><AvatarImage src={profile?.avatar_url ?? undefined} alt="" /><AvatarFallback className="text-[10px]">{initials}</AvatarFallback></Avatar>
              {!compact && <span className="truncate text-[13px]">{profile?.full_name ?? "Profile"}</span>}
            </Link></TooltipTrigger><TooltipContent side="right">Profile</TooltipContent></Tooltip>
        </div>
      </div>

      <Dialog open={!!moving} onOpenChange={(open) => { if (!open) setMoving(null); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Move conversation</DialogTitle><DialogDescription>Choose a private project or return this conversation to general history.</DialogDescription></DialogHeader>
          <div className="space-y-1 max-h-72 overflow-y-auto">
            <Button className="w-full justify-start" variant="ghost" onClick={() => void doMove(null)} disabled={update.isPending}>General conversations</Button>
            {(scope.list.data ?? []).map((p) => <Button key={p.id} className="w-full justify-start" variant="ghost" onClick={() => void doMove(p.id)} disabled={update.isPending}>{p.name}</Button>)}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Rename chat</DialogTitle><DialogDescription>Give this conversation a name you will recognise.</DialogDescription></DialogHeader>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} aria-label="Chat name" autoFocus onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void doRename(); } }} />
          <DialogFooter><Button variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button><Button onClick={doRename} disabled={!title.trim() || update.isPending}>Save</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete this chat?</AlertDialogTitle><AlertDialogDescription>"{deleting?.title}" and any saved guided steps and results in it will be removed. This cannot be undone.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={doDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Delete</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Using CONTRIVER AI</DialogTitle><DialogDescription>{phase1Enabled ? "Start a general conversation, organize chats in private projects, or open an existing startup tool." : "Pick a startup tool or open an existing conversation."} Guided startup tools ask for evidence and missing inputs.</DialogDescription></DialogHeader>
          <ul className="space-y-2 text-sm">{AI_MODULES.filter((m) => m.key !== "explorer").map((m) => <li key={m.key}><span className="font-medium">{m.title}:</span> <span className="text-muted-foreground">{m.description}</span></li>)}</ul>
          <p className="text-xs text-muted-foreground">Enter sends. Shift+Enter adds a line. Scores and calculations come from CONTRIVE8's own formulas, never from the AI's guess; missing inputs are listed, not filled in.</p>
          <DialogFooter><Button variant="outline" onClick={() => setHelpOpen(false)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}
