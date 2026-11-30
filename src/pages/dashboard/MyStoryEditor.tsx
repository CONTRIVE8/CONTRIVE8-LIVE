import { Link, useParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useMentors } from "@/hooks/useMentors";
import { useStory } from "@/hooks/useStories";
import { StoryEditor } from "@/components/stories/StoryEditor";

/** /dashboard/mentor/stories/new and /dashboard/mentor/stories/:id/edit */
export default function MyStoryEditor() {
  const { id } = useParams(); const { profile } = useAuth(); const { myMentorProfile } = useMentors();
  const q = useStory(id);
  if (!myMentorProfile || (id && q.isLoading)) return <div className="py-20 text-center text-sm text-muted-foreground" role="status"><Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />Opening the editor…</div>;
  if (id && (q.isError || !q.data?.is_mine)) return (
    <div className="mx-auto max-w-md space-y-3 py-20 text-center"><h1 className="text-xl font-semibold">We can't open that story</h1><p className="text-sm text-muted-foreground">It may have been deleted, or it belongs to someone else.</p><Button asChild><Link to="/dashboard/mentor/stories">Back to my stories</Link></Button></div>
  );
  if (!myMentorProfile.is_verified) return (
    <div className="mx-auto max-w-md space-y-3 py-20 text-center"><h1 className="text-xl font-semibold">Your mentor approval is pending</h1><p className="text-sm text-muted-foreground">You can publish stories once the CONTRIVE8 team has approved your mentor profile.</p><Button asChild><Link to="/dashboard/mentors">Go to Find Mentor</Link></Button></div>
  );
  return <StoryEditor key={id ?? "new"} mentorId={myMentorProfile.id} story={q.data} author={{ name: profile?.full_name || "You", avatar_url: profile?.avatar_url ?? null, headline: profile?.headline ?? null }} />;
}
