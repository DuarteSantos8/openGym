# Feature-to-test matrix (draft)

## Release takeover coverage, 2026-12-12

| Journey or contract | Evidence and release boundary |
|---|---|
| Account, local guest and persistence | Existing Playwright account suites exercise local loopback API and synthetic identity on Chromium and iPhone WebKit. Real staging identity, mail, provider sign-in, isolated account lifecycle and physical devices remain open. |
| Workout completion, history, search and stats | Existing first-workout, app-navigator, history/control feedback, routine-weekly-sets and stats-excluded browser suites. Component checks pin Trainer timer teardown. Physical-device and assistive technology checks remain open. |
| B09 routine variants and shared weights | Plan/link parser and UI tests, including oversized fallback with and without weights. The tested fallback carries variant data on Chromium and iPhone WebKit. Both import previews report malformed variants in the same two engines. Printing still renders variant A under the current approved scope. |
| B10 programmes, B08 gear, B12 goals and B13 titles | Shared progression engine, MCP tool readback, gear contract, goal scope, and GPX/TCX/FIT fixture parity tests. Exercise real owned files only in an authorized isolated environment. |
| Import, reconciliation and retained history | Existing log-from-text browser tests assert persisted IDs and dates under cancellation, duplicate data and explicit decisions. Replacement history browser coverage adds circuit comparisons, restore, second live tab and reload. |
| Unit switching and machine settings | Browser settings conversion and store/server sync tests. Label-only changes preserve the entered value and volume. Converted snapshots follow the shared sync contract. |
| Supabase and edge | Four migration files applied to disposable PostgreSQL WASM and existing RLS SQL assertions completed with synthetic-account rollback. The Node migration, Edge Functions and Worker fixture checks also ran locally. Hosted account, billing and recovery remain external gates. |
| Mobile, tablet, desktop and accessibility | Rendered Playwright viewport, axe and keyboard suites. Emulated WebKit and touch profiles leave physical Safari and assisted-use validation open. Native watch apps are outside the universal web release. |

## Final candidate execution - 2026-12-05

See the [complete final candidate evidence](FINAL-PUBLICATION-2026-12-05.md). Worker rows below retain their earlier revision-specific scope.

Local synthetic assertions count only for the paths they exercised. Fixture identity, emulated devices and aggregate coverage do not establish hosted acceptance. Counts below describe individual runs and must not be summed across overlapping suites. Worker reports, review rounds and named logs are in ops records.

## Worker evidence

