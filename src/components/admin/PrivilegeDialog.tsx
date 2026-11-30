// The one place admin access is granted, suspended, reinstated or revoked. It asks for four things before anything is sent:
//   1. the person's name typed back (an explicit confirmation, not just a click),
//   2. a written reason (saved in the activity log and sent to the person),
//   3. the admin's own password again ("step-up"), because a stolen open browser tab must not be enough to make someone an admin,
//   4. and then the server checks all of it again (confirmation, a sign-in from the last 5 minutes, last-admin protection).
// Nothing is decided here: if the server says no, its answer is shown.
import { useEffect, useState } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { verifyCurrentPassword } from "@/lib/verifyPassword";
import { adminPrivilege, type PrivilegeAction } from "@/lib/adminApi";
import { privilegeCopy, privilegeErrorText, nameMatches } from "@/lib/adminAccess";

export interface PrivilegeTarget { id: string; name: string | null; username?: string | null }

export function PrivilegeDialog({ action, target, onClose }: { action: PrivilegeAction; target: PrivilegeTarget; onClose: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const copy = privilegeCopy(action, target.id === user?.id);
  const label = target.name || target.username || "this person";
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasPassword = !!user?.email;     // people who sign in with Google only must sign in again instead (explained below)
  useEffect(() => { setTyped(""); setReason(""); setPassword(""); setError(null); }, [action, target.id]);

  const ready = nameMatches(typed, label) && reason.trim().length >= 5 && (!hasPassword || password.length > 0);

  const submit = async () => {
    setBusy(true); setError(null);
    try {
      // 1. prove it is really the admin by re-entering the password. This is checked on a throw-away client: signing in on the main
      //    client would replace the admin's MFA-verified (AAL2) session with a password-only one and the protected call below would be refused.
      if (hasPassword && user?.email) {
        const check = await verifyCurrentPassword(user.email, password);
        if (!check.ok) { setError("That password is not right. Nothing was changed."); return; }
      }
      // 2. one protected database call; it re-checks everything
      const res = await adminPrivilege(action, target.id, target.id, reason);
      if (!res.ok) { setError(privilegeErrorText(res.error, hasPassword)); return; }
      for (const k of [["admin"]]) void qc.invalidateQueries({ queryKey: k });
      toast({ title: copy.done });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Nothing was changed.");
    } finally {
      setPassword("");
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ShieldAlert className="h-5 w-5 text-destructive" aria-hidden />{copy.title(label)}</DialogTitle>
          <DialogDescription asChild><div className="text-sm">{copy.description}</div></DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="priv-name">Type <b>{label}</b> to confirm</Label>
            <Input id="priv-name" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} disabled={busy} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="priv-reason">Reason (required, at least 5 characters)</Label>
            <Textarea id="priv-reason" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy} placeholder="Saved in the activity log and sent to the person." />
          </div>
          {hasPassword ? (
            <div className="space-y-1.5">
              <Label htmlFor="priv-password">Your password</Label>
              <Input id="priv-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
              <p className="text-xs text-muted-foreground">Admin changes need a sign-in from the last 5 minutes.</p>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">You signed in without a password. Sign out and sign in again, then do this within 5 minutes.</p>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={copy.destructive ? "destructive" : "default"} onClick={() => void submit()} disabled={!ready || busy}>
            {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden />}{copy.button}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
