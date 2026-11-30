import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, CalendarDays, Loader2, PlusCircle, Settings2, ShieldCheck, Trophy, Users, AlertTriangle, ImageOff, Eye } from "lucide-react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import OrganizerProfileForm from "@/components/organizer/OrganizerProfileForm";
import { SubmissionStatusBadge } from "@/components/organizer/StatusBadge";
import { bannerUrl, useMyHostedEvents, useOrganizerProfile, useSubmissionActions, type DashboardEvent } from "@/hooks/useOrganizer";
import { STATUS_META, canDelete, inReview, sectionLabel } from "@/lib/organizerRules";

function EventCard({ e, onDelete }: { e: DashboardEvent; onDelete: (e: DashboardEvent) => void }) {
  const img = bannerUrl(e.banner_path);
  const live = e.live && e.hackathon_id;
  return (
    <Card className="overflow-hidden" data-testid="hosted-event-card">
      <div className="flex flex-col sm:flex-row">
        <div className="sm:w-44 h-28 sm:h-auto shrink-0 bg-muted flex items-center justify-center">{img ? <img src={img} alt="" className="h-full w-full object-cover" loading="lazy" /> : <ImageOff className="h-6 w-6 text-muted-foreground" aria-hidden />}</div>
        <CardContent className="p-4 flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold truncate">{e.title || "Untitled hackathon"}</h3><SubmissionStatusBadge status={e.status} />{e.role === "manager" && <Badge variant="outline">Co-organizer</Badge>}</div>
          <p className="text-xs text-muted-foreground">{STATUS_META[e.status].hint}</p>
          {e.review_note && (e.status === "rejected" || e.status === "changes_requested" || e.status === "unpublished") && (
            <p className="text-sm rounded-md bg-warning/10 px-3 py-2"><span className="font-medium">Admin note:</span> {e.review_note}{(e.review_sections?.length ?? 0) > 0 && <span className="block text-xs mt-1" data-testid="card-sections">Please look at: {e.review_sections!.map(sectionLabel).join(", ")}</span>}</p>)}
          {e.status === "approved" && e.hackathon_id && <p className="text-xs text-muted-foreground">Live on HackRadar. Editing it creates a new version that is reviewed first; the live page stays as approved.</p>}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {e.start_date && <span className="inline-flex items-center gap-1"><CalendarDays className="h-3 w-3" aria-hidden />{format(new Date(e.start_date), "MMM d, yyyy")}</span>}
            {live && <><span className="inline-flex items-center gap-1"><Users className="h-3 w-3" aria-hidden />{e.applications} registered{e.pending ? ` (${e.pending} to review)` : ""}</span><span className="inline-flex items-center gap-1"><Eye className="h-3 w-3" aria-hidden />{e.views} views</span></>}
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            {e.hackathon_id && e.status !== "draft" ? <Button asChild size="sm"><Link to={`/dashboard/organizer/${e.id}`}>Manage</Link></Button> : null}
            {e.role === "owner" && !inReview(e.status) && <Button asChild size="sm" variant={e.hackathon_id ? "outline" : "default"}><Link to={`/dashboard/organizer/${e.id}/edit`}>{e.status === "draft" ? "Continue editing" : e.status === "changes_requested" || e.status === "rejected" ? "Edit and resubmit" : "Edit"}</Link></Button>}
            {inReview(e.status) && <Button asChild size="sm" variant="outline"><Link to={`/dashboard/organizer/${e.id}/edit`}>{e.status === "pending_review" ? "View / withdraw" : "View"}</Link></Button>}
            {live && <Button asChild size="sm" variant="ghost"><Link to={`/dashboard/hackathon/${e.hackathon_id}`}>Public page</Link></Button>}
            {e.role === "owner" && canDelete(e.status, !!e.hackathon_id, e.version ?? 0) && <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => onDelete(e)}>Delete</Button>}
          </div>
        </CardContent>
      </div>
    </Card>
  );
}

