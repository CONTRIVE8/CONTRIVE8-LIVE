import { useState } from "react";
import { ExternalLink, FileText, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { signedDocumentUrl } from "@/hooks/useMentorApplicationDocs";
import type { DocRef } from "@/lib/mentorApplication";

/** The submitted application, field by field. Used by the applicant's status page, the review screen and the admin review page. */
export interface ApplicationView {
  full_name?: string | null; headline?: string | null; organization?: string | null; job_title?: string | null; industry?: string | null; location?: string | null;
  professional_email?: string | null; linkedin_url?: string | null; links?: { label?: string; url: string }[] | null;
  years_experience?: number | string | null; bio?: string | null; expertise_areas?: string[] | null; skills?: string[] | null; industries?: string[] | null;
  experience?: Record<string, string>[] | null; education?: Record<string, string>[] | null; certifications?: Record<string, string>[] | null; achievements?: string | null;
  audiences?: string[] | null; formats?: string[] | null; languages?: string[] | null; availability_notes?: string | null; outcomes?: string | null; approach?: string | null;
  motivation?: string | null; documents?: DocRef[] | null; declaration_accepted_at?: string | null;
}

const FORMAT_LABEL: Record<string, string> = { online: "Online", in_person: "In person" };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      <div className="space-y-3 rounded-lg border bg-card/50 p-4">{children}</div>
    </section>
  );
}
const NotProvided = () => <span className="italic text-muted-foreground">Not provided</span>;
function Row({ label, children, empty }: { label: string; children?: React.ReactNode; empty?: boolean }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[11rem_1fr] sm:gap-4">
      <dt className="text-sm font-medium">{label}</dt>
      <dd className="min-w-0 whitespace-pre-wrap break-words text-sm text-muted-foreground">{empty ? <NotProvided /> : children}</dd>
    </div>
  );
}
const has = (v: string | null | undefined) => !!v && v.trim() !== "";
function Chips({ items }: { items?: string[] | null }) {
  if (!items || items.length === 0) return <NotProvided />;
  return <span className="flex flex-wrap gap-1.5">{items.map((i) => <Badge key={i} variant="secondary" className="font-normal">{i}</Badge>)}</span>;
}
function SafeLink({ url, label }: { url: string; label?: string }) {
  const ok = /^https?:\/\//i.test(url);
  if (!ok) return <span>{label ? `${label}: ` : ""}{url}</span>;
  return <a className="inline-flex items-center gap-1 break-all underline" href={url} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink className="h-3 w-3 shrink-0" />{label ? `${label} – ` : ""}{url}</a>;
}

