import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";
import { useHackathonTeams } from "@/hooks/useHackTeams";
import { useLinkVisibility, useTeammateActions, type MyPost } from "@/hooks/useTeammateBoard";
import { LIMITS, LINK_VISIBILITY, postProblem, splitList } from "@/lib/teammateRules";

/** Create or edit a teammate post. Every limit is re-checked by the database; the hints here only save a round trip. */
export function PostFormDialog({ open, onOpenChange, hackathons, defaultHackathonId, post }: {
  open: boolean; onOpenChange: (o: boolean) => void; hackathons: Array<{ id: string; title: string }>; defaultHackathonId?: string; post?: MyPost | null;
}) {
  const { user, profile } = useAuth();
  const actions = useTeammateActions();
  const vis = useLinkVisibility();
  const editing = !!post;
  const [hackathonId, setHackathonId] = useState(""); const [headline, setHeadline] = useState(""); const [message, setMessage] = useState("");
  const [skills, setSkills] = useState(""); const [roles, setRoles] = useState(""); const [rolePref, setRolePref] = useState(""); const [avail, setAvail] = useState("");
  const [github, setGithub] = useState(""); const [portfolio, setPortfolio] = useState(""); const [linkTeam, setLinkTeam] = useState(true); const [spots, setSpots] = useState("1");
  const [visibility, setVisibility] = useState("signed_in"); const [error, setError] = useState<string | null>(null);

  // Fill the form each time it opens: the post being edited, or a blank form pre-filled with the profile's own links.
  useEffect(() => {
    if (!open) return;
    setError(null);
    setHackathonId(post?.hackathon_id ?? defaultHackathonId ?? ""); setHeadline(post?.headline ?? ""); setMessage(post?.message ?? "");
    setSkills((post?.skills ?? []).join(", ")); setRoles((post?.roles ?? []).join(", ")); setRolePref(post?.role_preference ?? ""); setAvail(post?.availability ?? "");
    setGithub(post ? post.github_url ?? "" : profile?.github_url ?? ""); setPortfolio(post ? post.portfolio_url ?? "" : profile?.portfolio_url ?? "");
    setLinkTeam(true); setSpots(String(post?.spots_needed ?? 1));
  }, [open, post, defaultHackathonId, profile?.github_url, profile?.portfolio_url]);
  useEffect(() => { if (vis.data) setVisibility(vis.data); }, [vis.data, open]);

  const teams = useHackathonTeams(!editing && hackathonId ? hackathonId : undefined);
  const ownTeam = !editing && teams.myTeam && user && teams.myTeam.owner_id === user.id ? teams.myTeam : null;
  const hasTeam = editing ? !!post?.team_id : !!ownTeam && linkTeam;
  const busy = actions.create.isPending || actions.update.isPending || actions.linksVisibility.isPending;

  const submit = async () => {
    const sk = splitList(skills); const rl = splitList(roles);
    const spotsN = hasTeam ? Number(spots) : null;
    const bad = postProblem({ hackathonId, headline, message, skills: sk, roles: rl, spots: spotsN, hasTeam });
    if (bad) { setError(bad); return; }
    setError(null);
    const base = { hackathon: hackathonId, headline: headline.trim(), message: message.trim() || null, skills: sk, roles: rl, rolePreference: rolePref.trim() || null, availability: avail.trim() || null, spots: spotsN, github: github.trim() || null, portfolio: portfolio.trim() || null };
    try {
      if (visibility !== vis.data) await actions.linksVisibility.mutateAsync(visibility);
      if (editing) await actions.update.mutateAsync({ id: post!.id, ...base, team: null });
      else await actions.create.mutateAsync({ ...base, team: ownTeam && linkTeam ? ownTeam.id : null });
      onOpenChange(false);
    } catch { /* the hook already showed the database's message */ }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit your post" : "Post a teammate search"}</DialogTitle>
          <DialogDescription>Say which hackathon you are joining and who you are looking for. Required skills drive the match % other people see.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label className="text-xs" htmlFor="tp-hack">Hackathon</Label>
            <select id="tp-hack" value={hackathonId} disabled={editing} onChange={(e) => setHackathonId(e.target.value)} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-60">
              <option value="">Choose a hackathon…</option>
              {hackathons.map((h) => <option key={h.id} value={h.id}>{h.title}</option>)}
            </select>
          </div>
          <div>
            <Label className="text-xs" htmlFor="tp-headline">Headline</Label>
            <Input id="tp-headline" value={headline} maxLength={LIMITS.headline} onChange={(e) => setHeadline(e.target.value)} placeholder="Looking for a designer + ML engineer" />
          </div>
          <div>
            <Label className="text-xs" htmlFor="tp-skills">Skills you need (comma-separated, up to {LIMITS.skills})</Label>
            <Input id="tp-skills" value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="React, PyTorch, Figma" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs" htmlFor="tp-roles">Roles you need</Label>
              <Input id="tp-roles" value={roles} onChange={(e) => setRoles(e.target.value)} placeholder="Designer, Backend" />
            </div>
            <div>
              <Label className="text-xs" htmlFor="tp-role">Your role</Label>
              <Input id="tp-role" value={rolePref} maxLength={LIMITS.rolePreference} onChange={(e) => setRolePref(e.target.value)} placeholder="Full-stack engineer" />
            </div>
          </div>
          <div>
            <Label className="text-xs" htmlFor="tp-avail">Availability</Label>
            <Input id="tp-avail" value={avail} maxLength={LIMITS.availability} onChange={(e) => setAvail(e.target.value)} placeholder="Evenings IST, full weekend" />
          </div>
          <div>
            <Label className="text-xs" htmlFor="tp-msg">Message</Label>
            <Textarea id="tp-msg" value={message} maxLength={LIMITS.message} onChange={(e) => setMessage(e.target.value)} placeholder="What you want to build, prior experience, vibe…" />
          </div>
          {(ownTeam || (editing && post?.team_id)) && (
            <div className="rounded-lg border border-border p-3 space-y-2">
              {ownTeam && (
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={linkTeam} onChange={(e) => setLinkTeam(e.target.checked)} />Let people apply to my team "{ownTeam.name}"</label>
              )}
              {hasTeam && (
                <div>
                  <Label className="text-xs" htmlFor="tp-spots">Spots you are recruiting for</Label>
                  <Input id="tp-spots" type="number" min={1} value={spots} onChange={(e) => setSpots(e.target.value)} className="w-24" />
                  <p className="text-[11px] text-muted-foreground mt-1">The post closes by itself when the team fills up.</p>
                </div>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><Label className="text-xs" htmlFor="tp-gh">GitHub link</Label><Input id="tp-gh" type="url" value={github} onChange={(e) => setGithub(e.target.value)} placeholder="https://github.com/you" /></div>
            <div><Label className="text-xs" htmlFor="tp-pf">Portfolio link</Label><Input id="tp-pf" type="url" value={portfolio} onChange={(e) => setPortfolio(e.target.value)} placeholder="https://…" /></div>
          </div>
          <div>
            <Label className="text-xs" htmlFor="tp-vis">Who can see these links on the board</Label>
            <select id="tp-vis" value={visibility} onChange={(e) => setVisibility(e.target.value)} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
              {LINK_VISIBILITY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <p className="text-[11px] text-muted-foreground mt-1">Applies to all your posts. It is enforced by the database, not just hidden on screen.</p>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={busy} onClick={submit}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : editing ? "Save changes" : "Publish post"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
