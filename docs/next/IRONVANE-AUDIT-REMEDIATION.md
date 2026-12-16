# IronVane audit remediation, 2026-12-14

## Scope and candidate

The owner authorized implementation of the prior audit. This branch starts at
`a5c7c86c858c70d55ff9933b65b0028cbe4e2a71` (the merge of PR #280) and addresses the code,
performance, accessibility and evidence gaps below. It changes no deployment configuration,
database schema, sync protocol or production data. Publication is a draft PR on the fork;
`AGENTS.md` reserves merging to the owner.

Branch: `fix/ironvane-audit-remediation-20261214`.

## What changed

| Audit gap | Result | Main entry points |
|---|---|---|
| Nutrition screens and Coach disagreed about older entries | One pure reader validates canonical and legacy entries and computes the same totals for Home, Nutrition, Add-ons and Coach | `api/coach/core/nutrition-read.js`; `frontend/src/lib/nutrition/diary.js`; `frontend/src/lib/nutrition-diary.js` |
| A Coach plan's weekday chips hid the routines about to be imported | Full weekday names, counts and ordered routine names appear before confirmation; rotation order and external queue ownership are explicit | `frontend/src/components/CoachPlanPreview.jsx`; `frontend/src/views/CoachChat.jsx` |
| First-load JavaScript was close to its budget | Import parsers, the routine-index validator graph and the workout-share editor load on demand; their budgets stay unchanged | `components/ImportSheets.jsx`; `components/import-entry.js`; `api/coach/core/routine-library-url.js`; `components/DeferredSheet.jsx` |
| Large UI modules made follow-up changes harder | The import flow, schedule preview, exercise-name settings and share styles have focused modules | `ImportSheets.jsx`; `CoachPlanPreview.jsx`; `ExerciseNameSettings.jsx`; `ShareWorkout.css` |
| The disabled English-in-parentheses control gave no reason | A translated, programmatically associated description explains which setting enables it; disabling preserves the saved preference | `components/ExerciseNameSettings.jsx` |
| Motion timings had no semantic vocabulary | Existing transitions use named press, context, spatial, entry, dialog and reward tokens; reduced motion and compatibility aliases remain | `frontend/src/index.css`; `components/motion-scope.test.js` |
| Accessibility coverage missed key journeys | Axe/keyboard coverage includes Settings, mixed nutrition, food editor, Coach proposals, workout dialogs and sign-in/profile forms | `frontend/e2e/a11y.e2e.mjs` |
| Firefox offline reload checks failed under request interception | Tests remove their media interceptor only after going offline, exercise the actual service worker, then restore the stub before returning online where needed | `frontend/e2e/learn-ladders.e2e.mjs`; `frontend/e2e/mannequin-demo.e2e.mjs`; `frontend/e2e/cloud/account.e2e.mjs` |
| Hosted observations were being confused with candidate acceptance | Current staging health/discovery evidence and the provider-access limitation are recorded separately from local synthetic tests | [Remaining release gates](#remaining-release-gates); `docs/acceptance/RELEASE_BLOCKERS.md` |

### Nutrition contract

`nutritionDays(S)` is the combined display/read model. `diaryDays(S)` still returns the
canonical collection for callers that need that stored shape. Each combined row retains its
original collection and ID; namespaced display keys prevent canonical/legacy ID collisions.
Nothing migrates, deduplicates or rewrites saved records merely because they are read.

Missing values remain unknown. An unsupported canonical record is preserved, remains
read-only and contributes unknown counts; numeric fields in an opaque record never become
totals. Valid legacy records use their per-100 values and original amount. Invalid legacy
records are rejected by the same validation the legacy UI already required. Optional nutrients
stay absent when no entry knows them. Values retain three-decimal precision; display rounding
does not happen per row before aggregation.

Daily, meal and weekly calculations share the same rules. A legacy-only day is a logged day.
An unlogged day is not zero intake, and a logged day that has no known value for a nutrient
does not lower that nutrient's average. Canonical and legacy records count independently,
including when names or IDs coincide.

Legacy Delete/Undo stays in `foodLog`; canonical Delete/Undo stays in `nutritionEntries`.
The newly added legacy Delete/Undo path on `/nutrition` observes the actual persisted deletion
stamp and refuses to overwrite a newer edit or another account's state. Canonical Undo changes
visibility through the existing helper. The Coach receives aggregate values/counts under the existing
consent gate, never food names, IDs, brands, provenance or raw records.

### Delayed UI behavior and review corrections

The app-file and Hevy entry points coalesce concurrent module requests. Only the latest
launch can open a preview. Captured account ownership, the current route, a route-visit
generation and the sheet stack prevent a delayed load from opening after the user leaves,
dismisses its context or changes accounts. The generation changes on actual route visits;
closing an Integrations information sheet and unwinding its same-page history remains valid.
File completion and final import application both check account ownership.

The workout-share chunk has its own error boundary because modal sheets are outside the
page boundary. A failed load keeps the workout and app shell mounted and offers Retry or
Close. A stable translated heading exists before Suspense so the real modal receives an
accessible name immediately. Retry creates a fresh lazy component; ordinary renders preserve
the editor's state. Browser tests exercise actual chunk failure and recovery.

Independent review found and closed stale async launches, failure escaping the modal boundary,
same-page history cancellation, collection-specific nutrition Undo, visible/accessibility label
matching, and the missing cold-dialog name. Expanded browser coverage found low contrast in the Coach's timestamp/helper copy;
`.msg-t` now uses the existing readable `--label-2` token. No review finding is waived by widening a budget or adding a skip.

## First-load budget

The checker measures the initial module graph, including its transitive imports, after gzip.
These are build measurements, not claims about real-user loading time.

| Measurement | Baseline at `a5c7c86` | Remediation | Limit |
|---|---:|---:|---:|
| Initial JavaScript | 926.0 kB | 825.6 kB | 950.0 kB |
| Initial CSS | 60.2 kB | 59.5 kB | 62.0 kB |

JavaScript decreases by about 100.4 kB (10.8%), leaving about 124.4 kB below the unchanged
950 kB limit. The initial graph retains more lazy-import boundaries, so its file count alone
is not a performance score. `bundle-budget.json` adds explicit guards that keep app-import parsers and
the routine-index validator out of that graph, alongside the existing Learn/exercise-guide
guards. The guard test now checks each marker against its named source file.

## Verification receipt

Final candidate receipt: frontend tree `58b89798edc49974097d51c824ea6e133ecefe94`; API tree `36848c0e5d8e119ca119081683c2a87510c12f69`, on the base commit recorded above.

| Gate | Command or coverage | Result |
|---|---|---|
| Frontend | `cd frontend && npx vitest run --maxWorkers=8 --reporter=default` | 1,017 files / 11,711 tests passed, no skips; see the final Coach compatibility verification below |
| API | Node 26, `cd api && node --test --test-concurrency=2 test/*.test.js` | 1,642 passed, 0 failed, 3 intentional root-permission skips; the three skipped cases passed locally as an unprivileged user |
| MCP | `cd mcp && npx vitest run --maxWorkers=2` | 14 files / 210 tests passed, no skips |
| Default-edition production build | `cd frontend && npm run build` | Passed |
| Safari 15.5 syntax | `cd frontend && npx vitest run scripts/check-bundle-syntax.test.mjs` and built-bundle guard | Passed; every built chunk remains Safari 15.5 compatible |
| Initial bundle | `cd frontend && node scripts/check-bundle-budget.mjs` | Passed; 72 initial files, 825.6 kB JavaScript / 59.5 kB CSS |
| Locales | `cd frontend && node scripts/check-locales.mjs` | 25 packs / 6,256 keys synchronized |
| Source strings | `cd frontend && node scripts/check-source-strings.mjs --strict` | 4,973 translated source strings present |
| Backend/static | API docs, catalogue, Coach assets, plain-Node core imports and capability manifest | Passed; capability/main-module tests 15/15 |
| Browser accessibility and responsive layout | Chromium, iPhone WebKit, Firefox; 35 cases per engine | 105/105 distinct cases passed; the complete Coach case passed again in all three engines after the final compatibility fix |
| Cold import/share journeys | Hevy information sheet to import, CSV preview/confirm/reload, delayed and failed Share loading | 12/12 passed across the three engines |
| Nutrition, offline and Cloud fixtures | Changed food flow, service-worker reloads and local synthetic Cloud Account | 18/18 offline/dead-server cases, 3/3 food cases, and all 42 Cloud Account cases passed across the three engines after the documented harness correction |
| GitHub candidate checks | Exact PR head and workflow checkout revisions | BLOCKED when this record was written: GitHub rejected both Tests and Windows web acceptance dispatches with HTTP 422, `Actions has been disabled for this repository.` No Actions run was created; local passes do not establish a CI pass. Resolved on 2026-12-15: Actions works again, and `tests-ok` was green on the PR #286 head before it merged (see the [readiness record](../acceptance/RELEASE-READINESS-2026-12-15.md#github-actions)) |

### Final Coach compatibility verification

The full frontend suite passed before the final two accessible-name attributes changed. That
small follow-up was then checked by all six CoachChat unit files (52/52 tests), the unchanged
complete Coach browser case in Chromium, iPhone WebKit and Firefox (3/3), a production rebuild
and the bundle/syntax guards. No global timeout, axe rule, browser-test assertion or test
membership was relaxed.

The pinned Firefox 159 / axe 4.14 combination crashed in native `libxul`, matching
[axe-core issue 5549](https://github.com/dequelabs/axe-core/issues/5549). Plain keyboard/layout
checks passed; alternate scan transport and separate scans did not fix the crash. Giving both
new Coach sections direct `aria-label` values from their visible translated headings/routine
names resolved it. The sections remain named regions, and routine selectors retain their
`aria-controls` target and `aria-pressed` state. Independent review confirmed name equivalence.
The original browser case still performs both complete WCAG scans before and after selection.

Across the selected browser membership, 180 distinct cases were verified: 105 accessibility/
responsive, 12 deferred import/share, 18 offline/dead-server, 3 food, and 42 synthetic Cloud
Account cases. This is selected acceptance coverage, not a claim that every repository E2E
spec or physical device was exercised. Earlier failures and focused corrections are recorded
below; passing reruns are not counted as additional distinct cases.

### Evidence boundaries and earlier attempts

- The pristine frontend baseline ran 1,011 files / 11,677 tests: 11,676 passed and one
  existing Library-filter test timed out under concurrent load. Its unchanged focused rerun
  passed all six tests. The final candidate result above is separate evidence.
- The first local API run had 1,641 passes and four failures. One date-test fixture omitted
  required legacy food fields; it now supplies a valid saved row while retaining every date
  assertion. One inventory test needed the unchanged text `catalogue/media/NOTICE.md`, absent
  from the sparse checkout. Both corrected checks passed (10/10). The other two tests require
  Unix sockets, which this executor forbids. They were not skipped or weakened; the complete
  API suite was moved to the isolated Node 26 runner.
- The Share unit integration test originally waited for its heading as a proxy for chunk
  readiness. The heading now intentionally exists immediately, so the test waits for the
  four template controls and still asserts all templates and export sizes. The real-modal
  accessibility regression went red before the stable-heading fix and passed after it.
- A full candidate run exposed a fixed 250ms polling window in the body-measurement CSV
  test. All seven affected import calls in the existing import/measurement tests now await the
  import entry point's completion promise. Their assertions and the global timeouts are unchanged;
  the focused import suite passed 15/15 before the final full rerun.
- The first Share browser-failure fixture rejected only one request; Vite's second request
  still loaded the editor. The corrected fixture holds all requests for that chunk until the
  failure state is visible, then restores delivery and clicks Retry. This was a fixture
  correction, not an application defect or a removed test.
- Firefox's original three offline failures were reproduced with an activated service worker
  and cached shell. Even an unmatched request route caused offline reload to fail; removing
  routing after going offline passed. The product service worker is unchanged, and the six
  original focused offline checks passed after the test-harness correction. The synthetic Cloud
  account journey used the same correction after going offline; its saved-workout/photo and
  service-worker assertions remain intact.
- Local frontend/MCP checks ran on Node 24.24.0. The isolated Linux browser/API runner uses
  Node 26.12.1 and Playwright 1.65.1. Emulated iPhone WebKit is not physical Safari evidence.
  Synthetic local Cloud fixtures are not hosted acceptance or a real-provider transaction.

## Remaining release gates

Read-only staging checks on 2026-12-14 returned 200 for API health, MCP health, OAuth discovery
and protected-resource discovery. API health reported `ok: true` and `writable: true`; MCP
reported `ok: true`, version `0.4.0`. Discovery consistently named the staging origin.

The dedicated staging Railway project could not be read: the connection lacks viewer access.
Consequently, active API/MCP commit SHAs, persistent-volume provenance and staging identity
isolation are unverified. No hosted sign-in, fixture write, restore, provider charge or
deployment was attempted to work around that restriction. Read
[HOSTED-RELEASE-OPERATIONS.md](HOSTED-RELEASE-OPERATIONS.md) before further hosted work.

Still required before promotion:

1. Green required GitHub checks on the actual candidate, and a review of the selected merge result.
   The Actions block that stopped this on 2026-12-14 is resolved (2026-12-15): Actions works again,
   and `tests-ok` was green on the PR #286 head before it merged (see the
   [readiness record](../acceptance/RELEASE-READINESS-2026-12-15.md#github-actions)). When this record
   was written, repository-level execution was disabled and both `test.yml` and
   `windows-web-acceptance.yml` rejected dispatch; their definitions and permissions were not changed
   to work around the restriction.
2. Verified staging service revisions, isolated identity and synthetic/empty volume provenance;
   then hosted account lifecycle, two-account sync, MCP scope/provider checks and backup restore.
3. Physical iPhone/Android/desktop journeys, VoiceOver/TalkBack, native-language/content review
   and any real-file/device acceptance still listed in the capability manifest.
4. Owner approval for merging and production promotion. The production Supabase integration
   tracks `main`; merging can have production effects even when other provider auto-deploys are off.

**Verdict: code remediation is a draft-review candidate. Hosted functional acceptance and
production release approval are not granted by these local and synthetic checks.**
