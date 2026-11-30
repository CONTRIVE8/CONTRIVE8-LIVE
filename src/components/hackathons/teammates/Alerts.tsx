import { useState } from "react";
import { Bell, BellOff, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTeammateActions, useTeammateAlerts, type TeammateAlert } from "@/hooks/useTeammateBoard";
import { KINDS, splitList } from "@/lib/teammateRules";

function AlertForm({ open, onClose, alert, hackathons }: { open: boolean; onClose: () => void; alert: TeammateAlert | null; hackathons: Array<{ id: string; title: string }> }) {
  const act = useTeammateActions();
  const [name, setName] = useState(alert?.name ?? "My alert"); const [skills, setSkills] = useState((alert?.skills ?? []).join(", ")); const [roles, setRoles] = useState((alert?.roles ?? []).join(", "));
  const [hackathon, setHackathon] = useState(alert?.hackathon_id ?? ""); const [kind, setKind] = useState<string>(alert?.kind ?? "any"); const [email, setEmail] = useState(alert?.email ?? false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const sk = splitList(skills); const rl = splitList(roles);
    if (!name.trim()) { setError("Give the alert a name."); return; }
    if (!sk.length && !rl.length && !hackathon) { setError("Add at least a skill, a role or a hackathon, so the alert is not for every post."); return; }
    setError(null);
    try { await act.saveAlert.mutateAsync({ id: alert?.id ?? null, name: name.trim(), skills: sk, roles: rl, hackathon: hackathon || null, kind, email, paused: alert?.paused ?? false }); onClose(); } catch { /* shown by the hook */ }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{alert ? "Edit alert" : "New alert"}</DialogTitle><DialogDescription>You are notified in the app when a new post matches. You get at most one notification per post.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div><Label className="text-xs" htmlFor="al-name">Name</Label><Input id="al-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></div>
          <div><Label className="text-xs" htmlFor="al-skills">Skills (comma-separated)</Label><Input id="al-skills" value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="React, Figma" /></div>
          <div><Label className="text-xs" htmlFor="al-roles">Roles</Label><Input id="al-roles" value={roles} onChange={(e) => setRoles(e.target.value)} placeholder="Designer" /></div>
          <div>
            <Label className="text-xs" htmlFor="al-hack">Hackathon</Label>
            <select id="al-hack" value={hackathon} onChange={(e) => setHackathon(e.target.value)} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">Any hackathon</option>{hackathons.map((h) => <option key={h.id} value={h.id}>{h.title}</option>)}</select>
          </div>
          <div>
            <Label className="text-xs" htmlFor="al-kind">Posts from</Label>
            <select id="al-kind" value={kind} onChange={(e) => setKind(e.target.value)} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm">{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={email} onChange={(e) => setEmail(e.target.checked)} />
            <span>Also email me<span className="block text-[11px] text-muted-foreground">Emails are queued and sent by the platform's email service, so delivery is not instant and not guaranteed.</span></span></label>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={act.saveAlert.isPending} onClick={save}>{act.saveAlert.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save alert"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Alerts({ hackathons }: { hackathons: Array<{ id: string; title: string }> }) {
  const q = useTeammateAlerts(); const act = useTeammateActions();
  const [editing, setEditing] = useState<TeammateAlert | "new" | null>(null);
  if (q.isLoading) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" /></div>;
  if (q.error) return <p role="alert" className="text-sm text-destructive py-8 text-center">Could not load your alerts.</p>;
  const items = q.data ?? [];
  const title = (id: string | null) => hackathons.find((h) => h.id === id)?.title;
  return (
    <div className="space-y-3" data-testid="alerts">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Get notified when someone posts for the skills or hackathon you care about.</p>
        <Button size="sm" onClick={() => setEditing("new")}><Plus className="h-3 w-3 mr-1" />New alert</Button>
      </div>
      {!items.length && <p className="text-sm text-muted-foreground text-center py-10 border border-dashed border-border/60 rounded-md">No alerts yet.</p>}
      {items.map((a) => (
        <Card key={a.id} className="border-border/60"><CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <p className="font-medium flex items-center gap-2">{a.paused ? <BellOff className="h-4 w-4 text-muted-foreground" aria-hidden /> : <Bell className="h-4 w-4 text-primary" aria-hidden />}{a.name}{a.paused && <Badge variant="secondary">Paused</Badge>}</p>
            <div className="flex flex-wrap gap-1">
              {a.skills.map((s) => <Badge key={s} variant="secondary" className="text-[10px]">{s}</Badge>)}{a.roles.map((r) => <Badge key={`r${r}`} variant="outline" className="text-[10px]">{r}</Badge>)}
              {a.hackathon_id && <Badge variant="outline" className="text-[10px]">{title(a.hackathon_id) ?? "One hackathon"}</Badge>}
              {a.email && <Badge variant="outline" className="text-[10px]">+ email</Badge>}
            </div>
          </div>
          <div className="flex gap-1">
            <Button size="sm" variant="outline" disabled={act.saveAlert.isPending} onClick={() => act.saveAlert.mutate({ id: a.id, name: a.name, skills: a.skills, roles: a.roles, hackathon: a.hackathon_id, kind: a.kind, email: a.email, paused: !a.paused })}>{a.paused ? "Resume" : "Pause"}</Button>
            <Button size="icon" variant="ghost" aria-label={`Edit ${a.name}`} onClick={() => setEditing(a)}><Pencil className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" aria-label={`Delete ${a.name}`} disabled={act.deleteAlert.isPending} onClick={() => act.deleteAlert.mutate(a.id)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
          </div>
        </CardContent></Card>
      ))}
      {editing && <AlertForm key={editing === "new" ? "new" : editing.id} open alert={editing === "new" ? null : editing} hackathons={hackathons} onClose={() => setEditing(null)} />}
    </div>
  );
}
