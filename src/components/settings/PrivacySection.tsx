import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { usePrivacySettings } from "@/hooks/useSettings";
import { describeSaveError } from "@/lib/errors";
import { MESSAGE_OPTIONS, POST_VISIBILITY_OPTIONS, PROFILE_VISIBILITY_OPTIONS, REQUEST_OPTIONS, type ProfileVisibility } from "@/lib/settingsRules";
import { LoadError, SaveIndicator, SettingSwitch } from "./parts";

function Choice({ id, label, hint, value, options, onChange, disabled }: {
  id: string; label: string; hint?: string; value: string; options: readonly { value: string; label: string }[]; onChange: (v: string) => void; disabled?: boolean;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-md bg-secondary/30">
      <div className="space-y-0.5 min-w-0">
        <Label htmlFor={id} className="text-base font-medium">{label}</Label>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full sm:w-64 bg-card"><SelectValue /></SelectTrigger>
        <SelectContent>{options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

export function PrivacySection() {
  const { profile, updateProfile } = useAuth();
  const { toast } = useToast();
  const { settings, save, saving, justSaved, isLoading, isError, retry } = usePrivacySettings();
  const visibility = (profile?.profile_visibility ?? "public") as ProfileVisibility;
  const hint = PROFILE_VISIBILITY_OPTIONS.find((o) => o.value === visibility)?.hint;

  const setVisibility = async (v: string) => {
    const { error } = await updateProfile({ profile_visibility: v as ProfileVisibility });
    if (error) toast({ variant: "destructive", title: "Couldn't change who sees your profile", description: describeSaveError(error) });
    else toast({ title: "Profile visibility updated" });
  };

  return (
    <Card className="bg-card border-border/50">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Privacy</CardTitle>
          <SaveIndicator saving={saving} saved={justSaved} />
        </div>
        <CardDescription>These are enforced by our database, not just hidden in the page. Changes save instantly.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-8">
        {isError && <LoadError onRetry={retry} />}
        <section className="space-y-3" aria-labelledby="pv-who">
          <h3 id="pv-who" className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Who can…</h3>
          <Choice id="pv-profile" label="See my profile" hint={hint} value={visibility} options={PROFILE_VISIBILITY_OPTIONS} onChange={(v) => void setVisibility(v)} />
          <Choice id="pv-requests" label="Send me connection requests" value={settings.connection_requests} options={REQUEST_OPTIONS}
            disabled={isLoading || isError} onChange={(v) => void save({ connection_requests: v as typeof settings.connection_requests })} />
          <Choice id="pv-messages" label="Message me" hint="Group chats you join are not affected." value={settings.message_policy} options={MESSAGE_OPTIONS}
            disabled={isLoading || isError} onChange={(v) => void save({ message_policy: v as typeof settings.message_policy })} />
        </section>
        <section className="space-y-3" aria-labelledby="pv-content">
          <h3 id="pv-content" className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Your content</h3>
          <Choice id="pv-postvis" label="Default post visibility" hint="Applies to new posts and SeedShorts." value={settings.default_post_visibility} options={POST_VISIBILITY_OPTIONS}
            disabled={isLoading || isError} onChange={(v) => void save({ default_post_visibility: v as typeof settings.default_post_visibility })} />
          <SettingSwitch id="pv-reposts" label="Allow reposts" hint="Others can repost your public posts and SeedShorts" checked={settings.allow_reposts}
            disabled={isLoading || isError} onChange={(v) => void save({ allow_reposts: v })} />
        </section>
        <section className="space-y-3" aria-labelledby="pv-activity">
          <h3 id="pv-activity" className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Activity</h3>
          <SettingSwitch id="pv-online" label="Show online status" hint="Let others see when you're active" checked={settings.show_online_status}
            disabled={isLoading || isError} onChange={(v) => void save({ show_online_status: v })} />
          <SettingSwitch id="pv-conns" label="Show my connections" hint="Others can open your connections list" checked={settings.show_connections}
            disabled={isLoading || isError} onChange={(v) => void save({ show_connections: v })} />
          <SettingSwitch id="pv-mutual" label="Show mutual connections" hint="Visitors can see who you both know" checked={settings.show_mutual_connections}
            disabled={isLoading || isError} onChange={(v) => void save({ show_mutual_connections: v })} />
        </section>
      </CardContent>
    </Card>
  );
}
