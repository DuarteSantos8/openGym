# Verification matrix | default web and isolated Cloud

[Baseline](BASELINE_REPORT.md) commands use npm executables (`.cmd` on Windows) and Git for Windows `sh` on process PATH. Nothing below authorizes a real identity, paid API, production write or deployment. Rebuild after changing source. Platform clinical, legal and commercial acceptance are outside these tests.

| Area | Commands and result | Evidence boundary |
|---|---|---|
| Default build | frontend `npm run build`, `node scripts/check-bundle-budget.mjs`, `npx --no-install vitest run scripts/check-bundle-syntax.test.mjs --maxWorkers=8` | Passed locally; [output and lab](PERFORMANCE_REPORT.md). |
| Workout calculations | frontend `npx --no-install vitest run src/lib/units.test.js src/lib/history.test.js --maxWorkers=8`; same runner with `src/lib/progression.test.js src/lib/ex-unit.test.js`, then `src/lib/onerm.test.js` | Red: 1, 1, 3 failures respectively (exit 1). Green: 209, 159, 60 passed (0). [Examples](RISK_REGISTER.md). Included in full suite, not additional tests. |
| Worker | root `node --test cloudflare/ironvane-preview/worker.test.mjs cloudflare/worker.test.mjs` | Two individual red cycles (1), then 25 passed (0). No DNS changes. |
| Account and billing | root `node --test supabase/tests/handlers.test.mjs supabase/tests/migrations.test.mjs supabase/tests/shared.test.mjs` | 72 passed, zero skipped (0). Fake project and Stripe. Not live database roles or account operations. |
| Guest browser | below: three engines, first workout, rest, completion, edit, delete, history, reload, navigation, axe, desktop regression | First four files 84 passed (0); layout test failed at 1280 (1), then 3 passed (0). Combined 87 passed (0), not 174. |
| Cloud browser | below: synthetic account, linked profile, two tabs, disconnected save, reconnect, logout, refusal, entitlement | Initial managed startup exit 1 before cases. Frontend `npx --no-install vitest run scripts/playwright-ports.test.mjs --maxWorkers=8`: one red, then four passed. Managed rerun 32 passed (0). |
| Hosted and devices | [runbook](DEPLOYMENT_RUNBOOK.md), [decisions](OWNER_DECISIONS.md) | Blocked. No hosted registration, recovery, two-user RLS, real charge, real camera, external model or physical screen-reader pass. |

Guest command from frontend, after local API and Vite preview on 3000 and 25173 respectively, using disposable data:

```powershell
$env:E2E_TEXT_ONLY='1'
$env:E2E_FIREFOX='1'
$env:E2E_BASE_URL='http://127.0.0.1:25173'
npm.cmd run test:e2e -- --project=chromium --project=iphone-webkit --project=firefox a11y.e2e.mjs active-session-accessibility.e2e.mjs first-workout-journey.e2e.mjs app-navigator.e2e.mjs progress-summary.e2e.mjs
```

Cloud command in a fresh shell without reuse variables, from frontend:

```powershell
$env:E2E_TEXT_ONLY='1'
$env:E2E_PORT_OFFSET='21000'
npx.cmd --no-install playwright test --project=cloud-chromium --project=cloud-iphone-webkit
```

These are selected projects and files, not the exhaustive Playwright matrix. No retries or skips in the 119 selected cases. [Separate screenshot and keyboard sample](ACCESSIBILITY_AUDIT.md).

## Defensive and public checks

