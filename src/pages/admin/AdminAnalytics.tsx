import { useState } from "react";
import { BarChart3, Users, Lightbulb } from "lucide-react";
import { CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, StatTile } from "@/components/admin/AdminUI";
import { useAnalytics } from "@/hooks/useAdmin";
import { isoDaysAgo } from "@/lib/adminUtils";

const COLORS = ["hsl(160, 48%, 22%)", "hsl(16, 58%, 44%)", "hsl(36, 70%, 40%)", "hsl(215, 30%, 40%)", "hsl(150, 8%, 46%)", "hsl(6, 55%, 42%)"];

export default function AdminAnalytics() {
  const [from, setFrom] = useState(isoDaysAgo(29));
  const [to, setTo] = useState(isoDaysAgo(0));
  const days = from && to ? Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86400000) : -1;
  const invalid = days < 0 ? "The end date is before the start date." : days > 365 ? "Choose a range of one year or less." : "";
  const { data, isLoading, isFetching, error, refetch } = useAnalytics(invalid ? isoDaysAgo(29) : from, invalid ? isoDaysAgo(0) : to);

  const roleData = Object.entries(data?.users_by_role ?? {}).map(([name, value]) => ({ name, value }));
  const points = (data?.points ?? []).map((p) => ({ ...p, label: p.day.slice(5) }));

  return (
    <div className="space-y-6">
      <PageHeader icon={BarChart3} section="Management" title="Platform Analytics" description="Counts from the database, grouped by the date each record was created." />

      <Card className="border-border/50"><CardContent className="p-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1.5"><Label htmlFor="an-from">From</Label><Input id="an-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="an-to">To</Label><Input id="an-to" type="date" value={to} min={from} max={isoDaysAgo(0)} onChange={(e) => setTo(e.target.value)} /></div>
        {[7, 30, 90].map((n) => <Button key={n} variant="outline" size="sm" onClick={() => { setFrom(isoDaysAgo(n - 1)); setTo(isoDaysAgo(0)); }}>Last {n} days</Button>)}
        {invalid && <p role="alert" className="text-sm text-destructive w-full">{invalid}</p>}
      </CardContent></Card>

      {error ? <ErrorBlock error={error} onRetry={() => void refetch()} /> : isLoading || !data ? <LoadingBlock rows={4} label="Loading analytics" /> : (
        <div className={isFetching ? "opacity-70 transition-opacity space-y-6" : "space-y-6"}>
          <div className="grid gap-4 grid-cols-1 min-[420px]:grid-cols-2">
            <StatTile icon={Users} label="New users" value={data.totals_in_range.users} hint={`${data.totals_all_time.users} in total`} />
            <StatTile icon={Lightbulb} label="New ideas" value={data.totals_in_range.ideas} hint={`${data.totals_all_time.ideas} in total`} />
          </div>

          <Card className="border-border/50">
            <CardHeader><CardTitle>Daily activity</CardTitle><CardDescription>Records created per day in the chosen range. Deleted records are not counted because they no longer exist.</CardDescription></CardHeader>
            <CardContent>
              {data.totals_in_range.users + data.totals_in_range.ideas === 0
                ? <EmptyBlock icon={BarChart3} title="Nothing was created in this range" />
                : (
                  <div className="h-72" role="img" aria-label="Line chart of users and ideas created per day">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={points}>
                        <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                        <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={32} />
                        <Tooltip /><Legend />
                        <Line type="monotone" dataKey="users" name="Users" stroke={COLORS[2]} strokeWidth={2} dot={false} />
                        <Line type="monotone" dataKey="ideas" name="Ideas" stroke={COLORS[1]} strokeWidth={2} dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
            </CardContent>
          </Card>

          <div className="grid gap-6">
            <Card className="border-border/50">
              <CardHeader><CardTitle>People by role</CardTitle><CardDescription>All accounts today (a person with two roles is counted in both)</CardDescription></CardHeader>
              <CardContent>
                {roleData.length === 0 ? <EmptyBlock title="No role data" /> : (
                  <div className="h-64" role="img" aria-label="Pie chart of people by role"><ResponsiveContainer width="100%" height="100%">
                    <PieChart><Pie data={roleData} dataKey="value" nameKey="name" innerRadius={50} outerRadius={85} label>{roleData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip /><Legend /></PieChart>
                  </ResponsiveContainer></div>
                )}
              </CardContent>
            </Card>
          </div>
          <p className="text-xs text-muted-foreground">Page views and sessions are not measured by CONTRIVE8, so they are not shown here.</p>
        </div>
      )}
    </div>
  );
}
