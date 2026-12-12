# Engineering ledger

The canonical record of the Phase B programme and the cross-tab data-integrity workstream: what is
implemented, what is tested, what is merged, what is deployed, and what is still open. Updated on
2026-12-12 from `main` at `15c77cafe`.

States are distinct and never inferred from one another:

- **implemented** the code exists on a branch
- **tested** automated tests exist and were run, with the numbers recorded here
- **merged** the change is on `main`
- **deployed** a deployment carrying the change is live
- **production-verified** the deployed artefact was checked in the running system

Nothing in this ledger is marked complete because its code was written.

## 0. Corrections made in this update

1. **Deployment claim corrected.** The previous ledger said a merge publishes nothing because the
   repository's deploy workflows are skipped. That is wrong for the hosted services:
   `render.yaml` sets `autoDeployTrigger: checksPass` on `branch: main` for both `ironvane-api`
   and `ironvane-mcp`, and the Render GitHub app is installed. The API build filter is
   `api/**` and `render.yaml`; the MCP build filter is `mcp/**`, `frontend/package.json`,
   `frontend/src/lib/**`, `api/package.json`, `api/connector-origin.js`, `api/coach/core/**`
   and `render.yaml`. A merge that touches those paths deploys once checks pass. Deployment
   history records Render deploys of both services as recently as 2026-12-06.
