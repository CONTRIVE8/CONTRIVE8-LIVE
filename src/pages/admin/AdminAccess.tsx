import { useMemo, useState } from "react";
import { ShieldCheck, ShieldOff, ShieldAlert, UserPlus, RotateCcw, Search } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, formatWhen } from "@/components/admin/AdminUI";
import { PrivilegeDialog, type PrivilegeTarget } from "@/components/admin/PrivilegeDialog";
import { useAdminRoster, useAdminUsers } from "@/hooks/useAdmin";
import type { PrivilegeAction } from "@/lib/adminApi";

type Pending = { action: PrivilegeAction; target: PrivilegeTarget } | null;

/** Who has admin power, and the protected way to change that. Every change asks for a typed confirmation, a reason and the admin's password. */
export default function AdminAccess() {
  const roster = useAdminRoster();
  const [pending, setPending] = useState<Pending>(null);
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const candidates = useAdminUsers({ search, role: "all", status: "active", limit: 8, offset: 0 });

  const data = roster.data;
  const adminIds = useMemo(() => new Set([...(data?.admins ?? []).map((a) => a.id), ...(data?.suspended ?? []).map((a) => a.id)]), [data]);
  const lastActive = (data?.active_admins ?? 0) <= 1;

  return (
    <div className="space-y-6">
      <PageHeader icon={ShieldCheck} section="People & access" title="Admin Access"
        description="Admin power is sensitive. Every change here needs a typed confirmation, a written reason and your password, and is saved in the activity log. The other admins and the person are notified." />

      {roster.error ? <ErrorBlock error={roster.error} onRetry={() => void roster.refetch()} />
        : roster.isLoading || !data ? <LoadingBlock rows={3} label="Loading admins" /> : (
        <>
          <Card className="border-border/50">
            <CardHeader><CardTitle>Active admins ({data.active_admins})</CardTitle>
              <CardDescription>{lastActive ? "There is only one active admin. That person cannot be suspended or removed, so the platform always has someone in charge." : "Suspending keeps the account and can be undone. Removing returns the person to their everyday role."}</CardDescription></CardHeader>
            <CardContent>
              {data.admins.length === 0 ? <EmptyBlock title="No admins found" /> : (
                <ul className="divide-y divide-border">
                  {data.admins.map((a) => {
                    const me = a.id === data.me;
                    return (
                      <li key={a.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium truncate">{a.name || a.username || "Member"} {me && <Badge variant="outline" className="ml-1">You</Badge>}</p>
                          {a.username && <p className="text-xs text-muted-foreground">@{a.username}</p>}
                        </div>
                        <div className="flex gap-2">
                          <Button size="sm" variant="outline" disabled={lastActive} title={lastActive ? "The last active admin cannot be suspended" : undefined} onClick={() => setPending({ action: "suspend", target: { id: a.id, name: a.name, username: a.username } })}><ShieldAlert className="h-4 w-4 mr-1.5" />Suspend</Button>
                          <Button size="sm" variant="destructive" disabled={lastActive} title={lastActive ? "The last active admin cannot be removed" : undefined} onClick={() => setPending({ action: "revoke", target: { id: a.id, name: a.name, username: a.username } })}><ShieldOff className="h-4 w-4 mr-1.5" />{me ? "Step down" : "Remove"}</Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          {data.suspended.length > 0 && (
            <Card className="border-border/50">
              <CardHeader><CardTitle>Suspended admins ({data.suspended.length})</CardTitle><CardDescription>They have no admin powers until reinstated.</CardDescription></CardHeader>
              <CardContent><ul className="divide-y divide-border">
                {data.suspended.map((a) => (
                  <li key={a.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0"><p className="font-medium truncate">{a.name || a.username || "Member"}</p>
                      <p className="text-xs text-muted-foreground">Suspended {formatWhen(a.suspended_at)}{a.reason ? `, “${a.reason}”` : ""}</p></div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => setPending({ action: "reinstate", target: { id: a.id, name: a.name, username: a.username } })}><RotateCcw className="h-4 w-4 mr-1.5" />Reinstate</Button>
                      <Button size="sm" variant="destructive" onClick={() => setPending({ action: "revoke", target: { id: a.id, name: a.name, username: a.username } })}><ShieldOff className="h-4 w-4 mr-1.5" />Remove</Button>
                    </div>
                  </li>
                ))}
              </ul></CardContent>
            </Card>
          )}

          <Card className="border-border/50">
            <CardHeader><CardTitle>Grant admin access</CardTitle><CardDescription>Find the person, then confirm. Only active accounts can be made admins.</CardDescription></CardHeader>
            <CardContent className="space-y-3">
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); }}>
                <div className="relative flex-1"><Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden />
                  <Input aria-label="Find a member" placeholder="Name, @username or email" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" /></div>
                <Button type="submit" variant="outline">Search</Button>
              </form>
              {!search ? <p className="text-sm text-muted-foreground">Search for someone to see them here.</p>
                : candidates.isLoading ? <LoadingBlock rows={2} label="Searching" />
                : candidates.error ? <ErrorBlock error={candidates.error} onRetry={() => void candidates.refetch()} />
                : (candidates.data?.rows.length ?? 0) === 0 ? <EmptyBlock title="No one matches" hint="Check the spelling or try their @username." />
                : <ul className="divide-y divide-border">{candidates.data!.rows.map((u) => (
                    <li key={u.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0"><p className="font-medium truncate">{u.full_name || "Member"}</p><p className="text-xs text-muted-foreground truncate">{u.username ? `@${u.username}` : u.email}</p></div>
                      {adminIds.has(u.id) ? <Badge variant="secondary">Already an admin</Badge>
                        : <Button size="sm" onClick={() => setPending({ action: "grant", target: { id: u.id, name: u.full_name, username: u.username } })}><UserPlus className="h-4 w-4 mr-1.5" />Make admin</Button>}
                    </li>))}</ul>}
            </CardContent>
          </Card>

          <Card className="border-border/50"><CardContent className="p-5 text-sm text-muted-foreground space-y-1.5">
            <p><b className="text-foreground">Emergency recovery.</b> If no admin can sign in, the database owner can restore access from the Supabase SQL editor with <code>admin_bootstrap_first_admin('their@email')</code>; it is not available from the app. It also lifts any suspension.</p>
            <p><b className="text-foreground">Records.</b> Grants, suspensions, reinstatements, removals and refused attempts are kept in the Activity Log as critical entries. Nobody can edit or delete them.</p>
          </CardContent></Card>
        </>
      )}

      {pending && <PrivilegeDialog action={pending.action} target={pending.target} onClose={() => setPending(null)} />}
    </div>
  );
}
