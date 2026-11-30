import { useEffect } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import { Trophy, Calendar, MapPin, Users, DollarSign, Clock, ArrowLeft, Bookmark, BookmarkCheck, CheckCircle, Loader2, TrendingUp, Globe2, AlertTriangle, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { myPostsHref } from "@/lib/teammateRules";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useHackathon, recordHackathonEvent, useToggleSave } from "@/hooks/useHackRadar";
import { useRegisterForHackathon } from "@/hooks/useHackathons";
import { useAuth } from "@/contexts/AuthContext";
import { format } from "date-fns";
import RegisterButton from "@/components/hackathons/RegisterButton";
import ShareMenu from "@/components/hackathons/ShareMenu";
import TeamsPanel from "@/components/hackathons/TeamsPanel";
import { TeammateBoard, TeammatePostButton } from "@/components/hackathons/TeammateBoard";
import RegistrationPanel from "@/components/organizer/RegistrationPanel";
import HostedSections from "@/components/organizer/HostedSections";
import { useMyHostedEvents } from "@/hooks/useOrganizer";
import { deadlineState, isAggregated, platformName, safeExternalUrl } from "@/lib/hackradarRules";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A score this high means real engagement from several people (new listings start near 50). */
const TRENDING_SCORE = 250;

const getStatusColor = (status: string) => {
  switch (status) {
    case "upcoming": return "bg-primary/10 text-primary ";
    case "live": return "bg-success/10 text-success animate-pulse";
    case "completed": return "bg-muted text-muted-foreground";
    default: return "bg-muted text-muted-foreground";
  }
};

/**
 * One hackathon. Used inside the app (/dashboard/hackathon/:id) and as the public page a shared link opens
 * (/hackradar/:id), where signed-out visitors can read everything and are asked to sign in only to save or join a team.
 */
