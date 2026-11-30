import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { SessionsBoard } from "@/components/mentor/SessionsBoard";

export default function MentorSessions() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Sessions</h1>
          <p className="text-muted-foreground">Pending requests, upcoming sessions and your history. Open Availability &amp; Calendar to set your hours.</p>
        </div>
        <Button asChild variant="outline" size="sm"><Link to="/dashboard/mentor/availability">Availability &amp; Calendar</Link></Button>
      </div>
      <SessionsBoard as="mentor" />
    </div>
  );
}
