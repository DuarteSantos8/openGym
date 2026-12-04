# Device and browser compatibility

This record covers web, not native app or physical-device acceptance. The exact candidate must be matched to each browser artifact; do not carry forward a pass from an earlier commit.

| Surface | Repository project or check | Evidence boundary |
|---|---|---|
| Phone-sized Chromium | `chromium`, 390 × 844 viewport | Browser emulation, not desktop evidence. |
| Android-sized Chromium | `pixel-chromium`, Playwright Pixel 7 | Browser emulation, not Android native or real-device evidence. |
| iPhone WebKit | `iphone-webkit`, Playwright iPhone 13 profile | Linux WebKit emulation, not Mobile Safari, not the separately required Windows WebKit reproduction. |
| Cloud Chromium | `cloud-chromium` | Real local linked Node API and synthetic identity fixtures, not hosted Supabase. |
| Cloud iPhone WebKit | `cloud-iphone-webkit` | Same isolation boundary with iPhone 13 WebKit emulation. |
| Desktop/tablet | No default desktop or tablet project in `playwright.config.mjs` | NOT RUN as separate first-workout journeys. Wide viewport, keyboard and overflow must be evidenced separately. |
| PWA and offline | Local worker registration, offline navigation and workout checks | Existing coverage does not certify OS installation flow, suspend/kill recovery or cross-device restore. |
| Manual assistive technology | Axe, accessible names and reduced-motion tests are automated | NOT RUN with a real screen reader; no substitution by axe alone. |

The browser matrix runs one local worker, no retries, and stages the main exercise media, photos and demos through `test:e2e`. Dependencies and browser versions are pinned to the repository/CI. Underlying shard exit statuses and totals, when available, belong in [the acceptance report](APP_ACCEPTANCE_FINAL.md).

Configured exclusions: the camera-backed movement lab skips WebKit because it does not expose the required fake camera fixture. The Coach interruption/recovery scenario runs only in `chromium` because it restarts a fixture service and induces a provider timeout once per run; Pixel and iPhone projects therefore exclude it. Report actual skipped cases from completed shards separately from this static configuration. Native app builds, physical Android devices, and billing are not part of this web phase.