- Reference: [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/). Review of specific controls, not certification. Cross-profile reads: `api/permissions.js:34-168`, `api/server.js:1313-1331,3038-3049` and `mcp/test/http.e2e.test.js` bind authorized operations to profile and scope. Check local avatar, passkey and session boundaries with `api/test/server-{avatar,passkeys,config-session}.test.js`. Retest issued grants and delegated access in isolated staging.
- Untrusted requests: `api/server.js:155,994-1022,3651-3653,3690-3694`, `web/nginx.conf.template:44-48,90-91` enforce size boundaries (5 MiB API, 1 MiB MCP at nginx); configured origin policy with public discovery exceptions. `api/test/server-cors.test.js`, `api/test/rate-limit.test.js`. Worker forwards credentials, preserves stricter response headers and defaults missing proxy caching to no-store. Actual upstream configuration not verified.
- Secret hygiene: tracked-file API scanner plus filename-only Git pattern checks for provider keys, private-key markers and token shapes. A narrower `git log -G` of HEAD ancestry matched only `api/test/no-secrets.test.js` (the scanner fixture). Not an entropy scan of all refs, provider dashboards or logs. Historical metadata remains an owner issue.
- Read-only HTTPS GET on `ironvane.sorensadr.com` and `ironvane-staging.sorensadr.workers.dev` for `/`, `/robots.txt`, `/api/health`, `/mcp/health`: all eight 200, trusted TLS 1.3. Both reported writable API, MCP 0.3.0 production vs 0.4.0 staging, no-store health, CSP and DENY framing on HTML. HSTS 86400 with subdomains observed on staging, absent on sampled production responses; compare actual version and edge rules. Both robots responses included managed content signals. No noindex header on staging root at observation. Neither hostname demonstrates candidate deployment.

## Independent review follow-up

In frontend, `npx --no-install vitest run src/lib/units.test.js src/lib/backup-media.test.js src/lib/backup-sane.test.js src/lib/history.test.js src/lib/finish-workout.test.js src/lib/sync-merge.test.js --maxWorkers=8` passed 364 (0). The earlier two-file reproduction failed three tests (1): counting sets threw and JSON/ZIP kept only one of three rows. Raw summary import also failed (1). The initial regression's assumption that `entries` must be absent was replaced by stronger checks on visible volume, empty sets, the next PR calculation, round-trip and original input preservation. Readers and backups require arrays. The independent reviewer reproduced both corrected inputs. See IV14–17.

## Automated review follow-up

PR #319's automated reviewers raised eight threads. Six were confirmed and fixed test-first (IV18–IV23), one is a mixed-version limit recorded under IV14, and one (the workers.dev noindex rule, IV05) matches Cloudflare's documented example. Each new or corrected test failed before its fix (exit 1) and passed after:

- frontend `npx --no-install vitest run src/lib/progression.test.js -t "float residue"`: 1.3 instead of 1.25, then the 13 progression files passed 275.
- `src/lib/units.test.js -t "legacy volume"`, `src/lib/backup-sane.test.js`, `src/lib/backup-media.test.js`: zero volume for an emptied row with a saved volume, then 55 passed.
- `src/lib/volume-warmups.test.js`: `0 kg` instead of `1,500 kg`, then 137 passed with the card, text, units and backup files.
- api `node --test test/conflict-snapshot-volume.test.js test/sync-stamps.test.js`: volume undefined, then 27 passed. Frontend parity and lineage files: one failure, then 149 passed.

A seventh thread on the pushed follow-up (unmarked summary rows still 0 in History totals) failed one new test, then passed with the related readers (488 in 20 files). Two full frontend runs then failed only the Cloud bundle test on Vite's build lock (IV22); with another build holding the lock the three build tests failed, and after the fix passed 20. An eighth thread (a workout emptied by the statistics exclusion kept a volume saved as text, IV23) failed one new test, then passed with the stats, counted-log, volume, units, backup and history files (313 in 11 files). An independent read-only review of the documentation head suggested three optional tests: the first is the one above, and the other two were added (a text-saved volume on an unmarked summary row with no exclusion still counts; a partial exclusion decrements rather than zeroes it). Both passed at once, as they pin behavior the fixes already give. The independent review's source pass (commits `fc3c042c1` and `750b69099`, static reading only) then found no regression and one cohesion gap: `counted-log.js` recomputed the saved volume only for numbers, so a text-saved volume stayed on a partly filtered workout (IV24). Its test failed with `'700'` kept, then passed at 500 after the one-line alignment; two further tests pin the saved-volume boundary values and the unmarked row on the cards and in Copy as text (390 in 15 files). A second read-only review of the rebased branch (base `9849d23`, static reading only) found no regression and suggested a test for the guard's other side: a volume it cannot read as a number (`null`, `''`, `'1,500'`) is left alone (391 in 15 files). It did not run tests either; the counts here come from the runs above.

