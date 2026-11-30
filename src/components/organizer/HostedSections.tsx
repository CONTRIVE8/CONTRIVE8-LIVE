import { useState } from "react";
import { Download, ExternalLink, Megaphone, ShieldCheck, Trophy, HelpCircle, ListChecks, CalendarClock, Lightbulb, Loader2 } from "lucide-react";
import { format } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { useToast } from "@/hooks/use-toast";
import { documentLink, useAnnouncements, useHostedDetails, useResults, bannerUrl } from "@/hooks/useOrganizer";
import { safeExternalUrl } from "@/lib/hackradarRules";
import { BENEFIT_OPTIONS, type Faq, type Prize, type Problem, type ScheduleItem } from "@/lib/organizerRules";

const when = (v?: string) => { if (!v) return ""; const d = new Date(v); return isNaN(+d) ? v : format(d, "MMM d, yyyy"); };

/** The extra sections of a hackathon hosted through the Organizer Portal. Rendered on the public and in-app detail pages. */
export default function HostedSections({ hackathonId, signedIn }: { hackathonId: string; signedIn: boolean }) {
  const { data: d, isLoading } = useHostedDetails(hackathonId);
  const ann = useAnnouncements(hackathonId);
  const res = useResults(hackathonId);
  const { toast } = useToast(); const [opening, setOpening] = useState(false);
  if (isLoading || !d) return null;
  const prizes = (d.prizes ?? []) as Prize[]; const problems = (d.problem_statements ?? []) as Problem[]; const faqs = (d.faqs ?? []) as Faq[]; const schedule = (d.schedule ?? []) as ScheduleItem[];
  const site = safeExternalUrl(d.organizer_website);
  const banner = bannerUrl(d.banner_path);

  const openDoc = async () => {
    if (!d.document_path) return; setOpening(true);
    try { window.open(await documentLink(d.document_path), "_blank", "noopener,noreferrer"); }
    catch { toast({ variant: "destructive", title: "Couldn't open the document", description: signedIn ? "Try again in a moment." : "Sign in to download the rules document." }); }
    finally { setOpening(false); }
  };

  return (
    <div className="space-y-6" data-testid="hosted-sections">
      {banner && <img src={banner} alt="" className="w-full max-h-72 object-cover rounded-md border border-border" loading="lazy" />}
      {d.tagline && <p className="text-lg text-foreground/90">{d.tagline}</p>}

      {(res.data?.length ?? 0) > 0 && d.results_published && (
        <Card className="border-warning/40"><CardHeader><CardTitle className="flex items-center gap-2"><Trophy className="h-5 w-5 text-warning" aria-hidden />Results</CardTitle></CardHeader>
          <CardContent><ol className="space-y-2">{res.data!.map((r) => (
            <li key={`${r.rank}-${r.winner}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-lg bg-muted/40 px-3 py-2">
              <span className="font-bold text-primary w-8">#{r.rank}</span><span className="font-medium">{r.winner}</span>
              <span className="text-sm text-muted-foreground">{[r.title, r.team_name, r.prize].filter(Boolean).join(" · ")}</span>{r.note && <span className="w-full text-sm text-muted-foreground pl-11">{r.note}</span>}
            </li>))}</ol></CardContent></Card>
      )}

      {(ann.data?.length ?? 0) > 0 && (
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><Megaphone className="h-5 w-5 text-primary" aria-hidden />Announcements</CardTitle></CardHeader>
          <CardContent className="space-y-3">{ann.data!.map((a) => (
            <article key={a.id} className="rounded-lg border border-border p-3"><div className="flex items-baseline justify-between gap-2"><h3 className="font-medium">{a.title}</h3><time className="text-xs text-muted-foreground shrink-0" dateTime={a.created_at}>{when(a.created_at)}</time></div><p className="mt-1 text-sm text-muted-foreground whitespace-pre-wrap">{a.body}</p></article>))}</CardContent></Card>
      )}

      {(d.category || d.judging_criteria || d.submission_requirements || d.online_instructions || d.accessibility || d.prize_terms || d.code_of_conduct || d.participation_fee || d.age_restrictions || d.prerequisites || (d.benefits?.length ?? 0) > 0 || d.timezone) && (
        <Card data-testid="hosted-more"><CardHeader><CardTitle>Event details</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-muted-foreground">{[d.category, [d.state, d.country].filter(Boolean).join(", "), d.timezone && `Times in ${d.timezone}`, d.registration_start && `Registration opens ${when(d.registration_start)}`, d.results_date && `Results ${when(d.results_date)}`].filter(Boolean).join(" · ")}</p>
            {(d.participation_fee || d.age_restrictions || d.prerequisites) && <p>{[d.participation_fee && `Fee: ${d.participation_fee}`, d.age_restrictions && `Age: ${d.age_restrictions}`, d.prerequisites && `Prerequisites: ${d.prerequisites}`].filter(Boolean).join(" · ")}</p>}
            {(d.benefits?.length ?? 0) > 0 && <p><span className="font-medium">Also offered:</span> {d.benefits!.map((b) => BENEFIT_OPTIONS.find((o) => o.key === b)?.label ?? b).join(", ")}{d.benefits_note ? ` (${d.benefits_note})` : ""}</p>}
            {([["Taking part online", d.online_instructions], ["Judging criteria", d.judging_criteria], ["What to submit", d.submission_requirements], ["Prize terms", d.prize_terms], ["Accessibility", d.accessibility], ["Code of conduct", d.code_of_conduct]] as const).filter(([, v]) => v).map(([t, v]) => <div key={t}><h3 className="font-medium">{t}</h3><p className="text-muted-foreground whitespace-pre-wrap">{v}</p></div>)}
            {(safeExternalUrl(d.event_website) || (d.social_links ?? []).some((u) => safeExternalUrl(u))) && <p className="space-x-3">{safeExternalUrl(d.event_website) && <a href={safeExternalUrl(d.event_website)!} target="_blank" rel="noopener noreferrer nofollow" className="text-primary hover:underline">Event website</a>}{(d.social_links ?? []).filter((u) => safeExternalUrl(u)).map((u) => <a key={u} href={safeExternalUrl(u)!} target="_blank" rel="noopener noreferrer nofollow" className="text-primary hover:underline">{new URL(u).hostname}</a>)}</p>}
          </CardContent></Card>
      )}

      {prizes.length > 0 && (
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><Trophy className="h-5 w-5 text-primary" aria-hidden />Prizes</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">{prizes.map((p, i) => (
            <div key={i} className="rounded-lg border border-border p-3"><p className="font-medium">{p.title}</p>{p.amount && <p className="text-lg font-bold text-primary">{p.amount}</p>}{p.description && <p className="text-sm text-muted-foreground mt-1">{p.description}</p>}</div>))}</CardContent></Card>
      )}

      {d.eligibility_text && <Card><CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary" aria-hidden />Eligibility</CardTitle></CardHeader><CardContent><p className="text-sm text-muted-foreground whitespace-pre-wrap">{d.eligibility_text}</p></CardContent></Card>}

      {problems.length > 0 && (
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><Lightbulb className="h-5 w-5 text-primary" aria-hidden />Problem statements</CardTitle></CardHeader>
          <CardContent className="space-y-3">{problems.map((p, i) => <div key={i}><p className="font-medium">{i + 1}. {p.title}</p>{p.description && <p className="text-sm text-muted-foreground whitespace-pre-wrap">{p.description}</p>}</div>)}</CardContent></Card>
      )}

      {schedule.length > 0 && (
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><CalendarClock className="h-5 w-5 text-primary" aria-hidden />Schedule</CardTitle></CardHeader>
          <CardContent><ol className="space-y-3 border-l border-border pl-4">{schedule.map((s, i) => <li key={i}><p className="font-medium">{s.title}{s.date && <span className="ml-2 text-xs font-normal text-muted-foreground">{when(s.date)}</span>}</p>{s.description && <p className="text-sm text-muted-foreground">{s.description}</p>}</li>)}</ol></CardContent></Card>
      )}

      {(d.rules || d.document_path) && (
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><ListChecks className="h-5 w-5 text-primary" aria-hidden />Rules</CardTitle></CardHeader>
          <CardContent className="space-y-3">{d.rules && <p className="text-sm text-muted-foreground whitespace-pre-wrap">{d.rules}</p>}
            {d.document_path && <Button variant="outline" size="sm" onClick={openDoc} disabled={opening} className="gap-2">{opening ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" aria-hidden />}{d.document_name || "Download the rules (PDF)"}</Button>}</CardContent></Card>
      )}

      {faqs.length > 0 && (
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><HelpCircle className="h-5 w-5 text-primary" aria-hidden />FAQs</CardTitle></CardHeader>
          <CardContent><Accordion type="single" collapsible>{faqs.map((f, i) => <AccordionItem key={i} value={`f${i}`}><AccordionTrigger className="text-left">{f.q}</AccordionTrigger><AccordionContent className="text-muted-foreground whitespace-pre-wrap">{f.a}</AccordionContent></AccordionItem>)}</Accordion></CardContent></Card>
      )}

      <Card><CardHeader><CardTitle>About the organizer</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm">
          <p className="flex flex-wrap items-center gap-2"><span className="font-medium text-base">{d.organizer_name}</span>{d.organizer_verified && <Badge className="bg-success/10 text-success border-0 gap-1"><ShieldCheck className="h-3 w-3" aria-hidden />Verified organizer</Badge>}{d.organizer_type && <Badge variant="outline" className="capitalize">{d.organizer_type}</Badge>}</p>
          {d.organizer_description && <p className="text-muted-foreground whitespace-pre-wrap">{d.organizer_description}</p>}
          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">{site && <a href={site} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">Website <ExternalLink className="h-3 w-3" aria-hidden /></a>}{d.contact_email && <a href={`mailto:${d.contact_email}`} className="text-primary hover:underline">{d.contact_email}</a>}</div>
        </CardContent></Card>
    </div>
  );
}
