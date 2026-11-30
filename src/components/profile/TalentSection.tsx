import { BrainCircuit } from "lucide-react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useProfileTalent } from "@/hooks/useProfileTalent";
import type { ProfileData } from "@/hooks/useProfilePage";
import { ResumeButton } from "@/components/talent/ResumeButton";
import { cleanSkills } from "@/lib/skills";

const AVAILABILITY: Record<string, string> = { available: "Available", open: "Open to opportunities", not_available: "Not available" };
const SHOWN_SKILLS = 8;

/**
 * The person's Talent profile, summarised. It reuses the existing Talents feature (no second system) and shows
 * only public-safe fields: salary expectations and resume links are never read here.
 */
export function TalentSection({ profile, isOwner }: { profile: ProfileData; isOwner: boolean }) {
  const { data: talent, isLoading } = useProfileTalent(profile.id);

  if (isLoading) return <section aria-label="Talent profile"><Skeleton className="h-4 w-28" /><Skeleton className="mt-3 h-16 w-full" /></section>;

  if (!talent) {
    if (!isOwner) return null;
    return (
      <section aria-label="Talent profile">
        <h2 className="mb-2 text-sm font-semibold">Talent profile</h2>
        <div className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
          <p>Create a Talent profile so teammates can find you when they need your skills.</p>
          <Button asChild size="sm" className="mt-3"><Link to="/dashboard/talents"><BrainCircuit className="mr-1 h-3.5 w-3.5" />Create Talent profile</Link></Button>
        </div>
      </section>
    );
  }

  const skills = cleanSkills(talent.skills);
  const meta = [AVAILABILITY[talent.availability ?? ""] ?? null, talent.experience_years ? `${talent.experience_years} ${talent.experience_years === 1 ? "year" : "years"} of experience` : null].filter(Boolean);

  return (
    <section aria-label="Talent profile">
      <h2 className="mb-2 text-sm font-semibold">Talent profile</h2>
      <div className="rounded-md border border-border/60 bg-background/40 p-4">
        <p className="break-words text-sm font-medium">{talent.title}</p>
        {meta.length > 0 && <p className="mt-0.5 text-xs text-muted-foreground">{meta.join(" · ")}</p>}
        {talent.bio && <p className="mt-2 line-clamp-3 break-words text-sm text-foreground/90">{talent.bio}</p>}
        {skills.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Talent skills">
            {skills.slice(0, SHOWN_SKILLS).map((s) => <li key={s}><Badge variant="outline">{s}</Badge></li>)}
            {skills.length > SHOWN_SKILLS && <li><Badge variant="outline">+{skills.length - SHOWN_SKILLS} more</Badge></li>}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button asChild size="sm" variant="outline">
            <Link to={`/dashboard/talent/${talent.id}`}>{isOwner ? "Open my Talent profile" : "View Talent profile"}</Link>
          </Button>
          {talent.resume_uploaded_at && <ResumeButton ownerId={profile.id} fileName={talent.resume_name} />}
        </div>
      </div>
    </section>
  );
}
