import { Link, useSearchParams } from "react-router-dom";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { PersonLink } from "@/components/profile/PersonLink";
import { CardGrid } from "@/components/learning/LearningCard";
import { EmptyState, ErrorState, GridSkeleton } from "@/components/learning/states";
import { useLearningSearch } from "@/hooks/useLearning";

const initials = (n?: string | null) => (n ? n.split(" ").map((x) => x[0]).join("").toUpperCase().slice(0, 2) : "U");

export default function LearningSearch() {
  const [params] = useSearchParams();
  const q = params.get("q") ?? "";
  const res = useLearningSearch(q);
  if (q.trim().length < 2) return <EmptyState title="Type at least two letters to search" hint="Search courses, videos, PDFs, articles, quizzes, projects, paths, mentors and skills." />;
  if (res.isLoading) return <GridSkeleton n={4} />;
  if (res.isError || !res.data) return <ErrorState retry={() => void res.refetch()} />;
  const { items, mentors, skills } = res.data;
  if (!items.length && !mentors.length && !skills.length) return <EmptyState title={`No results for “${q}”`} hint="Check the spelling or try a broader word." />;
  return (
    <div className="space-y-8">
      {skills.length > 0 && (
        <section aria-label="Skills and topics" className="space-y-2">
          <h2 className="text-lg font-semibold">Skills & topics</h2>
          <div className="flex flex-wrap gap-2">{skills.map((s) => <Link key={s.name} to={`/dashboard/learning/courses?skill=${encodeURIComponent(s.name)}`}><Badge variant="secondary" className="cursor-pointer gap-1 px-3 py-1 text-sm hover:bg-primary/10">{s.name}<span className="text-muted-foreground">{s.count}</span></Badge></Link>)}</div>
        </section>
      )}
      {mentors.length > 0 && (
        <section aria-label="Mentors" className="space-y-2">
          <h2 className="text-lg font-semibold">Mentors</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {mentors.map((m) => (
              <PersonLink key={m.id} person={m} className="flex items-center gap-3 rounded-md border bg-card p-3 hover:border-primary/40">
                <Avatar className="h-11 w-11"><AvatarImage src={m.avatar_url ?? undefined} alt="" /><AvatarFallback>{initials(m.full_name)}</AvatarFallback></Avatar>
                <div className="min-w-0"><p className="truncate text-sm font-semibold">{m.full_name || m.username}</p><p className="truncate text-xs text-muted-foreground">{m.headline || "Mentor"}</p><p className="text-xs text-primary">{m.content_count} on Learning</p></div>
              </PersonLink>
            ))}
          </div>
        </section>
      )}
      {items.length > 0 && <section aria-label="Content" className="space-y-3"><h2 className="text-lg font-semibold">Content</h2><CardGrid items={items} /></section>}
    </div>
  );
}
