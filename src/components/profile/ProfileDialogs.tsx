import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Loader2, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useQueryClient } from "@tanstack/react-query";
import { ProfileData, useConnectionList, useReportProfile } from "@/hooks/useProfilePage";
import { ConfirmDialog } from "@/components/messages/group/GroupDialogs";
import { usernameSchema } from "@/lib/validations";
import { profilePath, safeExternalUrl } from "@/lib/profileRules";
import { cn } from "@/lib/utils";
import { describeSaveError } from "@/lib/errors";

const errText = (e: unknown) => describeSaveError(e);

// ------------------------------------------------------------- connections
export function ConnectionsDialog({
  open, onOpenChange, profileId, name, isOwner,
}: { open: boolean; onOpenChange: (o: boolean) => void; profileId: string; name: string; isOwner: boolean }) {
  const q = useConnectionList(profileId, open);
  const rows = (q.data?.pages ?? []).flat();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{isOwner ? "Your connections" : `${name}'s connections`}</DialogTitle>
          <DialogDescription>Tap anyone to open their profile.</DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-[60vh]">
          {q.isLoading ? (
            <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : q.isError ? (
            <p className="py-8 text-center text-sm text-destructive">Couldn't load connections. <button className="underline" onClick={() => q.refetch()}>Retry</button></p>
          ) : rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{isOwner ? "No connections yet" : `${name} has no connections yet`}</p>
          ) : (
            <ul>
              {rows.map((c) => (
                <li key={c.id}>
                  <Link to={profilePath(c)} onClick={() => onOpenChange(false)} className="flex items-center gap-3 rounded-lg p-2 hover:bg-muted/50">
                    <Avatar className="h-10 w-10"><AvatarImage src={c.avatar_url || undefined} /><AvatarFallback>{(c.full_name || "U")[0].toUpperCase()}</AvatarFallback></Avatar>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{c.full_name || "User"}</span>
                      <span className="block truncate text-xs text-muted-foreground">{c.username ? `@${c.username}` : ""}{c.username && c.headline ? " · " : ""}{c.headline ?? ""}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {q.hasNextPage && (
            <div className="flex justify-center py-3">
              <Button variant="outline" size="sm" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
                {q.isFetchingNextPage && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Load more
              </Button>
            </div>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------ edit profile
type UsernameState = "same" | "checking" | "available" | "taken" | "invalid";

export function EditProfileDialog({
  open, onOpenChange, profile, focusField,
}: { open: boolean; onOpenChange: (o: boolean) => void; profile: ProfileData; /** element id of the field to put the cursor in (e.g. "ep-headline") */ focusField?: string | null }) {
  const { updateProfile, checkUsernameAvailable, profile: me } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const initial = () => ({
    website: profile.website ?? "", portfolio_url: profile.portfolio_url ?? "", github_url: profile.github_url ?? "",
    linkedin_url: profile.linkedin_url ?? "", twitter_url: profile.twitter_url ?? "", phone: me?.phone ?? "",
    full_name: profile.full_name ?? "", username: profile.username ?? "", headline: profile.headline ?? "", bio: profile.bio ?? "",
    location: profile.location ?? "", education: profile.education ?? "", college: profile.college ?? "", branch: profile.branch ?? "",
  });
  const [f, setF] = useState(initial);
  const [uState, setUState] = useState<UsernameState>("same");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof ReturnType<typeof initial>) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((p) => ({ ...p, [k]: e.target.value }));

  useEffect(() => { if (open) { setF(initial()); setUState("same"); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live availability check, same rules as sign-up (3-30 chars, lowercase, unique, case-insensitive).
  useEffect(() => {
    const u = f.username.trim().toLowerCase();
    if (!open) return;
    if (u === (profile.username ?? "")) { setUState("same"); return; }
    if (!usernameSchema.safeParse(u).success) { setUState("invalid"); return; }
    setUState("checking");
    let stale = false;
    const t = setTimeout(async () => {
      try { const ok = await checkUsernameAvailable(u); if (!stale) setUState(ok ? "available" : "taken"); }
      catch { if (!stale) setUState("invalid"); }
    }, 500);
    return () => { stale = true; clearTimeout(t); };
  }, [f.username, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const LINKS = ["website", "portfolio_url", "github_url", "linkedin_url", "twitter_url"] as const;
  const badLink = (k: (typeof LINKS)[number]) => f[k].trim() !== "" && !safeExternalUrl(f[k].trim());
  const phoneOk = /^[+0-9()\-\s]{0,20}$/.test(f.phone);
  const canSave = f.full_name.trim().length > 0 && (uState === "same" || uState === "available") && !LINKS.some(badLink) && phoneOk && !saving;

  const save = async () => {
    if (saving) return; // a second tap while the first save is running does nothing
    setSaving(true);
    const clean = (v: string) => (v.trim() ? v.trim() : null);
    let error: unknown = null;
    try { ({ error } = await updateProfile({
      full_name: f.full_name.trim(), username: f.username.trim().toLowerCase(), headline: clean(f.headline), bio: clean(f.bio),
      location: clean(f.location), education: clean(f.education), college: clean(f.college), branch: clean(f.branch),
      website: safeExternalUrl(f.website.trim()), portfolio_url: safeExternalUrl(f.portfolio_url.trim()), github_url: safeExternalUrl(f.github_url.trim()),
      linkedin_url: safeExternalUrl(f.linkedin_url.trim()), twitter_url: safeExternalUrl(f.twitter_url.trim()), phone: clean(f.phone),
    })); } catch (e) { error = e; }
    setSaving(false);
    if (error && import.meta.env?.DEV) console.error("[edit profile] save failed:", error);
    if (error) return toast({ variant: "destructive", title: "Couldn't save your profile", description: errText(error) });
    queryClient.invalidateQueries({ queryKey: ["profile-page"] });
    toast({ title: "Profile updated successfully" });
    onOpenChange(false);
  };

  const hint: Record<UsernameState, { text: string; tone: string } | null> = {
    same: null,
    checking: { text: "Checking…", tone: "text-muted-foreground" },
    available: { text: "Available", tone: "text-success" },
    taken: { text: "That username is taken", tone: "text-destructive" },
    invalid: { text: "3-30 characters: lowercase letters, numbers, . or _", tone: "text-destructive" },
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto"
        onOpenAutoFocus={(e) => { const el = focusField ? document.getElementById(focusField) : null; if (el) { e.preventDefault(); el.focus(); el.scrollIntoView?.({ block: "center" }); } }}>
        <DialogHeader>
          <DialogTitle>Edit profile</DialogTitle>
          <DialogDescription>Everything except your name and username is optional.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field id="ep-name" label="Full name"><Input id="ep-name" value={f.full_name} maxLength={100} onChange={set("full_name")} /></Field>
          <Field id="ep-username" label="Username">
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">@</span>
              <Input id="ep-username" className="pl-7" value={f.username} maxLength={30} autoCapitalize="none" autoCorrect="off" onChange={set("username")} aria-describedby="ep-username-hint" />
            </div>
            <p id="ep-username-hint" className={cn("flex items-center gap-1 text-xs", hint[uState]?.tone)} role="status">
              {uState === "available" && <Check className="h-3 w-3" />}{uState === "taken" && <X className="h-3 w-3" />}{hint[uState]?.text}
            </p>
          </Field>
          <Field id="ep-headline" label="Headline"><Input id="ep-headline" value={f.headline} maxLength={120} placeholder="Data Science Student | Builder | Innovator" onChange={set("headline")} /></Field>
          <Field id="ep-bio" label="About">
            <Textarea id="ep-bio" value={f.bio} maxLength={500} rows={4} placeholder="What do you build, and what are you looking for?" onChange={set("bio")} />
            <p className="text-right text-xs text-muted-foreground">{f.bio.length}/500</p>
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="ep-location" label="Location"><Input id="ep-location" value={f.location} maxLength={80} onChange={set("location")} /></Field>
            <Field id="ep-education" label="Education"><Input id="ep-education" value={f.education} maxLength={120} placeholder="B.Tech" onChange={set("education")} /></Field>
            <Field id="ep-college" label="College"><Input id="ep-college" value={f.college} maxLength={120} onChange={set("college")} /></Field>
            <Field id="ep-branch" label="Branch"><Input id="ep-branch" value={f.branch} maxLength={120} onChange={set("branch")} /></Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {([["website", "Website"], ["portfolio_url", "Portfolio"], ["github_url", "GitHub"], ["linkedin_url", "LinkedIn"], ["twitter_url", "Twitter / X"]] as const).map(([k, label]) => (
              <Field key={k} id={`ep-${k}`} label={label}>
                <Input id={`ep-${k}`} value={f[k]} maxLength={200} placeholder="https://" inputMode="url" autoCapitalize="none" onChange={set(k)} aria-invalid={badLink(k)} />
                {badLink(k) && <p className="text-xs text-destructive" role="alert">Enter a valid web link</p>}
              </Field>
            ))}
            <Field id="ep-phone" label="Phone (never shown on your profile)">
              <Input id="ep-phone" value={f.phone} maxLength={20} inputMode="tel" onChange={set("phone")} aria-invalid={!phoneOk} />
              {!phoneOk && <p className="text-xs text-destructive" role="alert">Use digits, +, spaces, ( ) or -</p>}
            </Field>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} disabled={!canSave}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{saving ? "Saving..." : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const Field = ({ id, label, children }: { id: string; label: string; children: React.ReactNode }) => (
  <div className="space-y-1.5"><Label htmlFor={id}>{label}</Label>{children}</div>
);

// ----------------------------------------------------------------- privacy
export function PrivacyDialog({ open, onOpenChange, profile }: { open: boolean; onOpenChange: (o: boolean) => void; profile: ProfileData }) {
  const { updateProfile } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const isPrivate = profile.profile_visibility === "private";

  const toggle = async (next: boolean) => {
    setBusy(true);
    const { error } = await updateProfile({ profile_visibility: next ? "private" : "public" });
    setBusy(false);
    if (error) return toast({ variant: "destructive", title: "Couldn't change your privacy setting", description: errText(error) });
    queryClient.invalidateQueries({ queryKey: ["profile-page"] });
    toast({ title: next ? "Your profile is now private" : "Your profile is now public" });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Profile privacy</DialogTitle></DialogHeader>
        <label className="flex items-start gap-4">
          <span className="flex-1">
            <span className="block text-sm font-medium">Private profile</span>
            <span className="mt-1 block text-xs text-muted-foreground">
              {isPrivate
                ? "Only your name, @username, photo and headline are visible to people you're not connected with. Your posts and details are visible to your connections only."
                : "Anyone on CONTRIVE8 can see your profile and public posts without connecting. Turn this on to limit that to your connections."}
            </span>
          </span>
          <Switch checked={isPrivate} disabled={busy} onCheckedChange={toggle} aria-label="Private profile" />
        </label>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------ report
const REASONS = ["Pretending to be someone else", "Spam or scam", "Harassment or hate", "Inappropriate content", "Something else"];

export function ReportProfileDialog({ open, onOpenChange, profileId }: { open: boolean; onOpenChange: (o: boolean) => void; profileId: string }) {
  const report = useReportProfile();
  const { toast } = useToast();
  const [reason, setReason] = useState(REASONS[0]);
  const [details, setDetails] = useState("");
  useEffect(() => { if (open) { setReason(REASONS[0]); setDetails(""); } }, [open]);
  return (
    <ConfirmDialog
      open={open} onOpenChange={onOpenChange} destructive title="Report this profile" confirmLabel="Send report"
      description={
        <div className="space-y-3">
          <p>Our moderators will review it. They won't tell this person who reported them.</p>
          <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Reason">
            {REASONS.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={reason === r} onClick={() => setReason(r)}
                className={cn("rounded-md border px-3 py-1.5 text-left text-sm", reason === r ? "border-primary bg-primary/10" : "border-border")}>{r}</button>
            ))}
          </div>
          <Textarea value={details} rows={3} maxLength={500} placeholder="Anything else we should know? (optional)" onChange={(e) => setDetails(e.target.value)} />
        </div>
      }
      onConfirm={async () => {
        await report.mutateAsync({ profileId, reason, details });
        toast({ title: "Report sent", description: "Thank you - we'll take a look." });
      }}
    />
  );
}
