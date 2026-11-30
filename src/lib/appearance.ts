import { ACCENTS, DEFAULT_APPEARANCE, normalizeAppearance, type AppearanceSettings } from "@/lib/settingsRules";

const CACHE_KEY = "contriver-appearance";
const STYLE_ID = "contriver-appearance-style";

// Density changes the root font size (the whole UI is rem-based, so everything scales); animations "off" removes motion.
const CSS = `
html[data-density="compact"]{font-size:15px}
html[data-animations="off"] *,html[data-animations="off"] *::before,html[data-animations="off"] *::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important;scroll-behavior:auto!important}
`;

export function readCachedAppearance(): AppearanceSettings {
  try { const raw = localStorage.getItem(CACHE_KEY); return raw ? normalizeAppearance(JSON.parse(raw)) : DEFAULT_APPEARANCE; }
  catch { return DEFAULT_APPEARANCE; }
}
export function cacheAppearance(a: AppearanceSettings) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(a)); } catch { /* storage unavailable: the database copy still applies */ }
}

/** Applies accent, density and animations to the page. (The theme itself is applied by next-themes.) */
export function applyAppearance(a: AppearanceSettings, root: HTMLElement = document.documentElement) {
  if (!document.getElementById(STYLE_ID)) {
    const s = document.createElement("style"); s.id = STYLE_ID; s.textContent = CSS; document.head.appendChild(s);
  }
  const accent = ACCENTS.find((x) => x.value === a.accent);
  const props = ["--primary", "--ring", "--primary-text", "--sidebar-primary", "--sidebar-ring", "--gradient-accent", "--gradient-primary", "--shadow-glow"];
  if (!accent || accent.hue === null) {
    props.forEach((p) => root.style.removeProperty(p));
  } else {
    const h = accent.hue;
    // Muted, low-saturation shades: no accent choice should ever look neon.
    root.style.setProperty("--primary", `${h} 42% 30%`);
    root.style.setProperty("--ring", `${h} 42% 30%`);
    root.style.setProperty("--primary-text", `${h} 36% 68%`);
    root.style.setProperty("--sidebar-primary", `${h} 34% 62%`);
    root.style.setProperty("--sidebar-ring", `${h} 34% 62%`);
    root.style.setProperty("--gradient-accent", `hsl(${h} 42% 30%)`);
    root.style.setProperty("--gradient-primary", `hsl(${h} 42% 30%)`);
  }
  root.dataset.density = a.density;
  root.dataset.animations = a.animations ? "on" : "off";
}

/** Runs once when the app loads, before anything is drawn, so a returning visitor never sees a flash of the wrong look. */
export function bootAppearance() {
  if (typeof document === "undefined") return;
  applyAppearance(readCachedAppearance());
}