/** /dashboard/organizer: become an organizer (profile), then see and start your hackathons. */
export default function OrganizerHome() {
  const navigate = useNavigate();
  const { profile, isLoading: pLoading, isError: pError, deleteProfile } = useOrganizerProfile();
  const { events, isLoading, isError, error, refetch } = useMyHostedEvents();
  const { remove } = useSubmissionActions();
  const [confirmProfile, setConfirmProfile] = useState(false); const [editing, setEditing] = useState(false); const [del, setDel] = useState<DashboardEvent | null>(null);

  if (pLoading) return <div className="flex justify-center py-20" aria-busy="true"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>;
  if (pError) return <div className="text-center py-20 space-y-3"><AlertTriangle className="h-10 w-10 mx-auto text-muted-foreground" /><p>We could not load your organizer profile.</p><Button onClick={() => void refetch()}>Retry</Button></div>;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <Button variant="ghost" size="sm" asChild className="gap-2"><Link to="/dashboard/hackathons"><ArrowLeft className="h-4 w-4" />Back to HackRadar</Link></Button>

      {!profile ? (
        <Card className="border-primary/30" data-testid="organizer-onboarding">
          <CardHeader><CardTitle className="flex items-center gap-2 text-2xl"><Trophy className="h-6 w-6 text-primary" aria-hidden />Host a hackathon on HackRadar</CardTitle>
            <p className="text-muted-foreground">Create a free organizer profile, submit your event for review, and once it is approved it goes live on HackRadar. Participants register here, you review applications, announce updates and publish results.</p></CardHeader>
          <CardContent><OrganizerProfileForm initial={null} submitLabel="Create organizer profile" /></CardContent>
        </Card>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div><h1 className="text-2xl sm:text-3xl font-bold flex flex-wrap items-center gap-2">My Hosted Hackathons{profile.is_verified && <Badge className="bg-success/10 text-success border-0 gap-1 text-xs"><ShieldCheck className="h-3 w-3" />Verified organizer</Badge>}</h1>
              <p className="text-sm text-muted-foreground">{profile.org_name}</p></div>
            <div className="flex gap-2"><Button variant="outline" onClick={() => setEditing(!editing)} className="gap-2"><Settings2 className="h-4 w-4" />Organizer profile</Button>
              <Button onClick={() => navigate("/dashboard/organizer/new")} className="gap-2" data-testid="new-hackathon"><PlusCircle className="h-4 w-4" />New hackathon</Button></div>
          </div>
          {editing && <Card><CardContent className="p-5 space-y-6"><OrganizerProfileForm initial={profile} onSaved={() => setEditing(false)} />
            <div className="border-t border-border pt-4 space-y-2" data-testid="delete-profile-section"><h3 className="font-medium text-destructive">Delete organizer profile</h3>
              <p className="text-xs text-muted-foreground">Stop being an organizer. Your hackathon drafts, past events and their history are kept; events waiting for review go back to drafts. You can create a new organizer profile any time.</p>
              {events.some((e) => e.live) && <p className="text-xs text-warning" data-testid="profile-live-warning">You have a hackathon that is live on HackRadar. Ask an admin to take it down, or wait until it finishes, before deleting your profile.</p>}
              <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" disabled={events.some((e) => e.live)} onClick={() => setConfirmProfile(true)} data-testid="delete-profile">Delete my organizer profile</Button></div>
          </CardContent></Card>}

          {isLoading ? <div className="space-y-3" aria-busy="true">{[0, 1].map((i) => <div key={i} className="h-32 rounded-md bg-muted animate-pulse" />)}</div>
            : isError ? <div className="text-center py-10 space-y-3"><AlertTriangle className="h-8 w-8 mx-auto text-muted-foreground" /><p className="text-sm">{(error as Error)?.message || "Couldn't load your hackathons."}</p><Button variant="outline" onClick={() => void refetch()}>Retry</Button></div>
            : events.length === 0 ? (
              <Card className="border-dashed"><CardContent className="p-10 text-center space-y-3"><Trophy className="h-10 w-10 mx-auto text-muted-foreground" aria-hidden /><h2 className="font-semibold text-lg">No hackathons yet</h2><p className="text-sm text-muted-foreground">Start with a draft. You can save it and come back, preview it, and submit it when it is ready.</p><Button onClick={() => navigate("/dashboard/organizer/new")}>Create your first hackathon</Button></CardContent></Card>
            ) : <div className="space-y-3">{events.map((e) => <EventCard key={e.id} e={e} onDelete={setDel} />)}</div>}
        </>
      )}

      <AlertDialog open={confirmProfile} onOpenChange={setConfirmProfile}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete your organizer profile?</AlertDialogTitle><AlertDialogDescription>Your organizer details and supporting document are removed. Drafts and past events are kept.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Keep it</AlertDialogCancel><AlertDialogAction onClick={() => { deleteProfile.mutate(); setConfirmProfile(false); setEditing(false); }}>Delete profile</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!del} onOpenChange={(o) => !o && setDel(null)}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete “{del?.title || "this draft"}”?</AlertDialogTitle><AlertDialogDescription>This removes it permanently. Events that have been published cannot be deleted.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => { if (del) remove.mutate(del.id); setDel(null); }}>Delete</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
