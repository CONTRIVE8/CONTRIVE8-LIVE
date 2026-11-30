import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2, Lock, Mail, Trash2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { useAccountActions } from "@/hooks/useAccount";
import { DELETE_PHRASE, MIN_PASSWORD, canConfirmDelete } from "@/lib/settingsRules";

const field = "bg-secondary/30 border-border/50 focus:border-primary focus:bg-card";

function FormMessage({ ok, text }: { ok: boolean; text: string }) {
  if (!text) return null;
  return <p role={ok ? "status" : "alert"} className={`text-sm ${ok ? "text-success " : "text-destructive"}`}>{text}</p>;
}

function EmailCard() {
  const { toast } = useToast();
  const { changeEmail, status, needsPassword, currentEmail } = useAccountActions();
  const [f, setF] = useState({ newEmail: "", confirmEmail: "", password: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>({ ok: true, text: "" });
  const loading = status.email === "loading";
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const r = await changeEmail(f);
    setMsg({ ok: r.ok, text: r.message });
    if (r.ok) { setF({ newEmail: "", confirmEmail: "", password: "" }); toast({ title: "Confirmation email sent", description: "Open the link we sent to finish changing your email." }); }
  };
  return (
    <Card className="bg-card border-border/50">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Mail className="h-5 w-5 text-primary" />Email address</CardTitle>
        <CardDescription>We'll email a confirmation link. Your email only changes once you confirm it.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="email-current">Current email</Label>
            <Input id="email-current" type="email" value={currentEmail} disabled className="bg-secondary/30 border-border/50" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email-new">New email</Label>
            <Input id="email-new" type="email" autoComplete="email" value={f.newEmail} onChange={(e) => setF({ ...f, newEmail: e.target.value })} className={field} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email-confirm">Confirm new email</Label>
            <Input id="email-confirm" type="email" autoComplete="off" value={f.confirmEmail} onChange={(e) => setF({ ...f, confirmEmail: e.target.value })} className={field} />
          </div>
          {needsPassword && (
            <div className="space-y-2">
              <Label htmlFor="email-password">Current password</Label>
              <Input id="email-password" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} className={field} />
            </div>
          )}
          <FormMessage ok={msg.ok} text={msg.text} />
          <Button type="submit" disabled={loading} className="bg-primary text-primary-foreground shadow-lg shadow-accent/20">
            {loading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Sending…</> : "Change email"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function PasswordCard() {
  const { toast } = useToast();
  const { changePassword, status, needsPassword } = useAccountActions();
  const [f, setF] = useState({ current: "", next: "", confirm: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>({ ok: true, text: "" });
  const loading = status.password === "loading";
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const r = await changePassword(f);
    setMsg({ ok: r.ok, text: r.message });
    if (r.ok) { setF({ current: "", next: "", confirm: "" }); toast({ title: "Password updated" }); }
  };
  return (
    <Card className="bg-card border-border/50">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Lock className="h-5 w-5 text-primary" />Password</CardTitle>
        <CardDescription>{needsPassword ? `Use at least ${MIN_PASSWORD} characters.` : "You sign in with a provider such as Google, so there is no password to change here."}</CardDescription>
      </CardHeader>
      {needsPassword && (
        <CardContent>
          <form onSubmit={submit} className="space-y-4" noValidate>
            <div className="space-y-2">
              <Label htmlFor="pw-current">Current password</Label>
              <Input id="pw-current" type="password" autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} className={field} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pw-new">New password</Label>
              <Input id="pw-new" type="password" autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} className={field} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pw-confirm">Confirm new password</Label>
              <Input id="pw-confirm" type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} className={field} />
            </div>
            <FormMessage ok={msg.ok} text={msg.text} />
            <Button type="submit" disabled={loading} className="bg-primary text-primary-foreground shadow-lg shadow-accent/20">
              {loading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Updating…</> : "Update password"}
            </Button>
          </form>
        </CardContent>
      )}
    </Card>
  );
}

function DeleteCard() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { deleteAccount, status } = useAccountActions();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const loading = status.remove === "loading";
  const confirm = async () => {
    if (loading || !canConfirmDelete(typed)) return;
    setError("");
    const r = await deleteAccount(typed);
    if (!r.ok) { setError(r.message); return; }
    toast({ title: "Account deleted", description: "Your account and data were removed. Goodbye." });
    setOpen(false);
    navigate("/", { replace: true });
  };
  return (
    <Card className="bg-card border-destructive/30">
      <CardHeader>
        <CardTitle className="text-destructive flex items-center gap-2"><Trash2 className="h-5 w-5" />Danger zone</CardTitle>
        <CardDescription>Permanently delete your account and everything on it. This can't be undone.</CardDescription>
      </CardHeader>
      <CardContent>
        <AlertDialog open={open} onOpenChange={(o) => { if (!loading) { setOpen(o); if (!o) { setTyped(""); setError(""); } } }}>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" className="shadow-lg"><Trash2 className="mr-2 h-4 w-4" />Delete account</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete your account?</AlertDialogTitle>
              <AlertDialogDescription>
                This permanently deletes your profile, posts, SeedShorts, connections and messages. You'll be signed out straight away.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-2">
              <Label htmlFor="delete-confirm">Type <span className="font-mono font-semibold">{DELETE_PHRASE}</span> to confirm</Label>
              <Input id="delete-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" disabled={loading} />
              <FormMessage ok={false} text={error} />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={loading}>Cancel</AlertDialogCancel>
              <Button variant="destructive" disabled={!canConfirmDelete(typed) || loading} onClick={() => void confirm()}>
                {loading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Deleting…</> : "Delete my account"}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}

export function AccountSection() {
  return <div className="space-y-6"><EmailCard /><PasswordCard /><DeleteCard /></div>;
}