export function ApplicationDetails({ a, canOpenDocuments = true }: { a: ApplicationView; canOpenDocuments?: boolean }) {
  const { toast } = useToast();
  const [opening, setOpening] = useState<string | null>(null);
  const open = async (d: DocRef) => {
    setOpening(d.path);
    try { const url = await signedDocumentUrl(d.path); window.open(url, "_blank", "noopener,noreferrer"); }
    catch (e) { toast({ title: "Could not open the document", description: e instanceof Error ? e.message : "Try again.", variant: "destructive" }); }
    finally { setOpening(null); }
  };
  const experience = a.experience ?? []; const education = a.education ?? []; const certs = a.certifications ?? []; const links = a.links ?? []; const docs = a.documents ?? [];
  const mb = (s?: string) => (s && Number(s) > 0 ? ` · ${(Number(s) / 1024 / 1024).toFixed(1)} MB` : "");
  return (
    <div className="space-y-6">
      <Section title="Basic information">
        <dl className="space-y-3">
          <Row label="Full name" empty={!has(a.full_name)}>{a.full_name}</Row>
          <Row label="Headline" empty={!has(a.headline)}>{a.headline}</Row>
          <Row label="Organization" empty={!has(a.organization)}>{a.organization}</Row>
          <Row label="Job title" empty={!has(a.job_title)}>{a.job_title}</Row>
          <Row label="Industry" empty={!has(a.industry)}>{a.industry}</Row>
          <Row label="Location" empty={!has(a.location)}>{a.location}</Row>
          <Row label="Professional email" empty={!has(a.professional_email)}>{a.professional_email}</Row>
          <Row label="LinkedIn" empty={!has(a.linkedin_url)}>{a.linkedin_url && <SafeLink url={a.linkedin_url} />}</Row>
          <Row label="Other links" empty={links.length === 0}>{links.map((l, i) => <div key={i}><SafeLink url={l.url} label={l.label} /></div>)}</Row>
        </dl>
      </Section>

      <Section title="Professional background">
        <dl className="space-y-3">
          <Row label="Years of experience" empty={a.years_experience == null || a.years_experience === ""}>{a.years_experience}</Row>
          <Row label="Professional summary" empty={!has(a.bio)}>{a.bio}</Row>
          <Row label="Areas of expertise"><Chips items={a.expertise_areas} /></Row>
          <Row label="Skills"><Chips items={a.skills} /></Row>
          <Row label="Industry experience"><Chips items={a.industries} /></Row>
          <Row label="Achievements" empty={!has(a.achievements)}>{a.achievements}</Row>
        </dl>
        <div className="space-y-2 pt-1">
          <p className="text-sm font-medium">Work experience</p>
          {experience.length === 0 ? <NotProvided /> : experience.map((x, i) => (
            <div key={i} className="rounded-md border bg-background p-3 text-sm">
              <p className="font-medium">{[x.role, x.company].filter(Boolean).join(" at ") || "Untitled role"}</p>
              {(x.start || x.end) && <p className="text-xs text-muted-foreground">{x.start || "?"} – {x.end || "Present"}</p>}
              {x.description && <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{x.description}</p>}
            </div>
          ))}
        </div>
        <div className="space-y-2 pt-1">
          <p className="text-sm font-medium">Education and qualifications</p>
          {education.length === 0 ? <NotProvided /> : education.map((x, i) => (
            <div key={i} className="rounded-md border bg-background p-3 text-sm">
              <p className="font-medium">{x.institution || "Institution not given"}</p>
              <p className="text-muted-foreground">{[x.degree, x.field, x.year].filter(Boolean).join(" · ") || <NotProvided />}</p>
            </div>
          ))}
        </div>
        <div className="space-y-2 pt-1">
          <p className="text-sm font-medium">Certifications</p>
          {certs.length === 0 ? <NotProvided /> : certs.map((x, i) => (
            <div key={i} className="rounded-md border bg-background p-3 text-sm"><p className="font-medium">{x.name}</p><p className="text-muted-foreground">{[x.issuer, x.year].filter(Boolean).join(" · ")}</p></div>
          ))}
        </div>
      </Section>

      <Section title="Mentorship profile">
        <dl className="space-y-3">
          <Row label="Who they can support"><Chips items={a.audiences} /></Row>
          <Row label="Format"><Chips items={(a.formats ?? []).map((f) => FORMAT_LABEL[f] ?? f)} /></Row>
          <Row label="Languages"><Chips items={a.languages} /></Row>
          <Row label="Availability" empty={!has(a.availability_notes)}>{a.availability_notes}</Row>
          <Row label="What mentees will achieve" empty={!has(a.outcomes)}>{a.outcomes}</Row>
          <Row label="Mentoring approach" empty={!has(a.approach)}>{a.approach}</Row>
          <Row label="Why they want to mentor" empty={!has(a.motivation)}>{a.motivation}</Row>
        </dl>
      </Section>

      <Section title="Supporting documents">
        {docs.length === 0 ? <NotProvided /> : (
          <ul className="space-y-2">
            {docs.map((d) => (
              <li key={d.path} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background p-2.5 text-sm">
                <span className="flex min-w-0 items-center gap-2"><FileText className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="truncate">{d.name}</span><Badge variant="outline" className="shrink-0 font-normal capitalize">{d.kind || "document"}</Badge><span className="shrink-0 text-xs text-muted-foreground">{d.type}{mb(d.size)}</span></span>
                {canOpenDocuments && <Button type="button" size="sm" variant="outline" disabled={opening === d.path} onClick={() => open(d)}>{opening === d.path && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Open</Button>}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
