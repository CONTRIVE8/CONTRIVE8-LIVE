import { useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Save, Loader2, AlertTriangle, Lock } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import type { UseMutationResult } from "@tanstack/react-query";
import { isConflictError } from "@/lib/teamWorkspace";

type SaveInput = { section: string; data: Record<string, string>; expectedVersion?: number | null };
interface Meta { version: number; updated_by: string | null; updated_at: string | null }
interface Props {
  details: Record<string, Record<string, string>>;
  saveDetail: UseMutationResult<unknown, Error, SaveInput>;
  /** version / last editor per section, from the database */
  detailMeta?: Record<string, Meta>;
  canEdit?: boolean;
  /** user id -> display name, to say who made the latest change */
  nameOf?: (userId: string | null | undefined) => string | null;
}

type Field = { key: string; label: string; type: "input" | "textarea" };
const toForm = (fields: Field[], data: Record<string, string>) => fields.reduce((acc, f) => ({ ...acc, [f.key]: data?.[f.key] || "" }), {} as Record<string, string>);

/**
 * One section = one shared record. The form remembers which version it was loaded at. If a teammate saves meanwhile:
 *  - untouched form: their text simply appears (no refresh);
 *  - form with my unsaved edits: nothing is overwritten - a banner offers "Load their version" or "Overwrite with mine".
 */
function DetailSection({ section, label, fields, data, meta, onSave, isSaving, canEdit, who }: {
  section: string; label: string; fields: Field[]; data: Record<string, string>; meta?: Meta; canEdit: boolean; who: string | null;
  onSave: (section: string, data: Record<string, string>, expectedVersion: number | null) => Promise<void>; isSaving: boolean;
}) {
  const serverVersion = meta?.version ?? null;
  const [form, setForm] = useState<Record<string, string>>(() => toForm(fields, data));
  const [dirty, setDirty] = useState(false);
  const base = useRef<number | null>(serverVersion);       // the version my form was loaded at
  const adoptNext = useRef(false);                          // my own save is in flight: its new version is mine, not a conflict
  const [conflict, setConflict] = useState(false);

  // a different version arrived from the database
  useEffect(() => {
    if (serverVersion === base.current) return;
    if (adoptNext.current) { base.current = serverVersion; adoptNext.current = false; setConflict(false); }
    else if (!dirty) { setForm(toForm(fields, data)); base.current = serverVersion; setConflict(false); }
    else setConflict(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverVersion]);

  const edit = (key: string, value: string) => { setForm((p) => ({ ...p, [key]: value })); setDirty(true); };
  const save = async (expected: number | null) => {
    adoptNext.current = true;
    try {
      await onSave(section, form, expected);
      setDirty(false); setConflict(false);
    } catch (e) {
      adoptNext.current = false;
      if (isConflictError(e)) setConflict(true);
    }
  };

  const loadTheirs = () => { setForm(toForm(fields, data)); base.current = serverVersion; setDirty(false); setConflict(false); };

  return (
    <Card className="bg-card/80 border-border/50">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <div>
          <CardTitle className="text-lg">{label}</CardTitle>
          {meta?.updated_at && <p className="text-xs text-muted-foreground mt-0.5">Last saved {formatDistanceToNow(new Date(meta.updated_at), { addSuffix: true })}{who ? ` by ${who}` : ""}</p>}
        </div>
        {canEdit ? (
          <Button size="sm" onClick={() => save(base.current ?? serverVersion)} disabled={isSaving || conflict || !dirty}>
            {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4 mr-1" />} Save
          </Button>
        ) : <span className="text-xs text-muted-foreground flex items-center gap-1"><Lock className="h-3.5 w-3.5" /> Read only</span>}
      </CardHeader>
      <CardContent className="space-y-4">
        {conflict && (
          <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm space-y-2" role="alert" data-testid="conflict-banner">
            <p className="flex items-start gap-2"><AlertTriangle className="h-4 w-4 mt-0.5 text-warning shrink-0" /> {who ?? "A teammate"} saved this section while you were editing. Nothing was overwritten.</p>
            <div className="flex gap-2 flex-wrap">
              <Button size="sm" variant="outline" onClick={loadTheirs}>Load their version</Button>
              <Button size="sm" onClick={() => save(serverVersion)} disabled={isSaving}>Overwrite with mine</Button>
            </div>
          </div>
        )}
        {fields.map((f) => (
          <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`${section}-${f.key}`}>{f.label}</Label>
            {f.type === "textarea" ? (
              <Textarea id={`${section}-${f.key}`} value={form[f.key]} onChange={(e) => edit(f.key, e.target.value)} rows={3} className="bg-background" readOnly={!canEdit} />
            ) : (
              <Input id={`${section}-${f.key}`} value={form[f.key]} onChange={(e) => edit(f.key, e.target.value)} className="bg-background" readOnly={!canEdit} />
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function WorkspaceDetails({ details, saveDetail, detailMeta = {}, canEdit = true, nameOf }: Props) {
  const handleSave = async (section: string, data: Record<string, string>, expectedVersion: number | null) => {
    await saveDetail.mutateAsync({ section, data, expectedVersion });
  };

  const sections = [
    { key: "problem_solution", label: "Problem & Solution", fields: [
      { key: "problem", label: "Problem Statement", type: "textarea" as const },
      { key: "solution", label: "Solution", type: "textarea" as const },
      { key: "severity", label: "Problem Severity", type: "input" as const },
      { key: "why_now", label: "Why Now?", type: "textarea" as const },
    ] },
    { key: "target_audience", label: "Target Audience", fields: [
      { key: "primary_users", label: "Primary Users", type: "input" as const },
      { key: "secondary_users", label: "Secondary Users", type: "input" as const },
      { key: "geography", label: "Geography", type: "input" as const },
      { key: "paying_customer", label: "Paying Customer", type: "input" as const },
      { key: "pain_points", label: "Pain Points", type: "textarea" as const },
    ] },
    { key: "business_model", label: "Business Model", fields: [
      { key: "revenue_model", label: "Revenue Model", type: "input" as const },
      { key: "pricing_strategy", label: "Pricing Strategy", type: "input" as const },
      { key: "value_proposition", label: "Value Proposition", type: "textarea" as const },
      { key: "scalability", label: "Scalability", type: "textarea" as const },
    ] },
    { key: "competitors", label: "Competitors", fields: [
      { key: "direct_competitors", label: "Direct Competitors", type: "textarea" as const },
      { key: "indirect_competitors", label: "Indirect Competitors", type: "textarea" as const },
      { key: "usp", label: "Unique Advantage (USP)", type: "textarea" as const },
    ] },
  ];

  return (
    <Tabs defaultValue="problem_solution" className="space-y-4">
      <TabsList className="grid grid-cols-2 lg:grid-cols-4">
        <TabsTrigger value="problem_solution">Problem</TabsTrigger>
        <TabsTrigger value="target_audience">Audience</TabsTrigger>
        <TabsTrigger value="business_model">Business</TabsTrigger>
        <TabsTrigger value="competitors">Competitors</TabsTrigger>
      </TabsList>
      {sections.map((s) => (
        <TabsContent key={s.key} value={s.key}>
          <DetailSection section={s.key} label={s.label} fields={s.fields} data={details[s.key]} meta={detailMeta[s.key]}
            canEdit={canEdit} who={nameOf?.(detailMeta[s.key]?.updated_by) ?? null} onSave={handleSave} isSaving={saveDetail.isPending} />
        </TabsContent>
      ))}
    </Tabs>
  );
}
