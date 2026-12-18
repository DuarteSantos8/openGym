# IronVane functional freeze (2026-12-13)

**Historical snapshot.** The [2026-12-14 audit remediation](IRONVANE-AUDIT-REMEDIATION.md)
supersedes this record's nutrition parity, Coach schedule-preview, bundle headroom,
source-string and Firefox offline-test gaps. Its verification receipt and current release
gates are separate from the dated results retained below.

**Superseded 2026-12-15 (completion work).** Three items this record puts out of scope or
defers are now built or tested: favourite foods and recipes, hydration units other than mL, and
the admin invite endpoints. The Settings routes now have a capability, and `recover.js` states its
Windows contract. The original text of sections 3 and 8 stays as written, with a dated note after
each place. The current status of every capability is in the manifest and in section 3 of
[IRONVANE-FRONTEND-HANDOFF.md](IRONVANE-FRONTEND-HANDOFF.md). The built work reached `main` with
PR #286 (merged 2026-12-15 at 21:45:55Z, merge commit `821425d6e`), PR #290 (merge commit `9c8c98c9a`)
and PR #291 (merge commit `bae13fe3b`), the last two merged on 2026-12-16. `main` is at `bae13fe3b`
and nothing is deployed. The results of the runs on it are in the
[readiness record](../acceptance/RELEASE-READINESS-2026-12-15.md).

**What this is.** The record of the IronVane functional freeze: what it set out to do, what was
merged on the branch, what an independent review found, what was verified and what is still open.
**Who reads it.** The owner deciding what happens next, and the frontend team that will redesign
the screens. The frontend team's working contract is
[IRONVANE-FRONTEND-HANDOFF.md](IRONVANE-FRONTEND-HANDOFF.md); per-capability status is in
[IRONVANE-FUNCTIONAL-MATRIX.md](../acceptance/IRONVANE-FUNCTIONAL-MATRIX.md), which is generated
from [ironvane-capabilities.json](../acceptance/ironvane-capabilities.json).

> **Update 2026-12-14.** The AI Coach was removed ([ADR 0018](adr/0018-remove-ai-coach.md)). The
> Coach slices, findings, gates and verdicts below are the record of 2026-12-13 and no longer apply
> to the code. The capability manifest and the matrix were regenerated without it.

**Status as of writing.** Seven slice merges, two review-fix merges and the handoff document are on
the branch. The fixes for the independent review are merged: `84556e9d2` (Coach) and `74ab93c83`
(nutrition). The final integrated verification ran at `74ab93c83` (section 7.3). The verdicts in
section 10 are final.

---

## 1. Mission and constraints

Make every advertised, enabled option either real or truthfully gated, so a frontend team can
redesign the UI without touching persistence.

| Constraint | Applies to this freeze |
|---|---|
| No merge to `main` | Only the owner merges. |
| No deploy, no production or hosted change | Nothing in this record was deployed. |
| No paid service, no secrets | No live provider key or paid call was used. |
| No visual redesign | Behaviour and data only; the redesign is the frontend team's job. |
| Draft PR | On the fork `sorensadrgit-art/openGym` only, and only if the owner authorizes it. |

## 2. Base, branch and what was left alone

| Item | Value |
|---|---|
| Base | `origin/main` at `1eb066493`, the merge of PR #278 |
| Branch | `finalization/ironvane-functional-freeze` |
| Merged slices on the branch | `git log --merges 1eb066493..HEAD` lists them (section 4) |
| PR #275 (Render auto-deploy fix) | Not touched. Open, review decision `CHANGES_REQUESTED` (read with `gh pr view` on 2026-12-13). |
| PR #263 (B14d/e/f analysis, docs) | Not touched. Open. |
| Render blueprint | `render.yaml` already sets `autoDeployTrigger: off` for `ironvane-api` and `ironvane-mcp`; `api/test/render-blueprint.test.js` enforces it. The #278 merge therefore did not deploy by itself. |

## 3. Decisions

These come from the working plan (kept outside the repository) and are recorded here so they are
tracked.

- Keep the hybrid architecture, the `update(mut)` store pattern and the pure helpers in
  `frontend/src/lib/`.
- `S.nutritionEntries` (`frontend/src/lib/nutrition/`) is the canonical food diary and the only
  write target. `S.foodLog` (`frontend/src/lib/nutrition-diary.js`) is legacy: it is still read,
  it takes no new rows, and existing rows can still be removed and restored.
