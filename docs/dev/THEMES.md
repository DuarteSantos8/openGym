# Themes

Design note, 2026-12-11. Status: step 1 built on feat/theme-engine, awaiting a phone check. Base: `release-1.4.7`.

## Why

People want the app to say something about who they are: Pride, trans pride, Black unity, and
more later. Today the app offers light or dark and one accent colour, which cannot carry a flag.
A theme should be present and visible the moment the app opens, but never loud: it must not get
in the way of reading a number mid-set.

## Goals

- A person picks a ready-made theme in Settings and the whole app wears it, on every device they
  sync to.
- First three themes: Pride, Trans pride, Black unity.
- Adding a fourth theme is a few lines of data, not new CSS.
- The theme record has room for what comes next (materials, effects, moving backgrounds) so
  those steps add fields, not a rewrite.

## Non-goals (this step)

- Materials, effects and animated backgrounds. They are steps 2 and 3, each its own PR.
- A theme editor, or importing and sharing themes. We build the themes; people pick one.
- The watch apps and the website.
- Other materials (glass, paper) and effects. Cards only become slightly see-through here.
- Recolouring the charts. Only the week strip on Home takes the flag colours in this step.
- Widgets, the lock-screen activity and shared "looks" keep the person's own accent for now.

## Anti-goals

- Text that is harder to read with a theme on than off.
- A theme that looks like a costume: rainbow buttons, striped cards.
- Anything that moves in this step.
- A profile that looks broken on a device running an older version.

## How it looks (decided in the real app, 2026-12-11)

Picked: **the Arc**, with cards that let a little of it through, plus flag colours in the week
strip.

The flag's stripes become bands of soft light curving over the top of the screen, the first
stripe uppermost, as on the flag. The curve is one large ellipse centred above the screen, so
the first stripe sits behind the page title, the middle ones pass behind the first card, and the
last ones come down the side gutters. Cards are slightly see-through under a theme, so the
bands carry on through the first card instead of being cut off by it. As a card scrolls up it
picks up the light; further down the page is as plain as it is today.

```
┌──────────────────────────┐
│▓▓▓▓▓▓ first stripe ▓▓▓▓▓▓│  behind the title
│ Today                    │
│▒┌──────────────────────┐▒│  middle stripes, seen faintly through the card
│░│ M  T  W  T  F  S  S  │░│
│░│ ●  ●  ○  ●  ○  ○  ○  │░│  last stripes come down the gutters
│ └──────────────────────┘ │  done-day dots cycle through the flag colours
│ [   Continue workout   ] │  buttons and marks: one accent colour, as today
└──────────────────────────┘
```

Why this one: it keeps the stripes in flag order, top to bottom, where a sideways band turns
every flag into a generic gradient. A curve reads as made on purpose; and only about 85px of
page shows above the first card, so a shape that lives only there is mostly hidden. Letting the
card pass some light is what gives the Arc room.

Rejected, all tried in the app: a flat blurred band across the top (reads as a stock gradient,
cut off by the first card); light falling from the top corner (too faint to notice); and, from
the first mockups, a flag line under the title (easy to miss) and flag outlines with a
flag-gradient button (loud, and a six-colour button is hard to read).

The shape, as tested (the builder may tune within the contrast tests):

```css
:root[data-skin]::before{content:'';position:fixed;z-index:-1;pointer-events:none;
  inset:0 -12% auto -12%;height:380px;filter:blur(22px);opacity:var(--glow-a);
  background:radial-gradient(ellipse 78% 118% at 50% -62%,transparent 52%,var(--flag-stops),transparent 100%);
  background:radial-gradient(ellipse 78% 118% at 50% -62% in oklch,transparent 52%,var(--flag-stops),transparent 100%);
  mask-image:linear-gradient(#000 30%,transparent)}
:root[data-skin] body{background:transparent}            /* html still paints --bg under the arc */
:root[data-skin] .card{background:rgba(36,36,39,.78)}    /* light: rgba(255,255,255,.7) */
```

