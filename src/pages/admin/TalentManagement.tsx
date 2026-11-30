import { useEffect, useState } from "react";
import { UserCheck, Star, StarOff, Trash2, Search } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog, EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, PaginationBar } from "@/components/admin/AdminUI";
import { BulkBar, BulkResultDialog, PageSizePicker, toggleId } from "@/components/admin/BulkTools";
import { ExportCsvButton } from "@/components/admin/ExportCsvButton";
import { useBulkTalents, useTalentList } from "@/hooks/useAdmin";
import type { BulkResult, TalentBulkAction } from "@/lib/adminApi";

const SORTS = [{ v: "created_at", label: "Newest" }, { v: "updated_at", label: "Recently updated" }, { v: "name", label: "Name" }, { v: "title", label: "Headline" }, { v: "experience", label: "Experience" }, { v: "availability", label: "Availability" }] as const;

export default function TalentManagement() {
  const [searchInput, setSearchInput] = useState(""); const [q, setQ] = useState("");
  const [availability, setAvailability] = useState("all"); const [featured, setFeatured] = useState("all"); const [workType, setWorkType] = useState("all");
  const [sort, setSort] = useState<string>("created_at"); const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [size, setSize] = useState<number>(25); const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [action, setAction] = useState<TalentBulkAction | null>(null);
  const [typed, setTyped] = useState("");
  const [result, setResult] = useState<BulkResult | null>(null);
  useEffect(() => { const t = setTimeout(() => { setQ(searchInput); setOffset(0); }, 350); return () => clearTimeout(t); }, [searchInput]);
  useEffect(() => { setTyped(""); }, [action]);

  const filters = { q, availability, featured, work_type: workType };
  const { data, isLoading, isFetching, error, refetch } = useTalentList({ filters, sort, dir, limit: size, offset });
  const rows = data?.rows ?? [];
  const bulk = useBulkTalents();
  const names = new Map(rows.map((t) => [t.id, t.name || t.title]));
  const active = !!q || availability !== "all" || featured !== "all" || workType !== "all";
  const allOnPage = rows.length > 0 && rows.every((t) => selected.has(t.id));
  const change = (set: (v: string) => void) => (v: string) => { set(v); setOffset(0); setSelected(new Set()); };
  const reset = () => { setSearchInput(""); setQ(""); setAvailability("all"); setFeatured("all"); setWorkType("all"); setOffset(0); setSelected(new Set()); };
  const deleting = action === "delete";
  const count = selected.size;
  const word = count === 1 ? "profile" : "profiles";

  return (
    <div className="space-y-6">
      <PageHeader icon={UserCheck} section="Management" title="Talent Management" description="Feature standout profiles or remove ones that break the rules. Removal needs a reason and a typed confirmation, and the person is told." />
      <Card className="border-border/50"><CardContent className="p-4 space-y-3">
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1"><Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden /><Input aria-label="Search talents" placeholder="Search name, @username, headline or skill" className="pl-9" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} /></div>
          <ExportCsvButton dataset="talents" filters={filters} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <Select value={availability} onValueChange={change(setAvailability)}><SelectTrigger aria-label="Availability"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Any availability</SelectItem><SelectItem value="available">Available</SelectItem><SelectItem value="open">Open to offers</SelectItem><SelectItem value="not_available">Not available</SelectItem></SelectContent></Select>
          <Select value={featured} onValueChange={change(setFeatured)}><SelectTrigger aria-label="Featured"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Featured or not</SelectItem><SelectItem value="true">Featured</SelectItem><SelectItem value="false">Not featured</SelectItem></SelectContent></Select>
          <Select value={workType} onValueChange={change(setWorkType)}><SelectTrigger aria-label="Work type"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Any work type</SelectItem><SelectItem value="remote">Remote</SelectItem><SelectItem value="onsite">On-site</SelectItem><SelectItem value="hybrid">Hybrid</SelectItem><SelectItem value="full-time">Full-time</SelectItem><SelectItem value="part-time">Part-time</SelectItem><SelectItem value="freelance">Freelance</SelectItem></SelectContent></Select>
          <Select value={sort} onValueChange={(v) => { setSort(v); setOffset(0); }}><SelectTrigger aria-label="Sort by"><SelectValue /></SelectTrigger><SelectContent>{SORTS.map((x) => <SelectItem key={x.v} value={x.v}>Sort: {x.label}</SelectItem>)}</SelectContent></Select>
          <Button type="button" variant="outline" aria-label={dir === "asc" ? "Ascending, switch to descending" : "Descending, switch to ascending"} onClick={() => { setDir(dir === "asc" ? "desc" : "asc"); setOffset(0); }}>{dir === "asc" ? "Ascending" : "Descending"}</Button>
          <PageSizePicker value={size} onChange={(n) => { setSize(n); setOffset(0); setSelected(new Set()); }} />
        </div>
        {active && <Button variant="ghost" size="sm" onClick={reset}>Clear filters</Button>}
      </CardContent></Card>

      <BulkBar count={count} onClear={() => setSelected(new Set())}>
        <Button size="sm" variant="outline" disabled={bulk.isPending} onClick={() => setAction("feature")}><Star className="h-4 w-4 mr-1.5" aria-hidden />Feature</Button>
        <Button size="sm" variant="outline" disabled={bulk.isPending} onClick={() => setAction("unfeature")}><StarOff className="h-4 w-4 mr-1.5" aria-hidden />Unfeature</Button>
        <Button size="sm" variant="destructive" disabled={bulk.isPending || count > 25} title={count > 25 ? "Delete at most 25 at a time" : undefined} onClick={() => setAction("delete")}><Trash2 className="h-4 w-4 mr-1.5" aria-hidden />Delete</Button>
      </BulkBar>

      {error ? <ErrorBlock error={error} onRetry={() => void refetch()} /> : isLoading ? <LoadingBlock label="Loading talents" />
        : rows.length === 0 ? <EmptyBlock icon={UserCheck} title={active ? "No talent profiles match" : "No talent profiles yet"} hint={active ? "Try fewer filters." : undefined} />
        : (
          <div className={isFetching ? "opacity-70 transition-opacity" : ""}>
            <label className="flex items-center gap-2 text-sm text-muted-foreground mb-2"><Checkbox checked={allOnPage} onCheckedChange={(c) => setSelected(c ? new Set([...selected, ...rows.map((t) => t.id)]) : new Set([...selected].filter((id) => !rows.some((t) => t.id === id))))} aria-label="Select all on this page" />Select all on this page</label>
            <ul className="space-y-3">{rows.map((t) => (
              <li key={t.id}><Card className="border-border/50"><CardContent className="p-4 flex items-start gap-3">
                <Checkbox className="mt-1" checked={selected.has(t.id)} onCheckedChange={() => setSelected(toggleId(selected, t.id))} aria-label={`Select ${t.name || t.title}`} />
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <p className="font-semibold">{t.name || "Member"}</p>
                    {t.username && <span className="text-xs text-muted-foreground">@{t.username}</span>}
                    {t.is_featured && <Badge className="bg-warning/10 text-warning border-0 text-xs">Featured</Badge>}
                    {t.availability && <Badge variant="outline" className="text-xs capitalize">{t.availability.replace(/_/g, " ")}</Badge>}
                  </div>
                  <p className="text-sm text-muted-foreground">{t.title}</p>
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {t.skills.slice(0, 5).map((s) => <Badge key={s} variant="secondary" className="text-xs">{s}</Badge>)}
                    {t.skills.length > 5 && <Badge variant="secondary" className="text-xs">+{t.skills.length - 5}</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">{t.experience_years ? `${t.experience_years} years experience` : "Experience not listed"}</p>
                </div>
              </CardContent></Card></li>))}
            </ul>
            <PaginationBar total={data?.total ?? 0} offset={offset} size={size} shown={rows.length} onPage={setOffset} disabled={isFetching} />
          </div>
        )}

      {action && (
        <ConfirmDialog open onOpenChange={(o) => !o && setAction(null)} busy={bulk.isPending} destructive={deleting} requireReason={deleting} confirmDisabled={deleting && typed !== "DELETE"}
          title={deleting ? `Delete ${count} talent ${word}?` : `${action === "feature" ? "Feature" : "Unfeature"} ${count} talent ${word}?`}
          confirmLabel={deleting ? "Delete profiles" : action === "feature" ? "Feature" : "Unfeature"} reasonLabel="Reason (the people are told)"
          description={deleting ? "The talent profiles are removed for good. The people keep their accounts. Profiles that cannot be deleted are listed afterwards; the rest are still deleted." : "Each profile is changed on its own; if some cannot be changed you will see which and why."}
          onConfirm={(reason) => {
            if (deleting && typed !== "DELETE") return;
            bulk.mutate({ ids: [...selected], action, reason: reason || undefined, confirm: deleting ? typed : undefined }, { onSuccess: (r) => { setAction(null); setResult(r); setSelected(new Set(r.results.filter((x) => !x.ok).map((x) => x.id))); }, onError: () => setAction(null) });
          }}>
          {deleting && (
            <div className="space-y-1.5">
              <Label htmlFor="talent-del-confirm">Type <b>DELETE</b> to confirm</Label>
              <Input id="talent-del-confirm" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
              {typed !== "DELETE" && <p className="text-xs text-muted-foreground">The Delete button works only when this says DELETE.</p>}
            </div>
          )}
        </ConfirmDialog>
      )}
      <BulkResultDialog result={result} names={names} onClose={() => setResult(null)} />
    </div>
  );
}
