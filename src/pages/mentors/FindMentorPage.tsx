import { Link } from "react-router-dom";
import { Clock, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useMentors } from "@/hooks/useMentors";
import { MentorDirectory } from "@/components/mentor/MentorDirectory";

/** The one place students, innovators and mentors find approved mentors. */
export default function FindMentorPage() {
  const { role } = useAuth();
  const { myApplication } = useMentors();
  const isMentor = role === "mentor" || role === "admin";
  const status = isMentor ? null : myApplication?.status;
  return (
    <div className="space-y-6">
      {/* People who already applied see where it stands. Starting a new application is done from /dashboard/mentors/apply (onboarding), not from this page. */}
      {(status === "pending" || status === "rejected") && (
        <Card className="border-dashed"><CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          {status === "pending" ? (
            <p className="flex items-center gap-2 text-sm"><Clock className="h-4 w-4 text-warning" />Your mentor application is waiting for review.</p>
          ) : (
            <p className="flex items-center gap-2 text-sm"><XCircle className="h-4 w-4 text-destructive" />Your mentor application wasn't approved.</p>
          )}
          <Button asChild size="sm" variant="outline"><Link to="/dashboard/mentors/apply">View status</Link></Button>
        </CardContent></Card>
      )}
      <MentorDirectory />
    </div>
  );
}
