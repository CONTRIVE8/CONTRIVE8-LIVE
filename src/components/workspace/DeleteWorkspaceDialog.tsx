import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { deletionKept, deletionLines, type DeletionSummary } from "@/lib/ideasHub";
import { confirmMatches, friendlyTeamError, needsTypedConfirm, type TeamDeletionSummary } from "@/lib/teamWorkspace";

interface Props {
  workspace: { id: string; idea_name: string } | null;
  loadSummary: (id: string) => Promise<DeletionSummary | TeamDeletionSummary>;
  onConfirm: (id: string, confirmName?: string) => void;
  onClose: () => void;
  pending: boolean;
}

/** Asks before anything is deleted: lists what will go (counted from the database right now), what stays, and - for a team workspace - makes the owner type its name. */
export function DeleteWorkspaceDialog({ workspace, loadSummary, onConfirm, onClose, pending }: Props) {
  const [typed, setTyped] = useState("");
  useEffect(() => { setTyped(""); }, [workspace?.id]);
  const q = useQuery({
    queryKey: ["workspace-deletion-summary", workspace?.id],
    queryFn: () => loadSummary(workspace!.id),
    enabled: !!workspace,
    gcTime: 0,
    retry: false,
  });
  const summary = q.data as TeamDeletionSummary | undefined;
  const lines = deletionLines(q.data as DeletionSummary | undefined);
  const kept = deletionKept(q.data as DeletionSummary | undefined);
  const team = needsTypedConfirm(summary);
  const others = summary?.private_notes_of_others ?? 0;
  const ok = !!workspace && (!team || confirmMatches(typed, workspace.idea_name));
  return (
    <AlertDialog open={!!workspace} onOpenChange={(o) => { if (!o && !pending) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-destructive" /> Delete “{workspace?.idea_name}”?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3 text-sm text-muted-foreground">
              <p>This permanently deletes the workspace and everything inside it, including its tasks, uploaded documents and notes. This cannot be undone.</p>
              {q.isLoading ? (
                <p className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Checking what's inside…</p>
              ) : q.isError ? (
                <div className="space-y-2" role="alert">
                  <p className="text-destructive">{friendlyTeamError(q.error, "Couldn't check what's inside this workspace.")}</p>
                  <Button variant="outline" size="sm" onClick={() => q.refetch()}><RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry</Button>
                </div>
              ) : (
                <>
                  {team && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-foreground">{summary?.members} people work here{(summary?.pending_invitations ?? 0) > 0 ? ` and ${summary?.pending_invitations} invitation(s) are waiting` : ""}. They all lose access, and their notes{others > 0 ? ` (including ${others} private note${others === 1 ? "" : "s"} written by teammates)` : ""} and work are deleted too. Consider archiving instead.</p>}
                  {lines.length > 0 ? (
                    <div><p className="font-medium text-foreground">Will be deleted:</p><ul className="list-disc pl-5">{lines.map((l) => <li key={l}>{l}</li>)}</ul></div>
                  ) : <p>This workspace is empty - there are no tasks, documents or notes to lose.</p>}
                  {kept.length > 0 && <div><p className="font-medium text-foreground">Will be kept:</p><ul className="list-disc pl-5">{kept.map((l) => <li key={l}>{l}</li>)}</ul></div>}
                  {team && (
                    <div className="space-y-1.5">
                      <Label htmlFor="confirm-delete-name" className="text-foreground">Type <strong>{workspace?.idea_name}</strong> to confirm</Label>
                      <Input id="confirm-delete-name" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
                    </div>
                  )}
                </>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button variant="destructive" disabled={pending || q.isLoading || q.isError || !ok} onClick={() => workspace && onConfirm(workspace.id, team ? typed.trim() : undefined)}>
            {pending ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Deleting…</> : "Delete workspace"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
