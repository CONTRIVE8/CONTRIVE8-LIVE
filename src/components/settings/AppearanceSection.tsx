import { Check, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { useAppearanceSettings } from "@/hooks/useSettings";
import { applyAppearance, cacheAppearance } from "@/lib/appearance";
import { ACCENTS, type AppearanceSettings, type DensityChoice, type ThemeChoice } from "@/lib/settingsRules";
import { LoadError, SaveIndicator, SettingSwitch } from "./parts";

const THEMES: { value: ThemeChoice; label: string; Icon: typeof Sun; tile: string; icon: string }[] = [
  { value: "light", label: "Light", Icon: Sun, tile: "from-warning/10 to-clay/10", icon: "text-warning" },
  { value: "dark", label: "Dark", Icon: Moon, tile: "from-primary to-primary", icon: "text-primary" },
];
const tileClass = (on: boolean) => `relative flex flex-col items-center gap-3 p-5 rounded-md border-2 transition-all ${on ? "border-primary bg-primary/5 shadow-lg shadow-primary/10" : "border-border/50 hover:border-primary/30 bg-secondary/30"}`;

export function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const { settings, save, saving, justSaved, isLoading, isError, retry } = useAppearanceSettings();
  const current = (theme as ThemeChoice | undefined) ?? settings.theme;

  /** Show the change immediately, then save it. */
  const change = (patch: Partial<AppearanceSettings>) => {
    const next = { ...settings, theme: current, ...patch };
    applyAppearance(next); cacheAppearance(next);
    if (patch.theme) setTheme(patch.theme);
    void save(patch);
  };

  return (
    <Card className="bg-card border-border/50">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Appearance</CardTitle>
          <SaveIndicator saving={saving} saved={justSaved} />
        </div>
        <CardDescription>Your choices follow you to every device you sign in on.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-8">
        {isError && <LoadError onRetry={retry} />}
        <div className="space-y-3" role="radiogroup" aria-label="Theme">
          <Label className="text-base font-medium">Theme</Label>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 max-w-md">
            {THEMES.map(({ value, label, Icon, tile, icon }) => (
              <button key={value} type="button" role="radio" aria-checked={current === value} onClick={() => change({ theme: value })} className={tileClass(current === value)}>
                {current === value && <span className="absolute top-2 right-2 p-1 rounded-full bg-primary text-primary-foreground"><Check className="h-3 w-3" /></span>}
                <div className={`p-3 rounded-md ${tile}`}><Icon className={`h-6 w-6 ${icon}`} /></div>
                <span className="font-medium">{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3" role="radiogroup" aria-label="Accent colour">
          <Label className="text-base font-medium">Accent colour</Label>
          <div className="flex flex-wrap gap-3">
            {ACCENTS.map((a) => (
              <button key={a.value} type="button" role="radio" aria-checked={settings.accent === a.value} aria-label={a.label} title={a.label}
                onClick={() => change({ accent: a.value })} disabled={isLoading}
                className={`h-10 w-10 rounded-full grid place-items-center ring-offset-2 ring-offset-background transition ${settings.accent === a.value ? "ring-2 ring-foreground" : ""}`}
                style={{ background: a.swatch }}>
                {settings.accent === a.value && <Check className="h-4 w-4 text-white" />}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3" role="radiogroup" aria-label="Density">
          <Label className="text-base font-medium">Density</Label>
          <div className="grid grid-cols-2 gap-3 max-w-sm">
            {(["comfortable", "compact"] as DensityChoice[]).map((d) => (
              <button key={d} type="button" role="radio" aria-checked={settings.density === d} onClick={() => change({ density: d })} disabled={isLoading}
                className={`${tileClass(settings.density === d)} !p-3 capitalize font-medium`}>{d}</button>
            ))}
          </div>
        </div>

        <SettingSwitch id="ap-anim" label="Animations" hint="Turn off to reduce motion across the app" checked={settings.animations}
          disabled={isLoading} onChange={(v) => change({ animations: v })} />
      </CardContent>
    </Card>
  );
}
