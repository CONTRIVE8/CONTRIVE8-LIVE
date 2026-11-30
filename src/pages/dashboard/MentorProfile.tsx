import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowLeft, Briefcase, Calendar, CheckCircle, ExternalLink, Flag, Loader2, MapPin, MessageSquare, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMentorProfile, useMentorReviewsPublic, useReportReview } from "@/hooks/useMentorPlatform";
import { useNavigateToMessage } from "@/hooks/useNavigateToMessage";
import { ConnectButton } from "@/components/connections/ConnectButton";
import { LearningCard } from "@/components/learning/LearningCard";
import { BookDialog } from "@/components/mentor/ContactDialogs";
import { MentorBackground } from "@/components/mentor/MentorBackground";
import { PersonAvatar, QueryState, Stars } from "@/components/mentor/MentorUi";
import { formatWhen, openStatus, ratingText } from "@/lib/mentorPlatform";
import { formatDistanceToNow } from "date-fns";
import { storyPath, storyTypeLabel } from "@/lib/stories";

export default function MentorProfile() {
  const { mentorId } = useParams();
  const navigate = useNavigate();
  const q = useMentorProfile(mentorId);
  const reviews = useMentorReviewsPublic(q.data?.id);
  const report = useReportReview();
  const { navigateToMessage } = useNavigateToMessage();
  const [dialog, setDialog] = useState<null | "book">(null);
  const [reporting, setReporting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const m = q.data;

  const notFound = q.isError && /not found/i.test((q.error as Error)?.message ?? "");
  if (notFound) {
    return (
      <div className="py-20 text-center">
        <Users className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
        <h2 className="text-xl font-semibold">Mentor not found</h2>
        <p className="text-sm text-muted-foreground">They may no longer be available.</p>
        <Button variant="link" onClick={() => navigate("/dashboard/mentors")}>Back to Find Mentor</Button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Button variant="ghost" size="sm" onClick={() => navigate("/dashboard/mentors")} className="gap-2"><ArrowLeft className="h-4 w-4" /> Find Mentor</Button>
      <QueryState query={q} skeletonRows={3}>
        {m && (() => {
          const st = openStatus(m);
          const blocked = m.my.blocked;
          return (
            <>
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
                <Card>
                  <CardContent className="p-6">
                    <div className="flex flex-col items-start gap-5 sm:flex-row">
                      <PersonAvatar person={m} className="h-20 w-20 ring-2 ring-primary/10" />
                      <div className="flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h1 className="text-2xl font-bold">{m.name}</h1>
                          <CheckCircle className="h-5 w-5 text-success" aria-label="Approved mentor" />
                          <Badge variant="outline" className={m.availability === "unavailable" ? "border-0 bg-muted text-muted-foreground" : "border-0 bg-success/10 text-success"}>{m.availability === "unavailable" ? "Unavailable" : "Available"}</Badge>
                        </div>
                        {m.username && <p className="-mt-1 text-sm text-muted-foreground">@{m.username}</p>}
                        {m.headline && <p className="text-muted-foreground">{m.headline}</p>}
                        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                          {m.location && <span className="flex items-center gap-1"><MapPin className="h-3 w-3" />{m.location}</span>}
                          {m.years_experience ? <span className="flex items-center gap-1"><Briefcase className="h-3 w-3" />{m.years_experience} years</span> : null}
                          <span className="flex items-center gap-1"><Stars value={m.rating ?? 0} size="h-3 w-3" />{ratingText(m.rating, m.total_reviews)}</span>
                        </div>
                        <Badge className={`border-0 ${st.open ? "bg-success/10 text-success" : "bg-muted text-muted-foreground"}`}>{st.label}</Badge>
                      </div>
                    </div>

                    {m.is_me ? (
                      <p className="mt-6 rounded-lg bg-muted/60 p-3 text-sm">This is how students see your profile. <Link className="underline" to="/dashboard/mentor/profile">Edit it</Link></p>
                    ) : (
                      <div className="mt-6 space-y-3">
                        {blocked && <p role="status" className="rounded-lg bg-muted/60 p-3 text-sm">This mentor isn't accepting contact from you.</p>}
                        <div className="flex flex-wrap gap-3">
                          <Button onClick={() => setDialog("book")} className="gap-2"><Calendar className="h-4 w-4" />Book a Session</Button>
                          <Button variant="outline" onClick={() => navigateToMessage(m.user_id)} disabled={blocked} className="gap-2"><MessageSquare className="h-4 w-4" />Message</Button>
                          <ConnectButton targetUserId={m.user_id} variant="outline" name={m.name} />
                        </div>
                        <ul className="space-y-0.5 text-xs text-muted-foreground">
                          {!m.bookable && <li>{m.availability === "unavailable" ? "This mentor isn't accepting new requests right now." : "No open times are published right now."} Open Book a Session to see why, or message them.</li>}
                          <li>Booking sends a request. It is only confirmed once the mentor approves it.</li>
                        </ul>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </motion.div>

              {m.bio && <Card><CardHeader><CardTitle>About</CardTitle></CardHeader><CardContent><p className="whitespace-pre-wrap leading-relaxed text-muted-foreground">{m.bio}</p></CardContent></Card>}

              <MentorBackground mentorId={m.id} />

              <Card>
                <CardHeader><CardTitle>Expertise &amp; experience</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  {m.specialization && <div><p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Mentorship approach</p><p className="text-sm">{m.specialization}</p></div>}
                  {m.years_experience ? <p className="text-sm">{m.years_experience} years of experience</p> : null}
                  <div className="flex flex-wrap gap-2">{m.expertise.map((e) => <Badge key={e} variant="secondary">{e}</Badge>)}</div>
                  {(m.skills ?? []).length > 0 && <div><p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Skills</p><div className="flex flex-wrap gap-2">{(m.skills ?? []).map((e) => <Badge key={e} variant="outline">{e}</Badge>)}</div></div>}
                  <div className="flex flex-wrap gap-3 text-sm">
                    {m.linkedin_url && <a className="inline-flex items-center gap-1 underline" href={m.linkedin_url} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink className="h-3 w-3" />LinkedIn</a>}
                    {m.website_url && <a className="inline-flex items-center gap-1 underline" href={m.website_url} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink className="h-3 w-3" />Website</a>}
                  </div>
                </CardContent>
              </Card>

              {m.learning.length > 0 && (
                <Card>
                  <CardHeader className="flex-row items-center justify-between space-y-0"><CardTitle>Learning by {m.name.split(" ")[0]}</CardTitle><Button asChild variant="ghost" size="sm"><Link to="/dashboard/learning">Open Learning</Link></Button></CardHeader>
                  <CardContent className="grid gap-4 sm:grid-cols-2">{m.learning.map((c) => <LearningCard key={c.id} item={c} compact />)}</CardContent>
                </Card>
              )}

              {m.stories.length > 0 && (
                <Card>
                  <CardHeader className="flex-row items-center justify-between space-y-0"><CardTitle>Stories &amp; experiences</CardTitle><Button asChild variant="ghost" size="sm"><Link to={`/dashboard/mentors/stories?mentor=${m.id}`}>See all</Link></Button></CardHeader>
                  <CardContent className="space-y-4">
                    {m.stories.map((s) => (
                      <Link key={s.id} to={storyPath(s.id)} className="block rounded-lg bg-muted/50 p-4 transition-colors hover:bg-muted">
                        <div className="mb-2 flex items-center gap-2"><Badge variant="outline">{storyTypeLabel(s.story_type)}</Badge><span className="text-xs text-muted-foreground">{formatDistanceToNow(new Date(s.created_at), { addSuffix: true })}</span></div>
                        <h4 className="font-medium">{s.title}</h4>
                        <p className="mt-1 line-clamp-3 text-sm text-muted-foreground">{s.excerpt}</p>
                      </Link>
                    ))}
                  </CardContent>
                </Card>
              )}

              <Card>
                <CardHeader><CardTitle>Reviews</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  <QueryState query={reviews} empty={(reviews.data ?? []).length === 0} emptyTitle="No reviews yet" emptyHint="Reviews appear after people rate a completed session with this mentor." skeletonRows={2}>
                    {(reviews.data ?? []).map((r) => (
                      <div key={r.id} className="space-y-1 rounded-lg border p-3">
                        <div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{r.reviewer.name}</span><Stars value={r.rating} /></div>
                        {r.body && <p className="text-sm">{r.body}</p>}
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>{formatWhen(r.created_at)}</span>
                          {!r.mine && !m.is_me && <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => { setReason(""); setReporting(r.id); }}><Flag className="h-3 w-3" />Report</button>}
                        </div>
                      </div>
                    ))}
                  </QueryState>
                </CardContent>
              </Card>

              {dialog === "book" && <BookDialog mentor={m} onClose={() => setDialog(null)} />}
            </>
          );
        })()}
      </QueryState>

      <Dialog open={!!reporting} onOpenChange={(o) => !o && setReporting(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Report this review</DialogTitle><DialogDescription>Tell the moderators what is wrong with it. Only they see your report.</DialogDescription></DialogHeader>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} aria-label="What is wrong?" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setReporting(null)}>Cancel</Button>
            <Button disabled={reason.trim().length < 3 || report.isPending} onClick={() => reporting && report.mutate({ id: reporting, reason }, { onSuccess: () => setReporting(null) })}>{report.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Send report</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
