import { useState } from "react";
import { Link } from "react-router-dom";
import { LayoutDashboard, Users, UserPlus, GraduationCap, Trophy, ShieldAlert, CheckCircle, UserX, RefreshCw, BookOpen } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, StatTile } from "@/components/admin/AdminUI";
import { useActivity, useAnalytics, useOverview } from "@/hooks/useAdmin";
import { actionLabel, isoDaysAgo } from "@/lib/adminUtils";

export default function AdminOverview() {
  const [days, setDays] = useState(30);
  const overview = useOverview();
  const from = isoDaysAgo(days - 1), to = isoDaysAgo(0);
  const growth = useAnalytics(from, to);
  const recent = useActivity({ search: "", action: "all", limit: 6, offset: 0 });
  const o = overview.data;
  const loading = overview.isLoading;
  const refreshing = overview.isFetching || growth.isFetching;

  const points = (growth.data?.points ?? []).map((p) => ({ ...p, label: p.day.slice(5) }));
  const earliest = growth.data?.earliest_record.users;

  return (
    <div className="space-y-8">
      <PageHeader icon={LayoutDashboard} title="Overview" description={o ? `Live numbers from the database · updated ${formatDistanceToNow(new Date(o.generated_at), { addSuffix: true })}` : "Live numbers from the database"}
        actions={<Button variant="outline" onClick={() => { void overview.refetch(); void growth.refetch(); void recent.refetch(); }} disabled={refreshing}><RefreshCw className={`h-4 w-4 mr-2 ${refreshing ? "animate-spin" : ""}`} />Refresh</Button>} />

      {overview.error ? <ErrorBlock error={overview.error} onRetry={() => void overview.refetch()} /> : (
        <>
          <section aria-label="Needs attention" className="grid gap-4 sm:grid-cols-2">
            <Link to="/admin/approvals" className="block focus:outline-none focus-visible:ring-2 ring-ring rounded-md">
              <Card className="border-border/50 hover:border-primary/40 transition-colors"><CardContent className="p-5 flex items-center gap-4">
                <div className="p-3 rounded-md bg-success/10 text-success"><CheckCircle className="h-6 w-6" aria-hidden /></div>
                <div><p className="text-3xl font-bold tabular-nums">{loading ? "…" : o?.pending_mentor_applications ?? 0}</p><p className="text-sm text-muted-foreground">Mentor applications waiting</p></div>
              </CardContent></Card>
            </Link>
            <Link to="/admin/fraud" className="block focus:outline-none focus-visible:ring-2 ring-ring rounded-md">
              <Card className="border-border/50 hover:border-primary/40 transition-colors"><CardContent className="p-5 flex items-center gap-4">
                <div className="p-3 rounded-md bg-warning/10 text-warning"><ShieldAlert className="h-6 w-6" aria-hidden /></div>
                <div><p className="text-3xl font-bold tabular-nums">{loading ? "…" : o?.pending_reports ?? 0}</p><p className="text-sm text-muted-foreground">Reports waiting for review</p></div>
              </CardContent></Card>
            </Link>
          </section>

          <section aria-label="Platform totals" className="grid gap-4 grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-3">
            <StatTile icon={Users} label="Total users" value={o?.total_users} loading={loading} />
            <StatTile icon={UserPlus} label="Joined in the last 7 days" value={o?.new_users_7d} loading={loading} />
            <StatTile icon={GraduationCap} label="Verified mentors" value={o?.verified_mentors} loading={loading} />
            <StatTile icon={UserX} label="Suspended accounts" value={o?.suspended_accounts} loading={loading} />
            <StatTile icon={Trophy} label="Open hackathons" value={o?.open_hackathons} loading={loading} hint="Live and still accepting registrations" />
            <StatTile icon={BookOpen} label="Published learning" value={o?.published_learning} loading={loading} />
          </section>
        </>
      )}

      <Card className="border-border/50">
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>New users per day</CardTitle>
            <CardDescription>Counted from each account's real sign-up date{growth.data ? ` · ${growth.data.totals_in_range.users} in this range` : ""}</CardDescription>
          </div>
          <Tabs value={String(days)} onValueChange={(v) => setDays(Number(v))}>
            <TabsList><TabsTrigger value="7">7 days</TabsTrigger><TabsTrigger value="30">30 days</TabsTrigger><TabsTrigger value="90">90 days</TabsTrigger></TabsList>
          </Tabs>
        </CardHeader>
        <CardContent>
          {growth.error ? <ErrorBlock error={growth.error} onRetry={() => void growth.refetch()} />
            : growth.isLoading ? <LoadingBlock rows={2} label="Loading chart" />
            : growth.data && growth.data.totals_in_range.users === 0 ? <EmptyBlock icon={Users} title="No sign-ups in this range" hint={earliest ? `The first account was created on ${new Date(earliest).toLocaleDateString()}.` : undefined} />
            : (
              <div className="h-64" role="img" aria-label={`Chart of new users per day, last ${days} days`}>
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={points}>
                    <defs><linearGradient id="gUsers" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.35} /><stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0} /></linearGradient></defs>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={32} />
                    <Tooltip />
                    <Area type="monotone" dataKey="users" name="New users" stroke="hsl(var(--primary))" fill="url(#gUsers)" fillOpacity={1} strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
        </CardContent>
      </Card>

      <Card className="border-border/50">
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div><CardTitle>Recent admin activity</CardTitle><CardDescription>The latest actions in the activity log</CardDescription></div>
          <Button variant="ghost" asChild><Link to="/admin/activity">See all</Link></Button>
        </CardHeader>
        <CardContent>
          {recent.error ? <ErrorBlock error={recent.error} onRetry={() => void recent.refetch()} />
            : recent.isLoading ? <LoadingBlock rows={3} />
            : (recent.data?.rows.length ?? 0) === 0 ? <p className="text-sm text-muted-foreground py-4">No admin activity has been recorded yet.</p>
            : <ul className="divide-y divide-border">{recent.data!.rows.map((e) => (
                <li key={e.id} className="py-3 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium text-sm">{actionLabel(e.action)}</span>
                  <span className="text-sm text-muted-foreground">{e.actor?.name || "System"}{e.target_user?.name ? ` → ${e.target_user.name}` : ""}</span>
                  <span className="text-xs text-muted-foreground ml-auto">{formatDistanceToNow(new Date(e.created_at), { addSuffix: true })}</span>
                </li>))}</ul>}
        </CardContent>
      </Card>
    </div>
  );
}