| Task | Feature and test files | Observed result and boundary |
|---|---|---|
| IV-W1 / IV-W1b | Web/native scope, Settings, web gate, bundle guards. `Settings.web-scope.test.jsx`, `settings-pages.test.jsx`, `check-bundle-syntax.test.mjs`; fatigue probe and Coach core import check. | Initial Settings pair: 57 passed; Safari syntax: 8 passed. Review round: 13 Settings tests, including six native-row positive controls; shell syntax, both fatigue probes and 33 core imports passed. Gate restores CI's asset staging and all five default web projects. Registry audit: zero shipped advisories, three dev-only frontend residuals. Reviewed and integrated; worker did not run the full gate. |
| IV-W2 / IV-W2b | Auth/session, profile isolation, revisions, offline pending sync, guest import and Cloud configuration: `useStore.sync.test.jsx`, `check-cloud-bundle-config.test.mjs`, `server-data-rev.test.js`, `server-tokens.test.js`, `cloud/account.e2e.mjs`, `cloud/logout-order.e2e.mjs`. | An acknowledgement could clear a newer pending copy; it now clears only the written snapshot. Public Cloud build input could accept a privileged Supabase key; it now refuses it. RED/GREEN controls. Post-review focused run: 29 frontend and 9 API tests; 30 Cloud browser cases (15 per engine). The 4-case restart/revision run also passed. Reviewed and integrated; Cloud tests used fixture identity. |
| IV-W3 / IV-W3b | Input, limits, OAuth, privacy and API operations: `server-ops-drill.test.js`, `server-oauth.test.js`, `server-bad-input.test.js`, `server-db-unreadable.test.js`, `server-push-device.test.js`, `durable.test.js`, `openapi-routes.test.js`. | SIGTERM killed an accepted write; drain now persists and acknowledges it before exit. A 600-second rest timer formerly held the process until the 8-second error exit; pending timers no longer block a clean drain. OAuth overflow formerly closed the socket; token/revoke now return readable 413. Late drain 503 carries CORS headers. Drill verified two synthetic profiles, restart, corrupt DB fallback and cold restore. Final focused 215 passed (zero failures/skips); post-commit 30; independent re-review 26 passed. Integrated. |
| IV-W4 / IV-W4b | First workout with Coach off, synthetic Cloud sign-in and restore, responsive and accessibility: `first-workout-journey.e2e.mjs`, `cloud/first-workout-journey.e2e.mjs`, `responsive-acceptance.e2e.mjs`. | Reviewed media-safe runs: 45/45 (5 journeys and 40 responsive, including one opt-in Firefox smoke); 6/6 focused after fixes; 2/2 Cloud after integration polish. Stubbed catalogue assets, deterministic waits and disabled routine captures replace quarantined prior evidence. No real devices or hosted accounts. |
| IV-W5 / IV-W5b | Optional Coach: `api/test/coach-robustness.test.js`. | 15 passed, zero failures/skips, including auth/consent/quota, transient and malformed replies, proposal approval state, positive controls for privacy and media exclusion, and local stubs for provider failures. Reviewed and integrated; not a live provider check. |
| IV-W6 | MCP boundaries and hosted QA planning: `mcp/test/http.e2e.test.js`, hosted owner runbook and production config manifest (ops records). | 162/162 full MCP, plain-Node check passed. Review required an expiry positive control and real unavailable-address wiring; IV-W7 fixed both and 14/14 HTTP tests passed. Integrated. Hosted planning is not hosted execution. |
| IV-W7 | One live synthetic Coach Help request on local `ca5e35595`, plus IV-W6 `http.e2e.test.js` review fixes. | One outbound request, no retries; provider HTTP 200, status 0, `MiniMax-M3.1-Flash`, 2,801 ms provider / 2,810 ms route, 333 input / 7 output / 340 total tokens. `POST /api/coach/help` picked the expected help entry; app cap moved 0/1 to 1/1, `/api/data` was unchanged. Removing the credential made Coach status return 503 `off`; core GET/PUT/GET remained 200. No freeform ask, approval, hosted inference, quota/billing estimate or performance claim. |
| IV-W8 | Secondary web features: `secondary-features.e2e.mjs` (11 cases), `ont-import.e2e.mjs`, `lazy-view.test.jsx`. | Lazy views keep their local state across parent re-renders, and prefetched views still render on the first commit. Review-round media-safe run: 24 passed across Chromium and iPhone WebKit (`IV-W8/review-round-1-e2e.log`). The final worker follow-up passed 10 focused unit tests, six scoped browser cases and three additional WebKit check-in repeats (`IV-W8/final-head-adhoc-rerun.log`). Merged at `8a10576d2`; independent re-review **APPROVE** (`EXECUTION-LEDGER.md`). |
| IV-W11 | Optional seasonal assets failing to load offline: `Seasonal.offline.test.jsx`. | WebKit's `Unable to preload CSS` error could unmount the whole app because `SeasonalLayer` sits outside any error boundary. If its module or CSS cannot load, the layer now renders nothing and `openSeasonal` resolves `false`. Both regression cases failed on old code (`IV-W11/red.log`, `IV-W11/red-2.log`); both fixed-code runs passed 49 seasonal tests across four files (`IV-W11/green.log`, `IV-W11/green-2.log`). Merged at `923393aaa`; independent review **APPROVE** (`EXECUTION-LEDGER.md`). |
| Final regression | Exact integrated web candidate and required checks | PENDING (orchestrator) |

## Scenario boundaries

- First-run navigation, Tour, starter cards and Help have direct coverage (`beginner-tour.e2e.mjs`, `starter-cards.e2e.mjs`, `app-help.e2e.mjs`); the full signed-in hosted journey has not run. The local first-workout path exercises Workout, History and Progress without relying on AI.
- Library and plans (`exercise-guide.e2e.mjs`, `find-my-plan.e2e.mjs`, `routine-weekly-sets.e2e.mjs`), guided training (`guided-workout.e2e.mjs`) and progress (`body-focus.e2e.mjs`, calculation tests) have scoped assertions, not independent acceptance of every mode or fixture. IV-W8 adds scoped assertions for search, Nutrition/Hydration, import/export, measurements, units, RTL, theme and backup.
- The Playwright browser fixture does not verify real email or OIDC delivery/callbacks, independent hosted storage, device rotation, native runtime, billing, or production operation. See [remaining gates](RELEASE_BLOCKERS.md) and [browser scope](DEVICE_COMPATIBILITY.md).

## Hash route declarations

- `/home`
- `/checkin`
- `/plan`
- `/plan/r/:id`
- `/plan/programmes`
- `/plan/prog/:id`
- `/workout`
- `/stats`
- `/history`
- `/library`
- `/muscles`
- `/community`
- `/structural-balance`
- `/tools`
- `/start`
- `/learn`
- `/journal`
- `/progress-photos`
- `/measurements`
- `/nutrition`
- `/addons`
- `/connect/:id`
- `/assistants`
- `/settings`
- `/app-help`
- `/settings/:page`
- `/coach`
- `/coach/intake`
- `/coach/proposal`
- `/coach/setup`
- `/admin`
- `/trainer`
- `/trainer/m/:id`
- `*`

## Endpoint index

See [API coverage](API_COVERAGE.md), [MCP permissions](FRONTEND_INTEGRATION_CONTRACT.md#mcp-tool-scopes), and [release blockers](RELEASE_BLOCKERS.md).
