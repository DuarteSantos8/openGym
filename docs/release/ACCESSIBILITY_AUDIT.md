# Browser and visual evidence

Target: [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/), not a conformance claim. Local Windows production build, Playwright Chromium, reduced motion, synthetic English adult guest, dark theme, service workers blocked. No user data or licensed exercise media in screenshots.

Before and after, a temporary local harness used `@axe-core/playwright` (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`) at 320×680, 390×844 and 1280×844. Wait for fonts and two animation frames. Seven screens × three widths per build: zero reported violations, zero horizontal document overflow. Tab back onto the first set, press Space, wait for the local done flag and reload: checked in all three contexts on both builds. No external requests, page/console errors or cookies observed in these contexts. Early setup hit the age screen instead of Plan; repeated the whole matrix with the adult fixture from `frontend/e2e/fixtures.mjs`. No bypass in product code.

**Manual screenshot review found what axe missed:** the monthly summary, itself a two-column grid, occupied the narrow right track while Lifts started below. At 1280 the count wrapped to nine lines. Full-width outer track restores the weekly rows, shortcuts and space for Lifts. Reviewed paired contact sheet and final desktop/phone Progress captures. The visible timers vary. No intentional phone redesign.

| Screen | Phone before / after | Desktop before / after |
|---|---|---|
| Sign-in | [before](evidence/before-320-login.png) / [after](evidence/after-320-login.png) | [before](evidence/before-1280-login.png) / [after](evidence/after-1280-login.png) |
| Home | [before](evidence/before-320-home.png) / [after](evidence/after-320-home.png) | [before](evidence/before-1280-home.png) / [after](evidence/after-1280-home.png) |
| Plan | [before](evidence/before-320-plan.png) / [after](evidence/after-320-plan.png) | [before](evidence/before-1280-plan.png) / [after](evidence/after-1280-plan.png) |
| Library | [before](evidence/before-320-library.png) / [after](evidence/after-320-library.png) | [before](evidence/before-1280-library.png) / [after](evidence/after-1280-library.png) |
| Workout | [before](evidence/before-320-workout.png) / [after](evidence/after-320-workout.png) | [before](evidence/before-1280-workout.png) / [after](evidence/after-1280-workout.png) |
| Progress | [before](evidence/before-320-stats.png) / [after](evidence/after-320-stats.png) | [before](evidence/before-1280-stats.png) / [after](evidence/after-1280-stats.png) |
| Settings | [before](evidence/before-320-settings.png) / [after](evidence/after-320-settings.png) | [before](evidence/before-1280-settings.png) / [after](evidence/after-1280-settings.png) |

Durable checks: [commands](TEST_MATRIX.md). New browser regression covers 320, 375, 390, 430, 768, 1024, 1240, 1280, 1440 and 1920 CSS pixels for the English counts. Existing navigation tests include Arabic/light, English/dark, Escape, focus restoration and back navigation. These do not replace physical touch, VoiceOver/TalkBack, large text, zoom, controller, contrast across charts or language review.
