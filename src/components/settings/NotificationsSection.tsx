import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useNotificationPrefs } from "@/hooks/useSettings";
import { NOTIFICATION_GROUPS } from "@/lib/settingsRules";
import { LoadError, SaveIndicator, SettingSwitch } from "./parts";

export function NotificationsSection() {
  const { settings, save, saving, justSaved, isLoading, isError, retry } = useNotificationPrefs();
  return (
    <Card className="bg-card border-border/50">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Notification preferences</CardTitle>
          <SaveIndicator saving={saving} saved={justSaved} />
        </div>
        <CardDescription>Choose what you get notified about. Changes save instantly, and switched-off notifications are never created for you.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-8">
        {isError && <LoadError onRetry={retry} />}
        {NOTIFICATION_GROUPS.map((g) => (
          <section key={g.title} aria-labelledby={`np-${g.title}`} className="space-y-3">
            <h3 id={`np-${g.title}`} className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{g.title}</h3>
            {g.items.map((it) => (
              <SettingSwitch key={it.key} id={`np-${it.key}`} label={it.label} hint={it.hint}
                checked={settings[it.key]} disabled={isLoading || isError} onChange={(v) => void save({ [it.key]: v })} />
            ))}
          </section>
        ))}
      </CardContent>
    </Card>
  );
}
