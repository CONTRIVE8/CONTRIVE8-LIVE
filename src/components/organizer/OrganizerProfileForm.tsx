import { useState } from "react";
import { FileText, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ORG_TYPES, profileProblems, profileSaveProblems, profileState, type ProfileInput } from "@/lib/organizerRules";
import { useOrganizerProfile, type OrganizerProfile } from "@/hooks/useOrganizer";
import { useToast } from "@/hooks/use-toast";

const STATE_BADGE = { incomplete: "Incomplete", complete: "Ready to submit events", verified: "Verified" } as const;

/**
 * The organizer profile. It can be saved at any time, even half-filled ("Save draft"); it has to be complete before a hackathon is submitted
 * (the database checks that again). Only the type of proof asked for depends on the kind of organizer.
 */
export default function OrganizerProfileForm({ initial, onSaved, submitLabel = "Save organizer profile" }: { initial: OrganizerProfile | null; onSaved?: () => void; submitLabel?: string }) {
  const { save, uploadSupportingDocument } = useOrganizerProfile();
  const { toast } = useToast();
  const [v, setV] = useState<ProfileInput>({
    org_name: initial?.org_name ?? "", org_type: initial?.org_type ?? "", contact_name: initial?.contact_name ?? "", description: initial?.description ?? "", website: initial?.website ?? "",
    social_links: (initial?.social_links ?? []).join("\n"), contact_email: initial?.contact_email ?? "", contact_phone: initial?.contact_phone ?? "", city: initial?.city ?? "", previous_events: initial?.previous_events ?? "",
  });
  const [doc, setDoc] = useState<{ path: string | null; name: string | null }>({ path: initial?.supporting_doc_path ?? null, name: initial?.supporting_doc_name ?? null });
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState<Record<string, string | undefined>>({});
  const set = (k: keyof ProfileInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const next = { ...v, [k]: e.target.value }; setV(next); if (Object.keys(err).length) setErr(profileSaveProblems(next));
  };
  const missing = profileProblems(v, !!doc.path);
  const state = profileState(v, !!initial?.is_verified, !!doc.path);

  const persist = (e?: React.FormEvent) => {
    e?.preventDefault();
    const x = profileSaveProblems(v); setErr(x); if (Object.keys(x).length) return;
    save.mutate({ ...v, supporting_doc_path: doc.path, supporting_doc_name: doc.name }, { onSuccess: () => onSaved?.() });
  };
  const pickDoc = async (f?: File) => {
    if (!f) return;
    setUploading(true);
    try { const path = await uploadSupportingDocument(f); setDoc({ path, name: f.name.slice(0, 200) }); toast({ title: "Document attached", description: "Save the profile to keep it. Only you and admins can open it." }); }
    catch (e) { toast({ variant: "destructive", title: "Couldn't upload that file", description: e instanceof Error ? e.message : "Try again" }); }
    finally { setUploading(false); }
  };
  const field = (id: keyof ProfileInput, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, required = false) => (
    <div className="space-y-1.5"><Label htmlFor={`op-${id}`}>{label}{required && <span className="text-destructive" aria-hidden> *</span>}</Label>
      <Input id={`op-${id}`} value={v[id]} onChange={set(id)} aria-invalid={!!err[id]} aria-describedby={err[id] ? `op-${id}-e` : undefined} {...props} />
      {err[id] && <p id={`op-${id}-e`} role="alert" className="text-xs text-destructive">{err[id]}</p>}</div>
  );
  const strong = ["company", "startup", "college", "ngo", "nonprofit"].includes(v.org_type);
  return (
    <form onSubmit={persist} className="space-y-4" noValidate>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" data-testid="profile-state">{STATE_BADGE[state]}</Badge>
        <span className="text-xs text-muted-foreground">You can save at any time. To submit a hackathon the profile must be complete.</span>
      </div>
      {field("org_name", "Organization name", { maxLength: 100, placeholder: "e.g. SRMCEM Tech Club" }, true)}
      <div className="space-y-1.5"><Label htmlFor="op-org_type">Type of organizer <span className="text-destructive" aria-hidden>*</span></Label>
        <select id="op-org_type" value={v.org_type} onChange={set("org_type")} aria-invalid={!!err.org_type} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">Select…</option>{ORG_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select>
        {err.org_type && <p role="alert" className="text-xs text-destructive">{err.org_type}</p>}</div>
      <div className="space-y-1.5"><Label htmlFor="op-description">About your organization</Label><Textarea id="op-description" rows={4} maxLength={2000} value={v.description} onChange={set("description")} placeholder="Who you are and the events you run (at least 20 characters)" />
        {err.description && <p role="alert" className="text-xs text-destructive">{err.description}</p>}</div>
      <div className="grid gap-4 sm:grid-cols-2">
        {field("contact_name", "Contact person", { maxLength: 100 })}{field("contact_email", "Official contact email", { type: "email" })}
        {field("contact_phone", "Contact phone (optional)", { type: "tel", maxLength: 20, placeholder: "+91 98765 43210" })}{field("city", "City", { maxLength: 80 })}
        {field("website", "Website", { type: "url", placeholder: "https://…" })}
      </div>
      <div className="space-y-1.5"><Label htmlFor="op-social_links">Social links (one per line, up to 6)</Label><Textarea id="op-social_links" rows={3} value={v.social_links} onChange={set("social_links")} placeholder={"https://linkedin.com/company/…\nhttps://instagram.com/…"} />
        {err.social_links && <p role="alert" className="text-xs text-destructive">{err.social_links}</p>}</div>
      <div className="space-y-1.5"><Label htmlFor="op-previous_events">Events you have run before</Label><Textarea id="op-previous_events" rows={3} maxLength={2000} value={v.previous_events} onChange={set("previous_events")} placeholder="Names, dates, attendance, links. This helps a reviewer trust your event." /></div>
      <div className="space-y-1.5">
        <Label htmlFor="op-doc">Supporting document {strong ? "(or a website above)" : "(optional)"}</Label>
        <p className="text-xs text-muted-foreground">PDF up to 10 MB: a registration certificate, college letter, or similar. {strong ? "Companies, startups, colleges and NGOs need this or a website." : "Individuals and student communities do not need one."} It stays private: only you and admins can open it.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Input id="op-doc" type="file" accept="application/pdf" className="max-w-xs" onChange={(e) => pickDoc(e.target.files?.[0])} disabled={uploading} />
          {uploading && <Loader2 className="h-4 w-4 animate-spin" />}
          {doc.path && <span className="inline-flex items-center gap-1 text-xs"><FileText className="h-3.5 w-3.5" />{doc.name ?? "Attached"} <button type="button" className="text-destructive underline" onClick={() => setDoc({ path: null, name: null })}>remove</button></span>}
        </div>
      </div>
      {state === "incomplete" && Object.keys(missing).length > 0 && (
        <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-xs" data-testid="profile-missing"><p className="font-medium mb-1">Still needed before you can submit a hackathon:</p><ul className="list-disc pl-4 space-y-0.5">{Object.values(missing).map((m) => <li key={m}>{m}</li>)}</ul></div>
      )}
      <p className="text-xs text-muted-foreground">You do not need to be verified to host. An admin checks your organization together with your first hackathon when they review it, and a Verified badge appears once they do.</p>
      <Button type="submit" disabled={save.isPending || uploading}>{save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}{submitLabel}</Button>
    </form>
  );
}