export default function HackathonDetail({ publicMode = false }: { publicMode?: boolean }) {
  const { hackathonId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const valid = !!hackathonId && UUID_RE.test(hackathonId);
  const { data: hackathon, isLoading, isError, refetch } = useHackathon(valid ? hackathonId : undefined);
  const toggleSave = useToggleSave();
  const register = useRegisterForHackathon();
  const back = publicMode ? "/" : "/dashboard/hackathons";
  const mine = useMyHostedEvents();
  const isOrganizer = !!hackathon?.id && mine.events.some((e) => e.hackathon_id === hackathon.id);

  // A real view: signed-in people only, once per hackathon per browser session here (the database also de-duplicates per day).
  useEffect(() => {
    if (!hackathon?.id || !user) return;
    const key = `hr:view:${hackathon.id}`;
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, "1"); } catch { /* storage blocked: the server still de-duplicates */ }
    void recordHackathonEvent(hackathon.id, "view");
  }, [hackathon?.id, user]);

  // Opening a link like #teams scrolls to the Teams section once it exists.
  useEffect(() => {
    if (location.hash === "#teams" && hackathon) document.getElementById("teams")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [location.hash, hackathon]);

  if (isLoading) {
    return (
      <div className="flex justify-center items-center py-20" aria-busy="true">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="text-center py-20">
        <AlertTriangle className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
        <h2 className="text-xl font-semibold">Couldn't load this hackathon</h2>
        <Button className="mt-3" onClick={() => refetch()}>Retry</Button>
      </div>
    );
  }

  if (!valid || !hackathon) {
    return (
      <div className="text-center py-20">
        <Trophy className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
        <h2 className="text-xl font-semibold">Hackathon not found</h2>
        <p className="text-sm text-muted-foreground mt-1">It may have been removed.</p>
        <Button variant="link" onClick={() => navigate(back)}>Back to Hackathons</Button>
      </div>
    );
  }

  const aggregated = isAggregated(hackathon.source_slug);
  const platform = platformName(hackathon.registration_url || hackathon.external_url);
  const ended = hackathon.status === "completed";
  const dl = deadlineState(hackathon.registration_deadline);
  const trending = (hackathon.popularity_score || 0) >= TRENDING_SCORE && !ended;
  const prize = hackathon.prize_pool_text || hackathon.prize || (hackathon.prize_pool_inr ? `₹${hackathon.prize_pool_inr.toLocaleString("en-IN")}` : null);
  const where = hackathon.city || hackathon.location;
  const fillPercent = hackathon.max_participants ? 0 : 0;
  const hosted = !!hackathon.hosted_on_platform;
  const askSignIn = () => navigate("/auth", { state: { from: location } });

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <Button variant="ghost" size="sm" onClick={() => navigate(back)} className="gap-2">
        <ArrowLeft className="h-4 w-4" /> Back to Hackathons
      </Button>

      {hackathon.lifecycle === "stale" && (
        <div role="status" className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
          <AlertTriangle className="h-4 w-4 mt-0.5 text-warning shrink-0" />
          <span>This listing may no longer be on {platform || "the organiser's site"}. Check the organiser's page before you rely on it.</span>
        </div>
      )}
      {hackathon.lifecycle === "archived" && (
        <div role="status" className="flex items-start gap-2 rounded-md border border-border bg-muted/50 p-3 text-sm">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>This hackathon is no longer listed by its source. It is kept here for reference.</span>
        </div>
      )}

      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
        <Card>
          <CardContent className="p-6 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className={getStatusColor(hackathon.status)}>
                {hackathon.status === "live" && "Live: "}{hackathon.status.charAt(0).toUpperCase() + hackathon.status.slice(1)}
              </Badge>
              {trending && (
                <Badge className="bg-warning/10 text-warning gap-1">
                  <TrendingUp className="h-3 w-3" /> Trending
                </Badge>
              )}
              {prize && <Badge variant="outline" className="gap-1"><DollarSign className="h-3 w-3" />{prize}</Badge>}
              {hackathon.mode && <Badge variant="outline" className="capitalize gap-1"><Globe2 className="h-3 w-3" />{hackathon.mode}</Badge>}
              {hackathon.is_beginner_friendly && <Badge variant="outline" className="border-success/40 text-success ">Beginner friendly</Badge>}
              {hackathon.is_student_only && <Badge variant="outline">Students only</Badge>}
              {hackathon.allows_solo && <Badge variant="outline">Solo allowed</Badge>}
              {aggregated && platform && <Badge variant="secondary">via {platform}</Badge>}
              {!hackathon.is_verified && <Badge variant="outline" className="text-warning border-warning">Pending Verification</Badge>}
            </div>

            <h1 className="text-3xl font-bold text-foreground">{hackathon.title}</h1>
            <p className="text-muted-foreground">Organized by <span className="text-foreground font-medium">{hackathon.organizer}</span></p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="flex items-center gap-2"><Calendar className="h-4 w-4 text-muted-foreground" />{format(new Date(hackathon.start_date), "MMM d, yyyy")} – {format(new Date(hackathon.end_date), "MMM d, yyyy")}</div>
              {where && <div className="flex items-center gap-2"><MapPin className="h-4 w-4 text-muted-foreground" />{where}</div>}
              {hackathon.registration_deadline && (
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-muted-foreground" />
                  Registration {dl === "closed" ? "closed" : "closes"}: {format(new Date(hackathon.registration_deadline), "MMM d, yyyy")}
                  {dl === "closing-soon" && <Badge className="ml-1 bg-destructive/15 text-destructive border-destructive/30" variant="outline">Closing soon</Badge>}
                </div>
              )}
              {hackathon.team_size_max ? <div className="flex items-center gap-2"><Users className="h-4 w-4 text-muted-foreground" />Teams of {hackathon.team_size_min || 1}–{hackathon.team_size_max}</div> : null}
            </div>

            {fillPercent > 0 && <Progress value={fillPercent} className="h-2" />}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              {/* The official page is always the main action. */}
              {hosted && !ended && (
                <Button size="lg" onClick={() => (user ? document.getElementById("register")?.scrollIntoView({ behavior: "smooth", block: "start" }) : askSignIn())}>
                  {hackathon.is_registered ? "View my registration" : "Register on CONTRIVE8"}
                </Button>
              )}
              {!hosted && !ended && dl !== "closed" && <RegisterButton hackathon={hackathon} variant="detail" />}
              {!hosted && !ended && dl === "closed" && <Button size="lg" variant="outline" disabled>Registration closed</Button>}
              {ended && <Button size="lg" variant="outline" disabled>This hackathon has ended</Button>}

              {/* Your own list inside CONTRIVE8 (not the organiser's registration). */}
              {!hosted && !ended && !hackathon.is_registered && user && !publicMode && (
                <Button variant="outline" onClick={() => register.mutate({ hackathonId: hackathon.id })} disabled={register.isPending}>
                  {aggregated ? "Add to my list" : "Apply Now"}
                </Button>
              )}
              {hackathon.is_registered && (
                <Button variant="outline" disabled><CheckCircle className="h-4 w-4 mr-2 text-success" />{aggregated ? "In your list" : "Registered"}</Button>
              )}

              <Button
                variant="outline"
                size="icon"
                aria-label={hackathon.is_saved ? "Remove from saved" : "Save hackathon"}
                aria-pressed={!!hackathon.is_saved}
                disabled={toggleSave.isPending}
                onClick={() => (user ? toggleSave.mutate({ id: hackathon.id, save: !hackathon.is_saved }) : askSignIn())}
              >
                {hackathon.is_saved ? <BookmarkCheck className="h-4 w-4 text-primary" /> : <Bookmark className="h-4 w-4" />}
              </Button>
              <ShareMenu hackathon={hackathon} />
            </div>

            {hackathon.clicked_register && !hackathon.is_registered && !ended && (
              <p className="text-xs text-muted-foreground">You opened the registration page. Finish registering on {platform || "the organiser's site"}; CONTRIVE8 can't see whether you completed it.</p>
            )}
            {!hosted && !safeExternalUrl(hackathon.registration_url || hackathon.external_url) && !ended && (
              <p className="text-xs text-muted-foreground">The organiser's registration page isn't available for this listing yet.</p>
            )}
            <p className="text-xs text-muted-foreground">{hackathon.saves_count || 0} saved this</p>
          </CardContent>
        </Card>
      </motion.div>

      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
        <Card>
          <CardHeader><CardTitle>About This Hackathon</CardTitle></CardHeader>
          <CardContent>
            <p className="text-muted-foreground whitespace-pre-wrap leading-relaxed">{hackathon.description}</p>
            {hackathon.eligibility && hackathon.eligibility.length > 0 && (
              <p className="mt-3 text-sm text-muted-foreground">Open to: <span className="text-foreground capitalize">{hackathon.eligibility.join(", ")}</span></p>
            )}
            {(() => {
              const site = safeExternalUrl(hackathon.website_url) || safeExternalUrl(hackathon.external_url);
              return site ? (
                <a href={site} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 text-sm text-primary hover:underline">
                  Organiser's page <ExternalLink className="h-3 w-3" />
                </a>
              ) : null;
            })()}
          </CardContent>
        </Card>
      </motion.div>

      {hosted && <RegistrationPanel hackathon={hackathon} isOrganizer={isOrganizer} />}
      {hosted && <HostedSections hackathonId={hackathon.id} signedIn={!!user} />}

      {hackathon.tags && hackathon.tags.length > 0 && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }}>
          <Card>
            <CardHeader><CardTitle>Topics & Tags</CardTitle></CardHeader>
            <CardContent>
              <div className="flex flex-wrap gap-2">
                {hackathon.tags.map((tag) => <Badge key={tag} variant="secondary">{tag}</Badge>)}
              </div>
            </CardContent>
          </Card>
        </motion.div>
      )}

      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
        <Card>
          <CardHeader><CardTitle>Timeline</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-4">
              {hackathon.registration_deadline && (
                <div className="flex items-start gap-3">
                  <div className="w-2 h-2 rounded-full bg-primary mt-2" />
                  <div><p className="font-medium text-sm">Registration Deadline</p><p className="text-sm text-muted-foreground">{format(new Date(hackathon.registration_deadline), "MMMM d, yyyy")}</p></div>
                </div>
              )}
              <div className="flex items-start gap-3">
                <div className="w-2 h-2 rounded-full bg-success mt-2" />
                <div><p className="font-medium text-sm">Start Date</p><p className="text-sm text-muted-foreground">{format(new Date(hackathon.start_date), "MMMM d, yyyy")}</p></div>
              </div>
              <div className="flex items-start gap-3">
                <div className="w-2 h-2 rounded-full bg-destructive mt-2" />
                <div><p className="font-medium text-sm">End Date</p><p className="text-sm text-muted-foreground">{format(new Date(hackathon.end_date), "MMMM d, yyyy")}</p></div>
              </div>
            </div>
          </CardContent>
        </Card>
      </motion.div>

      {prize && !hosted && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 }}>
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><DollarSign className="h-5 w-5 text-primary" />Prizes</CardTitle></CardHeader>
            <CardContent><p className="text-2xl font-bold text-foreground">{prize}</p></CardContent>
          </Card>
        </motion.div>
      )}

      <div id="teams" className="scroll-mt-20 space-y-4">
        <TeamsPanel hackathonId={hackathon.id} teamSizeMax={hackathon.team_size_max} over={ended} />
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0"><CardTitle>Looking for teammates</CardTitle><div className="flex flex-wrap gap-2">{user && <Button asChild variant="outline"><Link to={myPostsHref()}>My posts</Link></Button>}<TeammatePostButton hackathons={[{ id: hackathon.id, title: hackathon.title }]} defaultHackathonId={hackathon.id} /></div></CardHeader>
          <CardContent>
            <TeammateBoard hackathonId={hackathon.id} />
            {!user && <p className="mt-3 text-sm text-muted-foreground"><Link to="/auth" state={{ from: location }} className="font-medium text-primary hover:underline">Sign in</Link> to post your own search or respond to one.</p>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