- Both food routes stay, because both are published contracts (`/api/food-lookup` and
  `/api/addons/food` in `api/openapi.yaml`). They share one barcode rule only
  (`validateBarcode` in `frontend/src/lib/nutrition/food-source.js` and `api/food-lookup.js`).
- No new dependency. No new synced top-level field unless a slice says so and adds parity tests.
- Favourite foods, recipes, hydration units other than mL and volume-to-mass conversion are out of
  this freeze. They need a new synced collection or a density source. They are recorded as
  `PARTIAL`, not hidden (section 8).
  *Superseded 2026-12-15:* favourite foods and recipes (the optional synced collection
  `S.nutritionFoods`) and water shown in mL or US fl oz (the setting `S.waterUnit`; amounts stay
  whole mL) are built. Volume-to-mass conversion is still out of scope.
- A server-side refusal of stale Coach resolves was built and then reverted. The client applies a
  plan change before it resolves the pending proposal, so the server can still hold the old plan
  when the resolve arrives and would refuse a valid accept. Stale protection stays on the client
  (`markStale` in `frontend/src/lib/coach.js`). See commit `a650f7e17`.

## 4. Slices and where they landed

| ID | Slice | Outcome | Commits (merge) |
|---|---|---|---|
| N1 | Coach nutrition context reads `nutritionEntries`, falls back to `foodLog` | Merged | `23a1c244e` (`3c49c9ef8`) |
| C1 | Confirming a Coach note twice does not append twice | Merged | `6345d128b` (`3c49c9ef8`) |
| C2 | Server refuses a stale pending resolve | Built, then reverted; stale protection stays client-side | `2849a316f`, revert `a650f7e17` (`3c49c9ef8`) |
| C4 | Eval cases: injection write-escape, two-user pending isolation | Merged | `dde5dc766` (`3c49c9ef8`); `d56018e20` (`90612463e`) |
| N3 | Per-meal totals and a week line over the logged days | Merged | `2b809f766` (`22654b036`) |
| N4 | Copy an entry to another day or meal | Merged | `5253224a1` (`22654b036`) |
| N5 | Editing totals of a sourced entry sets `editedFromSource`, snapshot kept | Merged | `168e878d8` (`22654b036`) |
| N6 | A reused food rescales its totals with the amount | Merged | `2733a5497` (`22654b036`) |
| N2 | One barcode rule; Add-ons lookup, manual form and NutriTrace write canonical entries | Merged | `14f91b59b`, `2ca584bb4`, `729ef88d8` (`a9598dd9b`); `9cb25407a`, `ce7c15cec`, `a1a4ff42b` (`3f3d8ca99`) |
| N7 | Optional `fiberG`, `sugarsG`, `sodiumMg` (unknown stays absent) | Merged | `f67320bfe`, `4858df098` (`a9598dd9b`) |
| C3 | Coach `meal` ask action through the approval card | Merged | `45d37129e`, `bb5c2655b`, `09da0ff44` (`90612463e`) |
| Ops | Portable main-module guards, node-red Windows test path, endpoint caller audit, Settings dead preview keys and duplicate store key removed, Node 26 doc lines | Merged (added during the freeze) | `92199d2cb`, `15d215476`, `70135a50f`, `18bea80dd` (`b464c66ef`) |
| H1 | Capability manifest: `docs/acceptance/ironvane-capabilities.source.json` to `scripts/build-capabilities.mjs` to `docs/acceptance/ironvane-capabilities.json`, with `--check` | Merged; CI runs the `--check` since `bce69c17b` (finding 2) | `21c2482b0`, `3896acf94`, `a70cdbe22` (`b71e3d0b5`) |
| H2 | Frontend handoff, this record, the matrix | Handoff committed; this record and the matrix are new | `9718c33bd` |

What the Coach `meal` action does, in plain words: the Coach may propose a meal; the proposal
passes the validator; the server refuses it without nutrition consent; the confirm card writes
canonical diary entries; cancel writes nothing.

## 5. Who did the work

- Writers: OpenCode CLI (MiniMax-M3) and Muse, on disjoint paths, at most two at a time.
- Verification: Claude subagents checked each slice against source.
- Independent review: an architect reviewed `1eb066493..90612463e` (section 6).

