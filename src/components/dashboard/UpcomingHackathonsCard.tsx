import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { format } from "date-fns";
import { ArrowRight, CalendarDays, ExternalLink, MapPin, RefreshCw, ShieldCheck, Trophy } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useUpcomingHackathons, type HackRadarListing } from "@/hooks/useHackRadar";
import { platformName, registerTarget } from "@/lib/hackradarRules";

const fmt = (iso: string | null | undefined, pattern = "MMM d") => {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(+d) ? null : format(d, pattern);
};

function dateRange(h: HackRadarListing) {
  const s = fmt(h.start_date), e = fmt(h.end_date);
  if (!s) return null;
  return e && e !== s ? `${s} – ${e}` : s;
}

function HackathonItem({ h }: { h: HackRadarListing }) {
  const target = registerTarget(h);
  const deadline = fmt(h.registration_deadline);
  const where = h.mode === "online" ? "Online" : [h.mode === "hybrid" ? "Hybrid" : null, h.city || h.location].filter(Boolean).join(" · ") || null;
  const source = platformName(h.external_url || h.registration_url);
  return (
    <div className="group flex flex-col rounded-md border border-border/50 bg-card/50 p-4 transition-all hover:border-primary/30 hover:bg-secondary/50">
      <Link to={`/dashboard/hackathon/${h.id}`} className="min-w-0 flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded">
        <p className="line-clamp-2 text-sm font-semibold text-foreground transition-colors group-hover:text-primary">{h.title}</p>
        {h.organizer && <p className="mt-0.5 truncate text-xs text-muted-foreground">by {h.organizer}</p>}
        <div className="mt-3 space-y-1 text-xs text-muted-foreground">
          {dateRange(h) && <p className="flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5 shrink-0" />{dateRange(h)}</p>}
          {deadline && <p className="font-medium text-primary">Register by {deadline}</p>}
          {where && <p className="flex items-center gap-1.5 truncate"><MapPin className="h-3.5 w-3.5 shrink-0" />{where}</p>}
        </div>
        {h.description && <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{h.description}</p>}
        <div className="mt-2 flex flex-wrap gap-1">
          {(h.themes?.length ? h.themes : h.tags || []).slice(0, 2).map((t) => <Badge key={t} variant="secondary" className="px-1.5 py-0 text-[10px]">{t}</Badge>)}
          {h.prize_pool_text || h.prize ? <Badge variant="outline" className="px-1.5 py-0 text-[10px]">{h.prize_pool_text || h.prize}</Badge> : null}
        </div>
      </Link>
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/40 pt-2">
        <span className="flex min-w-0 items-center gap-1 truncate text-[10px] text-muted-foreground">
          {h.is_verified && <ShieldCheck className="h-3 w-3 shrink-0 text-primary" />}
          {source ? `Source: ${source}` : "Source not listed"}
        </span>
        {target && (
          <a href={target.href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded">
            {target.short}<ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
    </div>
  );
}

export function UpcomingHackathonsCard({ delay = 0.28 }: { delay?: number }) {
  const q = useUpcomingHackathons(3);
  return (
    <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay }}>
      <Card className="border-border/50 bg-card">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2"><Trophy className="h-5 w-5 text-primary" />Upcoming Hackathons</CardTitle>
            <CardDescription>Nearest opportunities from HackRadar</CardDescription>
          </div>
          <Button asChild variant="ghost" size="sm"><Link to="/dashboard/hackathons">View All<ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
        </CardHeader>
        <CardContent>
          {q.isLoading ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-label="Loading hackathons">
              {[0, 1, 2].map((i) => <Skeleton key={i} className="h-44 rounded-md" />)}
            </div>
          ) : q.isError ? (
            <div role="alert" className="py-8 text-center text-muted-foreground">
              <p className="text-sm">We couldn't load hackathons right now.</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => q.refetch()} disabled={q.isFetching}>
                <RefreshCw className={`mr-2 h-4 w-4 ${q.isFetching ? "animate-spin" : ""}`} />Try again
              </Button>
            </div>
          ) : q.data && q.data.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{q.data.map((h) => <HackathonItem key={h.id} h={h} />)}</div>
          ) : (
            <div className="py-8 text-center text-muted-foreground">
              <Trophy className="mx-auto mb-2 h-8 w-8 opacity-50" />
              <p className="text-sm">No upcoming hackathons are listed yet. New events are added automatically as they are announced.</p>
              <Button asChild variant="outline" size="sm" className="mt-3"><Link to="/dashboard/hackathons">Browse HackRadar</Link></Button>
            </div>
          )}
        </CardContent>
      </Card>
    </motion.div>
  );
}
