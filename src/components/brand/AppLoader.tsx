import { useEffect, useState } from "react";
import { Contrive8Logo } from "@/components/brand/Contrive8Logo";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface AppLoaderProps {
  /** "screen" is the full initialisation screen; "compact" is the smaller mark used for a short transition (for example the profile check). */
  variant?: "screen" | "compact";
  /** Nothing is drawn for this long, so a load that finishes quickly never flashes a loading screen. */
  delayMs?: number;
  /** After this long a message and a way out appear, so a failed start-up never leaves the person staring at a spinner. */
  timeoutMs?: number;
  className?: string;
}

/** CONTRIVE8 loading screen: the official logo and a minimal progress line. Never blocks forever. */
export function AppLoader({ variant = "screen", delayMs = 200, timeoutMs = 12000, className }: AppLoaderProps) {
  const [visible, setVisible] = useState(delayMs <= 0);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const a = delayMs > 0 ? window.setTimeout(() => setVisible(true), delayMs) : undefined;
    const b = window.setTimeout(() => setSlow(true), timeoutMs);
    return () => { if (a) window.clearTimeout(a); window.clearTimeout(b); };
  }, [delayMs, timeoutMs]);

  const compact = variant === "compact";
  return (
    <div role="status" aria-live="polite" aria-busy={!slow} data-testid="app-loader"
      className={cn("flex min-h-screen items-center justify-center bg-background", className)}>
      <div className={cn("flex flex-col items-center gap-6 transition-opacity duration-300", visible ? "opacity-100" : "opacity-0")}>
        <Contrive8Logo variant="loading" width={compact ? 168 : undefined} animated label="CONTRIVE8" glow="none" />
        <div aria-hidden className="relative h-[2px] w-40 overflow-hidden rounded-full bg-border/60">
          <span className="c8-loader-bar absolute inset-y-0 w-1/3 rounded-full" style={{ background: "hsl(var(--primary))" }} />
        </div>
        <span className="sr-only">Loading CONTRIVE8</span>
        {slow && (
          <div className="flex flex-col items-center gap-3 text-center" data-testid="app-loader-slow">
            <p className="text-sm text-muted-foreground">This is taking longer than expected.</p>
            <Button size="sm" variant="outline" onClick={() => window.location.reload()}>Reload</Button>
          </div>
        )}
      </div>
    </div>
  );
}
