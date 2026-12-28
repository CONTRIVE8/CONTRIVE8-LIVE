import type { useWorkspaceDetail } from "@/hooks/useIdeaWorkspace";
type WorkspaceData = ReturnType<typeof useWorkspaceDetail>;
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Archive, ArchiveRestore, ArrowRightLeft, Loader2, Lock, Save, Trash2 } from "lucide-react";
import type { UseMutationResult } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { IDEA_DOMAINS } from "@/lib/ideasHub";
import { confirmMatches, isConflictError, personName, type TeamMember } from "@/lib/teamWorkspace";
import type { IdeaWorkspace } from "@/hooks/useIdeaWorkspace";

interface Props {
  workspace: IdeaWorkspace;
  members: TeamMember[];
  isAdmin: boolean;
  isOwner: boolean;
  archived: boolean;
  updateWorkspace: WorkspaceData["updateWorkspace"];
  transferOwnership: UseMutationResult<unknown, Error, { userId: string; confirmName: string }>;
  onArchive: (archive: boolean) => void;
  archivePending: boolean;
  onDelete: () => void;
}

/** Admin controls. Everything here is refused by the database for anyone else; non-admins just see why it is unavailable. */
export function WorkspaceSettings({ workspace, members, isAdmin, isOwner, archived, updateWorkspace, transferOwnership, onArchive, archivePending, onDelete }: Props) {
  const [form, setForm] = useState({ idea_name: workspace.idea_name, one_liner: workspace.one_liner ?? "", domain: workspace.domain });
  const [dirty, setDirty] = useState(false);
  const base = useRef(workspace.version);
  const adopt = useRef(false);
  const [stale, setStale] = useState(false);
  const [showTransfer, setShowTransfer] = useState(false);
  const [target, setTarget] = useState("");
  const [typed, setTyped] = useState("");
  const [showArchive, setShowArchive] = useState(false);

  useEffect(() => {
    if (workspace.version === base.current) return;
    if (adopt.current) { base.current = workspace.version; adopt.current = false; setStale(false); }
    else if (!dirty) { setForm({ idea_name: workspace.idea_name, one_liner: workspace.one_liner ?? "", domain: workspace.domain }); base.current = workspace.version; }
    else setStale(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.version]);

  const edit = (patch: Partial<typeof form>) => { setForm((p) => ({ ...p, ...patch })); setDirty(true); };
  const save = async (version?: number) => {
    try {
      await updateWorkspace.mutateAsync({ idea_name: form.idea_name.trim(), one_liner: form.one_liner.trim() || null, domain: form.domain, version: version ?? base.current });
      setDirty(false); setStale(false);
      adopt.current = true;
    } catch (e) { if (isConflictError(e)) setStale(true); }
  };
  const loadTheirs = () => { setForm({ idea_name: workspace.idea_name, one_liner: workspace.one_liner ?? "", domain: workspace.domain }); base.current = workspace.version; setDirty(false); setStale(false); };

  const others = members.filter((m) => !m.is_owner);
  const doTransfer = async () => {
    try { await transferOwnership.mutateAsync({ userId: target, confirmName: typed.trim() }); setShowTransfer(false); setTyped(""); setTarget(""); } catch { /* toast shown */ }
  };

  return (
    <div className="space-y-6">
      <Card className="bg-card/80 border-border/50">
        <CardHeader>
          <CardTitle className="text-lg">Workspace details</CardTitle>
          <CardDescription>{isAdmin ? "Visible to everyone in the workspace." : "Only admins can edit these."}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {stale && (
            <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm space-y-2" role="alert">
              <p className="flex items-start gap-2"><AlertTriangle className="h-4 w-4 mt-0.5 text-warning shrink-0" /> Another admin changed these details. Nothing was overwritten.</p>
              <div className="flex gap-2"><Button size="sm" variant="outline" onClick={loadTheirs}>Load their version</Button><Button size="sm" onClick={() => save(workspace.version)}>Overwrite with mine</Button></div>
            </div>
          )}
          <div className="space-y-1.5"><Label htmlFor="ws-name">Name</Label><Input id="ws-name" value={form.idea_name} disabled={!isAdmin || archived} onChange={(e) => edit({ idea_name: e.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="ws-desc">Short description</Label><Textarea id="ws-desc" rows={2} value={form.one_liner} disabled={!isAdmin || archived} onChange={(e) => edit({ one_liner: e.target.value })} /></div>
          <div className="space-y-1.5">
            <Label htmlFor="ws-domain">Domain</Label>
            <Select value={form.domain} onValueChange={(v) => edit({ domain: v })} disabled={!isAdmin || archived}>
              <SelectTrigger id="ws-domain"><SelectValue /></SelectTrigger>
              <SelectContent>{Array.from(new Set([...IDEA_DOMAINS, form.domain])).map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {isAdmin && !archived && (
            <Button onClick={() => save()} disabled={!dirty || stale || !form.idea_name.trim() || updateWorkspace.isPending}>
              {updateWorkspace.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />} Save changes
            </Button>
          )}
        </CardContent>
      </Card>

      {!isAdmin ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Lock className="h-4 w-4" /> Archiving, ownership and deletion are handled by the workspace admins.</p>
      ) : (
        <Card className="bg-card/80 border-border/50">
          <CardHeader><CardTitle className="text-lg">Admin actions</CardTitle></CardHeader>
          <CardContent className="space-y-5">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div className="max-w-md"><p className="text-sm font-medium">{archived ? "Restore this workspace" : "Archive this workspace"}</p>
                <p className="text-xs text-muted-foreground">{archived ? "Your team can edit it again and it returns to the active lists." : "Hides it from the active lists and makes it read-only. All data is kept and you can restore it."}</p></div>
              {archived
                ? <Button variant="outline" disabled={archivePending} onClick={() => onArchive(false)}><ArchiveRestore className="h-4 w-4 mr-2" /> Restore</Button>
                : <Button variant="outline" disabled={archivePending} onClick={() => setShowArchive(true)}><Archive className="h-4 w-4 mr-2" /> Archive</Button>}
            </div>
            {isOwner && (
              <>
                <div className="flex items-start justify-between gap-4 flex-wrap border-t pt-5">
                  <div className="max-w-md"><p className="text-sm font-medium">Transfer ownership</p>
                    <p className="text-xs text-muted-foreground">Make another member the owner. You stay an admin. {others.length === 0 ? "Invite someone first." : ""}</p></div>
                  <Button variant="outline" disabled={others.length === 0 || archived} onClick={() => setShowTransfer(true)}><ArrowRightLeft className="h-4 w-4 mr-2" /> Transfer</Button>
                </div>
                <div className="flex items-start justify-between gap-4 flex-wrap border-t pt-5">
                  <div className="max-w-md"><p className="text-sm font-medium text-destructive">Delete this workspace</p>
                    <p className="text-xs text-muted-foreground">Permanently deletes it for everyone. You will see exactly what is lost before confirming.</p></div>
                  <Button variant="destructive" onClick={onDelete}><Trash2 className="h-4 w-4 mr-2" /> Delete…</Button>
                </div>
              </>
            )}
            {!isOwner && <p className="text-xs text-muted-foreground border-t pt-4">Only the owner can transfer or delete the workspace.</p>}
          </CardContent>
        </Card>
      )}

      <AlertDialog open={showArchive} onOpenChange={setShowArchive}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Archive “{workspace.idea_name}”?</AlertDialogTitle>
            <AlertDialogDescription>It becomes read-only for everyone and leaves the active lists. Nothing is deleted.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><Button onClick={() => { onArchive(true); setShowArchive(false); }}>Archive</Button></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showTransfer} onOpenChange={(o) => { if (!transferOwnership.isPending) setShowTransfer(o); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Transfer ownership</AlertDialogTitle>
            <AlertDialogDescription>The new owner gets full control, including deleting the workspace. You stay an admin but can no longer delete it or hand it back without their agreement.</AlertDialogDescription></AlertDialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label htmlFor="transfer-to">New owner</Label>
              <Select value={target} onValueChange={setTarget}><SelectTrigger id="transfer-to"><SelectValue placeholder="Choose a member" /></SelectTrigger>
                <SelectContent>{others.map((m) => <SelectItem key={m.user_id} value={m.user_id}>{personName(m)}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label htmlFor="transfer-name">Type <strong>{workspace.idea_name}</strong> to confirm</Label><Input id="transfer-name" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={transferOwnership.isPending}>Cancel</AlertDialogCancel>
            <Button disabled={!target || !confirmMatches(typed, workspace.idea_name) || transferOwnership.isPending} onClick={doTransfer}>
              {transferOwnership.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Transfer ownership"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
