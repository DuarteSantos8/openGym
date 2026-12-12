# Engineering health assessment

An evidence-driven, read-only assessment of the repository at `origin/main` = `7c8e70d906243bf2ac784225040939e55e7a53eb`.
Nothing was changed except this document. Every number below was measured on this host; every claim
cites the file and line or the exact command that produced it.

## Scope, method and environment

| Item | Value |
|---|---|
| Checkout | isolated worktree `wt-health`, branch `mimo/engineering-health`, based on `origin/main` (`7c8e70d9`) |
| Sparse checkout | `/*` except `/catalogue/media/` (per the assignment) |
| Host | Windows 10.0.26300 x64, PowerShell 5.1, Node v24.23.0 |
| Known-good baseline asserted by the owner | 16 API tests and 1 MCP test fail for environment reasons on pristine `main`; `dockerfile-copies.test.js` / `dockerfile-copy.test.js` fail on Windows (forward-slash paths) |
| What I did | read code and configs, ran read-only verification commands, measured sizes and counts |

Facts I confirmed about this host, rather than assumed:

- `sh` is **not** on `PATH` (`Get-Command sh` returns nothing; only the Windows Store `bash.exe` stub
  exists; Git Bash is at `C:\Program Files\Git\bin` but not on the child process' `PATH`).
  `spawnSync('sh', ...)` therefore fails with `ENOENT`. This is the cause of the frontend failures below.
- The network **is** reachable: `npm run build`'s `prebuild` step reported
  `stage-mediapipe: runtime copied, model downloaded and verified (5.8 MB)`.

### 1. What was run, and what it returned

| # | Command | Result |
|---|---|---|
| 1 | `frontend/`: `node node_modules/vitest/vitest.mjs run --maxWorkers=8` | **988 test files: 1 failed, 987 passed. 11,338 tests: 9 failed, 11,329 passed.** 212.25 s |
| 2 | `api/`: `node --test test/*.test.js` | **1,506 passed, 17 failed** (17 distinct failing cases across 14 files) |
| 3 | `mcp/`: `node node_modules/vitest/vitest.mjs run` | **13 files: 1 failed, 12 passed. 203 tests: 1 failed, 202 passed.** 6.04 s; 4 unhandled `EPERM: operation not permitted, watch` |
| 4 | `frontend/`: `npm run build` | **exit 0.** vite v8.3.5, 1,749 modules transformed, 191 chunks emitted, 1 build warning |
| 5 | `frontend/`: `node scripts/check-bundle-budget.mjs` | **`first load: 65 files, script 917.1 kB, styles 60.2 kB (gzipped)`** - inside the budget, but see section 8 |
| 6 | `frontend/`: `node scripts/check-locales.mjs` | `25 locales, 6174 keys each - in sync.` exit 0 |
| 7 | `frontend/`: `node scripts/check-source-strings.mjs --strict` | `4913 translated strings in src/, all present in the locale packs.` exit 0 |
| 8 | `scripts/ci/test-audit.mjs frontend/src frontend/scripts api/test mcp/test` | `11599 tests in 1169 files read.` - scanner flags: 9 possible missing assertions, 3 identical-body groups, 11 possible duplicate names, 35 files flagged for source-text checks (344 tests across those files) |
| 9 | `scripts/build-api-docs.mjs --check` | `website\api.html in sync: 178 endpoints, 46 schemas, 569.0 KB` exit 0 |
| 10 | `scripts/build-coach-assets.mjs --check` | in sync: 5,632 exercises, 1,209 plan exercises, 8 prompts. exit 0 |
| 11 | `scripts/ci/release-check.mjs` | frontend 1.4.5, api 1.4.5 - exit 0 |
| 12 | `scripts/ci/deps-audit.mjs frontend api mcp` | **shipped tree: `audit failed`** (registry lookup failed on this host) - inconclusive, see section 7 |

---

## 1. Build and type-check health

**What was inspected.** `frontend/package.json`, `frontend/vite.config.js`, `frontend/playwright.config.mjs`,
the three `package.json` manifests, and the build itself.

**What was run.** Command 4 above: `npm run build` - **exit 0**, 1,749 modules transformed.

**Findings.**

- **informational - there is no type-check step; the codebase is plain JS/JSX.** No `tsconfig.json`, no
  `tsc --noEmit`, no ESLint configuration in the repository. `frontend/package.json` scripts are
  `dev / build / test / test:watch / pdf:check / test:e2e / test:fatigue-probe / stage:mediapipe`.
  Correctness therefore rests entirely on the test suite. This is a deliberate project choice, not an
  oversight - but it means the 11,329 passing tests are the *only* static safety net, which raises the
  weight of every test-quality finding in section 2.
- **low - one build warning: an ineffective dynamic import.** `INEFFECTIVE_DYNAMIC_IMPORT
  src/components/PasswordAuth.jsx is dynamically imported by src/components/AppNavigator.jsx but also
  statically imported by src/components/DeleteAccount.jsx, src/components/OidcAccount.jsx,
  src/components/Passkeys.jsx, src/components/ServerSync.jsx, src/views/Login.jsx, ...`. The dynamic import
  buys no code-splitting.
- **informational - the build downloads an asset at build time.** `prebuild` runs `stage-mediapipe.mjs`, which
  downloaded and verified a 5.8 MB model. A build is therefore not reproducible offline unless the model is
  already staged.
- **informational - generated artifacts are in sync.** `website/api.html` (178 endpoints), the Coach assets
  (5,632 / 1,209 / 8) and the release versions all pass their `--check` modes (commands 9-11).

**Suggested next step.** Nothing is broken. If the owner wants a cheaper guard than a full type system, a
`eslint` pass over `frontend/src` would catch the unused-import class of problem that section 10 shows is
otherwise invisible.

---

## 2. Unit and integration tests

**What was inspected.** `scripts/ci/test-audit.mjs`, the whole `frontend/src`, `api/test`, `mcp/test`
tree, and the three suites' output.

**What was run.** Commands 1-3 and 8 above.

### Coverage shape

The suite is large and structurally sound. The repo's own auditor reads **11,599 tests in 1,169 files**.
The API suite runs **1,523** cases (1,506 pass, 17 fail) with no framework beyond `node --test`; the
frontend runs **11,338**; MCP runs **203**. Every area has a dedicated audit: `scripts/ci/test-audit.mjs`
for test quality, `scripts/ci/test-report.mjs` for runtime/coverage/slowest-test stats in the CI summary,
`scripts/ci/deps-audit.mjs` for advisories.

### The failures, and what they really are

The three suites reported 27 failing tests in total (9 frontend, 17 API, 1 MCP). The evidence below documents likely environment-related causes, but two of the 17 API failures are not accounted for by the recorded category counts. The baseline is not fully verified.

**Frontend - 9 failures, all one cause.** All nine are in `frontend/src/lib/api-base.test.js`, in the block
*"the web container refuses a BASE_PATH it cannot serve"*. The test shells out with
`spawnSync('sh', [join(WEB, '05-check-base-path.sh')], ...)` and asserts `r.status === 0`. I reproduced the
exact mechanism:

    > node -e "const {spawnSync}=require('node:child_process'); const r=spawnSync('sh',['../web/05-check-base-path.sh'],{encoding:'utf8'}); console.log('status=',r.status); console.log('error=',r.error&&r.error.code)"
    status= null
    error= ENOENT spawnSync sh ENOENT

`api-base.test.js:255` expects `0`, gets `null`. This is the missing POSIX `sh`, not a defect.

**API - 17 failures; the owner's earlier report lists 16 on a full checkout.**
The recorded category counts account for 15 failures; the underlying individual results need reconciliation:

| Cause | Count | Evidence |
|---|---|---|
| POSIX file-mode bits (Windows reports `0o666`, the test expects `0o600`) | 6 | `438 !== 384` in `credential.test.js:102`, `durable.test.js:25`, `integrations.test.js:70`, `server-db-unreadable.test.js:76`, `server-health-writable.test.js`, `server-media.test.js`, `trainers-core.test.js:200` |
| Forward-slash vs backslash path comparison in the Dockerfile guards | 2 | `dockerfile-copies.test.js:50`, `dockerfile-copy.test.js:46` - the failure lists `'coach\\config.js'` with backslashes |
| `SIGTERM` handling (POSIX signals) | 3 | `server-ops-drill.test.js:113,129,169` |
| Unix domain sockets | 2 | `server-recovery.test.js:142,166` - `no ... admin.sock` |
| Windows temp-dir teardown race | 1 | `server-nudge.test.js:109` - `ENOTEMPTY, Directory not empty` on `rmSync` |
| Missing `catalogue/media/NOTICE.md` | 1 | `proxy-secret-deployment.test.js:68` - `ENOENT ... catalogue\media\NOTICE.md` |
| Unclassified in the recorded counts | 2 | Full individual failure output is needed to identify the two outstanding cases; no cause is asserted. |

The missing-file case is consistent with this sparse checkout excluding `catalogue/media/`
(`docs/next/PHASE-B-C-PREPARATION.md:101`). The earlier 16-failure report does not identify the two
unclassified cases or prove that this run has the same baseline. Reconcile the original failure output
or rerun on a complete checkout before declaring the API baseline verified.

**MCP - 1 failure.** `mcp/test/state.test.js:92`: *"a permission failure names the file, not the server's
path"*. The test `chmod 0o600`s a state file and expects the read to fail; on Windows the mode bits do not
deny the owner. It is guarded by `test.skipIf(asRoot)` (`mcp/test/state.test.js:85`) but not by platform.
MCP also logged **4 unhandled `EPERM: operation not permitted, watch`** errors from `FSEvent` - vitest
itself warns *"This might cause false positive tests."*

### Findings

- **informational - the audit flagged 9 candidates for missing assertions, not 9 confirmed gaps.**
  The flagged programme parity cases call `agree()`, which asserts the app and Coach results match
  (`frontend/src/lib/programme-week-parity.test.js:31-33`). The randomized streak parity case throws
  on a mismatch (`frontend/src/lib/streak-parity.test.js:41-59`). The other scanner flags need manual
  review before they can support a coverage claim.
- **informational - the audit flagged 3 groups with identical callback text, not identical coverage.**
  The two `progression.test.js` cases close over different `cfg.prog` values (`linear` and `greyskull`),
  so they cover distinct policies even though the callbacks match. Review enclosing fixtures and hooks
  before classifying the other matches (the two backfill files and the `useUI.test.js` rest-timer tests).
- **informational - 35 test files were flagged for source-text checks; the 344 tests are the total across
  those files, not a count of source-text assertions.** The scanner matches at file level and counts
  all tests it recognizes in each matched file (`scripts/ci/test-audit.mjs:47-78`). Some files mix
  both kinds of checks: `frontend/src/lib/planner.test.js:11-20` exercises `cleanAnswers`, while
  `api/test/server-media.test.js:85-105` verifies HTTP responses from a running server. Review the
  individual tests before treating a source-text check as a behavioural coverage gap.
- **informational - the scanner flagged 11 possible duplicate test names.** Its heuristic can mistake
  strings inside test bodies for test names (for example, `Bodyweight · Est. 1RM` and `owner`). Treat all
  flags as candidates until test declarations and enclosing contexts are inspected.
- **informational - the source-string and test-shape reports are non-blocking; catalogue validation
  is a path-filtered gate.** The `catalogue` job runs `scripts/catalogue/validate.mjs`; a failure
  fails the required `tests-ok` check (`.github/workflows/test.yml:444-457,702-716`). Its filter covers
  `catalogue/**` and `scripts/catalogue/**` as well as build and configuration paths including
  `frontend/package.json`, `frontend/vercel.json`, and `cloudflare/build.sh` (`:136-156`).
- **informational - there is no flakiness signal.** `frontend/playwright.config.mjs` sets `retries: 0`, and
  the API and MCP suites have no retry or quarantine mechanism. Nothing in the repository tracks a flaky-test
  list, so flake can only ever surface as a red CI run.

**Suggested next step.** Make `mcp/test/state.test.js` skip where POSIX mode bits cannot enforce the
permissions being tested (it already skips for root). Validate test-shape flags before using them
for any new gate; catalogue validation already blocks when it runs and fails.

---

## 3. E2E reliability

**What was inspected.** `frontend/playwright.config.mjs`, `frontend/e2e/` (31 root specs + 3 in
`e2e/cloud/`), the `e2e` job in `.github/workflows/test.yml`, and
`docs/acceptance/FEATURE-INVENTORY-2026-12-11.md`.

**What was run.** Read-only inspection; the suite itself needs a Linux browser install and was not run here.

**Findings.**

- **high - the browser install sits inside the same 20-minute budget as the tests, and has already eaten
  two whole shards.** `.github/workflows/test.yml:297` sets `timeout-minutes: 20` for the `e2e` job;
  `:328` runs `npm run test:e2e -- --shard=N/4`; the install step is `npx playwright install --with-deps
  chromium webkit`. The repository's own acceptance record
  (`docs/acceptance/FEATURE-INVENTORY-2026-12-11.md`, section 9) measures what that costs:
  *"16m44s on the first attempt (the log stuck at `Downloading WebKit 27.2`) and 19m48s on the second,
  against 34-44 seconds on the other shards. No test failed - on the first attempt every test that ran had
  passed ... and on the second the test step was skipped because the install consumed the budget."* Two
  consecutive runs of shard 4 were **cancelled at the job timeout**. This is a real, measured outage of the
  E2E gate, not a hypothetical.
- **medium - `retries: 0` turns any flake into a red shard.** `frontend/playwright.config.mjs` sets
  `retries: 0` and `workers: 1`. `workers: 1` is forced by the shared-API assumption (correct), but with
  no retry the four-shard split has no tolerance for a single timing-sensitive assertion.
- **medium - 95 root-level `test()` blocks across 31 spec files, and the per-test timeouts are generous
  and uneven.** The global timeout is 60 s, overridden upward in places: `body-focus.e2e.mjs:38` sets
  120 s (and waits 90 s for a photo), `coach-recovery.e2e.mjs:23` sets **240 s** and polls for 80 s and 90 s
  internally. A single test can therefore consume 6.7% of the whole shard budget.
- **low - two specs are conditionally skipped, by design and with reasons.** `coach-recovery.e2e.mjs:22`
  skips every project except chromium (*"one real server restart and provider timeout per run"*);
  `labs.e2e.mjs:34` skips WebKit (*"WebKit has no fake camera"*). Both are justified and documented; they
  are listed here so they are not mistaken for coverage.
- **informational - five projects, one shared API.** `chromium`, `iphone-webkit`, `pixel-chromium`, plus
  `cloud-chromium` and `cloud-iphone-webkit` for the Cloud edition, with an optional `firefox-smoke`
  project. Each shard starts its own API, preview server and throwaway data directory.

**Suggested next step.** Move `npx playwright install` into its own job with its own timeout (or cache the
browser between runs), so a slow WebKit download cannot cancel the shard. The measured 19m48s against a
20-minute budget leaves no margin.

---

## 4. API contracts

**What was inspected.** `api/openapi.yaml`, `api/test/openapi-routes.test.js`,
`api/test/endpoint-inventory.test.js`, `api/test/contracts-http.test.js`, `api/test/payload-parity.test.js`,
`docs/api/`, `scripts/build-api-docs.mjs`.

**What was run.** Command 9 (`build-api-docs.mjs --check` -> in sync, 178 endpoints, 46 schemas) plus direct
parsing of the spec.

**This is the strongest area of the repository.** `api/openapi.yaml` declares itself as
*"Every route the server registers is documented here; if you add a route there, add it here too"*, and
`api/test/openapi-routes.test.js` enforces it mechanically: it extracts every `'METHOD /path':` key from
nine route tables and compares them as sets against the spec, in both directions, with a floor of
`routes.size > 40` so a moved route table cannot pass vacuously. It also asserts six specific Coach routes
are present (*"this test exists because all sixteen were missing"*) and that every tag the spec uses is one
the doc generator renders - a trap the test was written after, when ten documented routes rendered nowhere.
`api/test/endpoint-inventory.test.js` goes further and pins the `openapi_line` and `server.js` source
line of every inventory entry, so the hand-kept `docs/api/endpoints.json` and
`docs/api/FRONTEND-INTEGRATION-CONTRACT.md` cannot drift from the code.

**Findings.**

- **medium - the spec's operation count and the acceptance document's count disagree.**
  Measured: `api/openapi.yaml` has **171 operations on 158 paths** (`docs/CAPABILITIES.md:352` and `:677`
  state exactly this, and are correct). The generated `website/api.html` reports **178 endpoints**
  (command 9). `docs/api/endpoints.json` holds **171 endpoints over 158 paths**. But
  `docs/acceptance/API_COVERAGE.md:3` says *"the source route tables, parsed OpenAPI document and canonical
  endpoint inventory agree on **175 HTTP operations across 162 paths**. The generated reference reports 182
  entries"*. Three numbers in one sentence, none of them the measured one. The repository's own acceptance
  record flags this (`docs/acceptance/FEATURE-INVENTORY-2026-12-11.md:135`: *"Four counts, one of them stale
  and unpoliced"*), and it is still live on `main`.
- **medium - `docs/api/endpoints.json` is verified one way only.** It records `generated_from: a4d830df7`,
  a stale commit marker that nothing checks. `api/test/endpoint-inventory.test.js` iterates the *inventory's*
  entries and checks each against the spec, so an operation **missing from the inventory** would not be
  caught by that test. (The spec itself is still policed, by `openapi-routes.test.js`, against the route
  tables.)
- **low - the spec carries the app version but no URL-path versioning.** `api/openapi.yaml:9` is
  `version: 1.4.5`, matching `frontend/package.json` and `api/package.json` (1.4.5). There is no `/v1`
  path prefix and no `deprecated: true` marker anywhere in the spec; versioning is by release, not by URL.
  `scripts/ci/release-check.mjs:16-25` checks only `frontend/package.json`, `api/package.json` and the
  `CHANGELOG.md` section - `mcp/package.json` (`0.4.0`) is deliberately outside it, which is consistent
  with MCP shipping on its own version line.
- **informational - the MCP bridge has its own contract test.** `mcp/test/contracts.test.js` and
  `api/test/contracts-http.test.js` pin the client/server shapes across the two processes, and
  `mcp/test/http.e2e.test.js` drives the real `api/server.js` over HTTP with scoped tokens (17 tests, all
  passing).

**Suggested next step.** Correct the three numbers in `docs/acceptance/API_COVERAGE.md:3` to the measured
171/158 and 178, and add the same count assertion to `api/test/endpoint-inventory.test.js` so the
inventory's *size* is policed, not only its entries.

---

## 5. Synchronization integrity

**What was inspected.** `frontend/src/lib/sync-merge.js`, `api/sync-stamps.js`,
`frontend/src/lib/sync-stamps-parity.test.js`, the merge callers, `frontend/src/store/useStore.js`,
and `api/test/sync-stamps.test.js`, `api/test/sync-hr.test.js`, `api/test/sync-optional.test.js`.

**What was run.** Read of the merge implementations and their parity test; the API suite (command 2) which
contains the sync tests (all passing).

**Findings.**

- **informational (positive) - the merge functions are pure.** `mergeDeletions` (`api/sync-stamps.js:258`)
  and `mergeEdits` (`:271`) build a fresh result object and never mutate their arguments; the one mutating
  helper, `capStamps`, only ever deletes from a copy (`const m = { ...x }`) made by its caller. The
  mutating stampers are explicit about it - `stampEntry` is documented *"Mutates `x`"*
  (`api/sync-stamps.js:305`). There is a property test over this: `frontend/src/lib/sync-fuzz.test.js` fuzzes
  the merge, and `sync-stamps-parity.test.js` runs 299 seeded random cases comparing the two
  implementations.
- **informational (positive) - timestamp handling is defended from both sides.** The stamps are absolute
  epoch milliseconds with a per-field `_f` map; the removal records carry a sign (negative = an add-back)
  and `laterDel` (`api/sync-stamps.js:253`) breaks a tie in favour of the add-back *in either argument
  order* - the exact defect found when two phones lifted their clocks from the same stamp, which
  `sync-stamps-parity.test.js` pins with a dedicated test. `resetAt` only ever moves forward, and a reset
  carries `resetIds` so a copy that never saw the reset loses exactly the wiped entries.
- **informational - the hand-copied sync helpers already have cross-implementation tests.**
  In addition to the stamp helpers, `frontend/src/lib/sync-stamps-parity.test.js:229-240` compares
  `mergeOptionalEntries` and `mergeOptionalCollections`. `frontend/src/lib/sync-merge.coach.test.js:155-170`
  compares `mergeCoach`, and `frontend/src/lib/challenges.test.js:284-298` compares `mergeChallenges`.
  These are helper-level checks, not a claim of full end-to-end sync parity.
- **medium - the reminder-rule copies have no cross-implementation parity test.** See section 6 for
  the comparison of `lib/queue.js` and `api/queue.js`.
- **informational - the known sync defects are fixed and pinned, not open.**
  `docs/next/FINALIZATION-LEDGER.md` section 2 records three reproduced defects (a cancelled same-day
  question keeping its answer; keeping its day anchor; a corrected day lost after a sets edit), each
  *"fixed with a test that failed first"*. The repository carries no `TODO`/`FIXME`/`XXX`/`KNOWN` defect
  marker in `api/` or `frontend/src/lib/` at all - I searched for all of them and found none.

**Suggested next step.** Use the existing helper parity checks for future changes in those areas.
The separate reminder-rule parity gap is discussed in section 6.

---

## 6. Duplicate implementations

**What was inspected.** `CLAUDE.md:137-156` (*"Code that exists twice on purpose"*),
`docs/ARCHITECTURE.md:104-105`, and every pair it names, verified against the tree.

**The documented list is 14 pairs, and the project is explicit that this is deliberate** - the API image
cannot import the frontend, so some rules are hand-copied. Twelve of the fourteen have a parity test that
compares the two implementations. **Two do not.**

**Findings.**

- **high - `lib/queue.js` / `api/queue.js` has no parity test, and the project says so.**
  `CLAUDE.md:142-143`: *"lib/queue.js and api/queue.js (mirrored test cases only, nothing compares the
  code)"*. `docs/ARCHITECTURE.md:105` repeats it. The rule at stake is the *"what's next"* rule for the
  floating coach week and the web-push reminders - the DONE RULE, the NEXT RULE and PINS. The two files
  have grown apart structurally: the frontend exports 8 functions (`queueOf`, `queueDone`, `queueRemaining`,
  `queueNext`, `queueLiveOn`, `pinState`, `queueView`, `weekTally`), the API exports 3
  (`pinState`, `effectiveRoutineId`, `queueLiveOn`). A mirrored test case proves each side behaves as its
  own test expects; it does not prove the two agree. A change to one side alone would leave the app and the
  server disagreeing about which session is next, with nothing failing.
- **medium - `lib/nudge.js` / `api/nudge.js` also has no parity test.** `CLAUDE.md:141` lists the pair
  with no parity test named, and `docs/ARCHITECTURE.md:104` confirms only *"mirrored cases in
  `lib/nudge.test.js` and `api/test/nudge.test.js`"*. The duplicated functions are `toneOf`, `nudgeMinute`,
  `nudgeFor` and `lineIndex`. (The copy *strings* are handled better: `NUDGE_COPY` is not duplicated by
  hand but generated into `api/nudge-copy.js` by `api/scripts/build-nudge-copy.mjs`, checked by
  `api/test/nudge-copy.test.js`.)
- **medium - the remaining twelve pairs are correctly protected.** Verified present:
  `sync-stamps-parity.test.js` (sync-merge/sync-stamps), `lib/glyphs.js`/`api/coach/core/glyphs.js`,
  `lib/plan-kit-parity.test.js` (`eqAvailable`/`kitFits`),
  `lib/coach-accessories-parity.test.js` (`profileEquipment`/`gymAccessories`),
  `scripts/routines/routines.test.mjs` (`accessoriesOf`/`kitOf`), `api/test/payload-parity.test.js`
  (`isMissedAttempt`/`isMissedSet`), `api/test/routine-blocks.test.js` (`blockOf`,
  `isRecoveryBlockEntry`), `lib/policies-parity.test.js` (`POLICIES`, `sumTargetOf`),
  `api/test/validate.test.js` (`STAGE_SCHEMES`), `lib/programme-week-parity.test.js`
  (`programmeStatus`/`programmeWeek`), `api/test/stats-exclude.test.js` (`isStatsExcluded`).
- **low - the documented list in `CLAUDE.md` is out of date.** It names `STAGE_SCHEMES`,
  `blockOf`/`isRecoveryBlockEntry`, `isMissedAttempt`/`isMissedSet` and `sumTargetOf`, but omits two
  pairs that `docs/acceptance/WEB-SCOPE-INVENTORY.md:89` does list. A future agent reading only `CLAUDE.md`
  gets an incomplete inventory of the copy-pairs it must keep in step.
- **informational - `menuItemsOf` is a test-support utility, not duplicate production rendering.**
  `frontend/src/lib/menu-items.js` deliberately flattens all actions, including folded ones, so tests
  can inspect mocked menus. `MenuSheet` in `frontend/src/sheets.jsx:238-254` retains section titles and
  implements the collapsed More interaction, including focus and single-item behavior. These contracts
  are distinct; replacing grouped rendering with the flattened helper would lose behavior. Keep the
  helper for its legitimate test consumers.
- **informational - the duplication is not accidental, and the repository says so.** `CLAUDE.md:137` and
  `docs/ARCHITECTURE.md:104-105` both exist to stop a future agent from "fixing" it.

**Suggested next step.** Add a parity test for `lib/queue.js`/`api/queue.js` - the same seeded-random shape
as `sync-stamps-parity.test.js` would cover the DONE/NEXT/PINS rules without booting either side - and
either add one for the nudge pair or say in `CLAUDE.md` why the nudge rules are safe to copy (e.g. they are
covered by the generated copy file).

---

## 7. Dependency health

**What was inspected.** All four `package.json` manifests and all four `package-lock.json` files, the
lockfile trees, and `scripts/ci/deps-audit.mjs`.

**What was run.** `scripts/ci/deps-audit.mjs frontend api mcp` and a direct comparison of every manifest
against its lockfile.

**Findings.**

- **informational - the lockfiles are exactly consistent with the manifests.** A programmatic comparison of
  `dependencies`, `devDependencies` and `optionalDependencies` against the lockfile's root entry found
  **0 mismatches** in all four trees. All are `lockfileVersion: 3`. Package counts: frontend 168, api 147,
  mcp 182, root 3.
- **medium - the vulnerability audit could not be completed on this host.**
  `scripts/ci/deps-audit.mjs` reported `audit failed` for the shipped tree of all three packages (the
  registry lookup did not complete) and `0 / 0 / 0 / 0` for dev-only, which is the arithmetic of a failed
  audit rather than a clean result. **This area is therefore not verified by me.** The script is correct and
  runs in CI (`.github/workflows/audit.yml`); it needs a re-run with registry access to close it.
- **low - duplicate package versions are all transitive and benign.** frontend has 7 (`domelementtype`,
  `domhandler`, `domutils`, `domserializer`, `entities`, `html-escaper`, `tslib`), all from
  `cheerio`/`htmlparser2` pulling in two major versions; api has 2 (`content-type`, `tslib`); mcp has 1
  (`content-type`). None is a direct dependency and none is duplicated at the top level.
- **informational - no deprecated package is in use.** Every direct dependency is current: `react`
  19.3.1, `react-router-dom` 7.18.5, `zustand` 5.0.15, `vite` 8.3.4, `vitest` 4.1.12,
  `@playwright/test` 1.65.1, `@modelcontextprotocol/sdk` 1.0.4, `zod` 4.6.7, `undici` 7.30.1,
  `web-push` 3.6.7, `@simplewebauthn/server` 13.3.3, `echarts` 6.1.0. Renovate is configured
  (`renovate.json`) and Dependabot is enabled (`.github/dependabot.yml`).
- **informational - one optional dependency is deliberately optional.**
  `@anthropic-ai/claude-agent-sdk` is in `optionalDependencies`, and CI installs with
  `--omit=optional` so the Agent SDK stays out of the test image.

**Suggested next step.** Re-run `scripts/ci/deps-audit.mjs` on a host with registry access and record the
result in this document; the audit script itself is fine.

---

## 8. Performance bottlenecks

**What was inspected.** The built bundle, `frontend/bundle-budget.json`,
`frontend/scripts/check-bundle-budget.mjs`, `frontend/src/lib/i18n.js`, the server's state cache, and the
reminder tick.

**What was run.** Command 5 (`check-bundle-budget.mjs`), the production build (command 4), and a direct
measurement of what `dist/index.html` asks the browser to load up front.

**Findings.**

- **high - the first-load budget is 96.5% consumed, with 1.8 kB of CSS headroom left.**
  `node scripts/check-bundle-budget.mjs` prints `first load: 65 files, script 917.1 kB, styles 60.2 kB
  (gzipped)` against a budget of `entryJsGzip: 950000` and `entryCssGzip: 62000` in
  `frontend/bundle-budget.json`. That is **96.5% of the JavaScript budget and 97.1% of the CSS budget**.
  The CSS headroom is **1.8 kB** - one stylesheet rule away from a red build. The budget is the project's own
  guard and it is working, but it is working right at the edge, which means the next ordinary UI change
  forces a budget conversation rather than a code change.
- **medium - the first load is 65 files and 4.19 MB raw.** I parsed `dist/index.html` for its `src`/`href`
  asset references: **65 unique files, 4,193,758 bytes uncompressed**. The largest single contributor is
  `exercises-BmN3RM1p.js` at **1,242.38 kB raw (159.04 kB gzip)** - the exercise catalogue, which the
  budget's `lazyOnly` rules do not cover (they police two *text* markers, the exercise guides and the Learn
  glossary).
