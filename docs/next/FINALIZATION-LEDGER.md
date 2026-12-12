# Finalization ledger

## Takeover checkpoint, 2026-12-12

The takeover started on canonical fork base `cc36f78844ff9c97dd576e09ace47dc3be3e1187`. It incorporates main `e40e825b8d83721545ae2e227a901ecc13ea4193`, which carries the owner-merged Trainer fix. Release integration lives on `finalization/codex-ironvane-candidate`. The prior MiniMax release checkout is at `34103a293d10e93f6703d79ee5887c160c41fff1`. Its local frontend lockfile edit and all parallel checkout changes were preserved.

| Work | Disposition and evidence |
|---|---|
| B07 and B11 exclusions, B08 gear hours, B09 routine data, B10 progression, B12 goals, B13 activity titles | Code is present on main through #248, #250, #254, #252, #256, #255 and #253. See the [feature-to-test matrix](../acceptance/FEATURE_TEST_MATRIX.md) for remaining acceptance and narrower B09 print scope. |
| Trainer pending long press | The unmount regression was recovered from `14547d2c6`. It failed on main and passed with the cleanup. Standalone [PR #272](https://github.com/sorensadrgit-art/openGym/pull/272) passed the required Linux and Windows browser checks, and the owner merged it into main. |
| Legacy activity reference | `node --check` reproduced the duplicate binding. [PR #268](https://github.com/sorensadrgit-art/openGym/pull/268) fixes the fixture and pins text and binary fingerprints. Its old Linux gate failed on an unrelated runbook reference that is corrected in #269. |
| Cross-tab lineage | [PR #269](https://github.com/sorensadrgit-art/openGym/pull/269) incorporates the superseded #261 and stacked machine-field #270. Additional regression tests cover unrelated tombstones, exercise redirects, record badges, label-only unit changes, circuit details, explicit re-selection and stale working loads. A real browser test asserts the saved choice reaches the second open tab and persists after reload. |
| Routine sharing fallback | An oversized link could download a file with weights even when the switch was off. The fallback now downloads the same full, privacy-filtered bundle and carries variant metadata. File and link imports also warn before discarding malformed variants. |
| Import and WebKit navigation | The log-text actions now wait for the current preview. The stale-preview regression reproduced in unit coverage and in 2 of 12 repeated WebKit cases before the fix, then passed 12 of 12. The account journey waits for the Learn sheet history rewind before navigating, with all original assertions preserved. |
| Disk-backed MCP on Windows | A child process reproduced an uncaught watcher error when its data directory disappeared. The reader now invalidates the cache and uses stat-based refresh, including after the directory returns. The full Windows MCP suite passed after the correction. |
| Programme tool contract | MCP `get_programme` now advertises `sessions_each`. The service still reports the same mode and aggregate progress fields. |
| Dependency hygiene | The inherited lockfile patch moves the test-only `css-what` dependency to 8.1.0. A lockfile install and direct npm audit succeeded with zero advisories after the patch. |
| Cleanup and owner decisions | B14a is on main. B14b (#265) is optional cleanup and remains separate. B14c and B15 are closed. B14d–f and B09 variant printing still need recorded owner decisions. |
| Hosted Phase C | The staging app shell returns 200. Its API and MCP return 503 because isolated origins are unconfigured. The existing production and public Worker endpoints returned 200. See [release blockers](../acceptance/RELEASE_BLOCKERS.md) for promotion and rollback. |

Decision record. The current main branch carries the accepted Phase B implementations, so earlier sibling worktrees are useful provenance. The integration branch uses the current PR histories and the recovered Trainer fix. Revisit the integration if the upstream PR heads move before merge, or a required check fails on the owner-selected merge result.

The record of what was verified, on which commit, and what is still open. Written during the
final merge-readiness round that started from `main` at `68bbdd14`.

## 1. Verified state

| Item | Value |
|---|---|
| Repository | https://github.com/sorensadrgit-art/openGym |
| `main` at the start of this round | `68bbdd14b87471f025e230d9e33389e1287dd4ae` (merge of PR #245) |
| PR #245 | **merged**; all 23 recorded review conversations resolved |
| Working branch | `mimo/final-release-gate`, cut from `main` at `68bbdd14` |
| Release-gate pull request | #247 (draft), head `4f05656c5197e086593aa4211307a84ab5a0ef99` |
| CI on that head | **all checks green**: `tests-ok`, `frontend`, `ui-layout`, `report`, `changes`, e2e (1)–(4), Windows `guest-sign-in`; `api`, `mcp`, `catalogue`, `routines`, `images`, `nodered` skipped by path filter |
| Merge policy | Owner only. This branch is never force-pushed and never merged by an agent. |

## 2. What this round changed

| File | What |
|---|---|
| `frontend/e2e/log-text-reconcile.e2e.mjs` | New permanent Playwright suite: 12 reconciliation scenarios against the real UI, asserting persisted state (`localStorage['gym_state_v1'].workouts`) |
| `frontend/src/sheets.backfill-cancel-trace.test.jsx` | New unit tests: a cancelled submission leaves no pick, no day anchor, and a corrected day survives a sets-only edit |
| `frontend/src/sheets.jsx` | The three fixes below |
| `docs/next/MIMO-HANDOFF.md`, `docs/next/PHASE-B-C-PREPARATION.md` | Status corrected: #245 merged, multi-session saving shipped |

### The three reproduced defects (independent review of `68bbdd14`)

1. **Blocker — a cancelled same-day question kept its answer.** `sub.sameDay` survived a cancel, so
   the next submission replaced a saved workout in silence. Same-day answers now live in
   `pendingSameDay`/`pendingSameDayFor` and are committed with the submission.
2. **Major — a cancelled same-day question kept its day anchor.** The anchor was written to the
   committed corrections map, so a later replacement landed on a day the review never showed. It is
   now written to `pendingCorrections`, which a cancel discards.
3. **Major — a corrected day was lost after an edit to the sets.** The anchor was keyed by the
   replaced workout, which the commit deletes. At the commit the anchor moves onto the record the
   commit wrote.

Each was fixed with a test that failed first.

## 3. Test results on this branch

Run on Windows 10.0.26300, Node 24.23.0, with `C:\Program Files\Git\bin` prepended to `PATH`.

| Check | Command | Result |
|---|---|---|
| Frontend suite | `node node_modules/vitest/vitest.mjs run --maxWorkers=8` from `frontend/` | **982 files, 11,299 tests, 0 failed** |
| Production build | `npm run build` in `frontend/` | exit 0 |
| Safari 15.5 syntax | `node node_modules/vitest/vitest.mjs run scripts/check-bundle-syntax.test.mjs` | 8 passed |
| Locales | `node scripts/check-locales.mjs` | 25 locales, 6,174 keys each, in sync |
| Source strings | `node scripts/check-source-strings.mjs --strict` | 4,913 strings, all present |
| Coach assets | `node scripts/build-coach-assets.mjs --check` | in sync (1,209 plan exercises, 8 prompts) |
| API docs | `node scripts/build-api-docs.mjs --check` | in sync, 178 endpoints |

The 16 API and 1 MCP failures on this Windows host are environment-inherent (POSIX file modes,
`SIGTERM`, unix domain sockets, POSIX path separators, one test reading `catalogue/media/NOTICE.md`).
They are green in CI on ubuntu. No test was weakened to hide them.

## 4. Browser evidence

Suite: `frontend/e2e/log-text-reconcile.e2e.mjs`. Run against the production build, as a guest,
with a local API and `vite preview`:

    E2E_BASE_URL=http://localhost:4173 npx playwright test e2e/log-text-reconcile.e2e.mjs \
      --project=chromium --project=iphone-webkit

| Engine | Result |
|---|---|
| Chromium | **12 passed** |
| WebKit (iPhone 13 profile) | **12 passed** |

Scenarios: initial multi-session import; repeated submission without duplicates; cancellation
without writes; skip without writes; New through the review; explicit Replace target selection;
mixed New/Replace/Skip; two sessions sharing a date; two sessions sharing an exercise;
date-correction isolation; replacement target deleted before submission; validation and same-day
cancellation without partial writes. Every assertion reads the persisted workouts.

## 4a. Phase B: B11 and B07 (owner-approved 2026-12-11)

Branch `mimo/phase-b11-b07`, stacked on the release-gate branch. Both items run through one shared
exclusion policy in `frontend/src/lib/stats-exclude.js`; B11 was implemented first, as required.

| Item | Decision | What shipped |
|---|---|---|
| B11 — records for excluded exercises | **KEEP-LOCAL** | `excludedTotals` states the policy once; the exercise's own history keeps its rep records and its hold/carry/cardio records and labels each block `Left out of statistics`; the policy is pinned end to end (`stats-exclude.policy.test.js`, `sheets.excluded-records.test.jsx`) — no global record, ranking, Coach insight, trainer projection or statistical summary sees it |
| B07 — Stats versus History | **KEEP-DIVERGENT** | History is unchanged and still shows every recorded set; Stats reads the counted log and says what it left out — `Left out of statistics · N sets · volume` under the lifetime totals, and the same line beside any Recent workouts row that lost sets or volume |

No new locale keys: both readouts are composed from strings already translated in all 25 packs.
No stored value changed: nothing writes to `w.prs` or the log.

**Independent review: FAIL, then fixed.** One Major (the explanation was gated on dropped sets, so
warm-up-only rows of an excluded exercise dropped volume and said nothing) and four Minor (a fully
emptied log showed no explanation; a row that kept some sets said nothing; the memo could go stale
on a settings-only change; the helper over-claimed what it measures). Each is fixed with a test that
failed first; the helper is no longer memoised and its wording now says "the difference this
exclusion makes".

Browser acceptance: `frontend/e2e/stats-excluded.e2e.mjs` — 5 scenarios, green in Chromium and
WebKit.

Every other Phase B question and all of Phase C remain on hold.

## 5. Outstanding blockers

| Blocker | Why | What unblocks it |
|---|---|---|
| Cloudflare release | No `ironvane-preview` Worker configuration exists in this repository (the only Cloudflare config is `cloudflare/wrangler.jsonc`, the `opengym` failover Worker for opengym.ch, deployed by Workers Builds); wrangler is not installed and no Cloudflare credentials exist on this host | The Worker configuration and credentials, or a deploy through Workers Builds |
| Phase B (the rest) | B11 and B07 are approved and implemented; B08, B09, B10, B12, B13, B14 and B15 are still unanswered in [OWNER-DECISION-PACKET.md](OWNER-DECISION-PACKET.md) | The owner's answers |
| Phase C | Needs a complete Linux checkout with `catalogue/media`, Docker, real devices, real export files, two disposable accounts and an authorized Coach provider | The environment listed in [PHASE-B-C-PREPARATION.md](PHASE-B-C-PREPARATION.md) |
| C22 | Docker is not installed on this host | Docker |

## 6. Release validation checklist (Cloudflare `ironvane-preview`)

Run after the deploy, against the release URL:

1. HTTPS availability (valid certificate, no redirect loop).
2. Static assets load (no 404s for JS/CSS).
3. Deep links resolve (e.g. `/#/history`, `/#/library`).
4. Authentication: sign in, sign out, session survives a reload.
5. API connectivity: a request reaches the API and returns data.
6. MCP connectivity: the MCP endpoint answers.
7. Workout persistence: log a workout, reload, it is still there.
8. Cloud synchronization: a change on one client appears on another.
9. Browser console: no errors on load or during a session.
10. No change to Railway, Render, Supabase, production DNS or existing user data.

## 7. Rollback

- **Application**: redeploy the previous Worker version from the Cloudflare dashboard or
  `npx wrangler rollback -c <config>`; the previous build is immutable in Cloudflare's version
  history. No production route is changed by a preview Worker.
- **Code**: revert the release-gate commits on the branch; `main` is protected and only the owner
  merges, so a bad merge is reverted with a normal revert commit, never a force-push.
- **Data**: the reconciliation changes only write through the app's own save path. A wrongly written
  workout is removed from History (workout options → Delete workout), or the whole state is restored
  from Settings → backup import.
