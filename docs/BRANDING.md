# Branding

One mark, drawn as flat SVG: `src/components/brand/BrandMark.tsx` (an infinity loop with a brain across the crossing, split by a lightning bolt).

- `Contrive8Logo` places the mark at the usual sizes (hero, loading, sidebar, workspace).
- `BrandWordmark` places the mark beside the name CONTRIVE8. It replaces the old rocket tile in headers and footers.
- `BrandLockup` is the sidebar header.
- Colours come from `--brand-a` (left half, green) and `--brand-b` (right half, clay) in `src/index.css`, with lighter tints in dark mode. Pass `onDark` to use the light tints on a dark surface.
- Below about 48px wide the folds inside the brain are switched off (`detail={false}`).
- No glow, gradient or image file is used. `public/favicon-v2.svg`, `favicon-v2.ico` and `apple-touch-icon-v2.png` (renamed with -v2 so browsers drop the cached old icon) carry the same mark.