2. **B14d numbers corrected.** The plans and the earlier ledger carried "119 test-only exports
   across 80 files". An import-graph scan of 2,063 files and 4,994 exports on `main` finds
   **942 exports across 344 files** whose only importers are tests, and only 105 of those 344 files
   are byte-identical to upstream. "Test-only" is not "dead": 783 of the 942 symbols are still used
   inside their own module by application code and 71 are re-exported elsewhere, so **159** could be
   deleted outright. Evidence: `docs/next/B14-DEF-ANALYSIS.md` (PR #263).
3. **The cross-tab policy questions are answered.** Q1 A, Q2 B, Q3 modified A, Q4 A with transitive
   lineage, plus a mandatory lineage-aware suppression rule. The implementation exists (PR #261)
   and carries five unresolved review findings; see section 4.
4. **B14b scope is limited by the owner** to verified unused animation-pack code and assets. Pro
   content packs, entitlement infrastructure, billing functions and user data are preserved.

## 1. Merged on main

| Item | Priority | PR | Merge commit | State | Evidence |
|---|---|---|---|---|---|
| Release gate (log-from-text reconciliation fixes) | P0 | #247 | `f5bc2df9` | merged | 12 e2e scenarios green on Chromium and WebKit |
| B07 + B11 exclusion policy | P1 | #248 | `ee115371` | merged | contract in docs/EXCLUSION-CONTRACT.md; 25 packs updated |
| B11 exclusion contract and copy | P1 | #250 | `8a66068c` | merged | independently reviewed: no runtime behaviour change |
| Phase B implementation plans | P2 | #251 | `a94a656f` | merged | docs/next/PHASE-B-IMPLEMENTATION-PLANS.md |
| Feature inventory | P2 | #249 | `e00607a7` | merged | two Codex threads answered and resolved before the merge |
| B13 uploaded activity titles | P2 | #253 | `7c8e70d9` | merged by the owner | frontend 988 files / 11,338 tests, 0 failed before the merge |
| B09 routine variants in plan files | P0 | #252 | `2d4a76ce` | merged by the owner | head `565c0fb15`: three review findings fixed; `tests-ok` green on the merged head; all four review threads resolved |
| Engineering ledger and infrastructure audit | P2 | #258 | `15c77cafe` | merged by the owner | docs/next/ENGINEERING-LEDGER.md, docs/next/INFRASTRUCTURE-AUDIT-2026-12-12.md |
| Cross-tab lineage validation (docs) | P1 | #257 | `e470c5749` | merged by the owner | docs/next/VALIDATION-REPLACEMENT-LINEAGE.md |
| B08 gear lifespan in hours | P3 | #254 | `4b2c74416` | merged by the owner | head `894d9d0f6`; `tests-ok` green; full frontend 991 files / 11,356 tests, 0 failed; review threads resolved |
| B10 each scheduled routine | P1 | #256 | `397b92149` | merged by the owner | head `5a6032c1`; `tests-ok` green; the MCP schema finding fixed in `ffd401eab` and its thread resolved |
| B12 all-activity goal scope | P4 | #255 | `c2a7d288b` | merged by this session | head `4574f29e3`; two review findings fixed test-first (`93e5095af`, `3f2311aa4`); pt-BR fingerprint reconciled to `64b677dd...`; check-locales 25 locales / 6184 keys; full frontend 996 files / 11,408 tests, 0 failed; `tests-ok` green; all threads resolved |

## 2. Open pull requests (all drafts; none merged without owner authorization)

| Item | Priority | Branch | PR | Head | State | Test evidence |
|---|---|---|---|---|---|---|
| B09 routine variants in plan files | P0 | mimo/b09-variant-preservation | #252 | `0983ede3` (the fix `3b0a13d0` plus a merge of `main`) | implemented, tested, marked ready by the owner; merge authorized and waiting on CI | local 984 files / 11,331 tests, 0 failed; the P1 review thread answered and resolved; CI running on the current head |
| B08 gear lifespan in hours | P3 | mimo/b08-gear-hours | #254 | `436402b5` | implemented, tested | frontend 987 files / 11,336 tests, 0 failed; mcp 206 tests, 1 environment failure |
| B12 all-activity goal scope | P4 | mimo/b12-all-activity-goal | #255 | `1a79eff3` | implemented, tested | frontend 987 files / 11,337 tests, 0 failed |
| B10 each scheduled routine | P1 | mimo/b10-each-scheduled-routine | #256 | `096384af` | implemented, tested | frontend 986 files / 11,335 tests, 0 failed; api 1,582 tests with the 16 known environment failures |
| Cross-tab replacement lineage (documentation) | P1 | mimo/cross-tab-replacement-lineage | #257 | `a26019a7` | documentation only | no code change; validation of the decision packet |
| B14b unused animation-pack code | P6 | mimo/b14b-animation-pack-cleanup | #265 | `e946c5779` | implemented, tested | frontend 986 files / 11,336 tests, 0 failed; check-locales 25 packs in sync; check-source-strings --strict clean; npm run build green; the kept release script writes the same manifests as before |
## 2. Open pull requests

Heads and states are as last observed; re-check before acting on any row.

| Item | Priority | PR | Head | State | Evidence |
|---|---|---|---|---|---|
| Wrangler config and security headers | P3 | #259 | `02fcb228` | not part of this programme | opened outside this session |
| B14a test-only export removal | P6 | #260 | `c15e963b` | implemented, tested, marked ready | full frontend 984 files / 11,319 tests, 0 failed |
| Cross-tab lineage implementation | P1 | #261 | `5c3893de8` | implemented, tested, CI green, **13 review threads answered and none resolved** | frontend 991 files / 11,433 tests, 0 failed; api 1,566 tests with the same 16 environment failures re-measured against the pre-work tree; five owner findings and five real reviewer findings fixed, three reviewer findings answered with citations |
| Infrastructure inventory and acceptance plan | P2 | #262 | draft | documentation only | docs/next/INFRASTRUCTURE-INVENTORY.md, docs/next/HOSTED-ACCEPTANCE-PLAN.md |
| B14d/e/f inventory, impact and blockers | P6 | #263 | `83df4239` | documentation only | docs/next/B14-DEF-ANALYSIS.md |
| Engineering health assessment | P2 | #264 | `591a0987` | documentation only | docs/next/ENGINEERING-HEALTH.md |
| B14b unused animation-pack cleanup | P6 | #265 | `adb62eae8` | implemented, tested | four verified-unused files removed; Pro content packs, entitlements, billing and user data untouched; release script output byte-identical; frontend 986 files / 11,336 tests, 0 failed |
| WebKit navigator race fix | P3 | #267 | `88a2eeccc` | implemented, tested, CI green | test-only: the key is pressed on the locator, not the page; no retry added; no application change |

## 3. Items that are not open pull requests

| Item | Priority | State | Why |
|---|---|---|---|
| B14a `finishWorkoutNow` test-only export | P6 | in progress | branch mimo/b14a-finish-workout-export; the four test files must drive the sheet |
| B14b unused animation-pack code | P6 | in progress | cleanup limited to verified unused animation-pack code and assets; the manifest build script is preserved pending a decision |
| B14c "Ended by itself" label | P6 | closed by decision | the label stays: removing it would hide history facts on legacy records |
| B14d test-only exports | P6 | analysed, not started | 942 exports across 344 files; 159 deletable; no removal without an owner decision |
| B14e legacy watch files | P7 | blocked | `db.watchLinks` holds only SHA-256 hashes; nothing writes the files; PURGE needs a verified backup first |
| B14f legacy bearer sessions | P7 | blocked | a bearer past half life renews itself at `GET /api/me`, so it can live indefinitely; removal is permanent for paired phones |
| B15 | P9 | closed | no agent-executable work |

## 4. Cross-tab replacement lineage (A-1, A-2)

- Decisions are settled: Q1 A (canonical meaningful content, ordering preserved), Q2 B (accessible
  reconciliation, no automatic set merging), Q3 modified A (global retention, unresolved first,
  no silent discard, limits documented before eviction), Q4 A (immediate predecessor markers with
  transitive resolution), plus the mandatory lineage-aware suppression rule.
- Implementation: PR #261, branch `mimo/cross-tab-lineage-suppression`. Lineage is one additive
  map keyed by the replacement, holding one immediate predecessor; the chain is walked from the map
  with a visited set and a 64-step bound, so A -> B -> C still resolves when B is gone. Conflict
  records hold the losing version whole. Retention limits are documented and measured, not
  enforced destructively. No schema migration.
- **Five review findings are open and must be fixed before merge:** explicit resolution must be
  authoritative over the active list (including a durable claim deletion that a stale device
  cannot resurrect); `mergeReplaceConflicts` must be order-independent with a total canonical
  comparison; conflict-held media (workout and set media) must survive sync, backup and server
  sweep; the reconciliation UI must show meaningful media and gym differences, not a media count;
  winner and loser snapshots must both survive later edits. One existing test that expected
  selected B with active C must be corrected to the approved behaviour.
- Deliberately deferred: destructive eviction, automatic set merging, server-side suppression of
  the workout list.
- Machine-translated strings for the reconciliation surface still need native review.

## 5. Localization integration

- B08, B12 and B10 append to the same 25 packs. A trial merge of #254 and #255 produced exactly one
  conflict, the pt-BR fingerprint pin in `frontend/src/lib/pt-br-locale.test.js`; the packs
  auto-merge.
- The combined fingerprint is `64b677dd6330aa2b5c8ecaf62f2b687aaf11ab8dab914bd29f25ddbcc2693a96`
  (4546 overrides, 1633 inherited), produced by `scripts/pt-br-inheritance-fingerprint.mjs`, not by
  hand. The trial tree validated: `check-locales` 25 locales / 6179 keys in sync;
  `check-source-strings --strict` 4918 strings present; pt-BR and coverage tests 7 passed.
- After #256 the expected counts are 6184 keys and 4923 source strings, and the fingerprint must
  not change (its keys are overridden).
- Audit of the 250 new pack entries: 0 placeholder mismatches, 0 untranslated values, 0 em dashes,
  no plural-category risk.

## 6. Infrastructure and hosted acceptance

- Read-only inventory and plan: PR #262. Cloudflare was readable; Railway, Render, Supabase and
  Vercel have no connector and no CLI, so their live state is unknown.
- **Staging exists and is isolated.** `ironvane-staging` is a separate Worker with no custom domain
  and no route, reachable only on its `workers.dev` subdomain; its three origin bindings are
  placeholders, so it cannot reach production. The only Workers custom domain in the account is
  `ironvane.sorensadr.com` -> `ironvane-preview` (production), untouched.
- Staging is not yet usable: it needs a staging API origin on its own disk, a staging MCP origin, a
  `PUBLIC_ORIGIN` hostname, restricted credentials (separate Supabase project and OAuth client,
  separately generated entitlement keypair, Stripe test mode), test data, and the Worker package,
  which is not in this repository.
- Risks recorded in the inventory: production and staging Workers share the `cf:environment=preview`
  tag; the deployed production build is not attributable to a commit; the Supabase GitHub app runs a
  "Supabase Preview" check on `main`; three copies of the services exist and the Railway candidate
  holds a stale copy of production `db.json`; the empty Pages project shares the production Worker's
  name and is a cleanup candidate only, not deleted.

## 7. Engineering health

Assessment in PR #264. No critical issue. Highest findings: first-load bundle budget 96.5 percent
consumed with 1.8 kB CSS headroom; `lib/queue.js` and `api/queue.js` duplicated with no parity
test; the e2e gate cancelled twice by the browser install against a 20-minute job; four duplicated
sync-merge functions outside the parity test; three quality audits that only report; an
`API_COVERAGE.md` count that disagrees with the measured values; localization in four tiers with
three packs lacking exercise names; an accessibility baseline document that no longer matches the
suite; an unverified dependency audit; and language switches that pull three packs in parallel.

## 8. Outstanding decisions

| Question | Owner | Blocks |
|---|---|---|
| Merge #254, #255 and #256 | resolved: the owner merged #254, #256 and #257; this session merged #255 | nothing |
| Whether Render auto-deploy stays on | accepted for these merges | future merges touching the build-filter paths |
| B14d: on-touch or frozen; correcting the ledger numbers | open | B14d removal |
| B14e: PURGE or LEAVE, and who verifies the backup | open | B14e |
| B14f: end now, keep, or an announced end date | open | B14f |
| B14b: whether the manifest build script may be deleted | open | B14b completion |
| Native review of the machine-translated strings (B08, B10, B12, #261) | open | leaving draft |
| Read-only access for Railway, Render, Supabase and Vercel | open | live-state inventory and staging readiness |

## 9. Rollback

- B08, B10, B12 and B13 are additive or opt-in; each can be reverted by dropping its fields or flag
  without touching stored data.
- B09 changes writers and readers only; stored routines were never modified, and nothing restores or
  reconstructs historical data.
- #261 is additive (two top-level maps, one view). Reverting it removes the maps and the surface;
  existing records are unaffected. It is not merged.
- Any merge to `main` that touches the Render build-filter paths can be rolled back by redeploying
  the previous Render deploy; that path is not exercised by this programme and has never been
  tested here.

## 10. Deployment state

The release sequence is integrated: #252, #254, #255, #256 and #257 are on `main` at
`c2a7d288b`. Nothing in this programme is production-verified.

Observed after the #255 merge: the push to `main` started the `Tests`, `Windows web acceptance`
and `Publish Docker images` workflows; `Deploy demo to GitHub Pages` and `Mirror to GitLab` were
skipped. No Render deployment has been recorded since 2026-12-06, but the auto-deploy trigger in
section 0 means `ironvane-mcp` (and `ironvane-api` for `api/**`) is expected to deploy once checks
pass. The `Publish Docker images` workflow was triggered, but its build job was skipped: the
job runs only in `DuarteSantos8/openGym`, not this fork (`sorensadrgit-art/openGym`). This run
is not evidence of image publication; the Render auto-deploy behavior is separate.

Whether those deployments carry the merged code, and whether they behave, has not been verified
here; that is what the hosted acceptance environment exists for.
