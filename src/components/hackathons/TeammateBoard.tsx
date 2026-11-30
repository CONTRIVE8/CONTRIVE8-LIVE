import { useEffect, useState } from "react";
import { Loader2, Radar, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { DEFAULT_FILTERS, PAGE, useTeammateList, type TeammateFilters } from "@/hooks/useTeammateBoard";
import { KINDS, SORTS, splitList } from "@/lib/teammateRules";
import { PostCard } from "./teammates/PostCard";
import { PostFormDialog } from "./teammates/PostFormDialog";
import { MyPosts } from "./teammates/MyPosts";
import { Alerts } from "./teammates/Alerts";

export function EmptyRadar({ label }: { label: string }) {
  return (
    <div className="text-center py-16 border border-dashed border-border/60 rounded-md bg-card/30">
      <Radar className="h-10 w-10 text-muted-foreground/60 mx-auto mb-3" />
      <p className="text-sm text-muted-foreground">{label}</p>
    </div>
  );
}

const sel = "mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

function Browse({ hackathonId, hackathons, initialHackathon }: { hackathonId?: string; hackathons: Array<{ id: string; title: string }>; initialHackathon?: string }) {
  const { user } = useAuth();
  const [f, setF] = useState<TeammateFilters>({ ...DEFAULT_FILTERS, hackathon: hackathonId ?? initialHackathon ?? "" });
  const [search, setSearch] = useState(""); const [skillText, setSkillText] = useState("");
  // A new hackathon from the address bar (the registration shortcut) re-targets the filter.
  useEffect(() => { if (!hackathonId && initialHackathon) setF((p) => ({ ...p, hackathon: initialHackathon, page: 0 })); }, [initialHackathon, hackathonId]);
  // Typing is debounced so the database is asked once the person pauses.
  useEffect(() => {
    const t = setTimeout(() => setF((p) => (p.search === search.trim() && p.skills.join("|") === splitList(skillText).join("|") ? p : { ...p, search: search.trim(), skills: splitList(skillText), page: 0 })), 300);
    return () => clearTimeout(t);
  }, [search, skillText]);
  const set = (patch: Partial<TeammateFilters>) => setF((p) => ({ ...p, ...patch, page: patch.page ?? 0 }));
  const q = useTeammateList(f);
  const d = q.data; const total = d?.total ?? 0; const pages = Math.max(1, Math.ceil(total / PAGE));
  const active = !!(f.search || f.skills.length || f.role || f.kind !== "any" || f.minMatch || (!hackathonId && f.hackathon));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3" role="search">
        <div className="sm:col-span-2 relative">
          <Label className="text-xs" htmlFor="tb-search">Search</Label>
          <Search className="h-4 w-4 absolute left-3 bottom-3 text-muted-foreground" aria-hidden />
          <Input id="tb-search" className="pl-9 mt-1" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Headline, message, skill or role" />
        </div>
        {!hackathonId && (
          <div><Label className="text-xs" htmlFor="tb-hack">Hackathon</Label>
            <select id="tb-hack" className={sel} value={f.hackathon} onChange={(e) => set({ hackathon: e.target.value })}><option value="">All hackathons</option>{hackathons.map((h) => <option key={h.id} value={h.id}>{h.title}</option>)}</select></div>
        )}
        <div><Label className="text-xs" htmlFor="tb-skills">Skills (any of)</Label><Input id="tb-skills" className="mt-1" value={skillText} onChange={(e) => setSkillText(e.target.value)} placeholder="React, Figma" /></div>
        <div><Label className="text-xs" htmlFor="tb-role">Role</Label><Input id="tb-role" className="mt-1" value={f.role} onChange={(e) => set({ role: e.target.value })} placeholder="Designer" /></div>
        <div><Label className="text-xs" htmlFor="tb-kind">Type</Label>
          <select id="tb-kind" className={sel} value={f.kind} onChange={(e) => set({ kind: e.target.value as TeammateFilters["kind"] })}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div><Label className="text-xs" htmlFor="tb-sort">Sort by</Label>
          <select id="tb-sort" className={sel} value={f.sort} onChange={(e) => set({ sort: e.target.value as TeammateFilters["sort"] })}>
            {SORTS.filter(([v]) => v !== "match" || user).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        {user && (
          <div><Label className="text-xs" htmlFor="tb-min">Minimum match</Label>
            <select id="tb-min" className={sel} value={f.minMatch} onChange={(e) => set({ minMatch: Number(e.target.value) })}>{[0, 25, 50, 75, 100].map((n) => <option key={n} value={n}>{n ? `${n}% or more` : "Any"}</option>)}</select></div>
        )}
        {active && <div className="flex items-end"><Button variant="ghost" onClick={() => { setSearch(""); setSkillText(""); setF({ ...DEFAULT_FILTERS, hackathon: hackathonId ?? "" }); }}>Clear filters</Button></div>}
      </div>

      {user && d && !d.has_skills && <p className="text-xs text-muted-foreground rounded-lg border border-border p-3">Add skills to your profile to see how well each post matches you.</p>}

      {q.isLoading ? <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" /></div>
        : q.error ? <div role="alert" className="text-center py-10 space-y-3"><p className="text-sm text-destructive">Could not load teammate posts.</p><Button variant="outline" onClick={() => q.refetch()}>Try again</Button></div>
        : !d?.items.length ? <EmptyRadar label={active ? "No posts match these filters." : "No open teammate searches yet. Be the first to post."} />
        : (
          <>
            <p className="text-xs text-muted-foreground" aria-live="polite">{total} post{total === 1 ? "" : "s"}</p>
            <div className={`grid grid-cols-1 md:grid-cols-2 gap-4 ${q.isFetching ? "opacity-70" : ""}`}>
              {d.items.map((p) => <PostCard key={p.id} post={p} signedIn={!!user} showHackathon={!hackathonId} />)}
            </div>
            {pages > 1 && (
              <div className="flex items-center justify-center gap-3 pt-2">
                <Button variant="outline" size="sm" disabled={f.page === 0} onClick={() => set({ page: f.page - 1 })}>Previous</Button>
                <span className="text-xs text-muted-foreground">Page {f.page + 1} of {pages}</span>
                <Button variant="outline" size="sm" disabled={f.page + 1 >= pages} onClick={() => set({ page: f.page + 1 })}>Next</Button>
              </div>
            )}
          </>
        )}
    </div>
  );
}

/**
 * The teammate board. On a hackathon's own page (`hackathonId`) it shows just that hackathon's posts; on the HackRadar tab it
 * has filters, paging, "My posts" and saved alerts. Everything is read and changed through database functions.
 */
export function TeammateBoard({ hackathonId, hackathons = [], initialHackathon, view = "browse", onViewChange }: { hackathonId?: string; hackathons?: Array<{ id: string; title: string }>; initialHackathon?: string; view?: string; onViewChange?: (v: string) => void }) {
  const { user } = useAuth();
  const [local, setLocal] = useState(view);
  useEffect(() => setLocal(view), [view]);
  if (hackathonId || !user) return <Browse hackathonId={hackathonId} hackathons={hackathons} initialHackathon={initialHackathon} />;
  return (
    <Tabs value={local} onValueChange={(v) => { setLocal(v); onViewChange?.(v); }}>
      <TabsList><TabsTrigger value="browse">Browse</TabsTrigger><TabsTrigger value="mine" data-testid="tab-my-posts">My posts</TabsTrigger><TabsTrigger value="alerts">Alerts</TabsTrigger></TabsList>
      <TabsContent value="browse" className="mt-4"><Browse hackathons={hackathons} initialHackathon={initialHackathon} /></TabsContent>
      <TabsContent value="mine" className="mt-4"><MyPosts hackathons={hackathons} /></TabsContent>
      <TabsContent value="alerts" className="mt-4"><Alerts hackathons={hackathons} /></TabsContent>
    </Tabs>
  );
}

/** "Find teammates": post a search for a hackathon you pick from the list. The database enforces the limits and ownership. */
export function TeammatePostButton({ hackathons, defaultHackathonId }: { hackathons: Array<{ id: string; title: string }>; defaultHackathonId?: string }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  if (!user) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)} className="gap-2"><Users className="h-4 w-4" /> Find teammates</Button>
      <PostFormDialog open={open} onOpenChange={setOpen} hackathons={hackathons} defaultHackathonId={defaultHackathonId} />
    </>
  );
}
