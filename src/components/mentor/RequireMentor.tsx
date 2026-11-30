import { Link, Navigate, Outlet } from "react-router-dom";
import { GraduationCap, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useMentors } from "@/hooks/useMentors";

/**
 * Keeps the mentor tools away from everyone else. This is a courtesy: every mentor action is checked again in the database
 * (functions and row-level security), so opening one of these addresses by hand still gets a pending or rejected applicant nothing.
 */
export function RequireMentor() {
  const { role, isProfileReady } = useAuth();
  const { myApplication, applicationLoading } = useMentors();
  // wait until the account's role and the application are known: guessing "not a mentor" while they load would bounce a real mentor away
  if (!isProfileReady || applicationLoading) return <div className="py-20 text-center text-sm text-muted-foreground" role="status"><Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />Checking your access…</div>;
  if (role === "mentor" || role === "admin") return <Outlet />;
  // someone whose application is waiting (or was declined) is taken to the page that explains where it stands
  if (myApplication && myApplication.status !== "approved") return <Navigate to="/dashboard/mentors/apply" replace />;
  return (
    <div className="mx-auto max-w-md space-y-3 py-20 text-center">
      <GraduationCap className="mx-auto h-10 w-10 text-muted-foreground" />
      <h1 className="text-xl font-semibold">This area is for approved mentors</h1>
      <p className="text-sm text-muted-foreground">Mentors are approved by the CONTRIVE8 team.</p>
      <Button asChild><Link to="/dashboard/mentors">Go to Find Mentor</Link></Button>
    </div>
  );
}
