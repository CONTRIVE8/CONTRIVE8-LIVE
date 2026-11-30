import { NavLink, Outlet } from "react-router-dom";
import { CalendarClock, GraduationCap, Newspaper, Users } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";

/** The mentorship area: Find Mentor, Stories & Experiences, My Sessions and Learnings, one tap apart. */
export default function MentorsLayout() {
  const { role } = useAuth();
  const isMentor = role === "mentor";
  const tabs = [
    { to: "/dashboard/mentors", label: "Find Mentor", icon: Users, end: true },
    { to: "/dashboard/mentors/stories", label: "Stories & Experiences", icon: Newspaper, end: false },
    // a mentor's own sessions live on the mentor Sessions page
    ...(isMentor ? [] : [{ to: "/dashboard/mentors/sessions", label: "My Sessions", icon: CalendarClock, end: false }]),
    { to: "/dashboard/learning", label: "Learnings", icon: GraduationCap, end: false },
  ];
  return (
    <div className="mx-auto w-full max-w-7xl space-y-6">
      <header className="space-y-4">
        <div>
          <h1 className="font-display text-2xl font-bold sm:text-3xl">Find a mentor</h1>
          <p className="text-sm text-muted-foreground">Learn from people who have done it. Book a session, read their stories, and keep learning.</p>
        </div>
        <nav aria-label="Mentorship" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {tabs.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.end}
              className={({ isActive }) => `flex shrink-0 items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition-colors ${isActive ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground"}`}>
              <t.icon className="h-4 w-4" />{t.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <Outlet />
    </div>
  );
}