## 6. Independent review findings

Found by independent review of `1eb066493..90612463e`. **All 11 are fixed and merged:** the Coach
fixes in `84556e9d2` and the nutrition fixes in `74ab93c83`. Final verification ran at `74ab93c83`
(section 7.3). Two residual gaps and one limit of the review are listed under the table.

| # | Finding | Fix status | Commits |
|---|---|---|---|
| 1 | A day with both canonical and legacy rows is undercounted, in the frontend `dayTotalsFor` (`frontend/src/lib/nutrition-diary.js`) and the api `nutritionOf` (`api/coach/core/context.js`) | Fixed: a day kept in both diaries counts both. No twins ever existed, so no twin rule is needed: no file version ever held both `addFood(` and `addEntry(`, and there is no `legacyId` field. See residual note (a). | `c66ea1ce2` |
| 2 | The capability manifest is stale and `scripts/build-capabilities.mjs --check` is not in CI | Fixed: the manifest is regenerated, and CI runs the manifest check and the main-guard tests on every PR | `045389011`, `bce69c17b` |
| 3 | `copyEntry` (`frontend/src/lib/nutrition/diary.js`) drops the optional nutrients | Fixed: a copy keeps fiber, sugars and sodium, and a nutrient the entry does not know stays unknown | `797c3688b` |
| 4 | Meal-card entry ids come from content, so identical meals collide, and the toast says Added when nothing was written | Fixed: the ids come from the card's chat message and its place there, so two cards with the same food are two cards and a replay of one card writes the same rows once; `3c247e4ae` keeps the ids stable when the thread is read again. The toast reports what was written. | `72911b5e9`, `3c247e4ae` |
| 5 | A reused sourced food loses `editedFromSource` | Fixed: a reused food carries the flag when it already had it or the person changed a nutrient | `53d6e815c` |
| 6 | The week average counts days with only unknown values as 0 | Fixed: each nutrient is averaged over the logged days that know it, and the count of entries that did not say it is kept | `fd0657a0d` |
| 7 | An unknown amount is shown as 0 g | Fixed: the card says "Amount unknown" | `f035746b4` |
| 8 | The meal card does not recheck consent at confirm | Fixed: the card asks at the moment of the confirm and writes nothing when the diary is off or no longer shared with the Coach | `8e03f1686` |
| 9 | The meal prompt allowed future days | Fixed: a meal is filed for today or up to 7 days back, never for a day still to come | `85619f70e` |
| 10 | Hand-copied meal constants are partly unpinned by a parity test | Fixed: a test pins the meal units and nutrients to the diary's own | `bc574e511` |
| 11 | Unsupported entries are handled differently by the api and the frontend | Fixed in the same commit as finding 1: the Coach leaves out an entry the app cannot read, as the app does; the rule is copied into `api/coach/core/context.js` and pinned by a parity test | `c66ea1ce2` |

One more fix landed in the same wave and is not one of the 11: a schedule day outside 0 to 6 is
refused where it is read, with the range it accepts (`c0f6513b2`).

**Residual notes after the fixes.**

- (a) The `/nutrition` screen (`frontend/src/views/Nutrition.jsx`) shows the canonical diary only.
  The food diary card on `/addons` and the Coach count both diaries. A day with old legacy rows
  therefore shows different totals on the two screens. This is recorded as a known gap under
  `nutrition.diary` (`PARTIAL`).
- (b) A malformed legacy row (no `per100`) is shown and counted by the app but skipped by the
  Coach. An existing api test pins this (`api/test/coach-nutrition-context.test.js`). No realistic
  state is affected.
- (c) The review was independent of the writers. The fixes were reviewed by the orchestrator and
  verified by tests. They were not re-reviewed by a second independent reviewer.

## 7. Verification

### 7.1 Baseline at `1eb066493`

Windows, Node 24.23. CI uses Node 26, so these numbers are local evidence, not the CI result.

