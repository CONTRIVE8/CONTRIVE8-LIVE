import { useState } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useHostedSessions, useMentorLiveSync, useMySessions } from "@/hooks/useMentorPlatform";
import { QueryState, SessionCard } from "@/components/mentor/MentorUi";
import { SessionActions } from "@/components/mentor/SessionActions";
import { isInProgress, type MentorSession } from "@/lib/mentorPlatform";

type Tab = "pending" | "upcoming" | "progress" | "completed" | "closed";

const COPY: Record<Tab, { label: string; empty: string; hint: (mentor: boolean) => string }> = {
  pending: { label: "Pending", empty: "No pending requests", hint: (m) => (m ? "New booking requests wait here until you accept, reject or suggest another time." : "Requests you have sent wait here until the mentor answers. Pending is never a confirmed session.") },
  upcoming: { label: "Upcoming", empty: "No upcoming sessions", hint: () => "Confirmed sessions appear here, with a Join button when the room opens." },
  progress: { label: "In progress", empty: "Nothing is in progress", hint: () => "A session shows here while its meeting is open. Use Join to enter." },
  completed: { label: "Completed", empty: "No completed sessions yet", hint: () => "Finished sessions appear here." },
  closed: { label: "Rejected or cancelled", empty: "Nothing rejected or cancelled", hint: () => "Rejected, cancelled and missed sessions are kept here as a record." },
};
const TABS: Tab[] = ["pending", "upcoming", "progress", "completed", "closed"];

/** Pending / Upcoming / In progress / Completed / Rejected or cancelled for the mentor (sessions they host) or the student (sessions they booked). Only confirmed sessions are ever shown as upcoming. */
export function SessionsBoard({ as }: { as: "mentor" | "mentee" }) {
  const mentor = as === "mentor";
  useMentorLiveSync();
  const [tab, setTab] = useState<Tab>("upcoming");
  const scope = tab === "pending" ? "pending" : tab === "completed" || tab === "closed" ? "history" : "upcoming";
  const hosted = useHostedSessions(scope);
  const mine = useMySessions(scope);
  const q = mentor ? hosted : mine;
  const all = (q.data ?? []) as MentorSession[];
  const items =
    tab === "upcoming" ? all.filter((s) => !isInProgress(s))
    : tab === "progress" ? all.filter(isInProgress)
    : tab === "completed" ? all.filter((s) => s.status === "completed" || s.status === "no_show" || s.status === "failed")
    : tab === "closed" ? all.filter((s) => s.status === "declined" || s.status === "cancelled")
    : all;
  const c = COPY[tab];
  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList className="h-auto flex-wrap justify-start">{TABS.map((k) => <TabsTrigger key={k} value={k}>{COPY[k].label}</TabsTrigger>)}</TabsList>
      </Tabs>
      <QueryState query={q} empty={items.length === 0} emptyTitle={c.empty} emptyHint={c.hint(mentor)}>
        <div className="space-y-3">
          {items.map((s) => <SessionCard key={s.id} s={s} viewerIsMentor={mentor} actions={(tab === "completed" && !s.can_review) || tab === "closed" ? undefined : <SessionActions s={s} viewerIsMentor={mentor} />} />)}
        </div>
      </QueryState>
      <p className="text-xs text-muted-foreground">{mentor ? "A session is marked completed when its meeting ends and both people actually joined. " : "After a completed session you can rate your mentor. "}Times are shown in your time zone.</p>
    </div>
  );
}
