import { useEffect, useRef } from "react";
import { useTheme } from "next-themes";
import { useAuth } from "@/contexts/AuthContext";
import { useAppearanceSettings } from "@/hooks/useSettings";
import { applyAppearance, cacheAppearance } from "@/lib/appearance";

/**
 * Keeps the look (theme, accent, density, animations) in step between this browser and the signed-in person's saved settings. Renders nothing.
 *  - Guests: next-themes keeps the choice in this browser (dark unless they chose light).
 *  - Signed in, with a saved look: it is applied once after sign-in, so each person sees their own theme.
 *  - Signed in, nothing saved yet: the theme this browser is showing (dark on a fresh one) is saved once, so it follows them to other devices.
 *  - After that, any change made with a theme toggle is saved. One read per sign-in, one write per change; navigating costs nothing.
 */
export function AppearanceSync() {
  const { user } = useAuth();
  const { theme, setTheme } = useTheme();
  const { settings, saved, isLoading, isError, save } = useAppearanceSettings();
  const syncedFor = useRef<string | null>(null);     // user whose saved theme has been applied here
  const seeded = useRef<string | null>(null);        // user whose first (device) theme has been saved

  useEffect(() => {
    if (!user) { syncedFor.current = null; seeded.current = null; return; }
    if (isLoading || isError) return;
    if (!saved) {
      if (seeded.current === user.id) return;
      const local = theme === "light" ? "light" : "dark";
      seeded.current = user.id;
      void save({ theme: local });
      return;
    }
    applyAppearance(settings);
    cacheAppearance(settings);
    if (syncedFor.current !== user.id) {
      if (theme !== settings.theme) { setTheme(settings.theme); return; }      // apply, then wait for the provider to catch up
      syncedFor.current = user.id;
      return;
    }
    if ((theme === "light" || theme === "dark") && theme !== settings.theme) void save({ theme });   // the person used a toggle
  }, [user, isLoading, isError, saved, theme, settings.theme, settings.accent, settings.density, settings.animations]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