| Check | Result |
|---|---|
| api (`node --test`) | 1,598 tests: 1,583 pass, 15 fail. All 15 are Windows-only (file modes, chmod, path separators, SIGTERM, admin socket) in: credential, durable, integrations, server-db-unreadable, server-media, trainers-core, server-health-writable, server-push-prune-save, dockerfile-copies, dockerfile-copy, server-ops-drill (3), server-recovery (2) |
| mcp | 210 pass |
| frontend (vitest) | 1,000 files, 11,548 pass |
| Build | OK |
| Bundle budget | First-load JS 924.4 kB gzip of 950 kB; CSS 60.2 of 62 kB |
| Safari 15.5 bundle syntax | 8 pass |
| Supabase tests | 59 pass, 10 skip (need live credentials) |
| Locales | 25 packs in sync |
| `check-source-strings.mjs --strict` | Fails on 2 pre-existing cloud strings (`frontend/src/views/cloud/Account.jsx`, `frontend/src/views/cloud/Billing.jsx`) |
| node-red | 21 of 22 (a Windows URL bug, fixed in `15d215476`) |

### 7.2 After the Coach meal merge (`90612463e`)

**Writer-reported; not independently re-run.**

| Check | Result |
|---|---|
| api | 1,629 tests, 1,614 pass; the same 15 Windows-only failures |
| frontend | 1,010 files, 11,637 pass |
| Bundle | First-load JS 925.8 kB gzip |
| Locales | 6,251 keys per pack |

### 7.3 Integrated verification (final)

Run at `74ab93c83`, the head of the branch after the review fixes. Windows 11, Node v24.23.0. CI
uses Node 26, so these numbers are local evidence, not the CI result. The logs are kept outside the
repository. Two rows (Firefox and Pixel) were run earlier, at `045389011`, as marked.

| Check | Result |
|---|---|
| api `npm test` | 1,636 tests, 1,621 pass, 15 fail. All 15 are the known Windows-only list in 7.1 (file modes, chmod, path separators, SIGTERM, admin socket), which pass on Linux CI |
| mcp `npm test` and `check:node-loadable` | 210 of 210 pass; ok |
| frontend vitest | 1,011 files, 11,655 of 11,655 pass |
| frontend build; Safari 15.5 bundle syntax | ok; 8 of 8 pass |
| Bundle budget | First-load JS 925.9 kB gzip of 950 kB; CSS 60.2 of 62 kB |
| Locales | 25 packs x 6,251 keys, in sync; no new strings in the review fixes |
| `check-source-strings.mjs` | ok. `--strict` fails on 2 pre-existing cloud strings (`frontend/src/views/cloud/Account.jsx`, `frontend/src/views/cloud/Billing.jsx`), unchanged since `main`; CI runs the step report-only |
| `build-coach-assets`, `build-api-docs` and catalogue `build --check` | ok |
| `build-capabilities --check`; builder, main-guard and routines tests | ok; 54 of 54 pass. One mid-run failure was a race with a concurrent docs edit and does not reproduce at HEAD |
| supabase tests | 59 pass, 10 skipped (live credentials not provided by design) |
| node-red | 22 of 22 pass |
| e2e chromium | 141 of 141 pass |
| e2e cloud-chromium | 16 of 16 pass |
| e2e iphone-webkit | 138 pass, 2 skipped by design, 1 fail: `workout-control-labels.e2e.mjs:52` "320px in ru" (body class `totop-on` not reached within 5 s); isolated repeat: 11 of 12 pass. Flake vs regression analysis: pre-existing test race, not a regression: it fails on main 1eb066493 too (4 of 12 whole-file repeats, same line). Settings is a lazy view and WebKit has no requestIdleCallback preload, so the test sometimes doubled text while the loading placeholder was up; the page then never scrolled far enough for the back-to-top button. The test now waits for the Settings rows (frontend/e2e/workout-control-labels.e2e.mjs); after the fix 48 of 48 repeats pass on iphone-webkit |
| e2e firefox (opt-in, run at `045389011`) | 136 pass, 4 fail: 3 Firefox-only offline-reload errors (`NS_ERROR_OFFLINE`) and one boot timing budget missed by 103 ms; the same specs pass on chromium, webkit and pixel |
| e2e pixel-chromium (run at `045389011`) | 140 pass, 1 skipped by design |
| Diff `1eb066493..74ab93c83` | 95 files, +10,360 / -169 |
| Secret and personal-path scan of the diff | 0 matches (positive control matched) |

## 8. Deferred and partial (not in this freeze)

Each item is real, known and left open on purpose. None is hidden in the UI.

