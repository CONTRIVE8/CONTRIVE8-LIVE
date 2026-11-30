import { Calendar, Clock, Globe2, MapPin, Users } from "lucide-react";
import { format } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { bannerUrl } from "@/hooks/useOrganizer";
import { BENEFIT_OPTIONS, isHttpUrl, splitLinks, type SubmissionDraft } from "@/lib/organizerRules";

const f = (v: string, p: string) => { const d = v ? new Date(v) : null; return d && !isNaN(+d) ? format(d, p) : "—"; };

/** What participants will see, built from the form itself (nothing is saved or published by looking at it). */
export default function EventPreview({ d, organizer }: { d: SubmissionDraft; organizer: string }) {
  const img = bannerUrl(d.banner_path);
  return (
    <div className="space-y-4 text-sm" data-testid="event-preview">
      {img && <img src={img} alt="" className="w-full max-h-56 object-cover rounded-lg border border-border" />}
      <div className="flex flex-wrap gap-2"><Badge variant="outline" className="capitalize gap-1"><Globe2 className="h-3 w-3" />{d.mode}</Badge>{d.prize_pool_text && <Badge variant="outline">{d.prize_pool_text}</Badge>}{d.is_student_only && <Badge variant="outline">Students only</Badge>}{d.is_beginner_friendly && <Badge variant="outline">Beginner friendly</Badge>}{d.themes.map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}</div>
      <div><h2 className="text-2xl font-bold">{d.title || "Untitled hackathon"}</h2>{d.tagline && <p className="text-muted-foreground">{d.tagline}</p>}<p className="text-muted-foreground">Organized by <span className="text-foreground font-medium">{organizer}</span></p></div>
      <div className="grid gap-2 sm:grid-cols-2">
        <span className="flex items-center gap-2"><Calendar className="h-4 w-4 text-muted-foreground" />{f(d.start_date, "MMM d, yyyy")} – {f(d.end_date, "MMM d, yyyy")}</span>
        {(d.venue || d.city) && <span className="flex items-center gap-2"><MapPin className="h-4 w-4 text-muted-foreground" />{[d.venue, d.city].filter(Boolean).join(", ")}</span>}
        {d.registration_mode === "platform" && <span className="flex items-center gap-2"><Clock className="h-4 w-4 text-muted-foreground" />Registration closes {f(d.registration_deadline, "MMM d, yyyy h:mm a")}</span>}
        <span className="flex items-center gap-2"><Users className="h-4 w-4 text-muted-foreground" />Teams of {d.team_size_min}–{d.team_size_max}{d.allows_solo ? " · solo allowed" : ""}{d.max_participants ? ` · ${d.max_participants} places` : ""}</span>
      </div>
      {(d.timezone || d.country || d.state) && <p className="text-xs text-muted-foreground">{[d.city, d.state, d.country].filter(Boolean).join(", ")}{d.timezone ? ` · times in ${d.timezone}` : ""}{d.registration_start ? ` · registration opens ${f(d.registration_start, "MMM d, yyyy h:mm a")}` : ""}{d.results_date ? ` · results ${f(d.results_date, "MMM d, yyyy")}` : ""}</p>}
      {d.category && <Badge variant="secondary">{d.category}</Badge>}
      {d.mode !== "offline" && d.online_instructions && <div><h3 className="font-semibold mb-1">Taking part online</h3><p className="whitespace-pre-wrap text-muted-foreground">{d.online_instructions}</p></div>}
      <Card><CardContent className="p-4 whitespace-pre-wrap text-muted-foreground">{d.description || "No description yet."}</CardContent></Card>
      {d.prizes.length > 0 && <div><h3 className="font-semibold mb-1">Prizes</h3><ul className="space-y-1">{d.prizes.map((p, i) => <li key={i}>{p.title}{p.amount ? `, ${p.amount}` : ""}</li>)}</ul></div>}
      {d.problem_statements.length > 0 && <div><h3 className="font-semibold mb-1">Problem statements</h3><ol className="list-decimal pl-5 space-y-1">{d.problem_statements.map((p, i) => <li key={i}>{p.title}</li>)}</ol></div>}
      {d.prize_terms && <div><h3 className="font-semibold mb-1">Prize terms</h3><p className="whitespace-pre-wrap text-muted-foreground">{d.prize_terms}</p></div>}
      {d.benefits.length > 0 && <p><span className="font-semibold">Also offered:</span> {d.benefits.map((b) => BENEFIT_OPTIONS.find((o) => o.key === b)?.label ?? b).join(", ")}{d.benefits_note ? ` (${d.benefits_note})` : ""}</p>}
      {(d.participation_fee || d.age_restrictions || d.prerequisites) && <p className="text-muted-foreground">{[d.participation_fee && `Fee: ${d.participation_fee}`, d.age_restrictions && `Age: ${d.age_restrictions}`, d.prerequisites && `Prerequisites: ${d.prerequisites}`].filter(Boolean).join(" · ")}</p>}
      {d.judging_criteria && <div><h3 className="font-semibold mb-1">Judging criteria</h3><p className="whitespace-pre-wrap text-muted-foreground">{d.judging_criteria}</p></div>}
      {d.submission_requirements && <div><h3 className="font-semibold mb-1">What to submit</h3><p className="whitespace-pre-wrap text-muted-foreground">{d.submission_requirements}</p></div>}
      {d.accessibility && <div><h3 className="font-semibold mb-1">Accessibility</h3><p className="whitespace-pre-wrap text-muted-foreground">{d.accessibility}</p></div>}
      {d.code_of_conduct && <div><h3 className="font-semibold mb-1">Code of conduct</h3><p className="whitespace-pre-wrap text-muted-foreground">{d.code_of_conduct}</p></div>}
      {(isHttpUrl(d.event_website) || splitLinks(d.social_links).some(isHttpUrl)) && <p className="space-x-3">{isHttpUrl(d.event_website) && <a className="text-primary underline" href={d.event_website.trim()} target="_blank" rel="noopener noreferrer nofollow">Event website</a>}{splitLinks(d.social_links).filter(isHttpUrl).map((u) => <a key={u} className="text-primary underline" href={u} target="_blank" rel="noopener noreferrer nofollow">{new URL(u).hostname}</a>)}</p>}
      {d.rules && <div><h3 className="font-semibold mb-1">Rules</h3><p className="whitespace-pre-wrap text-muted-foreground">{d.rules}</p></div>}
      {d.faqs.length > 0 && <div><h3 className="font-semibold mb-1">FAQs</h3><ul className="space-y-2">{d.faqs.map((q, i) => <li key={i}><p className="font-medium">{q.q}</p><p className="text-muted-foreground">{q.a}</p></li>)}</ul></div>}
      {d.registration_mode === "platform" && d.custom_questions.length > 0 && <div><h3 className="font-semibold mb-1">Registration asks</h3><ul className="list-disc pl-5">{d.custom_questions.map((q) => <li key={q.id}>{q.label}{q.required ? " *" : ""}</li>)}</ul></div>}
      {d.registration_mode === "external" && <p className="text-muted-foreground">Registration happens on {d.external_url || "your own link"}.</p>}
    </div>
  );
}