- **medium - switching language pulls three packs in parallel, and the packs are large.**
  `frontend/src/lib/i18n.js:66-73` loads `dict`, `instr` and `exerciseNames` together (the comment
  explains why: *"one after the other ... waited three round trips"*). The built per-language chunks run
  from **265.93 kB** (`de-B3WnhyxU.js`) to **2,091.63 kB / 352.50 kB gzip** (`it-Bjixx6xi.js`); the German
  set alone is 608.09 + 482.55 + 265.93 + 1.83 kB raw. One language switch can therefore cost several hundred
  kB gzipped on a metered connection.
- **informational (positive) - the server's state cache is bounded.**
  `api/test/server-state-cache-bounds.test.js` pins two bounds that did not exist before: an entry not hit
  for `STATE_CACHE_TTL_MS` is dropped, and the map never exceeds **64 users**, oldest hit first. The test
  reads them through the out-of-band-rewrite probe from `server-state-read-cost.test.js`.
- **informational (positive) - the reminder tick was hardened against nested walks.** `api/queue.js` documents
  the fix: *"The reminder tick runs everything below every ten seconds for each profile ... So each function
  reads each list once and looks things up in Sets, never walking one list inside a walk of another. The
  nested walks (indexOf inside filter, the workouts once per session, the routines once per weekday entry)
  held the event loop for minutes on a crafted file"*, and the derived queue is memoised per state in a
  `WeakMap`.

