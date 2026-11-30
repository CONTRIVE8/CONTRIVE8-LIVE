import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Camera, Check, Circle, Loader2, LogOut, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { ImageUploadDialog } from "@/components/profile/ImageUploadDialog";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useProfileCompletion } from "@/hooks/useProfileCompletion";
import { isValidUsername } from "@/lib/profileCompletion";
import {
  HEADLINE_MAX, NAME_MAX, REQUIRED_SKILL_COUNT, SKILL_MAX, ProfileField, addValidatedSkills, mapProfileSaveError, skillKey, skillProgressLabel,
  splitSkills, squish, validSkills, validateFullName, validateHeadline,
} from "@/lib/profileValidation";
import { STARTER_SKILLS, suggestSkills } from "@/lib/skillSuggestions";
import { cn } from "@/lib/utils";

type UState = "idle" | "same" | "invalid" | "checking" | "free" | "taken" | "error";

const Req = () => <span className="ml-0.5 text-destructive" aria-hidden>*</span>;
const Opt = () => <span className="ml-1 text-xs font-normal text-muted-foreground">(optional)</span>;

function Field({ id, label, required = true, hint, error, children }: { id: string; label: string; required?: boolean; hint?: React.ReactNode; error?: string | null; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}{required ? <><Req /><span className="sr-only"> (required)</span></> : <Opt />}
      </label>
      {children}
      <p id={`${id}-msg`} role={error ? "alert" : undefined} className={cn("mt-1 min-h-4 text-xs", error ? "text-destructive" : "text-muted-foreground")}>{error ?? hint}</p>
    </div>
  );
}

/**
 * "Complete Your Profile": shown (by the route guard) to anyone signed in whose SAVED profile is missing one of the five basics.
 *
 *  - The progress bar and the checklist chips show what is SAVED and valid (the same rules the database applies), never what is merely typed.
 *  - Complete Profile stays disabled until every field is valid; on submit everything is checked again, saved in one request,
 *    the profile is re-read from the database, and only then does the route guard move the person on to their dashboard.
 *  - The photo is saved by its own editor (crop, zoom, reposition) the moment they press Save Photo.
 */