- Blending in `oklch` keeps the joins between stripes clean (no grey between red and green);
  the plain line before it is the fallback for Safari before 16.2.
- No `backdrop-filter` on cards: the light is already soft, so plain see-through colour gives
  the same look at no scrolling cost.
- The card colours are chosen so a card away from the arc looks as it does today.
- Side effect seen: the week's previous / next buttons inside the first card show as soft
  circles where the light is behind them. It matches the settings button beside the title.

## Approaches

1. **Theme as data, drawn by a little shared CSS (picked).** One record per theme in
   `lib/skins.ts`. A pure helper turns a record into CSS custom properties; `index.css` has one
   set of rules that read them. The accent goes through the existing custom-accent path, which
   already fixes contrast for light and dark. Costs one new module and one test. Steps 2 and 3
   add fields to the record.
2. **A CSS block per theme**, the way accent presets work today
   (`:root[data-accent="sky"]`). Least JavaScript, but every theme is hand-written CSS in both
   modes, the widgets and the notification still need the colours in JavaScript, and nothing can
   test contrast.
3. **More accent presets** named `pride`, `trans`, and so on. The smallest change, but an accent
   is one colour. It cannot carry a glow or chart colours now, or a material later.

## Design

### Data

`frontend/src/lib/skins.ts`, pure, with `skins.test.ts` beside it. Code says "skin" because
`S.theme` is light / dark and `lib/seasonal.js` already exports `THEMES`; people see "Theme".

```ts
type Skin = {
  name: string                             // English locale key
  flag: { dark: string[]; light: string[] }     // the stripes, in order, for the glow
  series: { dark: string[]; light: string[] }   // chart colours, readable on each background
  alpha: { dark: number; light: number }        // glow strength, tuned per theme and mode
  accent: string                           // '#rrggbb', hand-picked; accent.js adapts it per mode
}
export const SKINS: Record<string, Skin>  // pride, trans, unity
```

- Stored as one new synced setting, `S.skin`: a theme key, or absent for none. (`S.theme` is
  already light / dark / system and keeps that meaning.)
- Nothing trusts the stored value. Same rule as the accent: it must match the short-word
  pattern, and a key this version does not know is kept as stored and drawn as no theme. An older
  app ignores the setting.
- No sanitiser rewrites the stored value. `skinKey` only ever returns a key of `SKINS`, so junk
  never reaches the page. The sync merge needs no change: it stamps any top-level setting, and a
  removed key syncs.
- `skinKey(S)` returns a known key or `null`; `skinAccent(S)` its accent hex or `null`. `skinVars(key, mode)` returns the custom
  properties: `--flag-stops` (the stripes as a comma list; the CSS owns the shape), `--glow-a` and `--series-1` to `--series-7`, one per weekday (shorter
  lists repeat).

### Applying it

- `App.jsx` `applyPrefs` sets `data-skin` on the root and the inline properties, or clears them.
- Accent: `App.jsx` already picks `seasonAccent(S) || accentValue(S)`. The skin goes between:
  `seasonAccent(S) || skinAccent(S) || accentValue(S)`. `accentValue` itself is not touched: it
  also feeds the watch, widgets and shared looks, which must keep the person's own colour. The
  page, the status bars and Android's system accent follow `applyPrefs` as they do today. The
  stored accent is never written.
- Seasonal themes (`lib/seasonal.js`): a season's opt-in colours win over the skin's accent while
  that season shows, as they win over the accent today. Season decoration and the glow can show
  together.
- Glow: the Arc rule above in `index.css`, only under `[data-skin]`. Static.
  `body::before` is taken (the status-bar strip) and `html` and `body` both paint `--bg`, so the
  layer needs its own place under the content; the builder picks it.