Full rerun on the follow-up, Windows Node 24.23.0, all exit 0: frontend `npx --no-install vitest run --maxWorkers=8` 12,474 passed in 1,058 files; API `npm test` 1,715 passed, zero skipped; `npm run build`, the bundle budget (835.5 kB script, 60.2 kB styles) and eight Safari syntax checks passed. MCP, Worker, offline Supabase and root checks were not rerun because their packages did not change. The 119 selected browser cases were not rerun: the follow-up changes pure library functions that the unit suites cover. The frontend total moves 12,452 → 12,463 in #319 and 12,463 → 12,474 in the follow-ups: one test each in progression and backup-sane, two in counted-log, five in volume-warmups and two in stats-exclude.

### Follow-up on the locked toolchain (Node 26), 2026-12-20

The review of this branch raised two points about the paragraph above: the repository test suites
were not rerun, and the recorded verification used Node 24.23.0 while the locked toolchain is
Node 26. Both are answered here by runs on **Node 26.15.1** (the version CI uses), from the
branch head on this VPS. The unchanged code paths are covered by the same suites that CI runs.

| Suite | Command | Result | Exit |
|---|---|---|---|
| counted-log (the added test) | `frontend`: `npx --no-install vitest run src/lib/counted-log.test.js` | 11 passed | 0 |
| Worker | `node --test cloudflare/ironvane-preview/worker.test.mjs cloudflare/worker.test.mjs` | 25 passed | 0 |
| offline Supabase | `node --test supabase/tests/handlers.test.mjs supabase/tests/migrations.test.mjs supabase/tests/shared.test.mjs` | 72 passed | 0 |
| Root checks | `node --test scripts/build-capabilities.test.mjs scripts/main-guard.test.mjs` | 15 passed | 0 |
| MCP | `mcp`: `npm test -- --maxWorkers=8` | 207 passed, 24 skipped, 15 files (12 passed, 3 skipped) | 0 |
| MCP loadable in plain node | `mcp`: `npm run check:node-loadable` | the whole import graph loads | 0 |

The root checks need the repository-root `npm ci` first: `js-yaml` is a root devDependency
that `scripts/build-capabilities.mjs` imports. Without it the suite fails on a missing module,
not on a defect. `npm ci` at the root installs it.

The added test pins the guard's other side: a volume that cannot be read as a number is left
alone **and** the exercise kept out is still left out. Before the addition the test read only
`countedWorkouts(ws)[0].vol`, so a `countedWorkouts` that returned the workout unchanged would
have passed it. The suite passes with the stronger assertion; the behavior it pins was already
correct.

Not rerun here and not claimed: the full frontend suite (12,474 tests in 1,058 files), the API
suite, `npm run build`, the bundle budget, the Safari syntax checks, the 119 browser cases, and
every hosted, device and provider check. CI on this branch's head is the evidence for those: the
`Tests` run for `cc3d75587` passed every job, including `tests-ok`. The counts above are from
these local runs only.

### After the 2026-12-20 merges

The records above describe the revision through `215517a64`. Three later merges changed `main` on 2026-12-20: #310 (07:42 UTC), #287 (09:24 UTC) and #322 (11:11 UTC). The `Tests` run for `6a1aacd70` (run 50617580475, Node 26) passed every job that ran; the path filter skipped `nodered`, `catalogue` and `routines`. Its report artifact gives these counts:

| Suite | Result | Coverage, lines / branches / functions |
|---|---|---|
| Frontend | 11,997 passed in 1,042 files | 90.1 / 80.7 / 83 |
| API | 1,279 passed in 143 files | 95.1 / 83.5 / 60.8 |
| MCP | 277 passed in 17 files | 96.8 / 81.7 / 94.7 |

