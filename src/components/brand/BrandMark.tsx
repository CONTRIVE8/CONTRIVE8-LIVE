import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * The CONTRIVE8 mark: an infinity loop with a brain across the crossing, split by a lightning bolt.
 * Drawn as flat SVG in two brand colours (the --brand-a / --brand-b variables in index.css), so it follows light and dark mode,
 * and stays crisp at any size. There is no glow, gradient or image file behind it.
 */
const CX = 380, CY = 210, A = 290, SW = 38, BS = 0.98, VW = 760, VH = 420;
export const MARK_VIEWBOX = { x: 60, y: 52, w: 640, h: 316 };
export const MARK_RATIO = MARK_VIEWBOX.w / MARK_VIEWBOX.h;

// One drawn hemisphere (x runs from the centre fissure outwards); the other is its mirror image.
const HEMI = "M0,-84 C-20,-90 -44,-92 -58,-82 C-80,-86 -104,-66 -100,-44 C-118,-30 -116,-4 -100,6 C-116,22 -108,50 -84,56 C-72,72 -46,72 -34,60 C-24,66 -14,70 -10,78 L0,78 Z";
// Three folds per hemisphere, cut out of the colour.
const FOLDS = ["M-26,-66 C-46,-48 -18,-34 -38,-12 C-56,8 -28,22 -44,44", "M-80,-52 C-64,-40 -72,-26 -60,-16", "M-96,-2 C-80,6 -86,22 -72,30"];
const LEFT_EDGE: [number, number][] = [[6, -96], [-28, 8], [-4, 8], [-14, 96]];
const RIGHT_EDGE: [number, number][] = [[26, -96], [5, -24], [30, -24], [-14, 96]];

const bx = (x: number) => CX + x * BS;
const by = (y: number) => CY + y * BS;
const pts = (list: [number, number][]) => list.map(([x, y]) => `${bx(x).toFixed(1)},${by(y).toFixed(1)}`).join(" ");

const LOOP = (() => {
  const out: string[] = [];
  for (let i = 0; i < 480; i++) {
    const t = -Math.PI + (2 * Math.PI * i) / 480, s = Math.sin(t), c = Math.cos(t), d = 1 + s * s;
    out.push(`${(CX + (A * c) / d).toFixed(1)},${(CY + ((A * s * c) / d) * 1.25).toFixed(1)}`);
  }
  return "M" + out.join(" L") + " Z";
})();

export interface BrandMarkProps {
  className?: string;
  /** Show the folds inside the brain. Turn off below about 48px wide, where they turn to noise. */
  detail?: boolean;
  /** Use the lighter tints, for sitting on a dark surface in light mode (for example the sidebars). */
  onDark?: boolean;
  label?: string;
  decorative?: boolean;
}

export function BrandMark({ className, detail = true, onDark = false, label = "CONTRIVE8 logo", decorative = true }: BrandMarkProps) {
  const id = useId().replace(/:/g, "");
  const brainT = `translate(${CX} ${CY}) scale(${BS})`;
  const left = `${CX},0 0,0 0,${VH} ${CX},${VH}`;
  const bleft = `0,${CY - 300} ${bx(6)},${CY - 300} ${pts(LEFT_EDGE)} ${bx(-14)},${CY + 300} 0,${CY + 300}`;
  const bright = `${VW},${CY - 300} ${bx(26)},${CY - 300} ${pts(RIGHT_EDGE)} ${bx(-14)},${CY + 300} ${VW},${CY + 300}`;
  const style = onDark ? ({ "--brand-a": "156 38% 42%", "--brand-b": "16 60% 54%" } as React.CSSProperties) : undefined;
  const a = { fill: "hsl(var(--brand-a))" }, b = { fill: "hsl(var(--brand-b))" };
  const v = MARK_VIEWBOX;
  return (
    <svg viewBox={`${v.x} ${v.y} ${v.w} ${v.h}`} className={cn("block h-auto select-none", className)} style={style} role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : label} aria-hidden={decorative || undefined} focusable="false" data-testid="brand-mark">
      <defs>
        <clipPath id={`${id}l`}><rect x="0" y="0" width={CX} height={VH} /></clipPath>
        <clipPath id={`${id}r`}><rect x={CX} y="0" width={VW} height={VH} /></clipPath>
        <clipPath id={`${id}ba`}><polygon points={bleft} /></clipPath>
        <clipPath id={`${id}bb`}><polygon points={bright} /></clipPath>
        <clipPath id={`${id}shape`}>
          <path d={HEMI} transform={brainT} />
          <path d={HEMI} transform={brainT + " scale(-1 1)"} />
        </clipPath>
        {/* the loop is cut away around the brain so the two never touch */}
        <mask id={`${id}loop`} maskUnits="userSpaceOnUse" x="0" y="0" width={VW} height={VH}>
          <rect width={VW} height={VH} fill="#fff" />
          <path d={HEMI} transform={brainT} fill="#000" stroke="#000" strokeWidth={22} strokeLinejoin="round" />
          <path d={HEMI} transform={brainT + " scale(-1 1)"} fill="#000" stroke="#000" strokeWidth={22} strokeLinejoin="round" />
        </mask>
        <mask id={`${id}folds`} maskUnits="userSpaceOnUse" x="0" y="0" width={VW} height={VH}>
          <rect width={VW} height={VH} fill="#fff" />
          {detail && FOLDS.map((f, i) => (
            <g key={i}>
              <path data-fold="" d={f} transform={brainT} fill="none" stroke="#000" strokeWidth={7} strokeLinecap="round" />
              <path data-fold="" d={f} transform={brainT + " scale(-1 1)"} fill="none" stroke="#000" strokeWidth={7} strokeLinecap="round" />
            </g>
          ))}
        </mask>
      </defs>
      <g mask={`url(#${id}loop)`}>
        <path d={LOOP} fill="none" strokeWidth={SW} strokeLinejoin="round" clipPath={`url(#${id}l)`} style={{ stroke: "hsl(var(--brand-a))" }} />
        <path d={LOOP} fill="none" strokeWidth={SW} strokeLinejoin="round" clipPath={`url(#${id}r)`} style={{ stroke: "hsl(var(--brand-b))" }} />
      </g>
      <g mask={`url(#${id}folds)`}>
        <g clipPath={`url(#${id}shape)`}>
          <rect width={VW} height={VH} clipPath={`url(#${id}ba)`} style={a} />
          <rect width={VW} height={VH} clipPath={`url(#${id}bb)`} style={b} />
        </g>
      </g>
    </svg>
  );
}

/** The mark beside the CONTRIVE8 name. Used wherever the old rocket tile stood. */
export function BrandWordmark({ className, markClassName = "h-8", textClassName, onDark = false, as: Tag = "span" }: {
  className?: string; markClassName?: string; textClassName?: string; onDark?: boolean; as?: "span" | "div";
}) {
  return (
    <Tag className={cn("inline-flex items-center gap-2.5", className)}>
      <BrandMark className={cn("w-auto shrink-0", markClassName)} detail={false} onDark={onDark} />
      <span className={cn("font-display text-xl font-semibold tracking-tight", textClassName)}>CONTRIVE8</span>
    </Tag>
  );
}
