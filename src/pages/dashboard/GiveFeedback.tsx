import { Link, Navigate, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { FeedbackForm } from "@/components/feedback/FeedbackForm";
import { MyFeedbackPanel } from "@/components/feedback/MyFeedbackPanel";
import { useAuth } from "@/contexts/AuthContext";
import { giveFeedbackPath, myFeedbackPath, type FeedbackAudience } from "@/lib/platformFeedback";

/**
 * The two feedback pages. Mentors have their own pair (/dashboard/mentor/...) and are sent there if they open the student address, and
 * the other way round. Admins read feedback in the admin area, so they are pointed there. The database enforces all of this too.
 */
function Gate({ audience, children }: { audience: FeedbackAudience; children: React.ReactNode }) {
  const { role } = useAuth();
  const { pathname } = useLocation();
  if (role === "admin") {
    return (
      <div className="mx-auto max-w-md space-y-3 py-20 text-center">
        <h1 className="text-xl font-semibold">Admins review feedback</h1>
        <p className="text-sm text-muted-foreground">Open the Feedback Center to read and reply to what students and mentors send.</p>
        <Button asChild><Link to="/admin/feedback">Open Feedback Center</Link></Button>
      </div>
    );
  }
  const mine: FeedbackAudience = role === "mentor" ? "mentor" : "student";
  if (mine !== audience) return <Navigate to={pathname.includes("my-feedback") ? myFeedbackPath(mine) : giveFeedbackPath(mine)} replace />;
  return <>{children}</>;
}

export function GiveFeedbackPage({ audience }: { audience: FeedbackAudience }) {
  return <Gate audience={audience}><div className="px-1 py-2"><FeedbackForm audience={audience} /></div></Gate>;
}
export function MyFeedbackPage({ audience }: { audience: FeedbackAudience }) {
  return <Gate audience={audience}><MyFeedbackPanel audience={audience} /></Gate>;
}
