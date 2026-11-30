import { useEffect, useState } from "react";
import { Check, Loader2, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useSearch } from "@/hooks/useSearch";
import { supabase } from "@/integrations/supabase/client";
import { GroupMember, useGroupDetails, useMemberPrefs } from "@/hooks/useGroup";
import { MUTE_OPTIONS, MuteOption, isMuted, muteUntilFor } from "@/lib/groupRules";
import { cn } from "@/lib/utils";

const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");

// ------------------------------------------------------------------ confirm
export function ConfirmDialog({
  open, onOpenChange, title, description, confirmLabel, destructive, onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  /** Throw to keep the dialog open and show the error. */
  onConfirm: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [pending, setPending] = useState(false);
  const run = async () => {
    setPending(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (e) {
      toast({ variant: "destructive", title: "That didn't work", description: errText(e) });
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription asChild><div className="text-sm text-muted-foreground">{description}</div></DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button variant={destructive ? "destructive" : "default"} onClick={run} disabled={pending}>
            {pending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- edit info
export function EditGroupDialog({
  open, onOpenChange, conversationId, name, description,
}: {
  open: boolean; onOpenChange: (o: boolean) => void; conversationId: string; name: string; description: string | null;
}) {
  const { toast } = useToast();
  const { updateGroup } = useGroupDetails(conversationId);
  const [n, setN] = useState(name);
  const [d, setD] = useState(description ?? "");
  useEffect(() => {
    if (open) { setN(name); setD(description ?? ""); }
  }, [open, name, description]);

  const save = async () => {
    const trimmed = n.trim();
    if (!trimmed) return toast({ variant: "destructive", title: "A group needs a name" });
    try {
      await updateGroup.mutateAsync({ name: trimmed, description: d.trim() ? d.trim() : null });
      toast({ title: "Group updated" });
      onOpenChange(false);
    } catch (e) {
      toast({ variant: "destructive", title: "Couldn't update the group", description: errText(e) });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Edit group</DialogTitle>
          <DialogDescription>Everyone in the group will see these changes.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="group-name">Name</Label>
            <Input id="group-name" value={n} maxLength={100} onChange={(e) => setN(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="group-desc">Description</Label>
            <Textarea id="group-desc" value={d} maxLength={500} rows={4} onChange={(e) => setD(e.target.value)} placeholder="What is this group about?" />
            <p className="text-xs text-muted-foreground text-right">{d.length}/500</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} disabled={updateGroup.isPending}>
            {updateGroup.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// --------------------------------------------------------------------- mute
export function MuteDialog({
  open, onOpenChange, conversationId,
}: { open: boolean; onOpenChange: (o: boolean) => void; conversationId: string }) {
  const { toast } = useToast();
  const { prefs, setMutedUntil } = useMemberPrefs(conversationId);
  const muted = isMuted(prefs.muted_until);

  const apply = async (value: string | null, message: string) => {
    try {
      await setMutedUntil.mutateAsync(value);
      toast({ title: message });
      onOpenChange(false);
    } catch (e) {
      toast({ variant: "destructive", title: "Couldn't save your notification setting", description: errText(e) });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Notifications</DialogTitle>
          <DialogDescription>
            Muting stops "new message" notifications from this group. You'll still see messages in the chat, and @mentions still reach you.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {MUTE_OPTIONS.map((o) => (
            <Button key={o.id} variant="outline" className="justify-start" disabled={setMutedUntil.isPending}
              onClick={() => apply(muteUntilFor(o.id as MuteOption), `Muted for ${o.label.toLowerCase()}`)}>
              Mute for {o.label.toLowerCase()}
            </Button>
          ))}
          {muted && (
            <Button className="justify-start" disabled={setMutedUntil.isPending} onClick={() => apply(null, "Notifications turned on")}>
              Turn notifications back on
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// -------------------------------------------------------------- add members
export function AddMembersDialog({
  open, onOpenChange, existing, onAdd,
}: {
  open: boolean; onOpenChange: (o: boolean) => void; existing: GroupMember[]; onAdd: (ids: string[]) => Promise<void>;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { searchUsers, users, isSearching } = useSearch();
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [pending, setPending] = useState(false);

  useEffect(() => { if (!open) { setQ(""); setPicked([]); } }, [open]);
  useEffect(() => {
    const t = setTimeout(() => { if (q.trim().length >= 2) searchUsers(q.trim()); }, 250);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const memberIds = new Set(existing.map((m) => m.user_id));
  const candidates = users.filter((u) => u.id !== user?.id && !memberIds.has(u.id));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const submit = async () => {
    setPending(true);
    try {
      await onAdd(picked);
      toast({ title: `Added ${picked.length} ${picked.length === 1 ? "member" : "members"}` });
      onOpenChange(false);
    } catch (e) {
      toast({ variant: "destructive", title: "Couldn't add members", description: errText(e) });
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Add members</DialogTitle></DialogHeader>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search by name or @username" aria-label="Search people to add" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <ScrollArea className="max-h-64">
          {isSearching ? (
            <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : candidates.length === 0 ? (
            <p className="text-center text-sm text-muted-foreground py-6">
              {q.trim().length < 2 ? "Type at least 2 letters to search" : "No one to add"}
            </p>
          ) : (
            <div className="space-y-1">
              {candidates.map((u) => {
                const on = picked.includes(u.id);
                return (
                  <button key={u.id} type="button" aria-pressed={on} onClick={() => toggle(u.id)}
                    className={cn("w-full flex items-center gap-3 rounded-lg p-2 text-left hover:bg-muted/50", on && "bg-primary/10")}>
                    <Avatar className="h-9 w-9">
                      <AvatarImage src={u.avatar_url || undefined} />
                      <AvatarFallback>{(u.full_name || "U")[0].toUpperCase()}</AvatarFallback>
                    </Avatar>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-medium truncate">{u.full_name || "User"}</span>
                      {u.username && <span className="block text-xs text-muted-foreground truncate">@{u.username}</span>}
                    </span>
                    {on && <Check className="h-4 w-4 text-primary" />}
                  </button>
                );
              })}
            </div>
          )}
        </ScrollArea>
        <DialogFooter>
          <Button onClick={submit} disabled={picked.length === 0 || pending}>
            {pending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Add{picked.length ? ` ${picked.length}` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- member tag
export function EditTagDialog({
  open, onOpenChange, member, onSave,
}: { open: boolean; onOpenChange: (o: boolean) => void; member: GroupMember | null; onSave: (tag: string | null) => Promise<void> }) {
  const [tag, setTag] = useState("");
  useEffect(() => { if (open) setTag(member?.member_tag ?? ""); }, [open, member]);
  return (
    <ConfirmDialog
      open={open} onOpenChange={onOpenChange}
      title={`Tag for ${member?.profile?.full_name || "member"}`}
      confirmLabel="Save"
      description={
        <div className="space-y-2">
          <p>A short label shown next to their name (for example “Designer”). Leave empty to remove it.</p>
          <Input value={tag} maxLength={40} aria-label="Member tag" onChange={(e) => setTag(e.target.value)} />
        </div>
      }
      onConfirm={() => onSave(tag.trim() ? tag.trim() : null)}
    />
  );
}

// ------------------------------------------------------------------- report
const REPORT_REASONS = ["Spam or scam", "Harassment or hate", "Inappropriate content", "Something else"];

export function ReportGroupDialog({
  open, onOpenChange, conversationId,
}: { open: boolean; onOpenChange: (o: boolean) => void; conversationId: string }) {
  const { user } = useAuth();
  const [reason, setReason] = useState(REPORT_REASONS[0]);
  const [details, setDetails] = useState("");
  const { toast } = useToast();
  useEffect(() => { if (open) { setReason(REPORT_REASONS[0]); setDetails(""); } }, [open]);

  return (
    <ConfirmDialog
      open={open} onOpenChange={onOpenChange} title="Report this group" confirmLabel="Send report" destructive
      description={
        <div className="space-y-3">
          <p>Our moderators will review it. The group isn't told who reported it.</p>
          <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Reason">
            {REPORT_REASONS.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={reason === r} onClick={() => setReason(r)}
                className={cn("rounded-md border px-3 py-1.5 text-left text-sm", reason === r ? "border-primary bg-primary/10" : "border-border")}>
                {r}
              </button>
            ))}
          </div>
          <Textarea value={details} rows={3} maxLength={500} placeholder="Anything else we should know? (optional)" onChange={(e) => setDetails(e.target.value)} />
        </div>
      }
      onConfirm={async () => {
        if (!user) throw new Error("Not signed in");
        const { error } = await supabase.from("content_reports").insert({
          reporter_id: user.id, content_type: "group", content_id: conversationId,
          reason, description: details.trim() || null,
        });
        if (error) throw error;
        toast({ title: "Report sent", description: "Thank you - we'll take a look." });
      }}
    />
  );
}
