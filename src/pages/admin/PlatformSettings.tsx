import { useEffect, useMemo, useState } from "react";
import { Settings, UserPlus, Bell, Shield, Globe, Server, Info, AlertTriangle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { ConfirmDialog, ErrorBlock, LoadingBlock, PageHeader, formatWhen } from "@/components/admin/AdminUI";
import { useEmailOverview, usePlatformSettings, useUpdatePlatformSettings } from "@/hooks/useAdmin";
import type { PlatformSettings as Settings_ } from "@/lib/adminApi";

type BoolKey = "registration_enabled" | "email_notifications_enabled" | "mentor_applications_enabled" | "public_api_enabled" | "maintenance_mode" | "email_general_enabled" | "email_mentor_enabled" | "email_learning_enabled";

const TOGGLES: { key: BoolKey; label: string; icon: typeof Settings; on: string; off: string; note?: string }[] = [
  { key: "registration_enabled", label: "Open registration", icon: UserPlus, on: "New people can create an account.", off: "New sign-ups are refused. Existing members can still sign in." },
  { key: "mentor_applications_enabled", label: "Mentor applications", icon: Shield, on: "People can apply to become a mentor.", off: "The mentor application form is closed. Applications already sent are still reviewed." },
  { key: "public_api_enabled", label: "Public sharing", icon: Globe, on: "Shared post and short links open for signed-out visitors.", off: "Shared links only open for signed-in members.", note: "Controls the public post and short share links that anyone can open without an account." },
  { key: "maintenance_mode", label: "Maintenance mode", icon: Server, on: "Everyone except admins sees the maintenance page. Posting, ideas, SeedShorts, learning uploads, workspaces and mentor booking are refused by the server; reading, sign-in and password recovery keep working.", off: "The platform is running normally.", note: "Enforced in the database, so direct API requests and background jobs are refused too. Admins are never blocked." },
];

const EMAIL_ROWS: { key: BoolKey; label: string; what: string }[] = [
  { key: "email_notifications_enabled", label: "All email (master switch)", what: "Off stops every category below. Security emails are separate." },
  { key: "email_general_enabled", label: "General platform email", what: "Announcements and admin notices sent to members." },
  { key: "email_mentor_enabled", label: "Mentor booking and session email", what: "Requests, decisions, reschedules and reminders about mentor sessions and applications." },
  { key: "email_learning_enabled", label: "Learning email", what: "Learning content decisions: changes requested, hidden, rejected, restored." },
];

function EmailDelivery() {
  const o = useEmailOverview();
  if (o.isLoading) return <p className="py-3 text-sm text-muted-foreground">Loading delivery status…</p>;
  if (o.error || !o.data) return <p className="py-3 text-sm text-muted-foreground">Delivery status is unavailable right now.</p>;
  const d = o.data;
  const week = Object.entries(d.last_7_days);
  const sending = !!d.last_claim_at;
  return (
    <div className="py-3 space-y-1 text-sm" aria-label="Email delivery status">
      <p><b>{d.waiting}</b> waiting in the queue · last 7 days: {week.length ? week.map(([k, v]) => `${v} ${k}`).join(", ") : "nothing sent"}</p>
      <p className="text-muted-foreground">{sending ? `The sender last checked the queue ${formatWhen(d.last_claim_at)}.` : "No email provider is connected yet: emails are queued but nothing has been sent. See docs/ADMIN_IMPROVEMENTS.md to connect one."}{d.last_failure_at ? ` Last failure ${formatWhen(d.last_failure_at)}${d.last_error ? ` (${d.last_error})` : ""}.` : ""}</p>
    </div>
  );
}

export default function PlatformSettings() {
  const { data: saved, isLoading, error, refetch, isFetching } = usePlatformSettings();
  const update = useUpdatePlatformSettings();
  const [draft, setDraft] = useState<Partial<Settings_>>({});
  const [confirm, setConfirm] = useState(false);

  // Start again from the server's copy whenever it changes (after a save, or when another admin saved first).
  useEffect(() => { setDraft({}); }, [saved?.version]);

  const value = <K extends keyof Settings_>(k: K): Settings_[K] => (k in draft ? (draft as Settings_)[k] : saved?.[k]) as Settings_[K];
  const changes = useMemo(() => {
    const c: Record<string, unknown> = {};
    if (!saved) return c;
    for (const k of Object.keys(draft) as (keyof Settings_)[]) {
      const before = k === "maintenance_message" ? (saved[k] ?? "") : saved[k];
      const after = k === "maintenance_message" ? ((draft[k] as string | null) ?? "") : draft[k];
      if (before !== after) c[k] = draft[k];
    }
    return c;
  }, [draft, saved]);
  const changed = Object.keys(changes);
  const turningOnMaintenance = changes.maintenance_mode === true;
  const closingRegistration = changes.registration_enabled === false;

  if (error) return <div className="space-y-6"><PageHeader icon={Settings} section="Management" title="Platform Settings" /><ErrorBlock error={error} onRetry={() => void refetch()} /></div>;
  if (isLoading || !saved) return <div className="space-y-6"><PageHeader icon={Settings} section="Management" title="Platform Settings" /><LoadingBlock rows={5} label="Loading settings" /></div>;

  return (
    <div className="space-y-6">
      <PageHeader icon={Settings} section="Management" title="Platform Settings" description="Switches that change how CONTRIVE8 behaves. A change takes effect only after you save it and the server confirms."
        actions={<Button variant="outline" onClick={() => void refetch()} disabled={isFetching}>Reload</Button>} />

      <Card className="border-border/50">
        <CardHeader>
          <CardTitle>Feature switches</CardTitle>
          <CardDescription>
            {saved.updated_at ? <>Last saved {formatWhen(saved.updated_at)}{saved.updated_by?.name ? ` by ${saved.updated_by.name}` : ""}</> : "Defaults: nothing has been changed yet"}
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {TOGGLES.map((t) => {
            const on = value(t.key) as boolean;
            const dirty = t.key in changes;
            const Icon = t.icon;
            return (
              <div key={t.key} className="py-4 flex items-start justify-between gap-4">
                <div className="flex items-start gap-4 min-w-0">
                  <div className="p-2 rounded-lg bg-secondary shrink-0"><Icon className="h-5 w-5" aria-hidden /></div>
                  <div className="min-w-0">
                    <Label htmlFor={t.key} className="font-medium text-foreground cursor-pointer">{t.label}</Label>
                    <p className="text-sm text-muted-foreground">{on ? t.on : t.off}</p>
                    {t.note && <p className="text-xs text-muted-foreground mt-1 flex gap-1.5"><Info className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden />{t.note}</p>}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  {dirty && <Badge variant="outline" className="text-warning border-warning/40">Unsaved</Badge>}
                  <Switch id={t.key} checked={on} disabled={update.isPending} onCheckedChange={(v) => setDraft((d) => ({ ...d, [t.key]: v }))} aria-label={t.label} />
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>


      <Card className="border-border/50">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Bell className="h-5 w-5" aria-hidden />Email notifications</CardTitle>
          <CardDescription>Which kinds of email CONTRIVE8 may send. In-app notifications are never affected. Sign-in and security emails (password reset, email verification) follow their own policy and are not switched off here.</CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {EMAIL_ROWS.map((t) => {
            const master = value("email_notifications_enabled") as boolean;
            const own = value(t.key) as boolean;
            const on = t.key === "email_notifications_enabled" ? master : master && own;
            return (
              <div key={t.key} className="py-3 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <Label htmlFor={t.key} className="font-medium text-foreground cursor-pointer">{t.label}</Label>
                  <p className="text-sm text-muted-foreground">{t.what}</p>
                  {t.key !== "email_notifications_enabled" && !master && <p className="text-xs text-warning mt-0.5">Off because the master switch above is off.</p>}
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  {t.key in changes && <Badge variant="outline" className="text-warning border-warning/40">Unsaved</Badge>}
                  <Switch id={t.key} checked={t.key === "email_notifications_enabled" ? master : own} disabled={update.isPending} aria-label={t.label} aria-describedby={undefined} data-effective={on ? "on" : "off"} onCheckedChange={(v) => setDraft((d) => ({ ...d, [t.key]: v }))} />
                </div>
              </div>
            );
          })}
          <div className="py-3 text-sm text-muted-foreground flex gap-2"><Info className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
            <p>Marketing and promotional email is not supported, so there is no switch for it. A disabled category is also checked again at the moment of sending, so emails queued earlier are held back, not sent.</p></div>
          <EmailDelivery />
        </CardContent>
      </Card>

      <Card className="border-border/50">
        <CardHeader><CardTitle>Maintenance message</CardTitle><CardDescription>Shown to members while maintenance mode is on.</CardDescription></CardHeader>
        <CardContent className="space-y-2">
          <Textarea aria-label="Maintenance message" rows={3} maxLength={500} placeholder="We're making improvements and will be back shortly." value={(value("maintenance_message") as string | null) ?? ""} onChange={(e) => setDraft((d) => ({ ...d, maintenance_message: e.target.value }))} disabled={update.isPending} />
          <p className="text-xs text-muted-foreground">{((value("maintenance_message") as string | null) ?? "").length}/500</p>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-3 sticky bottom-4 bg-background border border-border rounded-md p-3">
        <p className="text-sm text-muted-foreground flex-1 min-w-48">{changed.length ? `${changed.length} unsaved ${changed.length === 1 ? "change" : "changes"}` : "No unsaved changes"}</p>
        <Button variant="ghost" disabled={!changed.length || update.isPending} onClick={() => setDraft({})}>Discard</Button>
        <Button disabled={!changed.length || update.isPending} onClick={() => setConfirm(true)}>Review and save</Button>
      </div>

      {confirm && (
        <ConfirmDialog
          open onOpenChange={(o) => !o && setConfirm(false)} busy={update.isPending} title="Save these changes?" confirmLabel="Save changes" destructive={turningOnMaintenance || closingRegistration}
          reasonHint="Why are you changing this? (optional, saved in the activity log)"
          description={
            <ul className="list-disc pl-5 space-y-1 text-sm">
              {changed.map((k) => <li key={k}>{TOGGLES.find((t) => t.key === k)?.label ?? EMAIL_ROWS.find((t) => t.key === k)?.label ?? "Maintenance message"}: <b>{typeof changes[k] === "boolean" ? (changes[k] ? "on" : "off") : "updated"}</b></li>)}
              {turningOnMaintenance && <li className="list-none -ml-5 flex gap-2 text-destructive"><AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />Everyone except admins will be shown the maintenance page. You will keep access.</li>}
            </ul>
          }
          onConfirm={(reason) => update.mutate({ changes: changes as never, reason: reason || undefined, version: saved.version }, { onSuccess: () => setConfirm(false), onError: () => setConfirm(false) })}
        />
      )}
    </div>
  );
}