Windows web acceptance passed on the same commit (run 50617580510), and the Pages, Docker and GitLab mirror workflows were skipped. Files with Coach in their path fell from 153 to 19, 44 of them test files, and `api/coach` no longer exists. The gap-closure test files are still on `main`. No local suite was rerun for the records-only change that added this section. The `Tests` run for `439301272` (run 50623146550, the #325 merge) also succeeded, but it executed no suite: #325 changed five documentation files, so every test job was skipped and the run produced no artifact. The code on `main` is the code run 50617580475 tested.

## Shared-data guarantees follow-up

The release records describe guarantees the code was not keeping. Six of the seven
findings on the documentation refresh were about that: a scoped token received more
than its categories said, a read that was never written down, an account deleted
while its records stayed, entries past their age still readable, a directory mode
the server did not enforce, and a mistyped setting that turned "keep a year" into
"keep everything". The seventh was that this change carried no record of its own.

The code now keeps what the records promise, and the records say what the code
does. All of the following exited 0:

- API `npm test`: 1,290 passed in 139 files, zero failed and zero skipped. The
  new cases are in `api/test/tokens.test.js` (the display settings ride along
  with any readable category, and only with one), `api/test/server-tokens.test.js`
  (a read that the sharing log could not take is tried again, not skipped for the
  day), `api/test/server-account-delete.test.js` (every removal is attempted and
  the caller is told what is left), `api/test/server-oidc.test.js` (the hosted
  delete names what could not be removed too), `api/test/integrations.test.js` (a
  connection file that will not go is a failure, not a quiet skip) and
  `api/test/trainers-core.test.js` (the age is applied on a read, a log that
  cannot be pruned away is still readable, the directory mode is reported when it
  is not the one the server would create, and a mistyped `SHARE_LOG_DAYS` falls
  back to 365 days). Each of them fails against the head the change was written
  for.
- API `node --check server.js && node --check tokens.js && node --check
  share-log.js`: clean.
- Root `node --test scripts/build-capabilities.test.mjs scripts/main-guard.test.mjs`:
  15 passed.
- `node scripts/build-api-docs.mjs --check`: `website/api.html` in sync, 157
  endpoints and 40 schemas.

The inventory's line references were recomputed with the code they point at, and
the API reference's own checks (`api/test/endpoint-inventory.test.js` and
`api/test/endpoint-callers.test.js`) pass against them.

Not run for this change, because no frontend, MCP, Worker or Supabase code
changed: the frontend unit suite, the browser journeys, the MCP suite and the
hosted checks. No hosted verification is claimed here.

## Incomplete-deletion follow-up

Two writers fixed the same review findings on this branch. `3f8f15360` fixed four:
the hosted provider's delete (`POST /api/oidc/delete-profile`) answered a clean
deletion although `removeAccount` returned what it could not remove; a sharing-log
read failed when the pruned file could not be written; a connection file that would
not go was a quiet skip; and the directory mode was announced as broken on Windows,
which has no POSIX modes. The commits after it keep those fixes as written and add
what they left open. Auditing the rest of `removeAccount` for the same class found
four more swallowers: the token activity log, the integrations delivery queue, the
shared library's files, and the account record itself (`saveDb`). The directory-mode
test still expected, on Windows, a warning the server no longer gives. And the app
still said goodbye either way.

Every fix added here was written test-first, and the recorded failure before each is
named:

- `api/test/integrations.test.js` — "deleting a profile says what stayed when its connections or its queue will not go, and tries both": "Missing expected exception", then 22 passed with the case for the connection file itself beside it.
- `api/test/token-activity.test.js` — "remove: a log that will not go is thrown, not swallowed": then 14 passed.
- `api/test/server-library.test.js` — "account deletion names a shared file that will not go, and the rest still goes": then 11 passed.
- `api/test/server-account-delete.test.js` — "connections that will not go are named in the answer, and the rest still goes", and "a record that cannot be written is named in the answer, not thrown away": the second got 500, then 200 with `complete: false`; 17 passed.
- `api/test/server-oidc.test.js` — "hosted deletion names what could not be removed instead of reporting a clean one": `complete` was undefined, then 38 passed with the other case beside it. This one also pins the audit event.
- `api/test/trainers-core.test.js` — the directory-mode test's second half expected one warning on every platform: `0 !== 1` on this Windows host, then 15 passed with the expectation following the platform (one warning on POSIX, silence on Windows).

