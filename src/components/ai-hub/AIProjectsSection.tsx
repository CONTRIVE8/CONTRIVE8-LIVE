import { useState } from "react";
import { Folder, FolderPlus, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { validProjectName, type AIProject } from "@/hooks/useAIProjects";
import type { useAIProjectScope } from "@/hooks/useAIProjectScope";
import { draftChatPath } from "@/lib/aiProjects";
import { cn } from "@/lib/utils";

export function AIProjectsSection({ scope, go }: { scope: ReturnType<typeof useAIProjectScope>; go: (path: string) => void }) {
  const { toast } = useToast();
  const [form, setForm] = useState<"create" | AIProject | null>(null);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<AIProject | null>(null);
  const save = async () => {
    if (!form || !validProjectName(name)) return;
    try {
      if (form === "create") {
        const p = await scope.create.mutateAsync(name);
        go(draftChatPath(p.id));
      } else await scope.rename.mutateAsync({ id: form.id, name });
      setForm(null);
    } catch { toast({ title: "Couldn't save project", description: "Please try again.", variant: "destructive" }); }
  };
  const remove = async () => {
    if (!deleting) return;
    try {
      await scope.remove.mutateAsync(deleting.id);
      if (scope.project?.id === deleting.id) go(draftChatPath());
      setDeleting(null);
      toast({ title: "Project deleted", description: "Its conversations remain in your history." });
    } catch { toast({ title: "Couldn't delete project", variant: "destructive" }); }
  };
  return (
    <section aria-label="Projects" className="px-3 pb-3">
      <div className="mb-1 flex items-center justify-between px-2">
        <span className="text-[11px] font-medium text-muted-foreground">Projects</span>
        <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Create project" onClick={() => { setName(""); setForm("create"); }}><FolderPlus className="h-4 w-4" /></Button>
      </div>
      {scope.list.isLoading && <p className="px-2 text-xs text-muted-foreground">Loading projects…</p>}
      {scope.list.isError && <p role="alert" className="px-2 text-xs text-muted-foreground">Projects unavailable. <button className="underline" onClick={() => scope.list.refetch()}>Retry</button></p>}
      {!scope.list.isLoading && !scope.list.isError && !scope.list.data?.length && <button type="button" onClick={() => { setName(""); setForm("create"); }} className="px-2 text-left text-xs text-muted-foreground hover:text-foreground">Create your first project</button>}
      <ul className="space-y-0.5 max-h-40 overflow-y-auto">
        {(scope.list.data ?? []).map((p) => (
          <li key={p.id} className={cn("group flex items-center rounded-lg", scope.project?.id === p.id ? "bg-accent" : "hover:bg-accent/50")}>
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left text-[13px] rounded-lg focus-visible:ring-2 focus-visible:ring-ring" aria-current={scope.project?.id === p.id ? "page" : undefined} onClick={() => go(draftChatPath(p.id))}><Folder className="h-4 w-4 shrink-0 text-primary" /><span className="truncate">{p.name}</span></button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="mr-1 h-7 w-7 shrink-0" aria-label={`Project options for ${p.name}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => { setName(p.name); setForm(p); }}><Pencil className="mr-2 h-4 w-4" />Rename project</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setDeleting(p)} className="text-destructive"><Trash2 className="mr-2 h-4 w-4" />Delete project</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ))}
      </ul>
      {scope.project && <button type="button" className="px-2 pt-2 text-xs text-muted-foreground hover:text-foreground underline" onClick={() => go(draftChatPath())}>All conversations</button>}
      <Dialog open={!!form} onOpenChange={(open) => { if (!open) setForm(null); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>{form === "create" ? "Create project" : "Rename project"}</DialogTitle><DialogDescription>Private to your account. Organize your conversations by project.</DialogDescription></DialogHeader>
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <Input aria-label="Project name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
            <DialogFooter><Button type="button" variant="ghost" onClick={() => setForm(null)}>Cancel</Button><Button type="submit" disabled={!validProjectName(name) || scope.create.isPending || scope.rename.isPending}>Save</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!deleting} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete this project?</AlertDialogTitle><AlertDialogDescription>{deleting?.name} will be removed. Its conversations and messages remain in your general history.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={(e) => { e.preventDefault(); void remove(); }} disabled={scope.remove.isPending}>Delete project</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
