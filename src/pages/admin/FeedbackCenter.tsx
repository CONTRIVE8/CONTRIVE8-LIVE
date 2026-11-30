import { Link } from "react-router-dom";
import { ArrowRight, GraduationCap, MessageSquareHeart, Rocket, Star } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorBlock, PageHeader } from "@/components/admin/AdminUI";
import { useFeedbackSummary } from "@/hooks/usePlatformFeedback";
import type { AudienceSummary } from "@/lib/platformFeedback";

function Metric({ label, value, loading }: { label: string; value: string; loading: boolean }) {
  return (
    <div className="rounded-md bg-background/60 p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-bold tabular-nums">{loading ? <Skeleton className="h-7 w-12" /> : value}</dd>
    </div>
  );
}

function AudienceCard({ to, title, subtitle, icon: Icon, tone, data, loading }: {
  to: string; title: string; subtitle: string; icon: typeof Rocket; tone: string; data?: AudienceSummary; loading: boolean;
}) {
  return (
    <Link to={to} aria-label={`${title}. ${data ? `${data.total} submissions, ${data.new} new.` : ""}`} className="group block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Card className={`h-full border-2 transition-all ${tone}`}>
        <CardContent className="space-y-5 p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="rounded-md bg-background/70 p-3"><Icon className="h-7 w-7" aria-hidden /></div>
            <ArrowRight className="h-5 w-5 text-muted-foreground transition-transform " aria-hidden />
          </div>
          <div>
            <h2 className="text-xl font-bold">{title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
          </div>
          <dl className="grid grid-cols-3 gap-3">
            <Metric label="Total submissions" value={String(data?.total ?? 0)} loading={loading} />
            <Metric label="New" value={String(data?.new ?? 0)} loading={loading} />
            <Metric label="Average rating" value={data?.avg_rating != null ? `${Number(data.avg_rating).toFixed(1)} ★` : "No ratings"} loading={loading} />
          </dl>
        </CardContent>
      </Card>
    </Link>
  );
}

/** Landing page: two separate destinations, each with its own live counts from the database. */
export default function FeedbackCenter() {
  const q = useFeedbackSummary();
  return (
    <div className="space-y-6">
      <PageHeader title="Feedback Center" icon={MessageSquareHeart} description="Read, answer and track what students, innovators and mentors tell us about CONTRIVE8." />
      {q.isError && <ErrorBlock error={q.error} onRetry={() => q.refetch()} title="We couldn't load the feedback counts" />}
      <div className="grid gap-5 md:grid-cols-2">
        <AudienceCard to="/admin/feedback/students" title="Student/Innovator Feedback" icon={Rocket} tone="border-primary/30 bg-primary/5" loading={q.isLoading}
          subtitle="Review feedback from students and innovators about CONTRIVE8's innovation-building experience." data={q.data?.student} />
        <AudienceCard to="/admin/feedback/mentors" title="Mentor Feedback" icon={GraduationCap} tone="border-warning/30 bg-warning/5" loading={q.isLoading}
          subtitle="Review feedback from mentors about mentoring, guidance, learning, and mentor tools." data={q.data?.mentor} />
      </div>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Star className="h-3.5 w-3.5" aria-hidden />Counts update from the database every minute. The two workspaces never share a list.</p>
    </div>
  );
}
