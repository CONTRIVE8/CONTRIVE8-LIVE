import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { SessionsBoard } from "@/components/mentor/SessionsBoard";

/** The student's sessions: requests they sent, confirmed sessions, the one in progress, and history with the option to rate. */
export default function MyMentoringSessions() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Booking requests wait for the mentor's approval. Only approved sessions are confirmed.</p>
        <Button asChild variant="outline" size="sm"><Link to="/dashboard/mentors">Find a mentor</Link></Button>
      </div>
      <SessionsBoard as="mentee" />
    </div>
  );
}
