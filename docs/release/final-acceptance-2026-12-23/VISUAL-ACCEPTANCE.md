# Visual acceptance, candidate `eb87000f` + this branch, 2026-12-23

Method: a throwaway production build (`vite build`) served by `vite preview` against a throwaway API with an empty data
directory, driven by Playwright Chromium 1255. Guest mode, 18+, "Just training", tour declined. Ten routes
(`/home`, `/plan`, `/library`, `/stats`, `/history`, `/measurements`, `/settings`, `/addons`, `/muscles`, `/tools`)
at eight widths (320, 360, 390, 430, 768, 1024, 1440, 1920), plus `/home` at 390 with `prefers-reduced-motion`.
Per shot: horizontal overflow (`scrollWidth - clientWidth`), axe-core with the WCAG 2.2 A/AA tags, console errors,
requests leaving the origin. Screenshots were then read by eye.

Dark theme only: the app has no light theme. Seasonal decorations (string lights, snow, snowman) are the December
theme and intentional. Landscape, foldable and large-text states were covered by the e2e `responsive-acceptance`
spec (10 viewports incl. 844×390 and 712×814, 200 % zoom), not by this pass.

## Results

| Build | Shots | Overflow > 0 | axe violations | Console errors | External requests |
|---|---|---|---|---|---|
| `eb87000f` (before) | 81 | 0 | 0 | 0 | 0 |
| this branch (after) | 81 | 0 | 0 | 0 | 0 |

## Defect found and fixed

**V1. Compact desktop rail breaks labels mid-word (1000 to 1239 px).** At 1024 px the sidebar is the 112 px
"labelled rail" from `adaptive.css`, but the buttons stayed in a row layout: `TabBar.css` is loaded after
`adaptive.css` and its desktop rules have the same specificity, so the column layout, centred text and smaller
padding never applied. The label got a third of the rail and `Explore`, `Progress` and `Choose a workout` broke
inside words ("Explor/e", "Progr/ess"). Not caught before: the overflow check only measures the viewport, and the
responsive e2e spec asserts visibility and hit-testing, not word integrity.

Fix (`frontend/src/adaptive.css`): prefix the band's rules with `html` so they win on specificity rather than on
sheet order, and drop the now-redundant row override on the picker. No other width changes (1240 px+ untouched,
below 1000 px untouched: the probe reports no split word at 1240 and the 80-shot audit is unchanged).

Regression test: `frontend/e2e/responsive-acceptance.e2e.mjs` "the compact desktop rail keeps every tab label on
whole words" walks every word of every rail label with a `Range` and fails if a word spans more than one line box,
at 1000, 1024 and 1239 px. Red on the old build (`Explore, Progress, Choose, workout` at all three widths), green on
the fixed build (`evidence/rail-e2e-old.log`, `rail-e2e-fixed.log`).

| Before | After |
|---|---|
| ![1024 before](shots/rail-1024-before.png) | ![1024 after](shots/rail-1024-after.png) |

## Looked at and found sound

- 320 px: home, plan, history, library all fit; tab bar labels one line; Start bar not covered.
- 768 px: two-column cards, floating tab bar with Start; no overlap with the guest banner.
- 1440 / 1920 px: full sidebar with secondary links; two-column home; widths capped by `--iv-content-max`.
- Reduced motion: same layout, decorations static, no auto-playing motion.
- Empty states (no routines, no workouts, no measurements) carry a primary action each.
- Focus rings visible on every control reached by Tab in the e2e a11y specs (`accessibility-*.e2e.mjs`).

## Not covered here

Real phones (G18), screen readers by hand, light-text-size settings, the active-workout screen beyond the e2e spec,
and Firefox (not installed; CI opt-in only).