export default function CompleteProfile() {
  const { profile, updateProfile, refreshAuth, checkUsernameAvailable, signOut } = useAuth();
  const { toast } = useToast();
  const completion = useProfileCompletion();

  const [fullName, setFullName] = useState(profile?.full_name ?? "");
  const [username, setUsername] = useState(profile?.username ?? "");
  const [headline, setHeadline] = useState(profile?.headline ?? "");
  const [skills, setSkills] = useState<string[]>(() => validSkills(profile?.skills));
  const [skillDraft, setSkillDraft] = useState("");
  const [skillError, setSkillError] = useState<string | null>(null);
  const [touched, setTouched] = useState<Partial<Record<ProfileField | "photo", boolean>>>({});
  const [serverErrors, setServerErrors] = useState<Partial<Record<ProfileField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const inFlight = useRef(false);
  const takenByServer = useRef<Set<string>>(new Set());

  // If the profile arrives a moment after the first paint, fill the empty fields once (never overwrite what the person typed).
  const seeded = useRef(!!profile);
  useEffect(() => {
    if (seeded.current || !profile) return;
    seeded.current = true;
    setFullName(profile.full_name ?? ""); setUsername(profile.username ?? ""); setHeadline(profile.headline ?? ""); setSkills(validSkills(profile.skills));
  }, [profile]);

  const touch = (f: ProfileField | "photo") => setTouched((t) => ({ ...t, [f]: true }));
  const clearServer = (f: ProfileField) => { setServerErrors((e) => (e[f] ? { ...e, [f]: undefined } : e)); setFormError(null); };

  // ---- validation of what is typed ----
  const nameCheck = useMemo(() => validateFullName(fullName), [fullName]);
  const headlineCheck = useMemo(() => validateHeadline(headline), [headline]);
  const uname = username.trim().toLowerCase();
  const savedUsername = (profile?.username ?? "").toLowerCase();

  const [uState, setUState] = useState<UState>("idle");
  useEffect(() => {
    if (!uname) { setUState("idle"); return; }
    if (!isValidUsername(uname)) { setUState("invalid"); return; }
    if (uname === savedUsername) { setUState("same"); return; }
    if (takenByServer.current.has(uname)) { setUState("taken"); return; }
    setUState("checking");
    let cancelled = false;
    const t = setTimeout(async () => {
      try { const free = await checkUsernameAvailable(uname); if (!cancelled) setUState(free ? "free" : "taken"); }
      catch { if (!cancelled) setUState("error"); }
    }, 350);
    return () => { cancelled = true; clearTimeout(t); };
  }, [uname, savedUsername]); // eslint-disable-line react-hooks/exhaustive-deps

  const usernameOk = uState === "free" || uState === "same" || uState === "error"; // "error": couldn't ask; the database decides on save
  const usernameMsg: Record<UState, string> = {
    idle: "", same: "This is your username.", free: "Available",
    invalid: "Use 3–30 lowercase letters, numbers, underscores or periods, starting and ending with a letter or number.",
    checking: "Checking availability…", taken: "That username is unavailable. Try another.",
    error: "Couldn't check availability right now, we'll check again when you save.",
  };
  const usernameError = serverErrors.username ?? (touched.username || uState === "taken" ? (uState === "invalid" ? usernameMsg.invalid : uState === "taken" ? usernameMsg.taken : !uname ? "Choose a username." : null) : null);

  const photoDone = completion.items.find((i) => i.key === "photo")?.done ?? false;
  const skillsEnough = skills.length >= REQUIRED_SKILL_COUNT;

  const nameError = serverErrors.full_name ?? (touched.full_name && !nameCheck.ok ? nameCheck.error ?? null : null);
  const headlineError = serverErrors.headline ?? (touched.headline && !headlineCheck.ok ? headlineCheck.error ?? null : null);
  const skillsErrorShown = serverErrors.skills ?? skillError ?? (touched.skills && !skillsEnough ? `Add at least ${REQUIRED_SKILL_COUNT} skills (${skillProgressLabel(skills.length)}).` : null);

  const formValid = nameCheck.ok && headlineCheck.ok && usernameOk && skillsEnough && photoDone;
  const problems = [
    !nameCheck.ok && "full name", !usernameOk && "username", !headlineCheck.ok && "headline", !photoDone && "profile photo", !skillsEnough && "skills",
  ].filter(Boolean) as string[];

  // ---- skills ----
  const addFromDraft = (raw: string): boolean => {
    if (!squish(raw)) return true;
    const r = addValidatedSkills(skills, raw);
    if (!r.ok) { setSkillError(r.error ?? "That skill can't be added."); return false; }
    setSkills(r.skills); setSkillDraft(""); setSkillError(null); clearServer("skills"); setShowSuggestions(false);
    return true;
  };
  const suggestions = useMemo(() => {
    const parts = skillDraft.split(/[,;]/);
    const q = parts[parts.length - 1].trim();
    return q ? suggestSkills(q, skills, 6) : suggestSkills("", skills, 0);
  }, [skillDraft, skills]);
  const starters = useMemo(() => STARTER_SKILLS.filter((s) => !skills.some((k) => skillKey(k) === skillKey(s))).slice(0, 6), [skills]);
  const pickSuggestion = (s: string) => {
    const parts = skillDraft.split(/[,;]/);
    const before = parts.slice(0, -1).map(squish).filter(Boolean);
    const r = addValidatedSkills(skills, [...before, s].join(", "));
    if (!r.ok) { setSkillError(r.error ?? null); return; }
    setSkills(r.skills); setSkillDraft(""); setSkillError(null); setShowSuggestions(false); clearServer("skills");
  };

  // ---- submit ----
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;            // a ref: two taps in the same instant still send ONE request
    setTouched({ full_name: true, username: true, headline: true, skills: true, photo: true });
    setFormError(null);
    // a skill typed but not yet added counts - but it must itself be valid
    if (squish(skillDraft) && !addFromDraft(skillDraft)) return;
    const finalSkills = squish(skillDraft) ? addValidatedSkills(skills, skillDraft).skills : skills;
    const n = validateFullName(fullName), h = validateHeadline(headline);
    if (!n.ok || !h.ok || !isValidUsername(uname) || finalSkills.length < REQUIRED_SKILL_COUNT || !photoDone) return; // button is disabled; this is the second line of defence
    inFlight.current = true; setSubmitting(true);
    try {
      const { error } = await updateProfile({ full_name: n.value, username: uname, headline: h.value, skills: finalSkills } as never);
      if (error) {
        const p = mapProfileSaveError(error as Error & { code?: string });
        if (p.field === "username") takenByServer.current.add(uname);
        if (p.field) setServerErrors((s) => ({ ...s, [p.field as ProfileField]: p.message })); else setFormError(p.message);
        if (p.field === "username") setUState("taken");
        toast({ variant: "destructive", title: "Couldn't save your profile", description: p.message });
        return;
      }
      // Re-read the saved profile from the database: the route guard moves the person on only when what is STORED is complete.
      await refreshAuth();
      toast({ title: "Profile complete", description: "Welcome to CONTRIVE8!" });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      inFlight.current = false; setSubmitting(false);
    }
  };

  const avatar = completion.items.find((i) => i.key === "photo")?.done ? profile?.avatar_url : null;
  const initial = (fullName || profile?.full_name || "?").trim().charAt(0).toUpperCase();

  return (
    <main className="min-h-screen bg-background px-4 py-8 sm:py-14">
      <div className="mx-auto w-full max-w-xl">
        <form onSubmit={submit} noValidate aria-busy={submitting} className="rounded-lg border bg-card p-5 shadow-sm sm:p-8">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Complete Your Profile</h1>
          <p className="mt-2 text-sm text-muted-foreground sm:text-base">
            Complete your basic profile to start connecting, sharing ideas, and building with the CONTRIVE8 community.
          </p>

          <div className="mt-6">
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="font-medium">Profile Completion</span>
              <span className="font-semibold tabular-nums" data-testid="completion-percent">{completion.percent}%</span>
            </div>
            <Progress value={completion.percent} aria-label="Profile completion" />
            <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Saved so far">
              {completion.items.map((i) => (
                <li key={i.key} data-done={i.done} className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs", i.done ? "border-success/40 text-success " : "text-muted-foreground")}>
                  {i.done ? <Check className="h-3 w-3" aria-hidden /> : <Circle className="h-2 w-2" aria-hidden />}
                  <span className="sr-only">{i.done ? "Done: " : "To do: "}</span>{i.label}
                </li>
              ))}
            </ul>
          </div>

          <p className="mt-6 text-xs text-muted-foreground"><span className="text-destructive">*</span> Required</p>

          <div className="mt-3 space-y-5">
            {/* photo */}
            <div>
              <p className="mb-1.5 text-sm font-medium" id="cp-photo-label">Profile Photo<Req /><span className="sr-only"> (required)</span></p>
              <div className="flex items-center gap-4">
                <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/40 text-2xl font-semibold ring-2 ring-border" aria-hidden>
                  {avatar ? <img src={avatar} alt="" className="h-full w-full object-cover" /> : initial}
                </div>
                <div className="min-w-0">
                  <Button type="button" variant="outline" onClick={() => { touch("photo"); setPhotoOpen(true); }} aria-labelledby="cp-photo-label" aria-describedby="cp-photo-msg" disabled={submitting}>
                    <Camera className="mr-2 h-4 w-4" />{photoDone ? "Change photo" : "Add photo"}
                  </Button>
                  <p id="cp-photo-msg" role={touched.photo && !photoDone ? "alert" : undefined} className={cn("mt-1.5 text-xs", touched.photo && !photoDone ? "text-destructive" : "text-muted-foreground")}>
                    {completion.checking ? "Checking your photo…" : photoDone ? "You can crop, zoom and reposition it." : "A real photo of you. JPG, PNG or WebP, you'll crop it next."}
                  </p>
                </div>
              </div>
            </div>

            <Field id="cp-full-name" label="Full Name" error={nameError} hint="The name people will know you by.">
              <Input id="cp-full-name" value={fullName} maxLength={NAME_MAX + 20} autoComplete="name" placeholder="Your full name" disabled={submitting}
                onChange={(e) => { setFullName(e.target.value); clearServer("full_name"); }} onBlur={() => touch("full_name")}
                aria-invalid={!!nameError} aria-describedby="cp-full-name-msg" aria-required />
            </Field>

            <Field id="cp-username" label="Username" error={usernameError} hint={<span className={uState === "free" ? "text-success " : undefined}>{usernameMsg[uState] || "3–30 characters: lowercase letters, numbers, . or _"}</span>}>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden>@</span>
                <Input id="cp-username" className="pl-7" value={username} maxLength={30} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" disabled={submitting}
                  onChange={(e) => { setUsername(e.target.value); clearServer("username"); }} onBlur={() => touch("username")}
                  aria-invalid={!!usernameError} aria-describedby="cp-username-msg" aria-required />
                {uState === "checking" && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-hidden />}
              </div>
            </Field>

            <Field id="cp-headline" label="Headline / Role" error={headlineError} hint="What you do or study, e.g. Computer Science Student | Aspiring Entrepreneur">
              <Input id="cp-headline" value={headline} maxLength={HEADLINE_MAX + 20} placeholder="Computer Science Student | Aspiring Entrepreneur" disabled={submitting}
                onChange={(e) => { setHeadline(e.target.value); clearServer("headline"); }} onBlur={() => touch("headline")}
                aria-invalid={!!headlineError} aria-describedby="cp-headline-msg" aria-required />
            </Field>

            <Field id="cp-skill" label="Skills" error={skillsErrorShown}
              hint={<span aria-live="polite" data-testid="skills-counter" className={skillsEnough ? "text-success " : undefined}>{skillProgressLabel(skills.length)}: add at least {REQUIRED_SKILL_COUNT}; separate several with commas</span>}>
              {skills.length > 0 && (
                <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Your skills">
                  {skills.map((s) => (
                    <li key={skillKey(s)}>
                      <Badge variant="secondary" className="gap-1 pr-1">
                        {s}
                        <button type="button" disabled={submitting} className="rounded-full p-0.5 hover:bg-foreground/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                          aria-label={`Remove ${s}`} onClick={() => { setSkills((cur) => cur.filter((x) => skillKey(x) !== skillKey(s))); setSkillError(null); touch("skills"); }}><X className="h-3 w-3" /></button>
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
              <div className="relative">
                <Input id="cp-skill" value={skillDraft} placeholder="e.g. React, Python, UI Design" maxLength={SKILL_MAX * 6} autoComplete="off" disabled={submitting}
                  role="combobox" aria-expanded={showSuggestions && suggestions.length > 0} aria-controls="cp-skill-list" aria-autocomplete="list"
                  onChange={(e) => {
                    const v = e.target.value; setSkillError(null); clearServer("skills"); setShowSuggestions(true);
                    if (/[,;]\s*$/.test(v)) { addFromDraft(v); return; }   // typing a comma adds what came before it
                    setSkillDraft(v);
                  }}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addFromDraft(skillDraft); } else if (e.key === "Escape") setShowSuggestions(false); }}
                  onFocus={() => setShowSuggestions(true)}
                  onBlur={() => { setTimeout(() => setShowSuggestions(false), 150); touch("skills"); if (squish(skillDraft)) addFromDraft(skillDraft); }}
                  aria-invalid={!!skillsErrorShown} aria-describedby="cp-skill-msg" aria-required />
                {showSuggestions && suggestions.length > 0 && (
                  <ul id="cp-skill-list" role="listbox" aria-label="Skill suggestions" className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-md border bg-popover p-1 shadow-md">
                    {suggestions.map((s) => (
                      <li key={s} role="option" aria-selected={false}>
                        <button type="button" className="w-full rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent" onMouseDown={(e) => e.preventDefault()} onClick={() => pickSuggestion(s)}>{s}</button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {skills.length < REQUIRED_SKILL_COUNT && !squish(skillDraft) && starters.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Popular skills">
                  {starters.map((s) => (
                    <button key={s} type="button" disabled={submitting} onClick={() => pickSuggestion(s)}
                      className="rounded-full border border-dashed px-2.5 py-0.5 text-xs text-muted-foreground hover:border-primary hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">+ {s}</button>
                  ))}
                </div>
              )}
            </Field>
          </div>

          {formError && <p role="alert" className="mt-5 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{formError}</p>}

          <Button type="submit" size="lg" className="mt-6 w-full" disabled={!formValid || submitting}>
            {submitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Saving…</> : <>Complete Profile <ArrowRight className="ml-2 h-4 w-4" /></>}
          </Button>
          <p className="mt-3 text-center text-xs text-muted-foreground" role="status">
            {formValid ? "Everything looks good." : `Still needed: ${problems.join(", ")}.`} Bio, education and links are optional and can be added later.
          </p>
        </form>

        <div className="mt-4 text-center">
          <Button type="button" variant="link" size="sm" className="text-muted-foreground" onClick={() => void signOut()}><LogOut className="mr-1 h-3.5 w-3.5" />Sign out</Button>
        </div>
      </div>
      <ImageUploadDialog kind="avatar" open={photoOpen} onOpenChange={setPhotoOpen} />
    </main>
  );
}
