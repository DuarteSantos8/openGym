# IronVane release readiness, December 15, 2026

```text
IMPLEMENTATION: PARTIAL
LOCAL_VERIFICATION: BLOCKED (two local API tests require Unix sockets)
REQUIRED_CI: see the checks for the exact PR revision below
HOSTED_ACCEPTANCE: BLOCKED
HUMAN_ACCEPTANCE: BLOCKED
READY_FOR_OWNER_PROMOTION: NO (hosted and human acceptance are BLOCKED)
DEPLOYED_TO_PRODUCTION_THIS_RUN: NO
```

Updated 2026-12-16 (all times UTC). [PR #291](https://github.com/sorensadrgit-art/openGym/pull/291)
merged to `main` at 00:47:03Z as a merge commit, `bae13fe3b` (head `000dc99aa`, three commits), after
[PR #290](https://github.com/sorensadrgit-art/openGym/pull/290) (`9c8c98c9a`, 00:03:25Z). The follow-up branch is
`fix/gear-distance-recovery-guard`. Its [application change](https://github.com/sorensadrgit-art/openGym/commit/7689a128c7d50816aceff5b4131110483f3d9b42)
keeps an activity without distance from erasing part of a run. The
[recovery change](https://github.com/sorensadrgit-art/openGym/commit/a58e6dd8bfef40740e689bd8aabbc83966ef5025)
prevents the two pre-migration scripts from treating a completed migration as drift.
The remaining commit updates the release records and generated capability manifest.
The [branch workflow history](https://github.com/sorensadrgit-art/openGym/actions/workflows/test.yml?query=branch%3Afix%2Fgear-distance-recovery-guard)
and the PR checks identify the current revision. Verify the SHA before relying on a run.

The capability manifest ([ironvane-capabilities.json](ironvane-capabilities.json)) lists 78
capabilities: 66 VERIFIED_LOCAL, 6 PARTIAL, 4 BLOCKED_EXTERNAL, 1 DISABLED_BY_POLICY and
1 NOT_APPLICABLE. The PARTIAL ones are:

- automated accessibility checks (VoiceOver, TalkBack, 200 percent text and keyboard through the 3D
  map are manual);
- FIT strength sets, Flex CSV and FIT export (real Garmin and Flex files are owed);
- health and activity file imports (real Health Connect and Gadgetbridge files are owed);
- form guides and anatomy (all 56 guides are drafts until a named reviewer reads them);
- Learn sessions, ladders and glossary (the content waits for a named review);
- camera rep counting (not checked on real phones).

The BLOCKED_EXTERNAL ones are:

- the Cloud edition account (it needs a hosted Supabase project and a Cloud edition build);
- Coach chat questions and actions, Coach plans, reviews, debriefs and adapts, and Coach providers
  and admin wiring (they need a provider account and key wired by the server owner, or a model
  server on the home network).

| Line | Meaning | Now |
|---|---|---|
| IMPLEMENTATION | Release scope | The two reviewed defects have fixes. The real exports and manual, external and content checks listed above remain open. |
| LOCAL_VERIFICATION | Candidate suites and builds | Frontend, MCP, build and recovery tests passed. The API suite needs a host that allows Unix sockets. See the execution record below. |
| REQUIRED_CI | Required GitHub result | The base passed both workflows. Require a successful `tests-ok` on the PR head and Windows acceptance when applicable. Check the exact revision in GitHub. |
| HOSTED_ACCEPTANCE | The candidate was exercised on the isolated staging projects | BLOCKED: no access to them (owner actions 1 and 2) |
| HUMAN_ACCEPTANCE | Real files, real phones, guide review and the owner's own phone and desktop check | BLOCKED: still owed (owner actions 8 to 12) |
| READY_FOR_OWNER_PROMOTION | The owner can be asked to approve one named commit | NO: hosted and human acceptance are BLOCKED, and the owner decisions are open |
| DEPLOYED_TO_PRODUCTION_THIS_RUN | This run changed production | NO |

No deployment, production data change, billing activation or credential change is part of this
record. A healthy older staging build is not release readiness.

## Where things stand

- PR #291 (`fix/gear-once-recovery-drift`) merged to `main` at 00:47:03Z as a merge commit,
  `bae13fe3b` (head `000dc99aa`, three commits). It merged from the owner's GitHub account with
  auto-merge off, and `main` at `bae13fe3b` has the same tree as `000dc99aa`. `b6a3eac30` fixes the
  gear double count. `2e947725f` makes the kit restore skip accounts whose subscription changed, lists
  grants deleted before the second export and adds a read-only drift check, file 1b. `000dc99aa`
  rebuilds the capability manifest. It changes nothing under `supabase/`.
- PR #290 merged to `main` at 00:03:25Z as a merge commit, `9c8c98c9a` (head `a283c4361`, 17 commits).
  It was not squashed. It merged from the owner's GitHub account with auto-merge off. Three commits came
  in just before: `87b56043c` (the workout tests unmount both replaced screens), `591bdafe4` (the Hevy
  preview tells new routines from replacements) and `a283c4361` (the recovery kit checks which
  transaction wrote each grant).
- Before that, PR #286 merged by itself on 2026-12-15 at 21:45:55Z (merge `821425d6e`). Auto-merge had
  been enabled earlier, and a push of `87621398f` turned `tests-ok` green. It was not a separately
  approved merge. PR #289 merged at 21:47:10Z (`5370994b2`).
- A read-only check after the PR #291 merge found nothing deployed (see [Hosted state](#hosted-state)).
- An independent review of `e6b729a79..84e53027d` found no blocker and two should-fix items. Both are
  fixed and on `main`: the gear double count in PR #291 (`b6a3eac30`), and a gap in the recovery kit in
  `a283c4361` (PR #290) and `2e947725f` (PR #291). One minor item is open: sharing a large picture on
  an old iPhone may encode it twice. It needs a measurement on a Safari 15.5 device (owner action 11;
  the check is in [devices.md](../next/devices.md#large-picture-share-on-safari-155)). An earlier
  review of the PR #286 range also said to keep it: no revert and no hotfix. Neither reviewer is named
  in this record.
- GitHub Actions works again (see [GitHub Actions](#github-actions)).
- Two other open PRs conflict with `main`: #285 (age policy) and #287 (Remove the AI Coach). #287
  contradicts the instruction to keep the Coach. Both are owner decisions (actions 5 and 6).

## Rules from today

The full text is in [HOSTED-RELEASE-OPERATIONS.md](../next/HOSTED-RELEASE-OPERATIONS.md#merge-and-push-rules).

- **Look at what a PR does to `supabase/` before merging it.** The Supabase GitHub integration is
  connected to production and skips a PR that has no change there. The next merge that changes
  `supabase/` can start a production sync that applies both pending billing migrations. The recovery
  kit stays outside `supabase/` for this reason. The Supabase check on the PR #290 and PR #291
  merges was skipped.
- **Check auto-merge before any push.** PR #286 merged without a separate approval because auto-merge
  was already on. Turn it off before pushing to a branch with an open PR.
- **Deploy the API first, or together with the web app.** With an older API, a deleted favourite or
  recipe comes back.

## Evidence

Each row is one run. Browser emulation is not physical-device or assistive-technology acceptance.

| Command | Where | Runtime | Commit | Result | Link |
|---|---|---|---|---|---|
| `Tests` workflow | GitHub Actions, Linux | Node 26.13.1 (api job) | `87621398f` | Passed: api with 0 skipped, all four e2e shards, `tests-ok` | [run 49653467260](https://github.com/sorensadrgit-art/openGym/actions/runs/49653467260) |
| `Windows web acceptance` workflow | GitHub Actions, Windows | Node 26 (set in the workflow) | `87621398f` | Passed | [run 49653467077](https://github.com/sorensadrgit-art/openGym/actions/runs/49653467077) |
| `Tests` workflow on `main` | GitHub Actions, Linux | Node 26 (set in the workflow) | `5370994b2` | Passed | [run 49655510417](https://github.com/sorensadrgit-art/openGym/actions/runs/49655510417) |
| `Tests` workflow on the PR #290 head | GitHub Actions, Linux | Node 26 (set in the workflow) | `a283c4361` | Passed | [run 49677974484](https://github.com/sorensadrgit-art/openGym/actions/runs/49677974484) |
| `Windows web acceptance` on the PR #290 head | GitHub Actions, Windows | Node 26 (set in the workflow) | `a283c4361` | Passed | [run 49677974487](https://github.com/sorensadrgit-art/openGym/actions/runs/49677974487) |
| `Tests` workflow on `main` after the PR #290 merge | GitHub Actions, Linux | Node 26 (set in the workflow) | `9c8c98c9a` | Passed | [run 49679736358](https://github.com/sorensadrgit-art/openGym/actions/runs/49679736358) |
| `Windows web acceptance` on `main` after the PR #290 merge | GitHub Actions, Windows | Node 26 (set in the workflow) | `9c8c98c9a` | Passed | [run 49679736184](https://github.com/sorensadrgit-art/openGym/actions/runs/49679736184) |
| `Tests` workflow on the PR #291 head | GitHub Actions, Linux | Node 26 (set in the workflow) | `000dc99aa` | Passed, `tests-ok` green | [run 49683716421](https://github.com/sorensadrgit-art/openGym/actions/runs/49683716421) |
| `Windows web acceptance` on `main` after the PR #291 merge | GitHub Actions, Windows | Node 26 (set in the workflow) | `bae13fe3b` | Passed | [run 49686659017](https://github.com/sorensadrgit-art/openGym/actions/runs/49686659017) |
| `Tests` workflow on `main` after the PR #291 merge | GitHub Actions, Linux | Node 26 (set in the workflow) | `bae13fe3b` | Passed, including `tests-ok` | [run 49686659029](https://github.com/sorensadrgit-art/openGym/actions/runs/49686659029) |
| `Weekly audit` workflow | GitHub Actions, Linux | Node 26 (set in the workflow) | `87621398f` | FAILED, see note 1 | [run 49653467006](https://github.com/sorensadrgit-art/openGym/actions/runs/49653467006) |
| `Weekly audit` workflow | GitHub Actions, Linux | Node 26 (set in the workflow) | `2e4153192` | Passed, all five jobs, including sync fuzz and `robustness (six weeks ahead)` | [run 49668888329](https://github.com/sorensadrgit-art/openGym/actions/runs/49668888329) |
| Three failed `Tests` runs on the way | GitHub Actions, Linux | Node 26 (set in the workflow) | not recorded here | Failed, all explained in note 2 | [49663902189](https://github.com/sorensadrgit-art/openGym/actions/runs/49663902189), [49668899956](https://github.com/sorensadrgit-art/openGym/actions/runs/49668899956), [49673745588](https://github.com/sorensadrgit-art/openGym/actions/runs/49673745588) |
| `cd frontend && npm test -- --maxWorkers=8` | Local, Windows 11 | Node 26.12.1 | `0c8892fbd` | 12082 of 12082 passed (1037 files) | none |
| `cd api && npm test` | Local, Windows 11 | Node 26.12.1 | `0c8892fbd` | 1669 passed, 13 failed. All 13 also fail on the base before this work and pass on Linux CI, see note 3 | none |
| `cd mcp && npm test`, `cd mcp && npm run check:node-loadable`, `node api/scripts/check-core-loadable.mjs` | Local, Windows 11 | Node 26.12.1 | `0c8892fbd` | mcp 220 of 220 passed and loads in plain Node. The Coach core check reports 44 ok | none |
| `cd frontend && npm run build`, `node scripts/check-season-clock.mjs dist`, `node scripts/check-bundle-budget.mjs dist`, `npx vitest run scripts/check-bundle-syntax.test.mjs` | Local, Windows 11 | Node 26.12.1 | `0c8892fbd` | Build ok. First-load script 826.5 kB (limit 950). Season clock ok. Bundle syntax 8 of 8 | none |
| `cd frontend && node scripts/check-locales.mjs && node scripts/check-source-strings.mjs --strict` | Local, Windows 11 | Node 26.12.1 | `0c8892fbd` | 25 locales in sync. 5012 source strings ok | none |
| `node scripts/build-capabilities.mjs --check`, `node scripts/catalogue/build.mjs --check`, `node scripts/build-coach-assets.mjs --check`, `node scripts/build-api-docs.mjs --check` | Local, Windows 11 | Node 26.12.1 | `0c8892fbd` | All four ok: capabilities, catalogue (5632 exercises), Coach assets, API docs (178 endpoints) | none |
| Node tests in `supabase/tests` | Local, Windows 11 | Node 26.12.1 | `0c8892fbd` | 59 of 59 passed | none |
| `node scripts/ci/deps-audit.mjs frontend api mcp`, and `npm audit` by hand | Local, Windows 11 | Node 26.12.1 | `0c8892fbd` | The script cannot start npm on Windows. A direct `npm audit` shows no shipped high or critical finding. The dependencies job of the weekly audit passed on Linux | [run 49668888329](https://github.com/sorensadrgit-art/openGym/actions/runs/49668888329) |
| `npm run web-acceptance` (repo root) | Local, Windows 11 | Node 26.12.1 | `0c8892fbd` | Exits 1 at its api step, for the 13 api failures in note 3. Its catalogue, media, hash, catalogue test and fatigue steps passed when run one by one | none |
| Playwright project `chromium` | Local, Windows 11 | not recorded | `84e53027d` | 184 of 184 passed | none |
| Playwright project `pixel-chromium` | Local, Windows 11 | not recorded | `84e53027d` | 183 passed, 1 skipped | none |
| Playwright project `iphone-webkit` | Local, Windows 11 | not recorded | `84e53027d` | 181 passed, 1 failed (the Arabic layout test on the library screen), 2 skipped. The rerun is in the row for the two iPhone reruns below | none |
| Playwright project `firefox` | Local, Windows 11 | not recorded | `84e53027d` | 183 passed, 1 skipped | none |
| Playwright Cloud projects `cloud-chromium`, `cloud-firefox` and `cloud-iphone-webkit` | Local, Windows 11 | not recorded | `84e53027d` | Chromium 16 of 16 passed, Firefox 16 of 16 passed. iPhone WebKit 15 passed and 1 timed out at 60 s (`frontend/e2e/cloud/account.e2e.mjs:540`). A first Cloud run had failures caused by the local test setup (the linked sign-in server was not started), so it does not count | none |
| Isolated reruns of the Arabic layout case and `account.e2e.mjs:540` | Windows | Node 26.12.1 | `84e53027d` | Each passed five times. Their initial failures were intermittent. Root cause remains unconfirmed. | Local logs |
| Migration rehearsal, first run | Disposable local PostgreSQL, no network | PostgreSQL 17.12 | `a67591337` | All six migrations apply on a fresh database and the RLS suite passes. The upgrade from the four production migrations passed 59 more SQL assertions, 17 of them entitlement scenarios | [receipt](evidence/2026-12-15/README.md) |
| Migration rehearsal and recovery kit | Disposable local PostgreSQL, no hosted project | PostgreSQL 17.12 | not recorded | Fresh and upgraded paths: 43 of 43 RLS assertions. `billing_review` changed only Stripe Pro grants of people with a `past_due` row and no verified paid period. The restore returned all 50 changed rows exactly. Not checked: the hosted PostgreSQL version, real production counts | [kit README](../deployment/billing-review-recovery/README.md) |
| Kit regression test `test/restore.sql` and the gap cases (PR #291 changed the restore and added file 1b) | Disposable local PostgreSQL 17.12, synthetic data only | not recorded | the same kit files as in `bae13fe3b` | The `restore.sql` test and all gap cases passed | [kit README](../deployment/billing-review-recovery/README.md#rehearse-locally) |
| `frontend/e2e/nutrition-foods.e2e.mjs` | Local Windows build; Chromium, iPhone WebKit and Firefox (emulation) | not recorded | not recorded | 29 of 29 passed on Chromium, iPhone WebKit and Firefox | [spec](../../frontend/e2e/nutrition-foods.e2e.mjs) |
| Read-only check of Supabase, Cloudflare and Render, after the PR #291 merge | Hosted providers | none | none | Nothing deployed, see [Hosted state](#hosted-state) | none |
| Independent review | Code review | none | `e6b729a79..84e53027d` | No blocker. Two should-fix items, fixed in `a283c4361` and PR #291, both now on `main`. Reviewer not named in this record | none |
| Independent review of the PR #286 range | Code review | none | the merged range | Keep. No revert, no hotfix. Reviewer not named in this record | none |
| Local checks after PR #291 | Windows | Node 26.12.1 | `bae13fe3b` | 12,114 frontend, 230 MCP and 59 billing tests passed. Build, compatibility, size, translations and manifest passed. API had 1,669 passes and 13 known Windows failures. | [Linux CI](https://github.com/sorensadrgit-art/openGym/actions/runs/49686659029) |

Notes:

1. The weekly audit on `87621398f` failed in two places. First, one sync fuzz seed, 26284. That was a
   fault in the test model, fixed in `4f84d30ba`; 72 seed ranges pass locally. Second, the
   `robustness (six weeks ahead)` job was cancelled at its 40 minute limit. The run on `2e4153192`
   passed all five jobs, that one included. Why the job stopped the first time is not known.
2. Three `Tests` runs failed on the way, and each is explained. Run 49663902189: two unit tests ran
   over their 5 s limit (`ea03a02e2` gives unit tests 20 s), and the week recap share button failed.
   Run 49668899956: the share button, because Chrome delays `canvas.toBlob`; `0c8892fbd` makes the
   picture without waiting for the browser to be idle. Run 49673745588: all 12082 tests passed and a
   late console message failed the run; `84e53027d` makes the tests write console output directly.
3. The 13 api failures on Windows come from file modes, signals and path separators. They also fail on
   the base before this work, and they pass on Linux CI. `npm run web-acceptance` stops at them.
4. PR #291 changed none of the paths that start the Windows run on a pull request (its own workflow,
   `frontend/e2e/cloud/`, the Playwright and Vite config, `frontend/scripts/` and the package files),
   so no Windows run started on its head. The push to `main` starts it, and the run on `bae13fe3b`
   passed.
5. `supabase/` has not changed at all between `a67591337`, the source of the first rehearsal, and
   `main` (`bae13fe3b`).
6. Earlier runs belong to their recorded commits. The follow-up changes have their own evidence below.

## Follow-up verification

The application tree tested on 2026-12-16 UTC has frontend tree `c19c9c0e81fe7b6385fa036676b9c0dcbd4bf7d5`
and MCP tree `3884383c752cfc5bd15c00701ecc12aedd13d30f`. The recovery kit and release notes
are under `docs/`. The API, migrations, hosted functions, workflows and budgets did not change.

| Check | Result |
|---|---|
| Regression on `bae13fe3b` | Four frontend failures and one MCP failure. Two consecutive 5 km runs counted as 5 km when a third record had time only. A long timer could also hide 30 minutes. |
| Targeted gear checks | 170 frontend and 28 MCP cases passed. The half-overlap rule, separate activity-only records and original workout counts are preserved. |
| Linux, Node 26.13.1 | 12,118 frontend tests in 1,037 files and 231 MCP tests in 15 files passed. The production build, Safari 15.5 guard, season check, fatigue probe, plain Node imports and generated assets passed. |
| Size and translations | 72 first-load files, 826.9 kB of JavaScript and 59.5 kB of CSS compressed. All 25 packs and 5,012 source strings passed. |
| Local API | The web acceptance script stopped in its first suite. At high load, one timing case and two Unix socket tests failed. All 26 targeted reminder and audit tests passed in isolation. Rerunning the full API suite alone passed 1,680 of 1,682. The workspace denies local socket creation. Check both recovery tests on Linux CI. |
| Dependency audit | No shipped findings. One moderate development-only `semver` finding each in frontend and MCP. The tests for incomplete registry results passed. |
| PostgreSQL 17.12 | The late precheck used to exit successfully and flag all ten planned grants. Files 1 and 1b now reject a migrated database. Fresh and four-to-six migration paths, access checks, 59 upgrade assertions, CSV recovery and rollback passed. The 59 Node billing tests also passed. |
| Recovery rehearsal | With 17 synthetic accounts, restore returned three eligible grants, protected seven changed or missing grants and changed zero rows on repeat. A clean four-file CSV reload restored all ten. No production rows were read or changed. |

The staging Worker was still serving version `d6bc69fb-5476-49d5-8e9b-151b804cc33e` at 100%.
Railway denied the staging service listing for lack of the viewer role. Supabase denied the
staging project lookup. No hosted fixture, migration, deployment or account change was attempted.
The active services, private routing and source of the staging volume still need verification.

## Promotion order

**Superseded on 2026-12-23.** Use the [release order](../deployment/restore-tests/README.md#order-for-the-release):
it has all four pending updates, the versions live now and the way back for each part. The list below is
from before two of those updates existed and names older function versions. Keep it for the background.

These are production instructions. They require separate owner approval for a named revision.
Rehearse the sequence in isolated staging before production.

1. **Check the release gates.** Require passing CI on the selected SHA, completed hosted and
   human acceptance and a signed-off rollback plan. Keep auto-merge off. A merge alone does
   not authorize a deployment.
2. **Freeze `supabase/`.** Merge nothing that changes it until step 7 is decided. Such a merge can
   start a production sync that applies both pending billing migrations.
3. **Record the way back.** Write down the current Worker version of `ironvane-preview`, the deploy
   IDs of `ironvane-api` and `ironvane-mcp`, the Supabase migration list and function versions
   (`export-account` v3, `delete-account` v4), the commit being promoted and the name of the
   rollback owner. Check that the triggers are as recorded in the
   [trigger inventory](../next/HOSTED-RELEASE-OPERATIONS.md#production-trigger-inventory).
4. **Backup. STOP until a restore is proven.** Take a checksummed backup of the Supabase production
   database and of the Render `/data` disk. Restore each on a disposable isolated target and compare
   checksums, sign-in and a few saved workouts. A checksum alone is not enough. The recovery kit
   saves entitlement values only and does not replace this backup.
5. **Staging rehearsal. STOP while HOSTED_ACCEPTANCE is BLOCKED.** Run steps 6 to 10 on the isolated
   staging projects first. Verify the staging service revisions, private routing, empty or synthetic
   storage and identity configuration, then account lifecycle, two-account isolation, two-browser
   sync, scoped MCP and provider checks, and a backup restore with a restart, following
   [HOSTED-ACCEPTANCE-PLAN.md](../next/HOSTED-ACCEPTANCE-PLAN.md).
6. **Preview and save the data change. STOP until the owner has decided.** Pause billing writes. Run
   [kit](../deployment/billing-review-recovery/README.md) file 0 (writes nothing), then file 1 (saves
   the old values), then file 1b (read-only) immediately before the migrations. Its three "must be 0"
   columns must be 0. On error or drift, stop. Preserve the original snapshots, check migration
   history and reconcile changes before considering a new export. Keep writes paused through file 2.
   People with a legacy `past_due` row and no other coverage lose Pro at the moment `billing_review`
   runs. If file 0 counts any, reconcile them first
   ([ADR 0011](../next/adr/0011-payments-iap.md#migration-rollout-for-existing-billing-records)).
7. **Apply the migrations. STOP if kit file 2 shows a non-zero column.** Apply
   `20261213094500_billing_operation_guard`, then `20261213120000_billing_review`. They set no
   `lock_timeout`, so run them when nothing long is open on `subscriptions`. If one sync applies
   both, there is no pause between them, which is why step 6 comes first. Run kit file 2 right
   after, before any function is deployed. Its four "must be 0" columns must be 0. If one is not,
   stop, investigate and tell the owner. File 3 can undo what file 2 verified and skips what it did
   not.
8. **Deploy the revised Supabase functions,** before the matching web app.
9. **API, then MCP, on Render. STOP if health fails.** Deploy the approved commit by hand to
   `ironvane-api` and keep its volume. Wait for writable health and check OAuth discovery. Then
   deploy `ironvane-mcp` and check its health and one authorized tool call. The API goes first or
   together with the web app, never after it.
10. **Web app on the Cloudflare Worker.** Build the Cloud edition at the approved commit, run the
    production dry run, then deploy to `ironvane-preview` with the explicit production environment
    ([Worker deploy steps](../../cloudflare/ironvane-preview/README.md#deploy-production)).
11. **Verify and record.** Check the public site, both health routes on the public host, OAuth
    sign-in, a synthetic workout sync, and that a saved food deleted on one device stays deleted
    after a sync. Compare each revision ID with the record from step 3.

## Rollback

Take a fresh backup first and name the rollback owner in the step 3 record.
[ROLLBACK.md](../deployment/ROLLBACK.md) covers the Render, Railway and Vercel changes up to
2026-12-06 and has no Cloudflare Worker steps, so use the table below for the Worker.

| What to undo | How | Notes |
|---|---|---|
| Web app | Redeploy the `ironvane-preview` Worker version recorded in step 3, at 100% of traffic | Check the served entry chunk and both health routes. Do not leave the new web app running against an older API. For an older web app against the new API, the data contracts say the older-client tests simulate request shapes and do not certify every old build ([data contracts](../product/DATA_CONTRACTS.md)) |
| API or MCP | Select the previously recorded deployment in Render | Rolling the API back past this release brings deleted saved foods back. It can also drop saved foods if an old web client then saves. Take a fresh `/data` backup first and decide with the owner |
| The `billing_review` data change | Kit file 3 | Puts back rows that are still exactly as the migration left them. Skips accounts whose subscription rows changed since file 1, and grants it cannot verify. Reports the others and leaves them alone. Rolls back if its own checks fail. Entitlement values only |
| The added tables and columns | Kit file 5, then file 6, in that order | File 6 loses every `paid_through` value |
| Edge functions | Redeploy the versions recorded in step 3 (`export-account` v3, `delete-account` v4) | The recorded versions are the only ones this record knows |
| Data itself | The backup from step 4 | Restore to a disposable target first, see [data recovery](../next/HOSTED-RELEASE-OPERATIONS.md#data-recovery) |

## Owner actions, in priority order

The rollout needs the following decisions and evidence.

1. **Railway access.** Give the connected Railway account at least the viewer role on the staging
   project `54b731ec-d1fc-45e4-bf53-27d17b5d8def`. Railway now answers `required role (viewer)`.
2. **Supabase access.** Give the connected Supabase account access to the staging project
   `bdcxmnjcohvufgzweuzt`. With 1 and 2 done, an agent can run the staging steps in
   [HOSTED-RELEASE-OPERATIONS.md](../next/HOSTED-RELEASE-OPERATIONS.md#stage-a-release).
3. **Auto-merge.** List the open PRs with
   `gh pr list --repo sorensadrgit-art/openGym --json number,title,autoMergeRequest`. Where
   `autoMergeRequest` is not empty, turn it off with
   `gh pr merge <number> --repo sorensadrgit-art/openGym --disable-auto`. Do this before anyone
   pushes to the follow-up branch.
4. **Infrastructure inventory.** [INFRASTRUCTURE-INVENTORY.md](../next/INFRASTRUCTURE-INVENTORY.md),
   line 18, holds an email address and a Cloudflare account id in a public repository. Decide what to
   do about it. This record does not repeat them and the file is unchanged.
5. **PR #287.** Decide it and say so on the PR. It removes the AI Coach, which contradicts the
   instruction to keep the Coach.
6. **PR #285.** Decide what happens to the age policy. It conflicts with current `main` and its
   changes are not on `main`.
7. **Review the follow-up.** Confirm the GitHub checks match its exact head, review the gear and
   recovery changes and ensure no files under `supabase/` changed. Only the owner may merge.
8. **Water units.** On your phone and on your desktop, signed in to the same account, switch the
   water unit between mL and US fl oz and log some water. Check that both devices agree and that the
   amount does not change when you switch back. Say what you saw on the PR. Store and sync changes
   need this check ([START-HERE.md](../next/START-HERE.md)).
9. **Real files, first pair.** Provide a real Flex `graphs.csv` and a real Garmin strength `.fit`
   file, then ask an agent to run the importers on them.
10. **Real files, second pair.** Provide a real Health Connect export and a real Gadgetbridge
    database, then ask an agent to run the readers on them.
11. **Real phones.** Run the checklist in [devices.md](../next/devices.md) on an iPhone (Safari) and
    on an Android phone (Chrome), and fill in its table. Include one old iPhone on Safari 15.5: share
    a large picture and measure whether it is encoded twice. The checklist lists that check with its
    steps ([Large picture share on Safari 15.5](../next/devices.md#large-picture-share-on-safari-155)).
12. **Exercise guides.** Read the 56 draft guides in `frontend/src/content/exercise-guides.js`, or
    name a reviewer who will. A guide may say reviewed only with a named reviewer and a date
    ([ADR 0012](../next/adr/0012-health-content.md)).
13. **Approval.** After completing the gates, name one final commit and approve each step of the
    promotion order in writing.

[CAPABILITIES.md](../CAPABILITIES.md) sections 4c and 4e hold the full list of work that needs real
files, devices or people. It also names manual accessibility checks and native-speaker review.

## Hosted state

All of this was read without changing anything.

### After the PR #291 merge, 2026-12-16

| Surface | Result |
|---|---|
| Supabase production | Still the four original migrations (through `20261123031720_advisors`). Neither billing migration is applied. The Supabase check on the merge was skipped |
| Cloudflare Worker `ironvane-preview` (production web app) | Still its deployment of 2026-12-11 |
| Render `ironvane-api` and `ironvane-mcp` | Still their deploys of 2026-12-06 |

The read after the PR #290 merge, earlier on 2026-12-16, found the same state and also `delete-account`
v4 and `export-account` v3 as the deployed Supabase functions. The same check after PR #286 and
PR #289 merged on 2026-12-15 found the same state. Nothing is deployed.

The Supabase GitHub integration is connected to production. Both billing migrations
(`20261213094500_billing_operation_guard`, then `20261213120000_billing_review`) reached `main` on
2026-12-13 with PR #278, and production still shows four migrations. The reason is not recorded, so do not
count on it as protection. `billing_review` changes data: it cuts the Stripe Pro grants of people
with a `past_due` row and no verified paid period, at migration time, when they have no other coverage.
It needs verified recovery evidence, not just a schema check. Billing stays subject to its own
acceptance and the owner's decision.

### Staging

HOSTED_ACCEPTANCE is BLOCKED. The connected Railway and Supabase accounts have no access to the
isolated staging projects. The staging site answers, but it serves an older build than the
candidate. Until both accounts have access, nobody can verify the active service revisions, storage
provenance, identity configuration or hosted fixtures. A failed read is not a pass.

### Earlier inventory, about 10:20 a.m. Eastern on 2026-12-15

Kept for its identifiers. It predates the merges above.

| Surface | Verified observation |
|---|---|
| Staging Worker | `ironvane-staging`, version `d6bc69fb-5476-49d5-8e9b-151b804cc33e`, 100% traffic |
| Staging deployment | `fab07962-f05e-4115-ad2d-2648e48c42a0`; annotation `staging-f43f62713-billing`; not the PR #286 candidate |
| Staging public routes | Home, API writable health, MCP health, public config and both discovery documents return 200; anonymous `/api/me` returns 401 |
| Staging identity configuration | Served entry references `bdcxmnjcohvufgzweuzt`; discovery uses its issuer and the staging web origin |
| Production Worker | `20f08d6f-f212-46ee-b638-2b7a74086931`, 100%; custom domain remains on `ironvane-preview` |
| Production API | Render commit `a71f7318f130ce6b19cd35d8aefd4660d2e87545`, deployment `dep-dcarmlt9el5s73agat50` |
| Production MCP | Render commit `9224fd0db20113cb115270cd41924f36e56a075f`, deployment `dep-dcat61p7lnhs73coo11g` |
| Render triggers | API and MCP auto-deploy off; Blueprint paused and auto-sync off |

At that time the Railway and Supabase connections exposed the original production workspace and
project instead of staging. These observations do not prove candidate deployment, storage
provenance, account isolation, a successful restore or end-to-end hosted acceptance.

## GitHub Actions

Resolved. Earlier on 2026-12-15 both `test.yml` and `windows-web-acceptance.yml` rejected dispatch
with HTTP 422 (`Actions has been disabled for this repository`). Actions works again: the runs in the
evidence table show it. The message of commit `3d0bec683` (PR #289) says GitHub paused Actions on this
fork for the scale of its usage. PR #289 now starts the Windows run on a pull request only when the PR
changes one of the paths in note 4. Pushes to `main` and manual runs are unchanged. Any older note
that says Actions is disabled is stale.

## History

Dated records kept for reference. They are superseded by the sections above.

### Validation at `eac7fc00e`, before PR #286 merged

The validated revision was `eac7fc00ece5dbd308ed332dd118c56590d1a2ae` (frontend tree
`a5c447f1a66d8caf19a936e45a1e766f4e80f45f`, API tree `0ca9c2d0088ff5ac9a9f5f5aebf7eac4749693ea`),
following `a675913379b378ba96be27bf1de46c8a70a268d7` on `fix/ironvane-audit-remediation-20261214`.
The December 14 results are in [the audit receipt](../next/IRONVANE-AUDIT-REMEDIATION.md). Local
results at that commit:

| Check | Result |
|---|---|
| Frontend suite (`cd frontend && npx vitest run --maxWorkers=8 --reporter=default`, Node 24.24.0) | 1,017 files, 11,727 tests passed, no skips. An independent source review passed, including a separate 30-test run of the nutrition and cross-tab ownership cases |
| MCP suite | 14 files, 210 tests passed, and the plain-Node import check |
| API suite (Node 26.12.1) | 1,659 passed, 0 failed, 3 skipped because that runner was root. The 3 passed on an unprivileged runner. Total membership 1,662, including 17 new audit regressions |
| Build and guards | Production build, Safari 15.5 guards and season-clock exclusion passed. Initial assets 825.8 kB JavaScript and 59.5 kB CSS gzip across 72 files, below the 950 and 62 kB limits |
| Locales | 25 locales with 6,256 keys. The strict source-string check covers 4,973 strings |
| Browser run | 60 selected cases passed: 57 accessibility, import and share cases plus three food diary lifecycle cases, on Chromium, iPhone WebKit and Firefox. That covers 13 automated axe cases, six deferred import and share journeys and one add, edit, delete, Undo and reload journey in each engine. Synthetic loopback data, no shared image sent or downloaded, and it is not every repository E2E specification |
| Other | API docs, catalogue generation, Coach assets, plain-Node imports, secret scanning and the version and changelog check passed. The dependency audit reported zero runtime and development advisories for frontend, API and MCP, and no dependency upgrade was needed. One local inventory check needed the unchanged `catalogue/media/NOTICE.md` text file from the sparse checkout; materializing it fixed that without changing the test or reading licensed exercise media |

Red-phase regressions reproduced the opaque-timestamp crash, the competing-deletion Undo offer, both
cold-share layout failures and twelve incomplete-audit false-green cases before their fixes. The two
cold-share cases assert that no workout-editor JavaScript or stylesheet is fetched. The dependency
gate's 17 new CLI regressions passed.

### Issues closed before the merge

- Legacy nutrition Undo keeps the deletion it actually made instead of adopting a competing deletion
  merged from another tab. A guarded store update checks same-owner saved state before restoring;
  later edits, later removals, module changes and ownership changes prevent a stale restore. It uses
  the existing local merge rules, not an atomic cross-tab lock.
- Unsupported nutrition records stay opaque during sorting. A non-string `createdAt` cannot throw, and
  the source records and unknown nutrient counts stay intact.
- Recap and year-card image sheets load their shared action styles on a cold visit without
  downloading the workout editor. The two actions stay aligned, equal width and touch sized at 320px.
  The workout editor stays deferred.
- The dependency audit rejects registry failures, malformed reports and interrupted commands, so an
  incomplete audit cannot read as clean. Runtime high and critical advisories still block. The
  existing lower-severity and development-only reporting policy is unchanged.
- Required frontend CI enforces the bundle budget and strict source-string coverage. The full local
  web gate matches it, with the established eight-worker frontend cap.
- Verification commands name their working directory. The deployment runbook records full-SHA build
  labeling and the pending production schema and function ordering. Device checks describe the
  universal PWA, not removed native apps.

### First local database rehearsal

All six repository migrations apply on PostgreSQL 17.12 in a fresh disposable database, and the
existing RLS suite passes. A second database began with the four migrations recorded in production;
its RLS suite also passed before the two pending migrations, and the upgrade passed 59 additional SQL
assertions, including 17 synthetic entitlement scenarios, new-table role permissions, uniqueness,
identity preservation and deletion cascades. No application source or hosted data was changed.

The container used `--network none`, no host ports, no user or bind volumes, and tmpfs database
storage. It was removed after the run and its absence was verified. The source was `a6759133`. The
[fixture order, SQL assertions and execution receipt](evidence/2026-12-15/README.md) are in the
repository. Receipt SHA-256:
`9ecb5b2fae526b2bb3d36392444363fa2e884b5d4493903a1ad33ed8c25d9773`. Log SHA-256:
`dec1282f6b1559fcdb8476fa63eb9afa6c70e4c1a3ece27601283c639d0cf8c7`. This shows local migration
behavior, not hosted restoration or production reconciliation.
