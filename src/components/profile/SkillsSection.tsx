import { useEffect, useRef, useState } from "react";
import { Check, Pencil, Plus, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import type { ProfileData } from "@/hooks/useProfilePage";
import { MAX_SKILLS, MAX_SKILL_LENGTH, addSkills, cleanSkills, removeSkill, renameSkill } from "@/lib/skills";

/**
 * "Skills & Expertise" on a profile. Everyone who may see the profile sees the list; only the owner can change it.
 * These are the profile's own skills (what search and teammates see) - separate from the Talent profile's skill list.
 */
export function SkillsSection({ profile, isOwner }: { profile: ProfileData; isOwner: boolean }) {
  const { updateProfile } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const saved = cleanSkills(profile.skills);
  const [shown, setShown] = useState<string[] | null>(null); // what we show while a save is in flight
  const skills = shown ?? saved;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [renameText, setRenameText] = useState("");
  const [saving, setSaving] = useState(false);
  const addRef = useRef<HTMLInputElement>(null);

  // once the refreshed profile arrives, trust it again
  const savedKey = JSON.stringify(saved);
  useEffect(() => { setShown(null); }, [savedKey]);

  async function save(next: string[]): Promise<boolean> {
    setShown(next);
    setSaving(true);
    const { error: err } = await updateProfile({ skills: next });
    setSaving(false);
    if (err) {
      setShown(null);
      toast({ variant: "destructive", title: "Couldn't save your skills", description: err.message });
      return false;
    }
    queryClient.invalidateQueries({ queryKey: ["profile-page"] });
    return true;
  }

  async function onAdd() {
    const result = addSkills(skills, draft);
    if (!result.ok) { setError(result.error); return; }
    setError(null);
    if (await save(result.skills)) { setDraft(""); addRef.current?.focus(); }
  }

  async function onRename(index: number) {
    const result = renameSkill(skills, index, renameText);
    if (!result.ok) { setError(result.error); return; }
    setError(null);
    if (await save(result.skills)) setRenaming(null);
  }

  async function onRemove(index: number) {
    setError(null);
    if (renaming !== null) setRenaming(null);
    await save(removeSkill(skills, index));
  }

  if (!isOwner && skills.length === 0) return null;

  return (
    <section id="profile-skills" aria-label="Skills and expertise">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Skills &amp; Expertise</h2>
        {isOwner && skills.length > 0 && (
          <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={() => { setEditing((e) => !e); setError(null); setRenaming(null); }}>
            {editing ? <><Check className="mr-1 h-3.5 w-3.5" />Done</> : <><Pencil className="mr-1 h-3.5 w-3.5" />Edit skills</>}
          </Button>
        )}
      </div>

      {skills.length === 0 && isOwner && !editing ? (
        <div className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
          <p>List the skills you bring to ideas and teams (for example React, UI design, marketing).</p>
          <Button type="button" size="sm" className="mt-3" onClick={() => setEditing(true)}><Plus className="mr-1 h-3.5 w-3.5" />Add skills</Button>
        </div>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {skills.map((skill, i) => (
            <li key={`${skill}-${i}`}>
              {isOwner && editing && renaming === i ? (
                <span className="inline-flex items-center gap-1">
                  <Input autoFocus aria-label={`Rename ${skill}`} value={renameText} maxLength={MAX_SKILL_LENGTH + 10} className="h-8 w-40"
                    onChange={(e) => setRenameText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void onRename(i); } if (e.key === "Escape") { setRenaming(null); setError(null); } }} />
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Save skill name" disabled={saving} onClick={() => void onRename(i)}><Check className="h-4 w-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Cancel renaming" onClick={() => { setRenaming(null); setError(null); }}><X className="h-4 w-4" /></Button>
                </span>
              ) : (
                <Badge variant="secondary" className="gap-1 py-1">
                  {skill}
                  {isOwner && editing && (
                    <>
                      <button type="button" aria-label={`Edit ${skill}`} disabled={saving} className="rounded-full p-0.5 hover:bg-background/60" onClick={() => { setRenaming(i); setRenameText(skill); setError(null); }}><Pencil className="h-3 w-3" /></button>
                      <button type="button" aria-label={`Remove ${skill}`} disabled={saving} className="rounded-full p-0.5 hover:bg-background/60" onClick={() => void onRemove(i)}><X className="h-3 w-3" /></button>
                    </>
                  )}
                </Badge>
              )}
            </li>
          ))}
        </ul>
      )}

      {isOwner && editing && (
        <div className="mt-3 space-y-1.5">
          <div className="flex gap-2">
            <Input ref={addRef} value={draft} aria-label="Add a skill" placeholder="Add a skill, or paste a list separated by commas" maxLength={200}
              aria-invalid={!!error} className="max-w-sm"
              onChange={(e) => { setDraft(e.target.value); if (error) setError(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void onAdd(); } }} />
            <Button type="button" onClick={() => void onAdd()} disabled={saving || draft.trim() === ""}><Plus className="mr-1 h-4 w-4" />Add</Button>
          </div>
          <div className="flex items-center justify-between text-xs">
            <p role="alert" className="text-destructive">{error}</p>
            <span className="text-muted-foreground">{skills.length}/{MAX_SKILLS}</span>
          </div>
        </div>
      )}
    </section>
  );
}
