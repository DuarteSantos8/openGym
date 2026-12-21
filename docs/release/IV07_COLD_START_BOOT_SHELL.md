# IV07 cold start | hero-first boot shell (lab proxy only)

Standalone engineering record for branch `perf/iv07-first-rep-cold-start` (based on `main` at `7ca60c246`). Kept separate from `docs/release/PERFORMANCE_REPORT.md` to avoid merging conflicts while PR #326 is open.

Lab proxy only: Windows, Playwright Chromium, Lighthouse 13.9.1, three fresh navigations per build and throttling mode to anonymous `/` served by Vite preview (`127.0.0.1:25173`) with a local API (`127.0.0.1:3000`). Moto G Power `412x823`, DPR `1.75`, `4x` CPU slowdown, `150 ms` RTT, `1,638.4 kbps` throughput. Not a hosted Cloud build, physical phone, field p75 LCP/CLS/INP measurement, or production latency claim.

## Summary of change

- **Thin entry shell (`frontend/src/main.jsx`, `frontend/src/first-rep/shell.jsx`, `frontend/src/first-rep/entrance.js`, `frontend/src/first-rep/PanelWait.jsx`, `frontend/src/startup.js`):** First-run anonymous visitors on `/` or `/home` (not demo mode, not `prefers-reduced-motion: reduce`, no OIDC callback query, no `iv_first_rep_seen`, `gym_owner`, `gym_user`, or `gym_guest` storage keys) mount only the first-rep shell instead of pulling `App.jsx`, `useStore`, and the exercise catalogue into the first-load script.
- **Hero-first sequencing (`frontend/src/first-rep/FirstRep.jsx`, `frontend/src/first-rep/shell.jsx`, `frontend/src/App.jsx`):** `App.jsx` and `startup.js` load after `FirstRep` signals `onReady` (3D scene loaded, Skip, lift, scroll past `40 px`, or WebGL fallback). Removing `.vfade` (`opacity: 0` on frame 0) from the initial cold-start shell allows Chrome to record `h1.rep-title` on first paint instead of waiting ~1.1 s for the webfont swap. Once `App` loads, it renders `<Login />` into the existing `.rep-auth` slot with focus handoff, portals overlays to `#root`, and calls `release()` with `skipBoot` when a server session already exists with empty local storage.
- **Offline service-worker integrity (`frontend/scripts/sw-stamp.mjs`, `frontend/public/sw.js`, `frontend/vite.config.js`):** `bootAssets(bundle)` collects the static JS and CSS closure of `App.jsx` and `startup.js` (23 assets in the current production build) and stamps `__BOOT__` into `sw.js`. `precache()` requires those `BOOT` assets alongside `index.html` scripts so a partial install cannot replace a working offline cache.
- **Chunk-load recovery & key parity (`frontend/src/first-rep/shell.jsx`, `frontend/src/first-rep/FirstRep.jsx`, `frontend/src/first-rep/entrance.js`):** `BootBoundary` wraps both `<Suspense>` mounts in `shell.jsx` so a failed `App.jsx`/`startup.js` dynamic import lifts `#boot` and shows a `role="alert"` reload fallback instead of a blank screen, and `FirstRep.jsx` shares `SEEN` from `entrance.js` (addressing Warp read-only review advisories F4 and F6; +0.2 kB gzipped over the `105.5 kB` Lighthouse-measured build).
- **Budget guard (`frontend/bundle-budget.json`):** `entryJsGzip` ceiling tightened from `950000` to `125000` bytes (`105.7 kB` final build) so regressions that pull `App` or the catalogue back into the entry fail `check-bundle-budget.mjs` and `scripts/check-bundle-budget.test.mjs`.

## Lab measurements (medians of 3 runs)

| Build | Entry JS gzip | DevTools LCP | Simulated LCP | Perf (DT / Sim) | A11y / BP / SEO |
|---|---:|---:|---:|---:|---:|
| `main` baseline (`7ca60c246`) | 824.0 kB | 8,313 ms | 7,307 ms | 51 / 61 | 100 / 100 / 100 |
| Reduced catalogue spike (1,377 / 5,632 exercises) | 709 kB | 7,614 ms | 6,695 ms | 48 / 62 | — |
| First-rep-only ceiling spike (no `App` loaded) | 98 kB | 2,271 ms | 2,266 ms | 79 / 86 | 98 / 100 / 100 |
| Split v1 (eager `App` import) | 105.4 kB | 4,675 ms | 7,554 ms | 49 / 59 | 100 / 100 / 100 |
| Split v2 (hero-first, `.vfade` kept) | 105.5 kB | 3,253 ms | 7,671 ms | 61 / 60 | 100 / 100 / 100 |
| **Split v3 (this branch, hero-first, no `.vfade`)** | **105.5 kB** | **2,283 ms** | **3,175 ms** | **69 / 77** | **100 / 100 / 100** |

