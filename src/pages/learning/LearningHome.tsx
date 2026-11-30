import { Link } from "react-router-dom";
import { Flame, TrendingUp, Clock, Users, History, BookOpen, Trophy, Layers, BrainCircuit } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { PersonLink } from "@/components/profile/PersonLink";
import { Rail } from "@/components/learning/Rail";
import { EmptyState, ErrorState, GridSkeleton } from "@/components/learning/states";
import { useLearningHome } from "@/hooks/useLearning";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { useIsLearningCreator } from "@/hooks/useLearning";

const initials = (n?: string | null) => (n ? n.split(" ").map((x) => x[0]).join("").toUpperCase().slice(0, 2) : "U");

export default function LearningHome() {
  const { user } = useAuth();
  const home = useLearningHome();
  const creator = useIsLearningCreator();
  if (home.isLoading) return <GridSkeleton n={8} />;
  if (home.isError || !home.data) return <ErrorState retry={() => void home.refetch()} />;
  const h = home.data;
  const nothing = !h.new_content.length && !h.featured.length;

  if (nothing) {
    return (
      <EmptyState title="No learning content yet" hint="Mentors haven't published anything yet. Check back soon."
        action={creator ? <Button asChild><Link to="/dashboard/learning/studio/new">Create the first one</Link></Button> : undefined} />
    );
  }
  return (
    <div className="space-y-10">
      <Rail title="Continue learning" subtitle="Pick up where you left off" items={h.continue} icon={<Clock className="h-5 w-5 text-primary" />} seeAll="/dashboard/learning/my" />
      <Rail title="Featured" items={h.featured} icon={<BrainCircuit className="h-5 w-5 text-primary" />} />
      {user && <Rail title="Recommended for you" subtitle="Based on your skills, your learning and your ideas" items={h.recommended} icon={<Flame className="h-5 w-5 text-primary" />} />}
      {h.categories.some((c) => c.count > 0) && (
        <section aria-label="Browse by topic" className="space-y-3">
          <h2 className="text-lg font-semibold">Browse by topic</h2>
          <div className="flex flex-wrap gap-2">
            {h.categories.filter((c) => c.count > 0).map((c) => (
              <Link key={c.id} to={`/dashboard/learning/courses?category=${c.id}`} className="rounded-full border px-3 py-1.5 text-sm hover:border-primary hover:text-primary">{c.name} <span className="text-muted-foreground">{c.count}</span></Link>
            ))}
          </div>
        </section>
      )}
      <Rail title="Popular courses" items={h.popular_courses} icon={<TrendingUp className="h-5 w-5 text-primary" />} seeAll="/dashboard/learning/courses?sort=popular" />
      <Rail title="Trending videos" items={h.trending_videos} icon={<Flame className="h-5 w-5 text-primary" />} seeAll="/dashboard/learning/videos?sort=trending" />
      <Rail title="New from mentors" items={h.new_content} icon={<BrainCircuit className="h-5 w-5 text-primary" />} seeAll="/dashboard/learning/resources" />
      <Rail title="Learning paths" subtitle="Guided routes from beginner to confident" items={h.paths} icon={<Layers className="h-5 w-5 text-primary" />} seeAll="/dashboard/learning/paths" />
      <Rail title="Resources" items={h.resources} icon={<BookOpen className="h-5 w-5 text-primary" />} seeAll="/dashboard/learning/resources" />
      <Rail title="Practice & tests" items={h.tests} icon={<Trophy className="h-5 w-5 text-primary" />} seeAll="/dashboard/learning/tests" />
      {h.mentors.length > 0 && (
        <section aria-label="Featured mentors" className="space-y-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Users className="h-5 w-5 text-primary" />Mentors teaching here</h2>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {h.mentors.map((m) => (
              <PersonLink key={m.id} person={m} className="flex w-56 shrink-0 items-center gap-3 rounded-md border bg-card p-3 hover:border-primary/40">
                <Avatar className="h-12 w-12"><AvatarImage src={m.avatar_url ?? undefined} alt="" /><AvatarFallback>{initials(m.full_name)}</AvatarFallback></Avatar>
                <div className="min-w-0"><p className="truncate text-sm font-semibold">{m.full_name || m.username}</p><p className="truncate text-xs text-muted-foreground">{m.headline || "Mentor"}</p><p className="text-xs text-primary">{m.content_count} item{m.content_count === 1 ? "" : "s"}</p></div>
              </PersonLink>
            ))}
          </div>
        </section>
      )}
      {user && <Rail title="Recently viewed" items={h.recent} icon={<History className="h-5 w-5 text-primary" />} seeAll="/dashboard/learning/my/history" />}
    </div>
  );
}
