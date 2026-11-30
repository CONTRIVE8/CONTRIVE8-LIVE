import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { CheckCircle2, Clock, Loader2, Users, XCircle, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { useAuth } from "@/contexts/AuthContext";
import { useHackathonTeams } from "@/hooks/useHackTeams";
import { findTeammatesHref } from "@/lib/teammateRules";
import { useHostedDetails, useMyApplication, useParticipantCount } from "@/hooks/useOrganizer";
import { REG_STATE_TEXT, answerProblem, registrationState, type Question } from "@/lib/organizerRules";
import { AppStatusBadge } from "./StatusBadge";
import { format } from "date-fns";

interface H { id: string; end_date: string; status: string; registration_deadline: string | null; max_participants?: number | null; is_student_only?: boolean | null; team_size_min?: number | null; team_size_max?: number | null; allows_solo?: boolean | null }

const STATUS_COPY: Record<string, string> = {
  submitted: "The organizers have your registration and will review it.", shortlisted: "Good news: the organizers shortlisted you.", waitlisted: "You are on the waitlist. We will tell you if a place opens up.",
  accepted: "You are in! Check the announcements for what happens next.", rejected: "The organizers did not select this registration.",
};

/** Register on CONTRIVE8 for an event hosted through the Organizer Portal, alone or with your team. */
export default function RegistrationPanel({ hackathon, isOrganizer }: { hackathon: H; isOrganizer: boolean }) {
  const { user, role } = useAuth(); const location = useLocation();
  const details = useHostedDetails(hackathon.id);
  const mine = useMyApplication(hackathon.id);
  const count = useParticipantCount(hackathon.id);
  const teamsQ = useHackathonTeams(hackathon.id);
  const [mode, setMode] = useState<"solo" | "team">("solo");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [contact, setContact] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  if (details.isLoading || mine.isLoading) return <Card><CardContent className="p-6 flex items-center gap-2 text-sm text-muted-foreground" aria-busy="true"><Loader2 className="h-4 w-4 animate-spin" />Loading registration…</CardContent></Card>;
  const d = details.data;
  if (!d || d.registration_mode !== "platform") return null;

  const questions = (d.custom_questions ?? []) as Question[];
  const app = mine.application;
  const ownedTeam = teamsQ.data.data?.teams.find((t) => user && t.owner_id === user.id && t.members.some((m) => m.user_id === user.id)) ?? null;
  const tmin = hackathon.team_size_min ?? 1; const tmax = hackathon.team_size_max ?? 4; const solo = hackathon.allows_solo !== false && tmin <= 1;
  const state = registrationState({
    ended: hackathon.status === "completed" || new Date(hackathon.end_date) <= new Date(), registrationOpen: d.registration_open, deadline: hackathon.registration_deadline,
    capacity: hackathon.max_participants ?? null, participants: count.data ?? 0, studentOnly: !!hackathon.is_student_only, isStudent: role === "student", teamMin: tmin, allowsSolo: solo, hasApplication: !!app, isOrganizer,
  });
  const effectiveMode = !solo ? "team" : mode;
  const teamSize = ownedTeam?.members.length ?? 0;
  const memberOnly = !ownedTeam && !!user && !!teamsQ.data.data?.teams.some((t) => t.members.some((m) => m.user_id === user.id));
  const teamOk = !!ownedTeam && teamSize >= tmin && teamSize <= tmax;

  const submit = () => {
    const bad = answerProblem(questions, answers);
    if (bad) { setFormError(bad); return; }
    if (effectiveMode === "team" && !teamOk) { setFormError(ownedTeam ? `Your team has ${teamSize} member(s); this hackathon needs ${tmin} to ${tmax}.` : "Create your team first (below), then come back to register it."); return; }
    setFormError(null);
    mine.register.mutate({ teamId: effectiveMode === "team" ? ownedTeam!.id : null, answers, contact });
  };

  return (
    <Card id="register" className="scroll-mt-20 border-primary/30" data-testid="registration-panel">
      <CardHeader><CardTitle className="flex items-center gap-2"><Users className="h-5 w-5 text-primary" aria-hidden />Register for this hackathon</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {app && (
          <div className="rounded-md border border-border bg-muted/40 p-4 space-y-2" role="status" data-testid="my-registration">
            <div className="flex flex-wrap items-center gap-2"><CheckCircle2 className="h-4 w-4 text-success" aria-hidden /><span className="font-medium">You are registered{app.team_name ? ` with team ${app.team_name}` : " as an individual"}</span><AppStatusBadge status={app.status} /></div>
            <p className="text-sm text-muted-foreground">{STATUS_COPY[app.status] ?? ""}</p>
            {app.reviewer_note && <p className="text-sm"><span className="font-medium">Note from the organizers:</span> {app.reviewer_note}</p>}
            <p className="text-xs text-muted-foreground">Registered {format(new Date(app.created_at), "MMM d, yyyy")}</p>
            {state !== "ended" && (
              <AlertDialog>
                <AlertDialogTrigger asChild><Button variant="outline" size="sm" disabled={mine.withdraw.isPending}>Withdraw registration</Button></AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader><AlertDialogTitle>Withdraw your registration?</AlertDialogTitle><AlertDialogDescription>Your place is freed for someone else. You can register again later if registration is still open.</AlertDialogDescription></AlertDialogHeader>
                  <AlertDialogFooter><AlertDialogCancel>Keep it</AlertDialogCancel><AlertDialogAction onClick={() => mine.withdraw.mutate(app.id)}>Withdraw</AlertDialogAction></AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        )}

        {!app && state !== "open" && (
          <div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 p-4 text-sm" role="status">
            {state === "organizer" ? <Users className="h-4 w-4 mt-0.5 shrink-0" aria-hidden /> : <XCircle className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" aria-hidden />}
            <span>{REG_STATE_TEXT[state]}{state === "organizer" ? ". Manage it from your Organizer Dashboard." : ""}</span>
          </div>
        )}

        {!app && state === "open" && !user && (
          <div className="space-y-3"><p className="text-sm text-muted-foreground">Sign in to register for this hackathon.</p><Button asChild><Link to="/auth" state={{ from: location }}>Sign in to register</Link></Button></div>
        )}

        {!app && state === "open" && user && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
              {hackathon.registration_deadline && <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden />Closes {format(new Date(hackathon.registration_deadline), "MMM d, yyyy h:mm a")}</span>}
              {hackathon.max_participants ? <span>{Math.max(hackathon.max_participants - (count.data ?? 0), 0)} of {hackathon.max_participants} places left</span> : null}
              <span>Teams of {tmin}–{tmax}</span>
            </div>
            {solo && tmax > 1 && (
              <RadioGroup value={mode} onValueChange={(v) => setMode(v as "solo" | "team")} className="grid sm:grid-cols-2 gap-2" aria-label="How do you want to register">
                {([["solo", "Individually"], ["team", "With my team"]] as const).map(([v, l]) => (
                  <Label key={v} htmlFor={`reg-${v}`} className={`flex items-center gap-2 rounded-lg border p-3 cursor-pointer ${mode === v ? "border-primary bg-primary/5" : "border-border"}`}><RadioGroupItem id={`reg-${v}`} value={v} />{l}</Label>
                ))}
              </RadioGroup>
            )}
            {effectiveMode === "team" && (
              <div className="rounded-lg border border-border p-3 text-sm space-y-1" data-testid="team-check">
                {ownedTeam ? (
                  <>
                    <p><span className="font-medium">{ownedTeam.name}</span> · {teamSize} member{teamSize === 1 ? "" : "s"}</p>
                    {!teamOk && <p className="flex items-start gap-1 text-warning"><AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />This hackathon needs {tmin} to {tmax} members. Invite or accept teammates below.</p>}
                    <p className="text-xs text-muted-foreground">Every member will be notified. Only the team owner can register the team.</p>
                    {!teamOk && teamSize < tmin && <Button asChild variant="outline" size="sm" className="mt-1"><Link to={findTeammatesHref(hackathon.id)}>Find Teammates for This Hackathon</Link></Button>}
                  </>
                ) : memberOnly ? <p className="text-muted-foreground" data-testid="not-owner">You are on a team for this hackathon, but only its owner can register it. Ask the owner to register, or leave the team to register another way.</p>
                : (
                  <>
                    <p className="text-muted-foreground">You do not own a team for this hackathon yet. Create one in the Teams section below (you can invite people), or find people to team up with, then register it here.</p>
                    <Button asChild variant="outline" size="sm" className="mt-1"><Link to={findTeammatesHref(hackathon.id)}>Find Teammates for This Hackathon</Link></Button>
                  </>
                )}
              </div>
            )}
            {questions.map((q) => (
              <div key={q.id} className="space-y-1.5">
                <Label htmlFor={`q-${q.id}`}>{q.label}{q.required && <span className="text-destructive" aria-hidden> *</span>}</Label>
                {q.type === "long_text" ? <Textarea id={`q-${q.id}`} rows={3} maxLength={2000} value={answers[q.id] ?? ""} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} aria-required={q.required} />
                  : q.type === "choice" ? (
                    <select id={`q-${q.id}`} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={answers[q.id] ?? ""} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} aria-required={q.required}>
                      <option value="">Select…</option>{(q.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : <Input id={`q-${q.id}`} type={q.type === "url" ? "url" : "text"} maxLength={300} placeholder={q.type === "url" ? "https://…" : ""} value={answers[q.id] ?? ""} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} aria-required={q.required} />}
              </div>
            ))}
            <div className="space-y-1.5">
              <Label htmlFor="reg-contact">Phone or other contact for the organizers <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Input id="reg-contact" maxLength={120} value={contact} onChange={(e) => setContact(e.target.value)} />
              <p className="text-xs text-muted-foreground">Only this event's organizers can see it.</p>
            </div>
            {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
            <Button type="submit" size="lg" disabled={mine.register.isPending} className="w-full sm:w-auto">{mine.register.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}{effectiveMode === "team" ? "Register my team" : "Register now"}</Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
