# Device and browser compatibility (web)

The exact `e5e955448064` local browser run finished with 232 passed, three configured skips and zero failures across 235 scheduled cases. The IV-W4 results below are focused evidence on a later worker revision, not a final exact-head suite. See the [acceptance report](APP_ACCEPTANCE_FINAL.md) for the revision and shard totals.

| Web project | What it represents | Evidence boundary |
|---|---|---|
| `chromium` | Chromium, default 390 × 844 viewport | Default matrix; IV-W4 guest workout and responsive cases. Mobile viewport is not a device or desktop browser check. |
| `pixel-chromium` | Chromium with Playwright Pixel 7 profile | Default matrix; IV-W4 guest workout and responsive cases. Not Android native. |
| `iphone-webkit` | WebKit with Playwright iPhone 13 profile | Default matrix; IV-W4 guest workout and responsive cases. Linux WebKit is not physical Mobile Safari or Windows WebKit. |
| `cloud-chromium`, `cloud-iphone-webkit` | Cloud edition with a local linked Node API | Default when `E2E_BASE_URL` is unset; IV-W2 ran 15 cases per engine, IV-W4 ran one first-workout journey per engine. Synthetic identity, not hosted Supabase. |
| `firefox-smoke` | Firefox, one opt-in smoke (`E2E_FIREFOX=1`) | Passed within IV-W4's 45-case run. Not part of the five default projects; not a complete Firefox suite. |
| Desktop/tablet, RTL, motion and zoom | IV-W4 `responsive-acceptance.e2e.mjs` | Eight viewport sizes, desktop/tablet widths, RTL, reduced motion, zoom and simulated resize checks. Not a physical rotation test or a separate desktop/tablet authenticated journey. |
| PWA, keyboard and assistive technology | Local offline/worker, keyboard, accessible name and axe cases | No OS install/suspend/kill evidence or manual screen-reader run. |
| Native and real device checks | Capacitor iOS/Android and watches | Out of scope for this web gate. Real-device rotation and hosted behavior are not verified. |

In the baseline default run, WebKit excluded the fake-camera movement-lab case and Pixel Chromium and iPhone WebKit excluded the Coach interruption/recovery fixture. These three configured skips are not passes. Per-project defaults, asset staging and the opt-in Firefox gate come from [`playwright.config.mjs`](../../frontend/playwright.config.mjs) and the frontend `test:e2e` script.

IV-W4's replacement evidence uses neutral placeholders for catalogue media, photos and demos, with requests checked for real responses; regular captures are disabled and screenshot runs are explicit. Earlier media-bearing artifacts were quarantined. Do not use them as acceptance evidence or send them to a model.

The later `8a10576d2` integration gate recorded 303 browser passes, 8 failures and 3 skips (`INT/web-acceptance-8a10576d2.log`). The eight failures passed after the IV-W10 fixes; full-matrix verification is still in progress (`IV-W10.md`, ops records). IV-W11's [seasonal fallback checks](FEATURE_TEST_MATRIX.md#worker-evidence) cover the optional asset failure separately, not physical Safari.

**Final regression:** PENDING (orchestrator)