| Item | Where | Why deferred |
|---|---|---|
| Nutrition favourites and recipes | `nutrition.diary` is `PARTIAL` | Needs a new synced collection |
| Hydration units other than mL | `nutrition.hydration` is `PARTIAL` | Out of scope for the freeze |
| Volume-to-mass conversion | Nutrition entries | Needs a density source |
| `docs/api/endpoints.json` lacks status codes for 34 endpoints | Field `status_codes_missing_from_openapi` | Documentation debt |
| Edition `featureAvailable` is unused outside tests | `frontend/src/lib/edition.js` | Billing is off by policy (ADR 0011) |
| `GET /api/coach/account` has no web caller | `docs/api/endpoints.json` (`web_client_callers` empty) | Kept as a published route |
| The "English exercise names" toggle is disabled without reason text | `frontend/src/views/Settings.jsx` | UI copy, for the redesign |
| MCP has no nutrition, hydration, measurements or notes tools | `mcp/src/server.js` `TOOL_NEEDS` (23 tools) | New scopes and tools are out of scope |
| `/api/addons/food` does not check `modules.nutrition` | `api/addons/food.js` | Behaviour change, not taken in the freeze |
| `check-source-strings.mjs --strict` pre-existing failures | `frontend/src/views/cloud/Account.jsx`, `frontend/src/views/cloud/Billing.jsx` | Pre-existing, cloud edition only, unchanged since `main`; CI runs the step report-only |
| The `/nutrition` screen shows the canonical diary only | `frontend/src/views/Nutrition.jsx`; `nutrition.diary` is `PARTIAL` | Known gap (residual note (a), section 6). The food diary card on `/addons` and the Coach count both diaries, so a day with old legacy rows shows different totals on the two screens |
| A malformed legacy food row (no `per100`) is counted by the app but skipped by the Coach | `api/coach/core/context.js`; pinned by `api/test/coach-nutrition-context.test.js` | Residual note (b), section 6. No realistic state is affected |
| Firefox e2e failures (opt-in project) | Run at `045389011`: 4 fail, 3 Firefox-only offline-reload errors (`NS_ERROR_OFFLINE`) and one boot timing budget missed by 103 ms | Firefox is opt-in. The same specs pass on chromium, webkit and pixel |
| `account.invites` has no endpoint test | Manifest: `IMPLEMENTED_UNVERIFIED` | No test calls the three admin invite endpoints (list, new, revoke); the one listed test only checks that the route table and the OpenAPI spec agree |
| `account.recovery` is verified only on Linux CI | Manifest: `IMPLEMENTED_UNVERIFIED` | 2 cases of `api/test/server-recovery.test.js` cannot pass on Windows (`recover.js` against the running server, and the private admin socket, which the server does not start on win32) |

**Superseded 2026-12-15.** The rows above stay as they were written on 2026-12-13. Since then:

- *Nutrition favourites and recipes* and *Hydration units other than mL* are built (see section 3).
  `nutrition.hydration` is `VERIFIED_LOCAL` with a gate, the owner phone and desktop check, which
  is still owed. `nutrition.diary` is `VERIFIED_LOCAL` too; the parity gap in its `/nutrition`
  row was already superseded by the 2026-12-14 audit remediation. *Volume-to-mass conversion* is
  still deferred.
- *`account.invites` has no endpoint test* no longer holds. `api/test/server-invites.test.js` calls
  the three admin endpoints and both sign-up routes, revoke now reads a code the way sign-up does
  (trimmed, any case), and the capability is `VERIFIED_LOCAL`.
