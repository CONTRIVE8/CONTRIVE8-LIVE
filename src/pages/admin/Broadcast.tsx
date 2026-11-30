import { useEffect, useRef, useState } from "react";
import { Megaphone, Send, Bell } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { ConfirmDialog, EmptyBlock, ErrorBlock, LoadingBlock, PageHeader } from "@/components/admin/AdminUI";
import { useBroadcastAudience, useBroadcastHistory, useSendBroadcast } from "@/hooks/useAdmin";
import { AUDIENCE_ROLES, LARGE_AUDIENCE, newSendKey } from "@/lib/adminUtils";

export default function Broadcast() {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [roles, setRoles] = useState<string[]>(["all"]);
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");
  // one key per message: if a send fails or the page is re-submitted, the server delivers it only once
  const key = useRef(newSendKey());
  useEffect(() => { key.current = newSendKey(); }, [title, body, roles]);

  const audience = useBroadcastAudience(roles);
  const history = useBroadcastHistory();
  const send = useSendBroadcast();
  const count = audience.data;
  const large = (count ?? 0) >= LARGE_AUDIENCE;
  const titleOk = title.trim().length >= 3 && title.trim().length <= 120;
  const bodyOk = body.trim().length >= 3 && body.trim().length <= 2000;
  const canSend = titleOk && bodyOk && roles.length > 0 && count != null && count > 0 && !send.isPending;

  const toggle = (r: string) => setRoles((cur) => {
    if (r === "all") return ["all"];
    const without = cur.filter((x) => x !== "all");
    const next = without.includes(r) ? without.filter((x) => x !== r) : [...without, r];
    return next;
  });

  return (
    <div className="space-y-6">
      <PageHeader icon={Megaphone} section="Intelligence" title="Broadcast" description="Send an in-app notification to everyone in the chosen groups. Suspended accounts are skipped." />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border-border/50">
          <CardHeader><CardTitle>Compose</CardTitle><CardDescription>Delivered as a notification inside CONTRIVE8 (not by email)</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="bc-title">Title</Label><Input id="bc-title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What is this about?" /><p className="text-xs text-muted-foreground">{title.trim().length}/120</p></div>
            <div className="space-y-1.5"><Label htmlFor="bc-body">Message</Label><Textarea id="bc-body" rows={5} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write the announcement" /><p className="text-xs text-muted-foreground">{body.trim().length}/2000</p></div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Who receives it</legend>
              <div className="flex flex-wrap gap-2">
                {AUDIENCE_ROLES.map((r) => (
                  <button key={r} type="button" aria-pressed={roles.includes(r)} onClick={() => toggle(r)}
                    className={`px-3 py-1.5 rounded-full text-sm border capitalize transition-colors focus:outline-none focus-visible:ring-2 ring-ring ${roles.includes(r) ? "bg-primary text-primary-foreground border-primary" : "border-border hover:bg-secondary"}`}>{r === "all" ? "Everyone" : r}</button>
                ))}
              </div>
              <p className="text-sm" aria-live="polite">{roles.length === 0 ? <span className="text-destructive">Pick at least one group.</span> : audience.isLoading ? "Counting…" : audience.error ? <span className="text-destructive">Could not count the audience.</span> : <>This reaches <b>{count}</b> {count === 1 ? "person" : "people"} right now.</>}</p>
            </fieldset>
            <Button disabled={!canSend} onClick={() => { setTyped(""); setConfirm(true); }}><Send className="h-4 w-4 mr-2" />Review and send</Button>
          </CardContent>
        </Card>

        <Card className="border-border/50">
          <CardHeader><CardTitle>Preview</CardTitle><CardDescription>How it appears in a member's notifications</CardDescription></CardHeader>
          <CardContent>
            <div className="rounded-md border border-border p-4 flex gap-3 bg-secondary/20">
              <div className="p-2 rounded-lg bg-primary/10 text-primary h-fit"><Bell className="h-4 w-4" aria-hidden /></div>
              <div className="min-w-0"><p className="font-semibold text-sm break-words">{title.trim() || "Your title"}</p><p className="text-sm text-muted-foreground whitespace-pre-wrap break-words">{body.trim() || "Your message will appear here."}</p><p className="text-xs text-muted-foreground mt-2">just now</p></div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="border-border/50">
        <CardHeader><CardTitle>Sent broadcasts</CardTitle><CardDescription>The number is how many notifications were really created</CardDescription></CardHeader>
        <CardContent>
          {history.error ? <ErrorBlock error={history.error} onRetry={() => void history.refetch()} /> : history.isLoading ? <LoadingBlock rows={3} />
            : (history.data?.length ?? 0) === 0 ? <EmptyBlock icon={Megaphone} title="Nothing has been broadcast yet" />
            : <ul className="divide-y divide-border">{history.data!.map((b) => (
                <li key={b.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold">{b.title}</p>
                    <Badge variant="outline" className="text-[10px]">{b.status === "legacy" ? `${b.recipients_count} recipients (older, delivery not recorded)` : `${b.delivered_count} delivered`}</Badge>
                    <Badge variant="secondary" className="text-[10px] capitalize">{(b.target_roles?.length ? b.target_roles : ["everyone"]).join(", ")}</Badge>
                    <span className="ml-auto text-xs text-muted-foreground">{formatDistanceToNow(new Date(b.created_at), { addSuffix: true })}</span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 break-words">{b.body}</p>
                </li>))}</ul>}
        </CardContent>
      </Card>

      {confirm && (
        <ConfirmDialog open onOpenChange={(o) => !o && setConfirm(false)} busy={send.isPending} title={`Send to ${count} ${count === 1 ? "person" : "people"}?`} confirmLabel="Send broadcast" destructive={large}
          description="It cannot be unsent. If this window is submitted twice, people still receive it only once."
          onConfirm={() => { if (large && typed.trim().toUpperCase() !== "SEND") return; send.mutate({ title, body, roles, key: key.current }, { onSuccess: () => { setConfirm(false); setTitle(""); setBody(""); setRoles(["all"]); } }); }}>
          {large && (
            <div className="space-y-1.5"><Label htmlFor="bc-type">This is a large audience. Type SEND to confirm.</Label><Input id="bc-type" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
              {typed.trim().toUpperCase() !== "SEND" && typed.length > 0 && <p className="text-xs text-muted-foreground">Type the word SEND, then press the button.</p>}</div>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
