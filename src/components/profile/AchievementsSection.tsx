import { useState } from "react";
import { ExternalLink, Pencil, Plus, Trash2, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/messages/group/GroupDialogs";
import { Achievement, useAchievements } from "@/hooks/useAchievements";
import type { ProfileData } from "@/hooks/useProfilePage";
import { DESCRIPTION_MAX, MAX_ACHIEVEMENTS, TITLE_MAX, formatAchievementDate, validateAchievement, type AchievementInput } from "@/lib/achievements";
import { safeExternalUrl } from "@/lib/profileRules";

const EMPTY: AchievementInput = { title: "", description: "", achieved_on: "", url: "" };
const todayIso = () => new Date().toISOString().slice(0, 10);

function AchievementDialog({ open, onOpenChange, editing, onSubmit, pending }: {
  open: boolean; onOpenChange: (open: boolean) => void; editing: Achievement | null; pending: boolean;
  onSubmit: (value: ReturnType<typeof validateAchievement> & { ok: true }) => Promise<void>;
}) {
  const [form, setForm] = useState<AchievementInput>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof AchievementInput, string>>>({});
  const [seeded, setSeeded] = useState<string | null>(null);

  // (re)fill the form each time the dialog opens
  const seedKey = open ? (editing?.id ?? "new") : null;
  if (seedKey !== seeded) {
    setSeeded(seedKey);
    if (open) { setForm(editing ? { title: editing.title, description: editing.description ?? "", achieved_on: editing.achieved_on ?? "", url: editing.url ?? "" } : EMPTY); setErrors({}); }
  }

  const set = (k: keyof AchievementInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setForm((f) => ({ ...f, [k]: e.target.value })); if (errors[k]) setErrors((x) => ({ ...x, [k]: undefined })); };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const check = validateAchievement(form);
    if (!check.ok) { setErrors(check.errors); return; }
    await onSubmit(check);
  }

  const field = (id: keyof AchievementInput, label: string, node: React.ReactNode) => (
    <div className="space-y-1.5">
      <Label htmlFor={`ach-${id}`}>{label}</Label>
      {node}
      {errors[id] && <p role="alert" className="text-xs text-destructive">{errors[id]}</p>}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit achievement" : "Add an achievement"}</DialogTitle>
          <DialogDescription>A win, award, certification or milestone you're proud of. It shows on your profile.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          {field("title", "Title", <Input id="ach-title" value={form.title} onChange={set("title")} maxLength={TITLE_MAX + 20} aria-invalid={!!errors.title} placeholder="Won the college hackathon" autoFocus />)}
          {field("achieved_on", "Date (optional)", <Input id="ach-achieved_on" type="date" max={todayIso()} value={form.achieved_on} onChange={set("achieved_on")} aria-invalid={!!errors.achieved_on} />)}
          {field("url", "Link (optional)", <Input id="ach-url" value={form.url} onChange={set("url")} aria-invalid={!!errors.url} placeholder="https://…" inputMode="url" />)}
          {field("description", "Description (optional)", <>
            <Textarea id="ach-description" rows={4} value={form.description} onChange={set("description")} aria-invalid={!!errors.description} />
            <p className="text-right text-xs text-muted-foreground">{form.description.length}/{DESCRIPTION_MAX}</p>
          </>)}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending ? "Saving…" : editing ? "Save changes" : "Add achievement"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Achievements on a profile. Anyone who may see the profile sees them; only the owner can add, edit or delete. */
export function AchievementsSection({ profile, isOwner }: { profile: ProfileData; isOwner: boolean }) {
  const { achievements, isLoading, isError, refetch, add, update, remove } = useAchievements(profile.id);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Achievement | null>(null);
  const [deleting, setDeleting] = useState<Achievement | null>(null);

  const atLimit = achievements.length >= MAX_ACHIEVEMENTS;
  const openAdd = () => { setEditing(null); setDialogOpen(true); };

  async function submit(check: { value: Parameters<typeof add.mutateAsync>[0] }) {
    try {
      if (editing) await update.mutateAsync({ id: editing.id, value: check.value });
      else await add.mutateAsync(check.value);
      setDialogOpen(false);
    } catch { /* the hook has already shown the reason; keep the dialog open so nothing is lost */ }
  }

  if (isLoading) return <section id="profile-achievements" aria-label="Achievements"><Skeleton className="h-4 w-28" /><Skeleton className="mt-3 h-14 w-full" /></section>;
  if (isError) {
    return (
      <section id="profile-achievements" aria-label="Achievements">
        <h2 className="mb-2 text-sm font-semibold">Achievements</h2>
        <p className="text-sm text-muted-foreground">Couldn't load achievements. <button type="button" className="text-primary hover:underline" onClick={() => void refetch()}>Try again</button></p>
      </section>
    );
  }
  if (!isOwner && achievements.length === 0) return null;

  return (
    <section id="profile-achievements" aria-label="Achievements">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Achievements</h2>
        {isOwner && achievements.length > 0 && (
          <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={openAdd} disabled={atLimit} title={atLimit ? `You can list up to ${MAX_ACHIEVEMENTS}` : undefined}>
            <Plus className="mr-1 h-3.5 w-3.5" />Add
          </Button>
        )}
      </div>

      {achievements.length === 0 ? (
        <div className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
          <p>Add a win, an award or a milestone to show what you've done.</p>
          <Button type="button" size="sm" className="mt-3" onClick={openAdd}><Plus className="mr-1 h-3.5 w-3.5" />Add achievement</Button>
        </div>
      ) : (
        <ul className="space-y-3">
          {achievements.map((a) => {
            const href = safeExternalUrl(a.url);
            const date = formatAchievementDate(a.achieved_on);
            return (
              <li key={a.id} className="flex gap-3 rounded-md border border-border/60 bg-background/40 p-3">
                <Trophy className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium">{a.title}</p>
                  {date && <p className="text-xs text-muted-foreground">{date}</p>}
                  {a.description && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground/90">{a.description}</p>}
                  {href && <a href={href} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 py-1 text-xs text-primary hover:underline "><ExternalLink className="h-3 w-3" />View link</a>}
                </div>
                {isOwner && (
                  <div className="flex shrink-0 gap-1">
                    <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Edit ${a.title}`} onClick={() => { setEditing(a); setDialogOpen(true); }}><Pencil className="h-4 w-4" /></Button>
                    <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Delete ${a.title}`} onClick={() => setDeleting(a)}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {isOwner && atLimit && <p className="mt-2 text-xs text-muted-foreground">You've reached the limit of {MAX_ACHIEVEMENTS} achievements. Remove one to add another.</p>}

      {isOwner && (
        <>
          <AchievementDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} pending={add.isPending || update.isPending} onSubmit={submit} />
          <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title="Delete this achievement?"
            description={<>“{deleting?.title}” will be removed from your profile.</>} confirmLabel="Delete" destructive
            onConfirm={async () => { if (deleting) { await remove.mutateAsync(deleting.id); setDeleting(null); } }} />
        </>
      )}
    </section>
  );
}
