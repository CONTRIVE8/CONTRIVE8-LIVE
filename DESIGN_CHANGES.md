# Design changes (AI-tell cleanup)

## How to run
    npm install
    npm run dev        # http://localhost:8081
    npm test           # 3,445 tests; see "Known test failure" below
    npm run build

## What changed
Theme (src/index.css, tailwind.config.ts, index.html)
- Palette: warm paper background, ink text, deep green primary, clay secondary. No purple, no black, no neon.
- Dark mode: warm charcoal with a muted green primary (still the default theme).
- All gradient variables now resolve to flat colours, so every existing `gradient-*` class is flat.
- `.glass`, `.glass-card`, `.glass-dark`, `.ambient-bg` are plain solid surfaces. `backdrop-blur` removed everywhere.
- Shadows: `shadow-lg/xl/2xl/glow/premium` map to a 1 to 2px hairline shadow.
- Radius: 1rem to 0.375rem. `rounded-xl/2xl/3xl` mapped to `rounded-md/lg`.
- Fonts: Fraunces (headings), Hanken Grotesk (body), JetBrains Mono (numbers and labels). Inter and Poppins removed.
- Lucide icons: stroke 1.5, square caps, mitred joins (global CSS rule on `svg.lucide`).

Across ~230 files (scripted)
- 600+ rainbow/pastel colour classes mapped to 5 tokens: primary, clay, success, warning, destructive. `dark:` colour overrides dropped.
- 34 colour gradients flattened, decorative orbs deleted, `bg-white` to `bg-card`.
- All Sparkles/Wand icons replaced with BrainCircuit.
- Hover lift/scale/rotate/arrow-slide animations and float/pulse-glow animations removed.
- Emojis used as icons removed from labels and headings. Message reactions are kept.
- Spaced em dashes in UI strings replaced with colons or commas.
- Accent picker in Settings now offers muted shades (Forest, Slate blue, Moss, Brick, Ochre). The stored key "violet" is unchanged so saved settings still load.

Landing page (src/components/landing)
- Original copy is kept: headline, paragraph, hero logo, all 8 features, 3 steps, CTA, footer links, pricing tiers, About, Auth text.
- Only the look changed: flat colours, new fonts, a ruled list instead of a card grid, numbered steps, flat CTA block, flat header.
- New section "ProductDemo" below the hero: a working unit-economics calculator that calls src/lib/strategy/finance.ts. Remove it by deleting <ProductDemo /> in src/pages/Index.tsx.
- Pricing keeps its three plans but is shown as ruled rows without tick bullets.

Already present, left alone: Terms of Service (/terms), Privacy Policy (/privacy), skeleton loaders (100+ uses), no testimonials, no terminal mockups.

## SeedShorts (Reels-style)
- Dark stage with a centred 9:16 player. Phones fill the screen with the buttons on top of the video; tablets and laptops put the buttons beside the player.
- Rail: like, comments, repost, share (paper plane), save, more (copy link, view profile) and the creator thumbnail. No circles behind the icons, counts under them.
- Bottom left: avatar, username, Connect button and a one-line caption with "more". Bottom right: mute. A thin progress line runs along the bottom edge.
- One tap plays or pauses, a double tap likes (the sound now has its own button). Round up and down buttons on laptops; swipe on phones and tablets.
- The page now fills the area under the header (no padding), uses dvh so phone browser bars do not cut it off.
- Portrait videos fill the frame; wide videos keep their bars.

## Sound, tap and refresh (Home and SeedShorts)
- Every video now starts WITH sound. One shared setting (src/lib/videoSound.ts): a mute or unmute carries to the next video. If the browser blocks sound (for example right after a page reload) the video plays silently and the sound switches on at the first tap, click or key press, unless the person chose mute.
- SeedShorts, one tap: the video pauses and the centre shows a round sound button above a big play mark, like Reels. Follow/Connect now sits at the right end of the profile row.
- Home: a double tap or double click on any content of a post (caption, picture, video, description) likes it, with a heart. Buttons, links and the comment box keep their own behaviour. On a video, one tap switches the sound.
- Refresh button on Home (new, top right of the feed) and on SeedShorts: draws 4 to 5 ranked pages, mixes them with a secure random shuffle and shows the mix, so every press shows a different selection and order, and never the same first item. Pull-to-refresh on Home does the same. The "N new" banner still shows the newest items in order.

## Logo
- The old neon image (contrive8-logo.webp) is deleted. The new mark (infinity loop, brain, lightning bolt) is flat SVG in src/components/brand/BrandMark.tsx and follows light and dark mode through --brand-a and --brand-b in index.css.
- Contrive8Logo, BrandLockup (sidebars) and the new BrandWordmark (mark plus name) replace every rocket logo tile: landing header and footer, auth, onboarding, public pages, meeting header.
- New favicon-v2.svg, favicon-v2.ico and apple-touch-icon-v2.png (renamed so browsers drop the cached old icon).

## Known test failure (pre-existing)
src/components/mentor/SlotPicker.test.tsx depends on today's date (slots fall in different months) and fails on the original zip too.

## Not changed
- Lucide is restyled, not replaced. A fully custom icon set is a separate job.
- AI edge-function prompts may still produce em dashes in model output.
