import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";

interface Details {
  organization?: string; job_title?: string; industry?: string; industries?: string[];
  experience?: Record<string, string>[]; education?: Record<string, string>[]; certifications?: Record<string, string>[]; achievements?: string;
  languages?: string[]; formats?: string[]; audiences?: string[]; approach?: string; outcomes?: string; availability_notes?: string; links?: { label?: string; url: string }[];
}
const FORMAT: Record<string, string> = { online: "Online", in_person: "In person" };

/** The professional background a mentor submitted. Public-safe only: the database function never returns email, notes or documents. */
export function MentorBackground({ mentorId }: { mentorId: string | undefined }) {
  const q = useQuery({
    queryKey: ["mentor-public-details", mentorId], enabled: !!mentorId, staleTime: 5 * 60_000,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc("mentor_public_details", { _mentor_id: mentorId });
      if (error) throw error;
      return (data ?? {}) as Details;
    },
  });
  const d = q.data;
  if (!d || Object.keys(d).length === 0) return null;   // mentors approved before the fuller application simply have no extra section
  const exp = d.experience ?? []; const edu = d.education ?? []; const certs = d.certifications ?? []; const links = (d.links ?? []).filter((l) => /^https?:\/\//i.test(l.url));
  const chips = (xs?: string[]) => (xs && xs.length ? <div className="flex flex-wrap gap-1.5">{xs.map((x) => <Badge key={x} variant="secondary" className="font-normal">{x}</Badge>)}</div> : null);
  const Block = ({ title, children }: { title: string; children: React.ReactNode }) => children ? <div className="space-y-1.5"><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>{children}</div> : null;
  return (
    <Card>
      <CardHeader><CardTitle>Background</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        <Block title="Current role">{[d.job_title, d.organization].filter(Boolean).join(" at ") || null}</Block>
        <Block title="Industries">{chips([...(d.industry ? [d.industry] : []), ...(d.industries ?? [])])}</Block>
        {exp.length > 0 && <Block title="Experience"><ul className="space-y-2">{exp.map((x, i) => <li key={i}><p className="font-medium">{[x.role, x.company].filter(Boolean).join(" at ")}</p>{(x.start || x.end) && <p className="text-xs text-muted-foreground">{x.start || "?"} – {x.end || "Present"}</p>}{x.description && <p className="whitespace-pre-wrap text-muted-foreground">{x.description}</p>}</li>)}</ul></Block>}
        {edu.length > 0 && <Block title="Education"><ul className="space-y-1">{edu.map((x, i) => <li key={i}><span className="font-medium">{x.institution}</span><span className="text-muted-foreground">{[x.degree, x.field, x.year].filter(Boolean).length ? ` · ${[x.degree, x.field, x.year].filter(Boolean).join(" · ")}` : ""}</span></li>)}</ul></Block>}
        {certs.length > 0 && <Block title="Certifications"><ul className="space-y-1">{certs.map((x, i) => <li key={i}><span className="font-medium">{x.name}</span><span className="text-muted-foreground">{[x.issuer, x.year].filter(Boolean).length ? ` · ${[x.issuer, x.year].filter(Boolean).join(" · ")}` : ""}</span></li>)}</ul></Block>}
        <Block title="Achievements">{d.achievements ? <p className="whitespace-pre-wrap text-muted-foreground">{d.achievements}</p> : null}</Block>
        <Block title="Mentors">{chips(d.audiences)}</Block>
        <Block title="Languages">{chips(d.languages)}</Block>
        <Block title="Formats">{chips((d.formats ?? []).map((f) => FORMAT[f] ?? f))}</Block>
        <Block title="How they mentor">{d.approach ? <p className="whitespace-pre-wrap text-muted-foreground">{d.approach}</p> : null}</Block>
        <Block title="What you can achieve">{d.outcomes ? <p className="whitespace-pre-wrap text-muted-foreground">{d.outcomes}</p> : null}</Block>
        {links.length > 0 && <Block title="Links"><div className="flex flex-col gap-1">{links.map((l, i) => <a key={i} className="break-all underline" href={l.url} target="_blank" rel="noopener noreferrer nofollow">{l.label || l.url}</a>)}</div></Block>}
      </CardContent>
    </Card>
  );
}
