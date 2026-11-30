import { BrandMark, MARK_RATIO } from "@/components/brand/BrandMark";
import { cn } from "@/lib/utils";

/**
 * The one official CONTRIVE8 logo (infinity loop, brain and lightning bolt). Every placement in the app uses this component.
 * It is flat SVG (see BrandMark), so there is no image to download, no glow and no recolouring: sizes are set by width only and
 * the height follows the mark's ratio.
 */
export const LOGO_RATIO = MARK_RATIO;

export type LogoVariant = "full" | "compact" | "sidebar" | "hero" | "loading" | "workspace";
/** Kept so existing callers still compile. The logo no longer has a glow. */
export type GlowLevel = "none" | "low" | "medium" | "high";

interface VariantSpec { width: string; detail: boolean; onDark: boolean }
const VARIANTS: Record<LogoVariant, VariantSpec> = {
  hero:      { width: "w-full max-w-[640px]", detail: true,  onDark: false },
  loading:   { width: "w-[min(76vw,380px)]",  detail: true,  onDark: false },
  full:      { width: "w-72 max-w-full",      detail: true,  onDark: false },
  compact:   { width: "w-16",                 detail: false, onDark: false },
  sidebar:   { width: "w-[72px]",             detail: false, onDark: true },
  workspace: { width: "w-14",                 detail: false, onDark: false },
};

export interface Contrive8LogoProps {
  variant?: LogoVariant;
  /** Overrides the variant's width (any CSS length, or a number of pixels). The height follows the mark's ratio. */
  width?: number | string;
  glow?: GlowLevel | number;          // ignored, kept for existing callers
  animated?: boolean;                 // ignored, kept for existing callers
  breathe?: boolean;                  // ignored, kept for existing callers
  /** Accessible name. Pass decorative when the brand name is already written next to the logo, so a screen reader hears it once. */
  label?: string;
  decorative?: boolean;
  className?: string;
  imgClassName?: string;
  onDark?: boolean;
}

export function Contrive8Logo({ variant = "full", width, label = "CONTRIVE8 logo", decorative = false, className, imgClassName, onDark }: Contrive8LogoProps) {
  const spec = VARIANTS[variant];
  const sized = width !== undefined ? { width: typeof width === "number" ? `${width}px` : width } : undefined;
  return (
    <span className={cn("c8-logo relative inline-block shrink-0 align-middle leading-none", width === undefined && spec.width, className)} style={sized} data-variant={variant}>
      <BrandMark className={cn("w-full", imgClassName)} detail={spec.detail && (typeof width !== "number" || width >= 96)} onDark={onDark ?? spec.onDark} label={label} decorative={decorative} />
    </span>
  );
}

/**
 * The logo beside the CONTRIVE8 name: the single brand header used by the student, mentor and admin sidebars (and any other top-left spot).
 * Collapsed, only the logo is shown, centred.
 */
export function BrandLockup({ collapsed = false, subtitle, className }: { collapsed?: boolean; subtitle?: string; className?: string }) {
  const body = (
    <>
      <Contrive8Logo variant="sidebar" width={collapsed ? 44 : 56} decorative />
      {!collapsed && (
        <span className="min-w-0 leading-tight">
          <span className="block truncate font-display text-xl font-semibold text-sidebar-foreground">CONTRIVE8</span>
          {subtitle && <span className="block truncate text-xs text-sidebar-foreground/50">{subtitle}</span>}
        </span>
      )}
    </>
  );
  const cls = cn("flex items-center", collapsed ? "justify-center px-0 py-4" : "gap-2.5 p-4", className);
  return <div className={cls} data-testid="brand-lockup">{collapsed && <span className="sr-only">CONTRIVE8</span>}{body}</div>;
}