**Suggested next step.** Raise `entryCssGzip` and `entryJsGzip` in one pull request, with the reason
recorded in the budget file as its own note requires (*"Raise a number only in the pull request that needs
it, and say why"*) - or find the 1.8 kB. Leaving a budget at 97% means every future change is a negotiation.

---

## 9. Accessibility

**What was inspected.** `frontend/e2e/a11y.e2e.mjs`, `docs/next/a11y.md`, and every accessibility-named
test file in `frontend/src`.

**Findings.**

- **informational (positive) - automated coverage is real and has been acted on.**
  `frontend/e2e/a11y.e2e.mjs` runs axe-core with tags `['wcag2a','wcag2aa','wcag21a','wcag21aa']` on
  `/home`, `/plan`, `/stats`, `/library` and `/addons` (with the 3D map open), as a guest with two
  workouts logged, and fails on any **serious** or **critical** violation. It waits for animations to
  settle first, because *"axe reads colours as they are at that instant"*. The upstream baseline is
  **empty** (`frontend/e2e/a11y.e2e.mjs:13`, `const UPSTREAM_BASELINE = {}`) - the last remaining entry was
  fixed. `docs/next/a11y.md` records three contrast fixes made in this fork.
- **medium - axe covers 5 of 36 views.** `frontend/src/views/` holds **36** non-test `.jsx` files; the axe
  spec covers **5** routes. The coverage gap is *documented* (`docs/next/a11y.md`, *"Not covered by
  automation"*), but the automated net is thin.
- **medium - only serious and critical impacts fail the build.** Moderate and minor axe violations are
  reported and ignored. That is a defensible threshold, but it is a threshold.
- **medium - the manual checks that matter most are not automated and are owner-gated.**
  `docs/next/a11y.md` lists screen-reader passes (VoiceOver on iOS, TalkBack on Android) through Workout,
  Stats and Add-ons, 200% text size, keyboard-only use of the 3D map list, and `prefers-reduced-motion` - and
  notes that *"axe finds roughly a third to a half of WCAG issues"*. No real device has been used
  (`docs/acceptance/FEATURE-INVENTORY-2026-12-11.md`, section 10).
- **informational (positive) - there is a static accessibility layer beyond axe.**
  `frontend/src/a11y-contrast-transparency.test.js`, `a11y-list-names.test.jsx`,
  `per-side-largest-text.test.js`, `tap-targets.test.js` and
  `components/CardHead.accessible-name.test.jsx` cover contrast, accessible names, per-side largest text
  and tap targets - things axe does not check on a real rendering.
- **medium - `docs/next/a11y.md` contradicts the code.** See section 12.

**Suggested next step.** Add the remaining high-traffic views to the axe screen list (`/workout`, `/history`,
`/settings`, `/measurements`, `/journal`) - the spec is parameterised over `SCREENS`, so this is a
one-line change plus the screen list - and extend `docs/next/a11y.md` to say which of the 36 views are
in and out of scope.

---

## 10. Dead code

**What was inspected.** Every `.js`/`.jsx`/`.mjs` in `frontend/src`, `api/` and their import graphs.

**What was run.** A graph walk over all 1,649 files in `frontend/src` (663 of them non-test), resolving each
module's references by path, to find modules that no non-test file imports.

**Findings.**

- **informational (positive) - no unreferenced modules in the frontend application code.** Every one of the
  663 non-test files in `frontend/src` is imported by at least one other file. The four that no *production*
  file imports are all legitimate:
  - `lib/anim-quality.js` - *"Pure: no plugin, no store, no DOM, so every rule here is a unit test"*. Its
    header says it serves **"the store apps"**, i.e. the mobile clients that live outside this repository.
  - `lib/assistant-write.js` - imported across a package boundary by `mcp/src/assistant-tools.js:22`
    (`import { logWeighIn, setWeightGoal, ... } from '../../frontend/src/lib/assistant-write.js'`).
  - `lib/exercise-muscle-batch-1.js` - an **authoring-time** overlay consumed by
    `scripts/catalogue/import-legacy.mjs:20`; its effect is baked into the generated
    `catalogue/exercises/*.json`, which the runtime reads. `lib/exercise-muscle-batch-2.test.js:133` asserts
    the runtime index (`EXIDX['0577']`) still matches the overlay, and that test passes.
  - `lib/menu-items.js` - see section 6; a helper only the tests use.
  - The `locales/*.js` packs all load through `import.meta.glob` (`frontend/src/lib/i18n.js:20`), which a
    path-based scan cannot see. They are **not** dead.
- **informational - the API side is equally clean.** The only non-test module not imported by another
  production file is `api/scripts/check-core-loadable.mjs`, which is run directly by CI
  (`.github/workflows/test.yml`, *"Coach core loads in plain node"*). The eight remaining are test helpers
  under `api/test/` (`fake-clock.mjs`, `helpers.mjs`, `media-samples.mjs`, `mock-oidc.mjs`,
  `provider-contract-checklist.mjs`, `soft-passkey.mjs`, `food-lookup-transport.mjs`, `supabase-jwt.js`).
- **low - one stale comment points at a consumer that does not exist.**
  `frontend/src/lib/exercise-muscle-batch-1.js:6-8` says *"exercises.js applies this layer to the runtime
  index"*, but `frontend/src/lib/exercises.js` does not import it (I checked for `batch-1`, `BATCH_1`,
  `OLYMPIC` and `muscle-meta`). The layer is applied at authoring time by
  `scripts/catalogue/import-legacy.mjs` and baked into the catalogue. The comment sends a reader to the wrong
  file.
- **informational - no orphaned assets were found by inspection.** The asset tree is small and each item is
  referenced (the brand kit, the media packs and the screenshots all have consumers or an explicit
  `NOTICE.md`/`README.md`).

**Suggested next step.** Fix the stale comment in `exercise-muscle-batch-1.js`. Keep `menuItemsOf`
as a test-support helper; it intentionally exposes a different view of the menu than production rendering.

---

## 11. Localization coverage

**What was inspected.** `frontend/src/locales/`, `frontend/src/instr/`, `frontend/src/exercise-names/`,
`frontend/src/exercise-desc/`, `frontend/src/lib/catalogue-langs.js`,
`frontend/scripts/check-locales.mjs`, `frontend/src/lib/locale-coverage.test.js`, and the
machine-translation backlog in `docs/`.

**What was run.** Command 6 (`check-locales.mjs` -> 25 locales, 6,174 keys each, in sync) and command 7
(`check-source-strings.mjs --strict` -> 4,913 strings, all present). Both exit 0.

**Findings.**

- **informational (positive) - pack parity is enforced, and holds.** All 25 packs carry exactly **6,174
  keys**. `frontend/scripts/check-locales.mjs` checks three things per key: present, not blank, and
  retaining the `{n}` placeholders of the English original (as a multiset, so a translation may move a
  placeholder but not change the set). It also catches a key written twice in one pack (legal JavaScript,
  where the second copy silently wins) by reading the source rather than the imported object, and it names
  the eight keys that are deliberately Italian-only.
- **medium - coverage is not uniform across the four pack families, and the tiers are not obvious.**
  Measured:

  | Family | Languages | Notes |
  |---|---|---|
  | UI strings (`locales/`) | **25** | ar, bn, cs, da, de, es, fa, fr, hi, hu, id, it, ko, lt, pl, pt, pt-BR, ru, sv, th, tr, uk, vi, zh, zh-TW |
  | Exercise names (`exercise-names/`) | **22** | missing **id, lt, vi** |
  | Instructions (`instr/`) | **17** | missing **bn, da, id, lt, pt, sv, th, uk, vi** |
  | Exercise descriptions (`exercise-desc/`) | **5** | de, en, fr, it, zh - 20 languages have none |

  A Lithuanian or Vietnamese user gets a fully translated interface with **no translated exercise names**
  and **no translated instructions**; the UI alone names the exercise in English.
- **medium - machine-translated strings are awaiting native review, and the backlog is tracked but
  unbounded.** `docs/CAPABILITIES.md:615`: *"Native-speaker review of machine-translated strings: cs, da,
  fa, id, lt, vi, the EP13 labels, Learn and glossary text, every string added since (rounds 1 to 3 added
  many to all 25 packs) | Machine text in 25 languages has not been read"*. `docs/next/NEXT-STEPS.md:429`
  (task 7) and `docs/CAPABILITIES.md:295` (*"Owner-gated (people task)"*) carry it as an open people task.
  Each feature task in `NEXT-STEPS.md` flags its own strings as *"machine-translated, native review
  pending"* (e.g. `:258` hydration logging).
- **informational - the "report only" source-string check currently finds nothing.** Run without
  `--strict`, `check-source-strings.mjs` reports *"4913 translated strings in src/, all present in the
  locale packs."* The backlog the `.gitlab-ci.yml:172` comment refers to has been cleared; the CI step
  remains report-only by design.
- **informational - the source-language packs are in place.** English ships no `locales/` pack (it is the
  key), but `instr/en.js` and `exercise-desc/en.js` do exist and are required:
  `frontend/src/lib/i18n.js:38-40` treats a missing English pack as a failed load
  (*"both always exist"*).

**Suggested next step.** Publish the four-tier coverage matrix in the locale packs themselves (a generated
`locales/README.md` or a line in `catalogue-langs.js`) so the tiers are visible without a filesystem
listing, and decide whether id/lt/vi should have exercise names at all - if not, say so in the UI rather
than falling back silently.

---

## 12. Documentation accuracy

**What was inspected.** `docs/acceptance/`, `docs/next/`, `docs/api/`, `docs/CAPABILITIES.md`,
`docs/ARCHITECTURE.md`, `CLAUDE.md`, `CHANGELOG.md`, and the generated-doc checks.

**What was run.** Commands 9-11, plus a cross-check of every endpoint count claimed in `docs/`.

**Findings.**

- **medium - `docs/acceptance/API_COVERAGE.md:3` states three wrong counts.**
  It claims *"175 HTTP operations across 162 paths"* and *"The generated reference reports 182 entries"*.
  Measured: **171 operations on 158 paths** in `api/openapi.yaml`, **178 endpoints** in the generated
  `website/api.html`, **171 endpoints over 158 paths** in `docs/api/endpoints.json`. `docs/CAPABILITIES.md:352`
  and `:677` both state the correct 171/158, so the repository contradicts itself. The repository's own
  acceptance record already flags it
  (`docs/acceptance/FEATURE-INVENTORY-2026-12-11.md:135`, *"Four counts, one of them stale and unpoliced"*),
  and it is still live on `main`.
- **medium - `docs/next/a11y.md` describes a baseline that no longer exists.** The document's
  *"Upstream baseline (not fixed here)"* table still lists `/home | label-content-name-mismatch (WCAG 2.5.3)`,
  and the prose says *"The test skips exactly these rule ids on exactly these screens"*. But
  `frontend/e2e/a11y.e2e.mjs:11-13` says the opposite: *"Empty: the last one, label-content-name-mismatch on
  /home (a card's text named by its title alone, components/CardHead.jsx), is fixed"* - and
  `const UPSTREAM_BASELINE = {}`. The document describes a suppression that no longer exists.
- **medium - `docs/api/endpoints.json` carries a stale `generated_from` marker.** It reads
  `generated_from: a4d830df7`. Nothing checks that marker, and the inventory test iterates the inventory's
  own entries rather than the spec's, so the inventory's *completeness* is unpoliced even though each entry's
  line references are.
- **low - `docs/next/FINALIZATION-LEDGER.md` is a historical record that reads like a current one.** It
  states `main at the start of this round | 68bbdd14` and *"Frontend suite ... **982 files, 11,299 tests,
  0 failed**"*. Today `main` is `7c8e70d9` and the suite is **988 files / 11,338 tests**. The ledger is
  explicitly a round record (*"Written during the final merge-readiness round"*), so this is not an error -
  but it is the document a new agent is most likely to read first, and its numbers no longer match reality.
  Its statement *"The 16 API and 1 MCP failures on this Windows host are environment-inherent"* is, however,
  consistent with several observed failures, but not fully verified by this run: two API failures remain
  unclassified (section 2).
- **low - `CLAUDE.md`'s list of duplicated pairs is incomplete.** See section 6.
- **informational (positive) - the generated-doc pipeline is policed.**
  `scripts/build-api-docs.mjs --check` and `scripts/build-coach-assets.mjs --check` both pass in CI and
  locally, so the largest generated documents cannot drift. `scripts/ci/release-check.mjs` confirms
  `frontend/package.json`, `api/package.json` and the `CHANGELOG.md` section agree with the tag.
- **informational - the CI path filters are themselves tested.** `api/test/ci-paths.test.js` exists
  precisely to catch a file that CI reads but the path filter omits
  (*"Other files outside api/ that API tests read; api/test/ci-paths.test.js finds them and fails when one is
  missing here"*), which is the right defence against a silently-skipped job.

**Suggested next step.** Correct the three numbers in `docs/acceptance/API_COVERAGE.md:3` and the baseline
table in `docs/next/a11y.md`; both are one-paragraph edits against measured values, and both are the kind
of drift that survives because nothing checks prose.

---

## Top 10 issues worth the owner's attention

Ranked by correctness and maintenance risk. "Verified" means I measured it on this host at `7c8e70d9`.

| # | Severity | Issue | Evidence | Suggested next step |
|---|---|---|---|---|
| 1 | **high** | **The first-load bundle budget is 96.5% consumed and CSS has 1.8 kB of headroom.** The next ordinary UI change forces a budget negotiation. | `node scripts/check-bundle-budget.mjs` -> *"first load: 65 files, script 917.1 kB, styles 60.2 kB (gzipped)"*; `frontend/bundle-budget.json` -> 950000 / 62000 | Raise the numbers in one PR with the reason recorded (the budget file requires it), or find the 1.8 kB |
| 2 | **high** | **The queue rules are implemented twice with no parity test**, and the project says so in writing. The app and the reminder server can disagree about which session is next, with nothing failing. | `CLAUDE.md:142-143` *"mirrored test cases only, nothing compares the code"*; `docs/ARCHITECTURE.md:105`; `frontend/src/lib/queue.js` (8 exports) vs `api/queue.js` (3 exports) | Add a parity test in the seeded-random shape of `sync-stamps-parity.test.js` |
| 3 | **high** | **The E2E gate has already been cancelled twice by the browser install.** 16m44s and 19m48s against a 20-minute job timeout, on a 34-44 s baseline. | `docs/acceptance/FEATURE-INVENTORY-2026-12-11.md` section 9; `.github/workflows/test.yml:297`, `:328` | Move `npx playwright install` into its own job with its own timeout |
| 4 | **informational** | **The four audited sync-merge helpers already have cross-implementation coverage.** | `sync-stamps-parity.test.js:229-240`, `sync-merge.coach.test.js:155-170`, `challenges.test.js:284-298` | No new parity test needed for these four claims |
| 5 | **informational** | **Source-string and test-shape checks report findings; catalogue validation already blocks on failure when selected.** Scanner flags are not a verified backlog. | `.github/workflows/test.yml:220,234,444-457,702-716`; `scripts/ci/test-audit.mjs` output | Verify scanner candidates before proposing a new test-quality gate |
| 6 | **medium** | **The acceptance documentation states three endpoint counts, none of them correct** (175/162/182 vs the measured 171/158/178), while `docs/CAPABILITIES.md` states the right ones. | `docs/acceptance/API_COVERAGE.md:3` vs `docs/CAPABILITIES.md:352`, `:677`; `build-api-docs.mjs --check` -> 178 endpoints | Fix the sentence; add a count assertion to `api/test/endpoint-inventory.test.js` |
| 7 | **medium** | **Localization is four tiers deep and the tiers are not visible to users or developers**: 25 UI / 22 exercise-name / 17 instruction / 5 description packs. id, lt and vi have a translated UI but no exercise names. | Measured pack counts; `frontend/src/lib/catalogue-langs.js` | Publish the matrix in the repo; decide the id/lt/vi policy explicitly |
| 8 | **medium** | **`docs/next/a11y.md` documents a suppression that no longer exists**, and axe covers 5 of 36 views. | `frontend/e2e/a11y.e2e.mjs:11-13` (`UPSTREAM_BASELINE = {}`) vs `docs/next/a11y.md:19` | Correct the doc; extend `SCREENS` in the axe spec |
| 9 | **medium** | **The dependency vulnerability audit could not be completed on this host** - `audit failed` for every shipped tree. The area is unverified, not clean. | `scripts/ci/deps-audit.mjs frontend api mcp` -> `audit failed` | Re-run with registry access and record the result |
| 10 | **medium** | **Language switching can cost several hundred kB gzipped.** Three packs load in parallel; per-language chunks run from 266 kB to 2,091 kB raw (352 kB gzip). | `frontend/src/lib/i18n.js:66-73`; build chunk sizes | Measure a real switch on a metered connection before changing anything |

### What I looked for and did not find

No critical issue was identified within the completed checks, but the test baseline is not fully verified:
two API failures remain unclassified. The build is green; every lockfile matches its manifest exactly; the
generated documents, the Coach assets and the release versions are all in sync; the merge functions are
pure; the state cache and the reminder tick are both bounded and tested; there is no `TODO`/`FIXME`/`KNOWN`
defect marker anywhere in `api/` or `frontend/src/lib/`; and the frontend has no unreferenced application
module.

### Method caveats

- The **dependency audit (section 7)** did not complete: the registry lookup failed for the shipped tree.
- The **E2E suite (section 3)** was not executed here; it needs a Linux browser install. Its findings come from
  the Playwright configuration, the CI workflow, and the repository's own measured record of the two
  cancelled shards.
- The **API failure count is 17 here; the owner previously reported 16 on a full checkout**.
  `api/test/proxy-secret-deployment.test.js` requires the excluded `catalogue/media/` tree, but two API
  failures in this run remain unclassified. A complete-checkout rerun or original logs are needed.
- Counts of "modules", "views" and "locale packs" come from the filesystem walk described in each section,
  not from the repository's own scripts.
