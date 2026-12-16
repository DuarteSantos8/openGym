# IronVane completion: plan and continuation checkpoint

Started 2026-12-15 on `feat/ironvane-completion-20261215`, cut from the head of
[PR #286](https://github.com/sorensadrgit-art/openGym/pull/286), `a45a1fdc3`. It went on in
`fix/gear-once-recovery-drift` ([PR #291](https://github.com/sorensadrgit-art/openGym/pull/291)). The current branch is
`fix/gear-distance-recovery-guard`. Update this checkpoint
whenever a slice lands. The
[capability manifest](../acceptance/ironvane-capabilities.source.json) stays the record of status.

## State, 2026-12-16 (UTC)

- PR #286 merged to `main` at 21:45:55Z on 2026-12-15 (merge `821425d6e`) with slices 1 to 4. It merged
  by itself: auto-merge was already on, and a push turned `tests-ok` green. It was not a separately
  approved merge.
- [PR #290](https://github.com/sorensadrgit-art/openGym/pull/290) carried the rest of this branch. It
  merged at 00:03:25Z on 2026-12-16 as a merge commit, `9c8c98c9a` (head `a283c4361`, 17 commits). It
  was not squashed, and auto-merge was off.
- PR #291 merged at 00:47:03Z on 2026-12-16 as a merge commit, `bae13fe3b` (head `000dc99aa`, three
  commits, auto-merge off): the gear rule (`b6a3eac30`), the recovery kit restore and a new read-only
  drift check, file 1b (`2e947725f`), and the rebuilt manifest (`000dc99aa`). It changed nothing under
  `supabase/`, and `main` at `bae13fe3b` has the same tree as `000dc99aa`.
- Gear totals (`7689a128c`) now keep independent distances and times even when an overlapping
  record is missing one measurement. Billing recovery (`a58e6dd8b`) refuses pre-migration
  checks after the migration. Keep the original backup on any drift or error.
- The status lines, evidence, promotion order, rollback and owner actions for the whole release are in
  [the readiness record](../acceptance/RELEASE-READINESS-2026-12-15.md). Nothing is deployed.

## Slices and acceptance criteria

| # | Slice | Done when | State |
|---|---|---|---|
| 1 | Nutrition favourites and recipes | Saved, found, reused and removed without accidental duplicates; a recipe logs a chosen number of servings; a logged meal never changes when its source does; unknown nutrients stay unknown; reload, backup, sync, account change and reset are covered by tests | In `main` (PR #286, `87621398f`). PR #290 added the layout, focus and wording fixes and the browser tests from browser acceptance (`2e4153192`) |
| 2 | Hydration display unit | mL or US fl oz is a synced display choice; stored mL never changes when the unit does; no rounding drift on an edit that changes nothing | In `main` (PR #286, `87621398f`). The owner's phone and desktop check is still owed |
| 3 | Gear life in hours | Distance and hours are separate, explicit bases in the app, CSV and MCP; old distance-only gear reads as before | Hours landed earlier (`436402b52`, 2026-12-11). PR #286 counts a session once when a watch run lies over its workout (`d82aca70f`). PR #290 keeps a session that only brushes a workout on the same gear, and the MCP `list_gear` tool follows the same rule (`1fcb19580`). PR #291 set the test for counting once to at least half of the shorter of the two records, so the same run from two sources counts once whichever record is longer (`b6a3eac30`, in `main`). Period goals keep their own rule, any overlap |
| 4 | Admin invites and recovery | The list, create and revoke endpoints have behavioural tests; the recovery contract per platform is stated and tested | In `main` (PR #286, `545bff2ff`) |
| 5 | Manifest | `/settings` and `/settings/:page` are mapped; every status matches its evidence | In `main` (PR #290, `d411df226`), rebuilt for the gear rule in PR #291 (`000dc99aa`, also in `main`): 78 capabilities, 66 verified locally, 6 partial, 4 blocked outside, 1 off by policy, 1 not applicable |
| 6 | Gates | Check the exact commit before any release | Both workflows passed on `bae13fe3b`. The follow-up needs its own checks. Hosted and human acceptance remain blocked. |

## What PR #290 held

17 commits on top of `main` at `5370994b2`, now in `main` (`git log 5370994b2..a283c4361` lists them).
By group:

- Import and sharing: the import sheet says before Import when a Hevy routine will be replaced, a
  routine the account lists twice counts once, an Apple Health export with runs and no weigh-in is
  read, and a share that fails falls back to the download (`086022fc3`, `e24b65337`). The Hevy preview
  tells new routines from replacements (`591bdafe4`). The share picture is made without waiting for the
  browser to be idle (`0c8892fbd`).
- Gear: a session that only brushes a workout stays on the same gear (`1fcb19580`).
- Settings: an address like `/settings/constructor` goes to Settings (`13cc4f19a`).
- Nutrition: layout, focus and wording from browser acceptance, with browser tests for favourites,
  recipes and water (`2e4153192`).
- Billing review recovery kit, docs only and outside `supabase/`: the kit (`d32a34c47`, `a8a236edc`),
  and a check of which transaction wrote each grant (`a283c4361`).
- Tests: the sync fuzz model no longer counts an unchanged save as an edit (`4f84d30ba`), for slow CI
  runners two whole-catalogue tests get 60 s and unit tests 20 s (`01cf2bb14`, `ea03a02e2`), the workout
  tests unmount both replaced screens (`87b56043c`), and tests write console output directly, so a late
  message cannot fail a green run (`84e53027d`).
- Manifest and capabilities docs (`d411df226`, with the manifest source layout restored in
  `ea03a02e2`), and a merge of `main` (`e6b729a79`).

## Design decisions

- Favourites and recipes share one optional collection, `nutritionFoods`, with a `kind`. It uses
  the same per-field merge and deletion stamps as `nutritionEntries`.
- A recipe holds snapshots of its ingredients and never refers to another recipe, so a recipe
  cannot contain itself.
- A nutrient that any ingredient does not know is unknown for the whole recipe. The sheet can
  show the known part, named as incomplete, but a logged serving does not carry it as a total.
- No density is ever assumed between grams and millilitres.
- The Coach payload does not include the new collection.

## Resume verification

From a clean checkout of `fix/gear-distance-recovery-guard`, use Node 26 and the repository's
locked dependencies. Check the job SHA against the PR head and inspect all review threads.

```bash
git rev-parse HEAD
gh pr view fix/gear-distance-recovery-guard --repo sorensadrgit-art/openGym --json url,headRefOid,autoMergeRequest,mergeable
gh pr checks fix/gear-distance-recovery-guard --repo sorensadrgit-art/openGym --watch
node scripts/build-capabilities.mjs --check
(cd frontend && npx vitest run --maxWorkers=4 gear cardio-goals activities)
(cd mcp && npx vitest run gear)
```

For a recovery rehearsal use only an empty, disposable local PostgreSQL database. See the
[kit](../deployment/billing-review-recovery/README.md#rehearse-locally).

## Still open

- Verify the current head on GitHub. Only the owner merges or promotes.
- Hosted acceptance is blocked until the connected Railway and Supabase accounts can read the staging
  projects.
- Human acceptance is owed: the owner's phone and desktop check of water units, a large picture shared
  on a Safari 15.5 device, and the real files, phones and guide review listed in
  [CAPABILITIES.md](../CAPABILITIES.md) sections 4c and 4e.

## Not in this branch

- Age policy (PR #285) and the removal of the Coach (PR #287) are separate open pull requests, and
  both conflict with current `main`. PR #287 conflicts with keeping the Coach, which this work was
  asked to do. The owner decides.
- Paid tiers stay off, and native shells, watch apps and Web Bluetooth stay out (ADR 0011, ADR 0016).
