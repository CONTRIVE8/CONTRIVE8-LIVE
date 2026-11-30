import { useEffect } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Clock, Loader2, PauseCircle, XCircle } from "lucide-react";
import { format } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useMentors } from "@/hooks/useMentors";
import { ApplicationDetails } from "@/components/mentor/ApplicationDetails";
import { MentorApplicationForm } from "@/components/mentor/MentorApplicationForm";

/**
 * One page for every state of a mentor application: apply, waiting for review, declined (with the reason), suspended and approved.
 * Nothing here grants mentor access - that only happens when an admin approves, in the database.
 */
export default function ApplyMentorPage() {
  const { role, refreshAuth, profile, isProfileReady } = useAuth();
  const { myApplication, applicationLoading, applicationFailed } = useMentors();
  const status = myApplication?.status;
  const approved = role === "mentor" || role === "admin" || status === "approved";

  // an approval changes the role on the server; pick it up without making the person sign in again
  useEffect(() => { if (status === "approved" && role !== "mentor" && role !== "admin") void refreshAuth(); }, [status, role]); // eslint-disable-line react-hooks/exhaustive-deps

  // never guess while the account or the application is still loading: a wrong guess would show a blank form to someone who already applied
  if (!isProfileReady || applicationLoading) {
    return <div className="py-20 text-center text-sm text-muted-foreground" role="status"><Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />Loading your application…</div>;
  }
  if (applicationFailed) {
    return (
      <Card className="mx-auto max-w-xl"><CardContent className="space-y-3 p-8 text-center">
        <p className="font-medium">We could not load your application.</p>
        <p className="text-sm text-muted-foreground">Check your connection and try again. Nothing was lost.</p>
        <Button onClick={() => window.location.reload()}>Try again</Button>
      </CardContent></Card>
    );
  }

  // a suspended mentor has role "student" again, so this must come before the "approved" check on application status
  if (status === "suspended" && myApplication && role !== "admin") {
    return (
      <Card className="mx-auto max-w-2xl border-warning/30"><CardContent className="space-y-4 p-8 text-center">
        <PauseCircle className="mx-auto h-12 w-12 text-warning" />
        <Badge className="border-0 bg-warning/10 text-warning">Suspended</Badge>
        <h2 className="text-2xl font-bold">Your mentor access is suspended</h2>
        {myApplication.admin_feedback && <p className="text-muted-foreground">Reason: {myApplication.admin_feedback}</p>}
        <p className="text-sm text-muted-foreground">You are not shown in Find Mentor and cannot receive bookings for now. Please contact the CONTRIVE8 team if you have questions.</p>
        <Button asChild variant="outline"><Link to="/dashboard">Go to dashboard</Link></Button>
      </CardContent></Card>
    );
  }

  if (approved) {
    return (
      <Card className="mx-auto max-w-2xl"><CardContent className="space-y-4 p-8 text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-success" />
        <Badge className="border-0 bg-success/10 text-success">Approved</Badge>
        <h2 className="text-2xl font-bold">You are an approved mentor</h2>
        <p className="text-muted-foreground">Set your open times on your Profile so students can book you, then check Mentees Requests.</p>
        <div className="flex flex-wrap justify-center gap-3"><Button asChild><Link to="/dashboard/mentor">Open mentor dashboard</Link></Button><Button asChild variant="outline"><Link to="/dashboard/mentor/profile">Update profile</Link></Button></div>
      </CardContent></Card>
    );
  }

  if (status === "pending" && myApplication) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <Card><CardContent className="space-y-4 p-8 text-center">
          <Clock className="mx-auto h-12 w-12 text-warning" />
          <Badge className="border-0 bg-warning/10 text-warning">Pending review</Badge>
          <h2 className="text-2xl font-bold">Your application is being reviewed</h2>
          <p className="text-muted-foreground">Thank you{profile?.full_name ? `, ${profile.full_name.split(" ")[0]}` : ""}. The CONTRIVE8 team reviews every mentor before they appear to students. You will get a notification as soon as there is a decision. Until then you can keep using CONTRIVE8 as a student; the mentor tools open once you are approved.</p>
          <p className="text-xs text-muted-foreground">Submitted {format(new Date(myApplication.created_at), "d MMM yyyy, HH:mm")}</p>
          <ol className="mx-auto max-w-md space-y-1 text-left text-sm text-muted-foreground">
            <li>1. The team reads your application and documents.</li>
            <li>2. You are notified of the decision, with a reason if it is not approved.</li>
            <li>3. If approved, you appear in Find Mentor and can set your availability.</li>
          </ol>
          <div className="flex flex-wrap justify-center gap-3"><Button asChild variant="outline"><Link to="/dashboard/mentors">Browse mentors</Link></Button><Button asChild variant="outline"><Link to="/dashboard">Go to dashboard</Link></Button></div>
        </CardContent></Card>
        <div className="space-y-2"><h3 className="text-lg font-semibold">What you submitted</h3><ApplicationDetails a={{ ...myApplication, years_experience: myApplication.years_experience }} /></div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {status === "rejected" && myApplication && (
        <Card className="mx-auto max-w-3xl border-destructive/30 bg-destructive/5"><CardContent className="flex gap-3 p-4 text-sm">
          <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div className="space-y-1">
            <p className="font-medium">Your last application wasn't approved{myApplication.reviewed_at ? ` (${format(new Date(myApplication.reviewed_at), "d MMM yyyy")})` : ""}.</p>
            {myApplication.admin_feedback && <p className="text-muted-foreground">Reason: {myApplication.admin_feedback}</p>}
            <p className="text-muted-foreground">Update your answers below and apply again. We kept your previous answers for you.</p>
          </div>
        </CardContent></Card>
      )}
      <MentorApplicationForm previous={status === "rejected" ? (myApplication as unknown as Record<string, unknown>) : null} />
    </div>
  );
}