- *`account.recovery` is verified only on Linux CI* is narrower. A server run directly on Windows
  opens no admin socket, by design, and `recover.js` now says so; the two platform cases assert the
  contract of the platform they run on. All 7 cases passed on Windows on 2026-12-15 (Node 24.23.0
  and 26.12.1), and the Linux api job of
  [GitHub Actions run 49653467260](https://github.com/sorensadrgit-art/openGym/actions/runs/49653467260)
  (commit `87621398f`, 2026-12-15, Node 26.13.1, 0 skipped) passed too, including the case where
  `recover.js` asks the running server for the owner's code. The capability is `VERIFIED_LOCAL`.

## 8a. Hosted inventory (read-only, 2026-12-13)

**Method:** list, get and status calls only. No writes. No environment variables or secrets were
read. Resource ids are left out of this record. The inventory read state only and exercised no
hosted flow, so it closes no release gate in section 9.

| Provider | What was found |
|---|---|
| Render | `ironvane-api` and `ironvane-mcp` are not suspended. Auto-deploy is off, which matches `render.yaml` (`autoDeployTrigger: off` on `main` and on this branch). The last deploys were on 2026-12-06. |
| Railway | A project holds `ironvane-api`, `ironvane-mcp` and `ironvane-web`, all online (deploys on 2026-11-28 and 2026-11-29). Their public hostnames differ from the staging origins in `cloudflare/ironvane-preview/wrangler.toml`. The staging Railway project named there was not readable (no viewer role). |
| Supabase | The project is `ACTIVE_HEALTHY`. 4 migrations are applied. 2 migrations in the repo, dated 2026-12-13 (`billing_operation_guard` and `billing_review`), are not applied live. One INFO advisor: row-level security is enabled with no policy on `public.webhook_events`, which the migration intends. |
| Cloudflare | Worker `ironvane-preview` has the custom domain `ironvane.sorensadr.com` and was deployed on 2026-12-11 with wrangler; it matches the repo. Worker `ironvane-staging` was deployed 3 times on 2026-12-13 with source "api", not wrangler; its live variables were not read. |

## 9. Owner gates still open

Nothing here can be closed by an agent.

| Gate | Where it is recorded | What is needed |
|---|---|---|
| Release gates: isolated hosted auth, sync, storage, MCP and Coach; production health, OIDC and MCP routing recheck; credential revocation; physical-device and owner evidence | [RELEASE_BLOCKERS.md](../acceptance/RELEASE_BLOCKERS.md#takeover-release-gate-2026-12-12) | Owner authorization and hosted, device and people checks |
| B08, B09, B10, B12, B13 | [OWNER-DECISION-PACKET.md](OWNER-DECISION-PACKET.md); [FINALIZATION-LEDGER.md](FINALIZATION-LEDGER.md) | Code is on `main`; owner acceptance and the narrower B09 print scope are open |
| B14a, B14c, B14d, B14e, B14f, B15 | [OWNER-DECISION-PACKET.md](OWNER-DECISION-PACKET.md#b14--dead-code-and-legacy-data-clean-up); PR #263 | B14d/e/f need decisions. The 2026-12-12 ledger row records B14a on `main` and B14c and B15 closed; the owner should confirm those closures. |
| ADR 0011 price | [adr/0011-payments-iap.md](adr/0011-payments-iap.md) | The starting price is "to be confirmed by the owner"; billing stays `DISABLED_BY_POLICY` |
| D5, D12, D17, D19 | [CAPABILITIES.md](../CAPABILITIES.md) section 4 | Real Flex and Garmin files (D5); masters age factors (D12); real health export files (D17); reviewer for "common mistakes" text (D19) |
| Real AI provider live test | Manifest: `coach.ask`, `coach.plan`, `coach.providers` are `BLOCKED_EXTERNAL` | A provider account and key wired by the server owner |
| Hosted inventory | Section 8a of this record | The read-only inventory is done. Still open: read access to the Railway staging project, a check of the staging Worker origins, and the 2 Supabase migrations of 2026-12-13, which are not applied live |

## 10. Verdicts

The verdicts are final. The one open question (a WebKit e2e failure) was settled in section 7.3:
a pre-existing test race, fixed in the test.

| Verdict | Answer | Reasoning |
|---|---|---|
| FRONTEND_CONTRACT_READY | YES (the one WebKit e2e failure was a pre-existing test race, fixed in the test and passing 48 of 48 repeats; section 7.3) | Every advertised, enabled option has an owner, a route, API or MCP entry, persistence and tests. 60 of 77 capabilities are `VERIFIED_LOCAL`; the rest are truthfully `PARTIAL`, `BLOCKED_EXTERNAL`, `DISABLED_BY_POLICY`, `NOT_APPLICABLE` or `IMPLEMENTED_UNVERIFIED`, each with its reason. The contract is documented in the handoff and guarded by `build-capabilities --check` in CI. |
| HOSTED_FUNCTIONAL_READY | NO | Hosted staging was not exercised end to end. The Railway staging project was unreadable, the staging Worker origins are unverified, 2 Supabase migrations are not applied live, and the real AI provider and payments were not tested. |
| PRODUCTION_RELEASE_READY | NO | Owner gates are open, this mission has no deploy authority, no live provider or payment test was run, and nothing is merged to `main`. |