Detailed 3-run numbers for `main` baseline vs this branch (Split v3):

- **DevTools real throttling (`--throttling-method=devtools`):**
  - Baseline: LCP `7,996 / 8,313 / 8,417 ms` (median `8,313 ms`), FCP median `1,969 ms`, TBT median `1,112 ms`, SI median `2,012 ms`, CLS `0`, Perf `54 / 49 / 51`.
  - This branch: LCP `2,218 / 2,283 / 2,314 ms` (median `2,283 ms`, `-6,030 ms` / `-73%`, all three runs under `2,500 ms`), FCP median `1,860 ms`, TBT median `1,276 ms`, SI median `4,781 ms`, CLS `0.0014`, Perf `69 / 68 / 75`.
- **Simulated throttling (`--throttling-method=simulate`):**
  - Baseline: LCP `7,294 / 7,307 / 7,327 ms` (median `7,307 ms`), FCP median `1,060 ms`, TBT median `548 ms`, SI median `3,448 ms`, CLS `0`, Perf `61 / 61 / 61`.
  - This branch: LCP `3,169 / 3,175 / 3,778 ms` (median `3,175 ms`, `-4,132 ms` / `-57%`), FCP median `1,058 ms`, TBT median `598 ms`, SI median `3,212 ms`, CLS median `0` (`0.0014 / 0 / 0`), Perf `77 / 77 / 73`.

## Trade-offs and limits

- **TBT:** Real-throttling TBT median rose from `1,112 ms` to `1,276 ms` (simulated `548 ms` to `598 ms`) because `App.jsx` and `startup.js` still evaluate once `FirstRep` completes. This change targets first-paint LCP and does not prove INP <= `200 ms`.
- **DevTools Speed Index:** Real-throttling SI rose from `2,012 ms` to `4,781 ms` (simulated improved from `3,448 ms` to `3,212 ms`) because the baseline `#boot` dark splash visually matched the final page background early, whereas the boot shell paints the hero first and then finishes the 3D scene and sign-in controls.
- **Simulated vs real throttling:** Simulated LCP (`3,175 ms` median) stays above `2,500 ms` under Lantern modelling while all three real-throttling runs finish at `2,218–2,314 ms`. Hosted-edge and physical-device verification under O1/O2 are still required before closing IV07 for release.
- **Scope guardrails:** No new production packages, no telemetry added, no CSP weakening, and no edits under `supabase/`.

## Verification on this branch

- Production build (`npm run build`): first load `5` files, script `105.7 kB`, styles `49.0 kB` gzipped; `dist/sw.js` stamps `23` required `BOOT` assets.
- Static gates: `check-bundle-budget.mjs dist`, `check-bundle-syntax.mjs dist` (Safari 15.5), `check-season-clock.mjs dist`, `check-locales.mjs` (25 locales, 5,999 keys), and `check-source-strings.mjs --strict` (4,692 strings) all passed.
- Full frontend Vitest suite (`--maxWorkers=8`): `1,045` files, `12,021` tests passed (`0` failed, `0` skipped), including `scripts/check-bundle-budget.test.mjs`, `src/first-rep/entrance.test.js`, `src/first-rep/FirstRep.test.jsx`, `src/first-rep/shell.test.jsx`, `src/App.entrance.test.jsx`, and `src/lib/sw-lazy.test.js`.
- Browser e2e:
  - `first-rep.e2e.mjs` + `boot-no-server.e2e.mjs` (`chromium` and `iphone-webkit`): `24 / 24` passed, including held-`App`-chunk hero paint and signed-in empty-storage hand-back.
  - `a11y.e2e.mjs` (`chromium` and `iphone-webkit`): `24 / 24` passed.
  - `cloud-chromium` `first-workout-journey.e2e.mjs`: `1 / 1` passed.
  - Demo build (`VITE_DEMO=1`) + `scripts/ci/ui-layout.mjs`: passed.
