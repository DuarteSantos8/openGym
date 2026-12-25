# App styles (themes)

Settings, Look & Home, Style. A style recolours the whole app: the page, the cards, the text and
the lines, and maybe a few decorative touches. Added in 1.4.8 with Classic, Midnight, Paper,
Hazard and Quest. Adding one is meant to be a small pull request: one file, one line in the
registry, and the tests that already run over every style.

## How it works

- `frontend/src/lib/themes/<id>.ts` holds one style (`AppStyle` in `types.ts`).
- `frontend/src/lib/themes/index.ts` is the registry (`STYLES`) and puts the chosen style on the
  page: `html[data-style="<id>"]` and one `<style id="app-style">` with that style's CSS. Only the
  chosen style's CSS is ever on the page; Classic writes none.
- The pick is stored as `appStyle` in the profile and synced like the accent (a plain setting,
  stamped by `sync-merge.ts`). An app that does not know the stored id draws Classic, so a new
  style never breaks an older app.

### What wins over what

From the bottom up:

1. Settings, Theme (dark, light, system) sets `html[data-theme]`.
2. A style has a `base` (`'dark'` or `'light'`) that overrides Theme while it is chosen. Settings
   shows Theme as "This style is always dark/light". Classic has no base and follows Theme.
3. The style's tokens and deco. They are scoped to
   `:root[data-style="<id>"][data-theme="<base>"]`, so the rest timer's screen flash (which flips
   `data-theme` for a moment) still blinks.
4. The accent: the user's colour, or a seasonal theme's colours while those are switched on.
   **A style never sets `--acc`, `--acc-2`, `--acc-ink` or `--on-acc`.** The registry works out
   lighter or darker shades of the accent and status words by itself where the style's fills need
   them (`styleInks`), so small text and tinted buttons keep 4.5:1.
5. Seasonal decorations (`html[data-season]`) on top of everything.

Dark animations (`darkMedia`, `html[data-media="dark"]`) is separate: it inverts the catalogue's
exercise pictures (`.exmedia.cat`, `.thumb.cat`) with a CSS filter, always or only while the page
is dark. Your own photos and videos never get the class.

## Adding a style

1. **One file**, `frontend/src/lib/themes/<id>.ts`:

   ```ts
   import type { AppStyle } from './types.ts'

   const dusk: AppStyle = {
     id: 'dusk',              // lowercase, never renamed once shipped
     name: 'Dusk',            // English, shown through t()
     base: 'dark',
     tokens: {
       '--bg': '#0d0f14', '--bg-el': '#12151c',
       '--surface': '#191d26', '--surface-2': '#232836', '--surface-3': '#2f3546',
       '--surface-raised': '#232836', '--raised-line': 'rgba(255,255,255,.12)',
       '--label': '#f2f4f8', '--label-2': 'rgba(225,230,240,.70)', '--label-3': 'rgba(225,230,240,.38)',
       '--label-4': 'rgba(225,230,240,.20)', '--label-dim': 'rgba(225,230,240,.66)',
       '--sep': 'rgba(150,160,190,.34)', '--sep-op': 'rgba(150,160,190,.22)',
     },
     // optional, decoration only; `:style` becomes this style's scope
     deco: `:style #tabbar{border-top:1px solid var(--sep)}`,
   }
   export default dusk
   ```

   - Tokens are the custom properties `index.css` already draws with (`TokenName` lists them):
     surfaces, text, lines and corner radii. Values are plain colours or lengths.
   - **Edges and panels are tokens, not deco.** `index.css` keeps the lists of what is a surface, so
     every row, chip, button and sheet follows: `--panel` is the fill of cards, list rows and grouped
     lists (a gradient is fine), `--edge` their box-shadow (a frame, a fine line, a lift),
     `--edge-row` the same for single list rows when they should differ, `--edge-small` for chips,
     round buttons, fields and tiles (a fine line in `--sep` if you set none), `--edge-sheet` for an
     open sheet. `--seg-on` is the chosen part of a segmented control in a dark style. If cards and
     page have the same colour, set `--edge`.
   - `deco` is for colours, borders, shadows and type: no layout changes, nothing that moves a tap
     target. Start every selector with `:style`.
   - Stops of a gradient in `--panel` are checked for contrast by themselves. If the deco paints
     another one that text stands on, list its stops in `textOn`. `swatch` is an optional background for the bottom bar of the style's
     picture in Settings; `vars` holds extra variables the deco reads.
   - Your own names only: no franchise names, logos, fonts or trademarks.

2. **One line** in `STYLES` in `frontend/src/lib/themes/index.ts`.

3. **The name in every locale** under `frontend/src/locales/` (a real translation), then
   `node scripts/check-locales.mjs` in `frontend/`. pt-BR inherits pt-PT: see the note at the top
   of `pt-BR.js` and `node scripts/pt-br-inheritance-fingerprint.mjs`.

4. **The test**: `PATH=/opt/node22/bin:$PATH npx vitest run src/lib/themes` in `frontend/`.
   `themes.test.js` runs over every style in `STYLES` and checks, among other things:
   - `--label` at 7:1 and `--label-2` and `--label-dim` at 4.5:1 (WCAG AA for body text) on the
     page, a card, a raised fill and every stop of the panel;
   - every accent preset, a custom accent and the status colours at 4.5:1 as small text, plain and
     on their own tint (tinted buttons, tags, list rows, sheets);
   - cards stand out from the page, by their fill or an edge, and every surface in `index.css` is on
     an edge list (a new component with a `--surface` fill goes on one, or on the test's list of
     exceptions);
   - every rule of the style's CSS sits inside its scope, and the name is in every language pack.

   If a check fails, change the colour, not the test.