The app says so instead of a clean goodbye. `frontend/src/lib/incomplete-delete.js` turns
the server's names into a sentence; the self-delete sheet (`DeleteAccount.jsx`) and the
hosted account view (`views/cloud/Account.jsx`) show it in a `role="alert"` block and wait
for the person to close it; the administrator's drill-down (`views/Admin.jsx`) does the
same for `POST /api/admin/user/delete`, which used to toast "Account deleted" and close
over files that stayed. New frontend tests: `incomplete-delete.test.js` (5),
`Admin.delete-incomplete.test.jsx` (3, red first), and one each in `DeleteAccount.test.jsx`,
`useStore.account-delete.test.jsx` and `Account.test.jsx`.

Those words are in every language. The first push of the frontend commit failed the CI
gate "Every source string is translated" (`node scripts/check-source-strings.mjs --strict`):
the heading and the two sentences of `incomplete-delete.js` were in no locale pack, and
the twelve phrases the sentence lists reached `t()` at run time, where no gate can see
them. `incomplete-delete.test.js` now loads every pack and pins all fifteen (red first:
25 failing cases), and all 25 packs carry them, `pt-BR` as overrides over `pt`.
`check-locales.mjs` reports 25 locales, 6,014 keys each, in sync. The translations were
written by Factory and have not been read by a native speaker. The administrator's
drill-down stays English, as the rest of `views/Admin.jsx` is.

The contract follows the code: `api/openapi.yaml` documents `complete` and `left` for the
hosted delete, `docs/api/endpoints.json` and `docs/api/FRONTEND-INTEGRATION-CONTRACT.md`
were recomputed (221 references), and `website/api.html` was regenerated. Line references
in this matrix and in [DATA_INVENTORY](DATA_INVENTORY.md) were re-pinned to the files as
they are now, because several had drifted from the code they named.

Windows Node 24.23.0, all exit 0:

| Suite | Command | Result |
|---|---|---|
| API | `api`: `npm test` | 1,296 passed in 139 files, zero failed, zero skipped |
| Frontend | `frontend`: `npx --no-install vitest run --maxWorkers=8` | 12,034 passed in 1,044 files |
| MCP | `mcp`: `npm test -- --maxWorkers=8` | 277 passed in 17 files; `npm run check:node-loadable` passed |
| Build and budget | `frontend`: `npm run build`, `node scripts/check-bundle-budget.mjs dist` | built; first load 5 files, script 824.0 kB, styles 56.2 kB (gzipped) |
| Safari syntax | `frontend`: `npx --no-install vitest run scripts/check-bundle-syntax.test.mjs --maxWorkers=8` | 8 passed |
| Worker | `node --test cloudflare/ironvane-preview/worker.test.mjs cloudflare/worker.test.mjs` | 25 passed |
| Root checks | `node --test scripts/main-guard.test.mjs scripts/build-capabilities.test.mjs` | 16 passed |
| Generated records | `node scripts/build-capabilities.mjs --check`, `node scripts/build-api-docs.mjs --check` | both in sync (157 endpoints, 40 schemas) |
| Secret hygiene | `api`: `node --test test/no-secrets.test.js` | 2 passed |
| Cloud browser | `frontend`: `npx --no-install playwright test --project=cloud-chromium --project=cloud-iphone-webkit` (`E2E_TEXT_ONLY=1`, `E2E_PORT_OFFSET=21000`) | 32 passed, no failures or skips |

