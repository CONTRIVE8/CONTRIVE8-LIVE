import { Link } from "react-router-dom";
import { ArrowRight, Bell, CalendarCheck, CalendarClock, GraduationCap, Inbox, UserCog, Video } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useHostedSessions, useIncomingRequests } from "@/hooks/useMentorPlatform";
import { useNotifications } from "@/hooks/useNotifications";
import { notificationDestination } from "@/lib/notificationRules";
import { MyFeedbackPreview } from "@/components/feedback/MyFeedbackPanel";
import { PersonChip, QueryState, SessionCard } from "@/components/mentor/MentorUi";
import { AvailabilityStatusCard } from "@/components/mentor/AvailabilityStatusCard";
import { formatWhen, requesterOf } from "@/lib/mentorPlatform";

/** A calm starting point: what needs an answer, what is coming up, what just finished. No charts, no scores. */
export default function MentorDashboard() {
  const { profile } = useAuth();
  const pending = useHostedSessions("pending");
  const upcoming = useHostedSessions("upcoming");
  const history = useHostedSessions("history");
  const earlier = useIncomingRequests(undefined, "pending");
  const { notifications } = useNotifications();
  const waiting = pending.data ?? [];
  const earlierCount = earlier.data?.length ?? 0;
  const recent = (history.data ?? []).filter((s) => s.status === "completed").slice(0, 3);
  const mentorNotes = (notifications ?? []).filter((n) => !n.is_read && /^mentor|^feedback_/.test(n.type)).slice(0, 4);

  const actions = [
    { to: "/dashboard/mentor/requests", label: "Review requests", icon: Inbox, primary: true },
    { to: "/dashboard/mentor/sessions", label: "Open Sessions", icon: CalendarCheck },
    { to: "/dashboard/mentor/availability", label: "Availability & Calendar", icon: CalendarClock },
    { to: "/dashboard/mentor/profile", label: "Update Profile", icon: UserCog },
    { to: "/dashboard/learning/studio/new", label: "Add Learning Content", icon: GraduationCap },
  ];

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold sm:text-3xl">Welcome, {profile?.full_name?.split(" ")[0] || "Mentor"}</h1>
        <p className="text-muted-foreground">Here is what needs you today.</p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {actions.map((a) => (
          <Button key={a.to} asChild variant={a.primary ? "default" : "outline"} className="h-auto justify-start gap-2 py-3 text-left">
            <Link to={a.to}><a.icon className="h-4 w-4 shrink-0" /><span>{a.label}</span></Link>
          </Button>
        ))}
      </div>

      <AvailabilityStatusCard />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-start justify-between space-y-0">
            <div><CardTitle>Pending requests</CardTitle><CardDescription>Students waiting for your answer</CardDescription></div>
            <Button asChild variant="ghost" size="sm"><Link to="/dashboard/mentor/requests">Open <ArrowRight className="ml-1 h-4 w-4" /></Link></Button>
          </CardHeader>
          <CardContent>
            <QueryState query={pending} empty={waiting.length === 0 && earlierCount === 0} emptyTitle="No requests are waiting" skeletonRows={2}>
              <ul className="space-y-2">
                {waiting.slice(0, 4).map((s) => {
                  const who = requesterOf(s);
                  return (
                    <li key={s.id} className="rounded-md border p-3">
                      {who ? <PersonChip person={who} sub={`${formatWhen(s.starts_at)} · ${s.duration_minutes} min`} /> : <p className="text-sm">{s.title}</p>}
                      {s.agenda && <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{s.agenda}</p>}
                      <Link to="/dashboard/mentor/requests" className="mt-1 inline-block text-xs font-medium text-primary hover:underline">Review request</Link>
                    </li>
                  );
                })}
                {waiting.length > 4 && <li className="text-center text-xs text-muted-foreground">and {waiting.length - 4} more</li>}
                {earlierCount > 0 && <li className="text-xs text-muted-foreground">{earlierCount} earlier question{earlierCount === 1 ? "" : "s"} also waiting.</li>}
              </ul>
            </QueryState>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-start justify-between space-y-0">
            <div><CardTitle>Upcoming sessions</CardTitle><CardDescription>Approved and confirmed</CardDescription></div>
            <Button asChild variant="ghost" size="sm"><Link to="/dashboard/mentor/sessions">Open <ArrowRight className="ml-1 h-4 w-4" /></Link></Button>
          </CardHeader>
          <CardContent>
            <QueryState query={upcoming} empty={(upcoming.data ?? []).length === 0} emptyTitle="No sessions are scheduled" skeletonRows={2}>
              <div className="space-y-3">{(upcoming.data ?? []).slice(0, 3).map((s) => <SessionCard key={s.id} s={s} viewerIsMentor actions={s.can_join ? <Button asChild size="sm"><Link to={`/dashboard/session/${s.id}`}><Video className="mr-1 h-4 w-4" />Join</Link></Button> : undefined} />)}</div>
            </QueryState>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Recently completed</CardTitle></CardHeader>
          <CardContent>
            <QueryState query={history} empty={recent.length === 0} emptyTitle="No completed sessions yet" skeletonRows={2}>
              <ul className="space-y-2">{recent.map((s) => <li key={s.id} className="rounded-md border p-3 text-sm"><Link to={`/dashboard/session/${s.id}`} className="font-medium hover:underline">{s.title}</Link><p className="text-xs text-muted-foreground">{formatWhen(s.starts_at)} · {s.duration_minutes} min</p></li>)}</ul>
            </QueryState>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Bell className="h-4 w-4" />Notifications</CardTitle></CardHeader>
          <CardContent>
            {mentorNotes.length === 0 ? <p className="text-sm text-muted-foreground">You're all caught up.</p> : (
              <ul className="space-y-2">
                {mentorNotes.map((n) => {
                  const dest = notificationDestination(n);
                  const body = <><p className="text-sm font-medium">{n.title}</p>{n.message && <p className="line-clamp-2 text-xs text-muted-foreground">{n.message}</p>}<p className="text-[11px] text-muted-foreground">{formatDistanceToNow(new Date(n.created_at), { addSuffix: true })}</p></>;
                  return <li key={n.id}>{dest && "href" in dest ? <Link to={dest.href} className="block rounded-md border p-3 hover:bg-muted/40">{body}</Link> : <div className="rounded-md border p-3">{body}</div>}</li>;
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <MyFeedbackPreview audience="mentor" />
    </div>
  );
}
