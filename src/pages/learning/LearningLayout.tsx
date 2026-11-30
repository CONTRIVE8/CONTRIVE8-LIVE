import { useState } from "react";
import { NavLink, Outlet, useNavigate, useSearchParams } from "react-router-dom";
import { Clapperboard, GraduationCap, Library, PenSquare, Route, Search, FileText, ClipboardCheck, Home } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useIsLearningCreator } from "@/hooks/useLearning";
import { cn } from "@/lib/utils";

const TABS = [
  { to: "/dashboard/learning", label: "Home", icon: Home, end: true },
  { to: "/dashboard/learning/courses", label: "Courses", icon: GraduationCap },
  { to: "/dashboard/learning/videos", label: "Videos", icon: Clapperboard },
  { to: "/dashboard/learning/resources", label: "Resources", icon: FileText },
  { to: "/dashboard/learning/tests", label: "Tests & quizzes", icon: ClipboardCheck },
  { to: "/dashboard/learning/paths", label: "Paths", icon: Route },
  { to: "/dashboard/learning/my", label: "My learning", icon: Library },
];

export default function LearningLayout() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const creator = useIsLearningCreator();
  const submit = (e: React.FormEvent) => { e.preventDefault(); const t = q.trim(); navigate(t ? `/dashboard/learning/search?q=${encodeURIComponent(t)}` : "/dashboard/learning"); };

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6">
      <header className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Learning</h1>
          <p className="text-sm text-muted-foreground">Courses, videos, resources and practice from mentors on CONTRIVE8.</p>
        </div>
        <div className="flex items-center gap-2">
          <form onSubmit={submit} role="search" className="relative w-full md:w-80">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search courses, skills, mentors…" className="pl-9" aria-label="Search learning" />
          </form>
          {creator && (
            <NavLink to="/dashboard/learning/studio" className="inline-flex shrink-0 items-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted"><PenSquare className="h-4 w-4" />Studio</NavLink>
          )}
        </div>
      </header>
      <nav aria-label="Learning sections" className="-mx-4 overflow-x-auto px-4">
        <ul className="flex min-w-max gap-1 border-b">
          {TABS.map((t) => (
            <li key={t.to}>
              <NavLink to={t.to} end={t.end} className={({ isActive }) => cn("-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors", isActive ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
                <t.icon className="h-4 w-4" />{t.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <Outlet />
    </div>
  );
}