- The glow is not forced through existing chrome. Sticky headers, the status-bar strip and the
  connection bar stay as opaque as they are, so the glow shows around the large title and fades
  under a stuck header. Screens that paint their own background (the workout card, the Coach)
  show none. That keeps it off the sets. **First build task is a throwaway spike of the glow in
  the real app, checked on a phone, before anything else is built on it.**
- Home week strip: done-day dot *n* uses `var(--series-n, var(--acc))`, so with no theme nothing
  changes.

### Settings

- The existing "Theme" row (Dark / Light / System) is renamed "Appearance". *My call: people
  will call Pride a theme, and two rows cannot both be "Theme".*
- A new "Theme" row below it, in Look & Home, on every build (web, phone, demo): a row of round chips, each drawn with its flag stripes, first chip
  "None". Uses the existing row and chip styles.
- While a theme is on, the "Accent color" row shows "Set by the theme" instead of the swatches.
  *My call: the mockup that was picked had the accent matching the flag.*
- "Theme" is already a locale key. "Appearance", "Set by the theme" and the theme names go
  into every pack; pt-BR has a fingerprint test.

### Values tested in the app

| Theme | Dark | Light |
|---|---|---|
| Pride | `#ff453a #ff9f0a #ffd60a #30d158 #0a84ff #bf5af2` at .42 | the same at .40 |
| Trans pride | `#5bcefa #f5a9b8 rgba(255,255,255,.75) #f5a9b8 #5bcefa` at .48 | `#38bdf8 #f472b6 #ffffff #f472b6 #38bdf8` at .50 |
| Black unity | `#e31b23 #4a4a4e #00a651` at .42 | `#e31b23 #e31b23 rgba(0,0,0,.6) #00a651 #00a651` at .38 |

Trans pride dark differs from what was first tried (a full white stripe at .58): that fails 4.5:1 even for white text, so the white stripe is softened and the strength is .48. Black unity light is .38, not .40, to pass with the stronger secondary text below.

Under a theme, secondary text is drawn stronger (dark `rgba(235,235,245,.86)`, light `rgba(60,60,67,.92)`) so it keeps 4.5:1 over the glow.

Strength is per theme and per mode; one number for all did not work (pale stripes vanish on the
light canvas, and Trans pride was too faint in dark at .42; it ships at .48 with a softened white stripe, so a phone check is still needed). In light mode Black unity doubles
its red and green so the black band falls behind the card, not behind the date line, where it
made the grey date text unreadable. The glow is off under `prefers-contrast: more` and
`prefers-reduced-transparency: reduce`, and cards are solid again there.

### Black unity

The flag is red, black and green. Black vanishes on the app's black background. In dark mode the
black band is drawn as dark grey in the glow and left out of the dot colours (red and green
alternate); in light mode it
is true black. This needs a human eye on a phone before it ships.

### Checks

- Unit test: for every theme and both modes, the page's label colour and its secondary label
  colour (the date under the title) over the strongest part of the glow keep at least 4.5:1 contrast, and the same for text on a
  see-through card over the glow (reuse `accent.js`'s contrast helper).
- Unit test: unknown, malformed and missing `skin` values draw no theme and survive a sync
  merge.
- Settings test: picking a theme stores it, picking None removes it and the old accent returns.
- `check-locales` and `check-source-strings` stay green.
- A tap of every new control in the real app, in dark and light.

## Later steps

- **Step 2, materials and effects.** `Theme` gains optional `material` (how cards and bars are
  drawn: matte, glass, paper) and `effects`. Check first what the iPhone glass work already put
  in `index.css`.
- **Step 3, moving backgrounds.** `Theme` gains optional `background`. Must stop under
  `prefers-reduced-motion`, pause when the app is hidden, and be measured for battery on a real
  phone before it ships.

## Left to the builder

- The exact glow size, blur and opacity per mode, within the contrast test.
- The exact chart shades per theme and mode.
- The exact accent hex per theme (start: Pride violet, Trans light blue, Black unity green).
- Which element carries the glow layer.