The API row was rerun on the integrated head. The other rows were run on the tree just
before `3f8f15360` was merged into the branch, whose `frontend/`, `mcp/`, root,
`cloudflare/` and `supabase/` files are identical to this head's: the integration
touched three API source files, three API test files and the two release records. The
frontend row, the build and budget, the Safari syntax row and the two locale gates were
rerun after the translation commit, which changes only `incomplete-delete.js`, its test
and the 25 packs.

Independent review. Warp (read-only, MiniMax 3) read the four commits `3f8f15360`,
`1125b6791`, `c58ab76bf` and `538ef014a` against `main` `439301272` and confirmed all
seven claims it was asked to check: every `removeAccount` step is wrapped and every
helper throws, the prune path, the Windows directory-mode behaviour and its test, the
three notices and the word table, the contract and generated files, the records and
their line references, and that nothing in `3f8f15360` was lost. It found no P0 or P1.
It ran no tests, built nothing and touched no PR, so its confirmation is static reading
only.

The frontend total moves 11,997 → 12,034 in 1,042 → 1,044 files against the `main` run
50617580475: two new files, three tests added to existing ones, and the 26 cases that
pin the fifteen strings in every pack. The diff was also read for personal paths,
addresses and key shapes; the only matches are `example.com` test fixtures and a public
hostname that was already in this file.

Not rerun for this follow-up: the guest browser journeys, the offline Supabase suite
(72), and every hosted, device and provider check. No hosted verification is claimed here.

## Final package sweep

Final code through [184ea14ab](https://github.com/sorensadrgit-art/openGym/commit/184ea14ab) on Windows Node 24.23.0, with process-local Git `sh`. Documentation-only follow-up excluded. All of the following exited 0:

- frontend `npx --no-install vitest run --maxWorkers=8`: 12,463 passed in 1,058 files. `npm run build`, `node scripts/check-bundle-budget.mjs dist` and eight Safari syntax checks passed. Warnings for large chunks and ineffective lazy imports remain.
- API `npm test`: 1,714 passed, zero skipped. MCP `npm test -- --maxWorkers=8`: 231 passed; `npm run check:node-loadable` passed. No changes in either package after those runs.
- Root `node --test scripts/build-capabilities.test.mjs scripts/main-guard.test.mjs`: 15 passed. Worker 25, offline Supabase 72. Repeated the baseline catalogue, capability, Coach, API docs, locale and strict string checks. Root `npm audit` and `node scripts/ci/deps-audit.mjs frontend api mcp`: zero reported advisories.
- Final combined run from frontend in a fresh shell after Vitest finished: 119 passed in 8.0 minutes, no failures or skips (87 guest, 32 synthetic Cloud). The screenshots capture the reviewed layout before the final numerical-only rounding adjustments. No claim of exhaustive CI or hosted verification.

```powershell
$env:E2E_PORT_OFFSET='21000'
$env:E2E_TEXT_ONLY='1'
$env:E2E_FIREFOX='1'
npm.cmd run test:e2e -- --project=chromium --project=iphone-webkit --project=firefox --project=cloud-chromium --project=cloud-iphone-webkit a11y.e2e.mjs active-session-accessibility.e2e.mjs first-workout-journey.e2e.mjs app-navigator.e2e.mjs progress-summary.e2e.mjs account.e2e.mjs logout-order.e2e.mjs
```

Failures kept for reproducibility: the first post-review frontend sweep had 12,461 passing and one failure: an unpinned value stepped to 22.91 instead of the existing 22.9 contract. The narrowed fix passed 12,462; the independent reviewer then reproduced 62.25 + 0.3 − 0.3 → 62.3. The new regression failed before the 0.05-grid correction. `npx --no-install vitest run src/lib/progression.test.js src/lib/ex-unit.test.js src/lib/weight-step.test.js src/views/Workout.ex-unit.test.jsx --maxWorkers=8` passed 180 on the final fix. A separate concurrent browser attempt exited 1 before tests when Vitest and Playwright launched overlapping Vite builds. Serialize the commands in the same checkout; build locks remain enabled.
