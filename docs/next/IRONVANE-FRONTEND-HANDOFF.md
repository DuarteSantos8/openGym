# IronVane frontend handoff: the functional contract beneath the UI

**For:** the frontend design team that will redesign the IronVane screens (React 19, Vite,
Zustand, installable PWA; a fork of openGym).
**Job:** change how every screen looks and flows without changing what the app stores, syncs or
sends. This file tells you what each screen is allowed to read and write, through which helper,
and what states it must show. It links to the authoritative sources instead of copying them.

Written 2026-12-13 against branch `finalization/ironvane-functional-freeze`. Where this file and
the code disagree, the code wins: tell the owner so this file is fixed.

Updated 2026-12-14 by the [audit remediation](IRONVANE-AUDIT-REMEDIATION.md). The nutrition
read contract, Coach schedule preview, deferred sheets and semantic motion tokens below
supersede the corresponding descriptions in the original freeze record.

Updated 2026-12-15 for the completion work: favourite foods and recipes (`S.nutritionFoods`),
water shown in mL or US fl oz (`S.waterUnit`), a gear session counted once when at least half of the
shorter of a watch activity and a workout lies inside the other, the admin invite tests, the
Windows contract of `recover.js`, and the Settings routes in the manifest. Sections 2, 3, 4.2,
4.3, 5, 6, 7 and 11 carry the changes. The built work reached `main` with PR #286 (merged
2026-12-15 at 21:45:55Z, merge commit `821425d6e`), PR #290 (merge commit `9c8c98c9a`) and PR #291
(merge commit `bae13fe3b`), the last two merged on 2026-12-16. `main` is at `bae13fe3b` and nothing is
deployed. The totals in section 3 are the manifest's, not a dated run's; the results of the runs on
`main` are in the [readiness record](../acceptance/RELEASE-READINESS-2026-12-15.md).
> **Update 2026-12-14.** The AI Coach was removed ([ADR 0018](adr/0018-remove-ai-coach.md)). Every
> Coach screen, route, state, gate and `coach` capability below describes the app as it was on
> 2026-12-13 and is retired: the server no longer has `/api/coach/*` or `/api/admin/coach/*`, and
> `GET /api/config` has no `coach` block. App help, which sat beside the Coach, stays as local
> matching. Assistants connect through the MCP server with scoped tokens. The capability list in
> [ironvane-capabilities.json](../acceptance/ironvane-capabilities.json) is current; the rest of
> this file is left as written.

---

For gear, group time and distance independently. A record with no distance cannot merge two runs for mileage. A timer longer than six hours cannot merge their recorded minutes.

## 1. Purpose and non-goals

**Purpose.** A redesign can replace any view, component, sheet or style. It must keep:

- the routes and their gates (section 2),
- every capability the manifest lists, at its current status (section 3),
- the state shape and the write path through `update()` (sections 4 and 5),
- the states each screen shows (section 6), the units (section 7) and the i18n and accessibility
  gates (section 9).

**Non-goals.**

| Not in this document | Why |
|---|---|
| Visual design guidance (layout, colour, type, motion) | The design team owns that. This file is the contract under it. |
| Changes to persistence | Never edit `frontend/src/store/useStore.js` sync code, `frontend/src/lib/sync-merge.js`, `api/sync-stamps.js` or the server's data files from UI work. Call the store and the pure helpers instead. |
| Native shells, watch apps, widgets, Bluetooth | Removed by [ADR 0016](adr/0016-universal-web-app.md): one web app for desktop, Android, iPhone and iPad. The manifest marks the live-device capability `activity.live` as `NOT_APPLICABLE`. Do not design for them. |
| The Cloud edition's business logic | Built only with `VITE_EDITION=cloud` ([ADR 0008](adr/0008-cloud-edition.md)). Its account screen exists; billing is off by policy ([ADR 0011](adr/0011-payments-iap.md)). |

---

## 2. Route catalog

The router is a `HashRouter` (`frontend/src/App.jsx`), so URLs look like `#/plan`. Every route
below except `/account` renders only for a signed-in user or a guest; anyone else sees
`views/Login.jsx`. A route whose module is off is not registered, so its URL falls through to
the catch-all `*`, which redirects to `/home` (`App.jsx`, the `<Routes>` block). Turning a module
off never deletes data (`frontend/src/lib/modules.js` header).

Gate key: **module** = `isOn(S, id)` from `lib/modules.js`; **flag** = a server switch, seen by
the app as a key of `GET /api/config`; **role** = a field of the signed-in user; **edition** = the
build's `VITE_EDITION`. Capability ids come from the manifest (section 3).

| Path | View file (`frontend/src/views/`) | Gate | Capability ids |
|---|---|---|---|
| `/home` | `Home.jsx` (in the main bundle) | none | `workout.session` |
| `/checkin` | `CheckIn.jsx` | module `checkin` | `workout.checkin` |
| `/plan` | `Plan.jsx` (in the main bundle) | none | `planning.routines` |
| `/plan/r/:id` | `RoutineEdit.jsx` | none | `planning.routines` |
| `/plan/programmes` | `Programmes.jsx` | none | `planning.programmes` |
| `/plan/prog/:id` | `Programmes.jsx` (`ProgrammeEdit` export) | none | `planning.programmes` |
| `/workout` | `Workout.jsx` (in the main bundle) | none | `workout.session`, `workout.sets`, `workout.circuits` |
| `/stats` | `Stats.jsx` | none | `stats.overview` |
| `/history` | `History.jsx` | none | `workout.history` |
| `/replacements` | `Replacements.jsx` | none | `sync.data` |
| `/library` | `Library.jsx` | none | `exercises.catalogue`, `exercises.guides` |
| `/muscles` | `Muscles.jsx` | none | `exercises.catalogue` |
| `/community` | `Community.jsx` | module `community`; flags `LIBRARY`, `SHARING` (config key `shared`) | `planning.library` |
| `/structural-balance` | `StructuralBalance.jsx` | none at the route (capability lists module `strength`) | `stats.strength` |
| `/tools` | `Tools.jsx` | none at the route (capability lists module `strength`) | `stats.strength` |
| `/start` | `Onboarding.jsx` | none | `planning.generator` |
| `/learn` | `Learn.jsx` | none | `learning.learn` |
| `/journal` | `Journal.jsx` | none | `workout.journal` |
| `/progress-photos` | `ProgressPhotos.jsx` | module `body` | `body.photos` |
| `/measurements` | `Measurements.jsx` | module `body` | `body.measurements`, `body.weight` |
| `/nutrition` | `Nutrition.jsx` | module `nutrition` (opt-in: off until switched on) | `nutrition.diary`, `nutrition.hydration`, `nutrition.targets` |
| `/addons` | `Addons.jsx` (lazy, not prefetched) | none at the route; cards inside check their own flags | `activity.imports`, `nutrition.lookup`, `workout.pose` |
| `/connect/:id` | `Connect.jsx` | none at the route (capability flag `MCP`) | `integrations.assistants` |
| `/assistants` | `Assistants.jsx` | none at the route (capability: module `integrations`, flag `MCP`) | `integrations.assistants` |
| `/settings` | `Settings.jsx` (`SettingsRoute`) | none | `settings.pages` |
| `/settings/:page` | `Settings.jsx` (`SettingsRoute`) | per page, `pageVisible()` in `views/settings-pages.js`; an unknown or hidden page redirects to `/settings` | `settings.pages` |
| `/app-help` | `Settings.jsx` with `appHelp`, rendering `AppHelp.jsx` | the Coach explanation needs Coach consent, `config.coach.enabled` and module `coach` (`Settings.jsx`, the `appHelp` return) | `coach.help` |
| `/coach` | `CoachChat.jsx` | module `coach`; then `useCoachGate()` (`lib/use-coach-gate.js`): signed in and `config.coach` present | `coach.ask` |
| `/coach/intake` | `CoachIntake.jsx` | same as `/coach` | `coach.plan` |
| `/coach/proposal` | redirect to `/coach` | module `coach` | `coach.ask` |
| `/admin` | `Admin.jsx` | role `user.admin`; waits for boot before redirecting | `account.admin`, `coach.providers` |
| `/trainer` | `Trainer.jsx` | signed in (`user`); the view checks `config.trainers` (flag `TRAINERS`) | `account.trainers` |
| `/trainer/m/:id` | `Trainer.jsx` | same as `/trainer` | `account.trainers` |
| `/account` | `views/cloud/Account.jsx` | edition `cloud` only; renders before sign-in | `account.cloud` |
| `*` | redirect to `/home` | none | none |

Settings pages (`views/settings-pages.js`, `PAGES`): `modules`, `workout`, `alerts`, `reminders`,
`plan`, `units`, `equipment`, `look`, `integrations`, `data`, `about`, `account`, `advanced`
(under `workout`), `voice` (under `alerts`), `api-tokens` (under `integrations`, module
`integrations`), `trainer` (under `account`), `themes` (under `look`, module `seasonal`).
`pageVisible()` adds: `reminders` needs a signed-in user; `trainer` needs `config.trainers`, a
user and not the demo; `api-tokens` needs `config.api_tokens`, a user and not the demo. The
search index (`SEARCH`) repeats each row's own visibility rule in `when`; keep it in step when a
row moves (`settings-pages.test.jsx` renders every page and checks every entry).
`views/Settings.route.test.jsx` holds the route itself: an unknown or hidden page goes to
`/settings` and does not stay in history, and a page's back arrow goes up to its parent (or the
root) when nothing is behind it. A redesign keeps both.

Modules (`lib/modules.js`, `MODULES`): `effort`, `plates`, `strength`, `videos`, `checkin`,
`bodyfocus` (group training); `body`, `nutrition` (opt-in), `health` (group body); `motivation`,
`coach`, `integrations`, `community`, `seasonal` (group extras). Presets (`PRESETS`): `training`,
`body`, `all`. Every view asks `isOn(S, id)`; never read `S.modules` directly.

---

## 3. Capability matrix

**Source of truth:** [`docs/acceptance/ironvane-capabilities.json`](../acceptance/ironvane-capabilities.json),
generated by `scripts/build-capabilities.mjs` from the hand-curated
[`ironvane-capabilities.source.json`](../acceptance/ironvane-capabilities.source.json) plus the
live registries in `App.jsx`, `lib/modules.js`, `api/openapi.yaml`, `mcp/src/server.js` and
`api/coach/core/ask-actions.js`. `node scripts/build-capabilities.mjs --check` (repo root, after
`npm ci` there) fails when the JSON is stale; it passed on 2026-12-15, after the manifest was
updated for the nutrition, gear and invite work and the Settings routes. CI runs it too (the "Capability
manifest is current" step of the api job in `.github/workflows/test.yml`, whenever a file it reads
changes), but run it yourself after touching a route, module or capability. A readable view of the
manifest, one row per group and status, is
[`IRONVANE-FUNCTIONAL-MATRIX.md`](../acceptance/IRONVANE-FUNCTIONAL-MATRIX.md).

Each entry has: `id`, `title`, `group`, `routes`, `modules`, `edition` (`all` or `cloud`),
`serverFlags`, `api` (operations), `mcpTools`, `dataOwner`, `tests`, `status`, `gate`, `notes`.

**How to read `status`.** The builder accepts exactly six values (`STATUSES` in
`scripts/build-capabilities.mjs`) but does not define them; the meanings below are read from how
the entries' `gate` and `notes` use them.

| Status | Meaning for a designer |
|---|---|
| `VERIFIED_LOCAL` | Works and its tests passed locally. Design for it as shipped. It can still carry a `gate` for something only the owner can do (a real provider, a real device, a review); section 11 lists those. |
| `IMPLEMENTED_UNVERIFIED` | Code exists; some proof is missing: a part of it has no test of its own, or a covering test cannot pass on the machine that ran them. No capability has this status in the 2026-12-15 manifest (section 11). Design for it, but do not promise more than the notes say. |
| `PARTIAL` | Part of it works; `gate` or `notes` say what is missing. Do not draw the missing part as done. |
| `BLOCKED_EXTERNAL` | Needs something outside the repo (a provider key, a hosted project). The UI must show an "unavailable" state. |
| `DISABLED_BY_POLICY` | Code exists, the owner turned it off. No UI for it. |
| `NOT_APPLICABLE` | Not built on purpose. No UI for it. |

**Totals (78 capabilities):** 66 `VERIFIED_LOCAL`, 0 `IMPLEMENTED_UNVERIFIED`, 6 `PARTIAL`, 4
`BLOCKED_EXTERNAL`, 1 `DISABLED_BY_POLICY`, 1 `NOT_APPLICABLE`. 76 are `edition: all`; 2 are `cloud`
(`account.billing`, `account.cloud`). The integrated verification run of 2026-12-13 recorded 77
capabilities (60, 2, 9, 4, 1 and 1 in that order). On 2026-12-15 the manifest added
`settings.pages` and moved five capabilities for the work after that run: `account.invites`,
`account.recovery`, `activity.gear`, `nutrition.diary` and `nutrition.hydration` became
`VERIFIED_LOCAL`. `account.recovery` rests on Windows runs of 2026-12-15 and on the Linux api job of
GitHub Actions run 49653467260 (commit `87621398f`, Node 26.13.1). The integrated run on the
current revision is pending; each row's `notes` say which results carry a date.

| Group | Total | Verified | Unverified | Partial | Blocked | Policy | N/A | Capabilities (id suffixes) |
|---|---|---|---|---|---|---|---|---|
| accessibility | 1 | 0 | 0 | 1 | 0 | 0 | 0 | `audit` |
| account | 12 | 10 | 0 | 0 | 1 | 1 | 0 | `admin`, `billing`, `cloud`, `device-link`, `guest`, `invites`, `oidc`, `passkeys`, `password`, `recovery`, `session`, `trainers` |
| activity | 7 | 4 | 0 | 2 | 0 | 0 | 1 | `fit-strength`, `gear`, `history`, `imports`, `inbox`, `live`, `vitals` |
| body | 4 | 4 | 0 | 0 | 0 | 0 | 0 | `focus`, `measurements`, `photos`, `weight` |
| coach | 6 | 3 | 0 | 0 | 3 | 0 | 0 | `ask`, `consent`, `help`, `meal-draft`, `plan`, `providers` |
| data | 2 | 2 | 0 | 0 | 0 | 0 | 0 | `backup`, `imports` |
| exercises | 3 | 2 | 0 | 1 | 0 | 0 | 0 | `catalogue`, `custom`, `guides` |
| i18n | 1 | 1 | 0 | 0 | 0 | 0 | 0 | `packs` |
| integrations | 3 | 3 | 0 | 0 | 0 | 0 | 0 | `assistants`, `tokens`, `webhooks` |
| learning | 3 | 2 | 0 | 1 | 0 | 0 | 0 | `learn`, `modules`, `onboarding` |
| mcp | 1 | 1 | 0 | 0 | 0 | 0 | 0 | `tools` |
| notifications | 2 | 2 | 0 | 0 | 0 | 0 | 0 | `feedback`, `push` |
| nutrition | 6 | 6 | 0 | 0 | 0 | 0 | 0 | `diary`, `hydration`, `import`, `lookup`, `sister`, `targets` |
| planning | 6 | 6 | 0 | 0 | 0 | 0 | 0 | `generator`, `library`, `programmes`, `progression`, `routines`, `share` |
| quality | 1 | 1 | 0 | 0 | 0 | 0 | 0 | `gates` |
| recovery | 2 | 2 | 0 | 0 | 0 | 0 | 0 | `checkin`, `map` |
| security | 1 | 1 | 0 | 0 | 0 | 0 | 0 | `controls` |
| selfhost | 1 | 1 | 0 | 0 | 0 | 0 | 0 | `deploy` |
| settings | 1 | 1 | 0 | 0 | 0 | 0 | 0 | `pages` |
| stats | 4 | 4 | 0 | 0 | 0 | 0 | 0 | `goals`, `motivation`, `overview`, `strength` |
| sync | 2 | 2 | 0 | 0 | 0 | 0 | 0 | `data`, `offline` |
| workout | 9 | 8 | 0 | 1 | 0 | 0 | 0 | `checkin`, `circuits`, `history`, `journal`, `plates`, `pose`, `rest-timer`, `session`, `sets` |

`dataOwner` tells you where a capability's data lives: `state:<key>` (a key of the synced state
`S`, section 4), `server:db.json` (server only), `external-snapshot` (content in the build or a
fetched snapshot, no user data), `supabase` or `stripe` (Cloud edition only).
The manifest's `coverage` block lists what has no capability. It is empty: every route, API
operation and MCP tool is covered (`/settings` and `/settings/:page` map to `settings.pages` since
2026-12-15).

---

## 4. Data model and owners

### 4.1 Where data lives

| Place | Who | What | Source |
|---|---|---|---|
| Browser `localStorage` key `gym_state_v1` | guest and signed-in | The whole client state `S` (one JSON document) | `useStore.js` `KEY` |
| `localStorage` `gym_guest` = `'1'` | guest | Marks guest mode (`isGuest()`); nothing is sent to a server | `useStore.js` |
| `localStorage` `gym_sync`, `gym_dirty`, `gym_synced_at`, `gym_synced_fp`, `gym_state_wid`, `gym_state_owner`, `gym_adopt`, `gym_stash`, `gym_legacy_owed`, `gym_guest_state` | signed-in | Sync bookkeeping (base revision, "owed" flag, cross-tab write ids, sign-in adoption) | `useStore.js` constants at the top |
| Server `DATA_DIR/state-<uid>.json` | signed-in | The synced copy of `S`, with a revision | `api/server.js` `stateFile` |
| Server `DATA_DIR/db.json` | server | Users, credentials, push subscriptions, invites, API tokens | `CLAUDE.md` (API section), `api/inbox-routes.js` |
| Server `DATA_DIR/uploads/<uid>/` | server | Photo, video and sound files by sha256 | `api/media.js` header |
| Server `DATA_DIR/vapid.json`, `DATA_DIR/secret`, `DATA_DIR/integrations/`, `DATA_DIR/inbox/` | server | Push keys, session signing secret, sealed integration connections, uploaded activity files | `api/server.js`, `CLAUDE.md` |
| Supabase, Stripe | Cloud edition only | Hosted accounts; billing parked by policy | `frontend/src/lib/cloud/`, `supabase/`, ADR 0008, ADR 0011 |

The default build and a self-hosted server with its defaults make no third-party runtime calls
(`AGENTS.md`, hard rules). What does call out is opt-in and named: the barcode lookup asks Open
Food Facts only when the operator turns it on (`ADDON_NUTRITION=1`, `api/server.js`) and a
signed-in person looks up a barcode, and the features an operator configures (an AI Coach
provider, integrations, Web Push) reach only the services they are set up for. Cloud code is reached only through a dynamic import behind `isCloud()`
(`lib/edition.js`); `scripts/check-bundle-budget.mjs` fails a default build that contains it.

### 4.2 Keys of `S` by domain

Defaults are in `DEF` (`useStore.js`). The `dataOwner` of each capability points here.

| Domain | Keys of `S` | Capabilities |
|---|---|---|
| Workout | `workouts`, `active` (the session in progress), `exWeights`, `customEx`, `exGoals`, `exNotes`, `exAliases`, `exShownName`, `favEx`, `replaceLineage`, `replaceConflicts` | `workout.*`, `exercises.custom`, `stats.goals`, `sync.data` |
| Plan | `routines`, `week`, `dayPlan`, `programmes`, `programme`, `queue`, `rotation`, `scheduleMode` | `planning.*` |
| Equipment | `equipProfiles`, `activeEquipId`, `plates`, `dumbbells`, `barWeights`, `stacks`, `stackWeights`, `loadKind`, `dbLoad`, `exUnit` | `workout.plates` |
| Body | `bodyweight`, `targetW`, `rateGoal`, `measurements`, `customMeasurements`, `measurementEnabled`, `dayPhotos`, `vitals`, `dayForm` | `body.*`, `activity.vitals`, `recovery.checkin` |
| Nutrition (canonical) | `nutritionEntries`, `hydrationEntries`, `waterGoalMl`, `foodTargetKcal`, `foodTargetProteinG`, `foodTargetCarbsG`, `foodTargetFatG`, and the optional `nutritionFoods` (favourites and recipes; the key is absent until the first one is saved) | `nutrition.*`, `coach.meal-draft` |
| Nutrition (legacy) | `foodLog` (takes no new rows; existing rows can be removed and restored, see 5.3) | `nutrition.diary` |
| Activities | `activities`, `importedActivities`, `gear`, `providerLinks` | `activity.*` |
| Motivation and learning | `challenges`, `ladders`, `gymCards`, `lastGymCardId` | `stats.motivation`, `learning.learn`, `workout.checkin` |
| Settings | `unit`, `measureUnit`, `speedUnit`, `waterUnit` (`ml` or `floz`; chosen on the Water card, not in Settings), `wdec`, `lang`, `theme`, `accent`, `modules`, `sounds`, `reminder`, `wc`, and the other scalar settings in `DEF` | `learning.modules`, `i18n.packs`, `notifications.feedback` |
| Coach | `coach` (consent, `share` switches, chat, log, snapshots) | `coach.*` |
| Sync metadata | `_ts`, `_rev`, `edited`, `deleted`, `resetAt`, `resetIds`, `unitSet` | written only by the store and `sync-merge.js` |

### 4.3 Sync and conflicts, in plain words

The full rules are the header comment of `frontend/src/lib/sync-merge.js` and
[contract section 7](../api/FRONTEND-INTEGRATION-CONTRACT.md#7-profile-sync-semantics).

1. **Guest:** `S` lives in this browser only. Nothing syncs.
2. **Signed in:** each profile is one document with a server revision. Every `update()` saves
   locally at once, then a debounced `PUT /api/data` sends it with the revision it last saw
   (`baseRev`).
3. **Stamps per field:** every change stamps what it touched (settings, plan days, routines,
   workouts, entries). In a merge, the newest edit of each field or entry wins.
4. **Deletions stay deleted:** a removal is recorded in `S.deleted` with a stamp, so another
   device's older copy cannot bring the item back. The nutrition and hydration diaries use this
   too: delete writes a positive stamp, undo a negative one (`lib/nutrition/diary.js`
   `deleteEntry`, `undoEntry`), and so do saved foods (`lib/nutrition/foods.js` `deleteFood`,
   `undoFood`). The app and the server both keep the deletion map of a collection they do not know
   yet (a plain name, at most 64 such maps), so a removal made on a newer version is not lost on
   an older one.
5. **409 merge and retry:** if another device wrote first, the server answers `409` with
   `{"error":"conflict", "rev", "state"}`. The store merges field by field and pushes again, up to
   two retries (`useStore.js`, the `e.status === 409` branch). A further refusal leaves the copy
   owed and the next check retries. The UI does nothing for an ordinary conflict.
6. **Reset everything** stamps `resetAt` and `resetIds`; a copy that has not seen the reset loses
   exactly those entries.
7. **Units first:** two copies in different weight units are converted to one unit before they
   are merged.
8. **Polling:** while signed in, the app asks `GET /api/data/rev` about every 30 s (`POLL_MS`)
   and on focus.

---

## 5. How UI code should call behavior

### 5.1 The rules

- **Read** with a Zustand selector, then derive with a pure helper from `frontend/src/lib/`:
  `const S = useStore(s => s.S)`, then for example `dailyTotals(S, day)`.
- **Write** only through the store: `useStore.getState().update(s => helper(s, ...))`. `update`
  hands the producer a draft copy, stamps the change, saves it and schedules the sync
  (`useStore.js`, `update(mut, push = true, ...)`). Under test it throws if the previous state was
  changed in place.
- **Never** assign to `useStore.getState().S`, never call `persist` or `pushState` from a view,
  and never write `localStorage` keys from section 4.1.
- **Server calls** go through `frontend/src/lib/api.js` (section 8), not `fetch`.
- **Ephemeral UI state** (sheets, toasts, rest and work timers) lives in
  `frontend/src/store/useUI.js`, never in `S`.
- CONTRIBUTING rule quoted in `CLAUDE.md`: anything that decides what you lift next, or reads a
  logged session back, is a pure helper in `lib/` with a test beside it. A redesign adds no
  domain logic to a view.

### 5.2 Three real examples

Delete a food entry, with undo (`frontend/src/views/Nutrition.jsx:43`):

```jsx
  const remove = id => { useStore.getState().update(s => deleteEntry(s, id)); setRemoved(id) }
```

Log water (`frontend/src/components/nutrition/HydrationCard.jsx:82`):

```jsx
  const update = fn => useStore.getState().update(fn)
  const add = ml => update(s => addWater(s, createWater({ day, ml })))
```

Start a programme after a confirm sheet (`frontend/src/views/Programmes.jsx:62`):

```jsx
      useStore.getState().update(s => { startProgramme(s, p.id) })
```

Reading, from the same view (`frontend/src/views/Nutrition.jsx:21` to `:31`): select `S` and
`ready`, return nothing when `isOn(S, 'nutrition')` is false, show `<Skeleton>` until `ready`, then
derive with `nutritionDays(S)`, `weekTotals(S, day)`. `diaryDays(S)` still exposes the canonical
collection for callers that need its stored shape; it is not the combined screen read model.

### 5.3 Helper entry points by domain

All paths under `frontend/src/`. Writers take the draft `s` inside `update()`; readers take `S`.

| Domain | Read | Write (inside `update`) | Notes |
|---|---|---|---|
| Workout session | `lib/workout-model.js` (`isWarmupRow`, `completedVolumeOf`, ...), `lib/history.js`, `lib/onerm.js` | start: `startFlow`, `startBuiltSession` (`sheets.jsx`), `startOrPreview` (`components/StartSheets.jsx`), entries from `buildSessionEntries` (`lib/session-start.js`); in-session edits mutate `s.active` with `lib/workout-model.js` helpers (`addDrop`, `toggleFailure`, ...); finish: `finishWorkout` (`sheets.jsx`), which uses `buildCompletedWorkout` (`lib/finish-workout.js`) | Edits of a saved workout: store members `saveHistoryEdit`, `discardHistoryEdit`, `deleteHistoryEdit` (`lib/session-edit.js`). Typed or assistant logs: `buildLoggedWorkout`, `appendLoggedWorkout` (`lib/log-workout.js`). |
| Routines | `lib/routines.js` `routineSnapshot` | `createRoutine`, `updateRoutine`, `removeRoutine` (`lib/routine-write.js`); `copyRoutine`, `deleteRoutine`, `restoreRoutine` (`lib/routines.js`) | Progression rules: `lib/progression.js`. |
| Programmes | `programmesOf`, `programmeById`, `programmeStatus`, `currentSchedule` (`lib/programmes.js`) | `newProgramme`, `saveProgramme`, `deleteProgramme`, `startProgramme`, `pauseProgramme`, `resumeProgramme`, `endProgramme`, `repeatWeek`, `repeatProgramme` | Same file. |
| Nutrition diary | `nutritionDays`, `dailyTotals`, `mealTotals`, `optionalTotals`, `weekTotals`, `foodSuggestions`, `mealOf` (`lib/nutrition/diary.js`); `normalizeEntry`, `MEALS`, `NUTRIENTS`, `OPTIONAL_NUTRIENTS` (`lib/nutrition/entry.js`) | `createEntry` then `addEntry`; `changeEntry` (uses `editEntry`); `copyEntry` then `addEntry`; `deleteEntry`, `undoEntry` | Home, `/nutrition`, Add-ons and the Coach share `api/coach/core/nutrition-read.js`. Display rows have `kind`, a namespaced `key`, their original `id` and `entry`, `supported`, and canonical-unit `nutrients`. `diaryDays` remains a canonical-only collection reader. Lookups and target writers are unchanged. |
| Nutrition legacy | `readFood`, `dayRows`, `dayTotalsFor`, `nutrientsOf` (`lib/nutrition-diary.js`) | `removeFood`, `restoreFood` only (used by `components/FoodDiary.jsx` and `views/Nutrition.jsx`) | No new legacy rows and no migration. Both diaries show valid old `foodLog` rows. Their totals include canonical and legacy records independently, even if names or IDs match. Remove/Undo stays in the original collection. The new `/nutrition` legacy Undo path checks account ownership and the persisted deletion stamp before restoring. |
| Hydration | `waterDays`, `dailyWater`, `waterUnitOf`, `waterShown` (`lib/nutrition/hydration.js`); goal `S.waterGoalMl` | `createWater` then `addWater`; `changeWater`, `deleteWater`, `undoWater`; typed text goes through `waterFromInput` and `waterEdit`, input limits from `waterBounds`; goal saved in `HydrationCard.jsx:91`; unit set in `HydrationCard.jsx:101` | Every amount and the goal are stored in whole mL. `S.waterUnit` (`ml`, the default, or `floz` for US fl oz) changes only how they are shown and typed. The quick adds are 250 and 500 mL, or 8 and 16 fl oz (stored as 237 and 473 mL). |
| Saved foods | `visibleFavourites`, `visibleRecipes`, `unsupportedFoods`, `isFavourite`, `recipePortion`, `recipeTotals` (`lib/nutrition/foods.js`); collection `S.nutritionFoods` | `favouriteFrom` then `saveFavourite`; `removeFavourite`; `createRecipe` then `addRecipe`; `editRecipe` then `changeRecipe`; `deleteFood`, `undoFood` (guard Undo with `canUndoFood`); logging a recipe: `recipeEntry` then `addEntry` | One optional collection, two kinds: `favorite` and `recipe`. A recipe holds ingredient snapshots, never a reference, so it cannot contain itself. Logging 1 to 100 servings writes an ordinary diary entry with source `recipe`; nothing logged points back to the recipe. A nutrient an ingredient lacks stays unknown, and g and mL are never converted. A record this version cannot read is kept and not listed. Saved foods never reach the Coach payload. UI: `components/nutrition/SavedFoods.jsx`. |
| Body weight | `readingsOf`, `dailyValue`, `allReadings` (`lib/weigh-ins.js`); `weightTrend`, `weightRate`, `goalDate` (`lib/bodyweight.js`) | `addWeighIn`, `editWeighIn`, `removeWeighIn`, `restoreWeighIn` (`lib/weigh-ins.js`) | |
| Measurements | `measurementSeries`, `latestMeasurement`, `enabledMeasurementFields`, `toMeasurementDisplay` (`lib/measurements.js`) | `views/Measurements.jsx:27` wraps every write with `normalizeMeasurementsState(s)` | Progress photos: `addDayPhoto`, `removeDayPhoto`, `restoreDayPhoto` (`lib/day-photos.js`). |
| Activities | `activitiesOf`, `activitiesOn`, `activityTotals` (`lib/activities.js`); `gearOf` (`lib/gear.js`) | `mergeImportedActivities` (example `views/Addons.jsx:147`); `withActivity`, `withGear` return a new map to assign | Imports run on the device and are never uploaded (`activity.imports` notes). |
| Settings and modules | `isOn`, `moduleStates`, `presetOf`, `onCount` (`lib/modules.js`); `PAGES`, `pageVisible`, `searchSettings` (`views/settings-pages.js`) | `setModule`, `applyPreset` (`views/Modules.jsx:75` to `:79`); unit change only through the store member `setUnit(to, { convert })` | `setUnit` converts every stored weight; do not write `s.unit` directly. |
| Account and sync | store members `user`, `ready`, `config`, `sync`, `isGuest()`, `unsyncedChanges()` | store members `setGuest`, `setUser`, `adoptProfile`, `resumeAdoption`, `signOut`, `signOutAll`, `deleteAccount`, `syncNow`, `loadConfig`, `refreshConfig`, `importBackup`, `importConflict`, `resetEverything`, `resolveReplacementConflict`, `boot` | Call these; do not reimplement them. `pushState` and `pullState` are internal to sync. |
| Coach | `coachStatus`, `useCoachStatus`, `disclosure` (`lib/coach-api.js`); `hasConsent`, `coachAvailable` (`lib/coach.js`); `shareOf` (`api/coach/core/categories.js`); `useCoachGate` (`lib/use-coach-gate.js`) | requests: `askCoach`, `requestPlan`, `refinePlan`, `requestReview`, `requestDebrief`, `requestAdapt`, `resolvePending`, `ensureAiConsent`; applying: `applyChangeSet`, `applyCreatedPlan`, `revertLast` inside `update` after the person confirms (`views/CoachChat.jsx:221`, `:362`, `:452`) | See 5.4. |

### 5.4 Coach rules a redesign must keep

- **Proposals are typed cards, applied only after the person confirms.** Chat answers carry
  actions of type `routine`, `schedule`, `swap`, `target`, `workout`, `start`, `note`,
  `exercise`, `show`, `import`, `meal` (the closed list `ACTION_TYPES`,
  `api/coach/core/ask-actions.js`; `meal` is consent-gated, see the meal card below). Each opens a
  preview; "every write goes through a confirm or the app's own form" (`components/CoachActions.jsx`).
  Plan edits arrive as a review card whose changes the person ticks, then Apply
  (`ReviewCard` in `views/CoachChat.jsx`), with Undo through `revertLast`. Change types:
  `add-exercise`, `remove-exercise`, `swap-exercise`, `sets`, `reps`, `sec`, `cardio`, `inc`,
  `exercise-prog`, `routine-prog`, `reorder`, `superset`, `add-routine`, `remove-routine`,
  `rename-routine`, `warmup`, `programme`, `week` (`CHANGE_APPLY` in `lib/coach.js`).
  Mid-workout suggestions (`components/WorkoutCoachSheet.jsx`) change nothing until applied and
  never touch logged sets or the routine.
- **Created-plan previews** use `components/CoachPlanPreview.jsx` for pending and historical
  proposals. Show full weekday names in the profile's week order, each day's routine count and
  ordered names, and the ordered rotation where applicable. Empty replacement days mean rest;
  empty additive days stay unchanged. Additive previews explain that existing routines stay
  first. A queue owned by another planner stays unchanged. Routine detail selectors are native
  buttons with `aria-pressed` and `aria-controls`; the schedule switch has an explicit name.
- **The meal card (`coach.meal-draft`) is implemented.** A `meal` action holds a day, a meal and
  one to eight foods, each with a label, an amount in g, mL or serving, and the nutrients the Coach
  estimated (`validateMeal`, `api/coach/core/validate.js`). It exists only when the person shared
  the food diary (`S.coach.share.nutrition`); the day must be today or up to 7 days back, never a
  day to come; a meal that fails the checks is dropped and the answer around it stays. Draw the
  card as the `meal` case of `components/CoachActions.jsx` does (`look()` and `runAction()`): a card
  titled "Add to diary" with the meal name and an "Estimate" marker, a confirm sheet that lists
  each food with its amount and the numbers the Coach gave, and, once confirmed, a card that reads
  "Added" with a check and no chevron. Keep the estimate marker, the confirm step and the three
  toast outcomes: "Added", "Already in your diary." (every row was there already) and "Could not
  log this food" (the module or the sharing switch was turned off after the proposal, or the diary
  refused the card). Confirming writes one canonical entry per food (`source: 'coach'`) through
  `addEntry` inside `update()` (`lib/coach-meal.js`); the entry ids derive from the chat message
  the card sits in and its place there, so confirming twice writes the same rows once and two
  cards with the same food are two cards. A nutrient the Coach did not give stays unknown, and a
  serving it did not weigh is filed with an unknown amount ("Amount unknown"), never 0 g. The card
  does not print the day; the entries are filed on the day the Coach named.
- **Consent:** the Coach needs `hasConsent(S)` (`S.coach.consent` at `CONSENT_VERSION`) and, per
  AI provider, a one-time consent (`ensureAiConsent`, `components/CoachConsentSheet.jsx`,
  `lib/coach-consent.js`). What leaves is fixed by `DATA_CATEGORIES` (`plan`, `training`,
  `bodyweight`, `profile`, `prefs`) plus the optional switches in `S.coach.share`:
  `records` (on), `measurements` (on), `health` (off), `nutrition` (off)
  (`api/coach/core/categories.js`; UI in `components/CoachSees.jsx`).
- **Nutrition and the Coach:** only with the `nutrition` switch on, the Coach reads day totals
  for the last two weeks. A day's total counts every visible canonical entry of
  `S.nutritionEntries` plus every visible legacy `S.foodLog` row, so a day kept in both diaries
  counts both (nothing links a legacy row to a canonical entry, and no code path wrote the same
  food into both). A canonical entry the app cannot read is preserved and contributes unknown
  nutrient counts, never its opaque numeric fields. Malformed legacy records are rejected by
  the same checks the legacy UI already used. The frontend and API import the same pure
  validator and totals reader; rounding is to three decimals, with no early display rounding.
  Food names, brands, IDs, provenance and raw records never leave through this context
  (`nutritionOf` in `api/coach/core/context.js`).

---

## 6. States every screen must handle

| State | How the code represents it | Where |
|---|---|---|
| Loading (boot) | `useStore(s => s.ready)` is false until boot has read the server; a signed-in copy or a guest copy is shown at once | `useStore.js` `boot()`; `App.jsx` hides the boot screen |
| Loading (route chunk) | `<RouteLoading>` wraps `<Skeleton>`: one `role="status"` region with a translated label, shimmer off under reduced motion | `components/RouteLoading.jsx`, `components/Skeleton.jsx` |
| Loading (request) | Local `busy` state, button label changes (for example "Looking up…") | `components/nutrition/FoodLookup.jsx` |
| Empty | `<EmptyState>`: sentence and first action together | `components/EmptyState.jsx`, used in `History.jsx`, `Plan.jsx`, `Journal.jsx`, `Measurements.jsx`, `Programmes.jsx`, `ProgressPhotos.jsx`, `Replacements.jsx`, `Integrations.jsx`; Nutrition shows "No food logged for this day." |
| Error (render) | `ErrorBoundary` catches a crashed view and offers recovery | `components/ErrorBoundary.jsx` |
| Error (action) | `useUI.getState().toast(msg, { action, onAction })`; inline error text mapped from the error `code` | `store/useUI.js`; `failure()` in `FoodLookup.jsx` |
| Offline / sync | `S` stays usable. `sync.status` is one of `auth`, `local`, `offline`, `error`, `held`, `pending`, `ok` (`statusOf` in `useStore.js`). `<SyncBanner>` shows it, or a dot on Home when the banner is switched off; text from `connectionView()` | `components/SyncBanner.jsx`, `components/ServerSync.jsx` |
| Sign-in refused | `sync.status === 'auth'`: the device must sign in again; nothing on it is lost | `useStore.js` `failed()` |
| Disabled: module off | The route is not registered (redirect to `/home`); cards and Settings rows hide via `isOn` and `pageVisible` | `App.jsx`, `lib/modules.js`, `views/settings-pages.js` |
| Disabled: server flag off | The `GET /api/config` key is absent or says so; the screen explains it. Examples: `FoodLookup.jsx` `unavailable()` ("Food lookup is disabled on this server."), `useCoachGate()` for the Coach | [contract section 6](../api/FRONTEND-INTEGRATION-CONTRACT.md#6-get-apiconfig-by-state) |
| Disabled: edition | `VITE_EDITION === 'cloud'` constant; cloud-only screens do not exist in the default build | `App.jsx` `CLOUD`, `lib/edition.js` |
| Disabled: role | `user.admin` for `/admin`; `config.trainers.roles` for the trainer dashboard | `App.jsx`, `views/Trainer.jsx` |
| Disabled: demo | `DEMO` constant hides server-only features | `lib/demo.js` |
| Conflict (sync) | Merged automatically (4.3). Only a backup import that met another device's sync gets a toast | `useStore.js` 409 branch |
| Conflict (two devices re-logged a session) | A record in `S.replaceConflicts`; `/replacements` shows both versions; one tap calls `resolveReplacementConflict` | `views/Replacements.jsx` |
| Held (sign-in question open) | `sync.status === 'held'`: nothing syncs until the person answers whether this device's entries join the account | `adoptProfile` in `useStore.js`; `components/ServerSync.jsx` |
| Unknown values (nutrition) | A missing nutrient is unknown, never 0. Totals are `{ value, unknown }`; show the count of entries that did not say. An optional nutrient (`fiberG`, `sugarsG`, `sodiumMg`) no entry knows is left out. An entry nobody weighed shows "Amount unknown", never 0 g. Unsupported canonical records remain read-only and count as unknown | `api/coach/core/nutrition-read.js` `nutritionTotals`, `optionalNutritionTotals`; `components/nutrition/DiarySummary.jsx`; the amount line in `views/Nutrition.jsx` and `components/FoodDiary.jsx` |
| Unknown day (nutrition) | A week day with no entries is "not logged", has no totals and is left out of the average. A logged day whose entries all lack a nutrient is left out of that nutrient's average too; only the count of entries that did not say it is kept | `weekTotals` in `lib/nutrition/diary.js` |
| Day in both diaries (nutrition) | Home, `/nutrition`, Add-ons and the Coach use the same combined totals. Canonical and legacy records count independently. A legacy-only day contributes to the week's logged-day count and the appropriate known-nutrient averages. Unknown or unlogged days never become zero-intake days | `nutritionDays`, `weekTotals` in `lib/nutrition/diary.js`; `dayRows`, `dayTotalsFor` in `lib/nutrition-diary.js` |
| Unsupported record | `normalizeEntry(e).supported === false`: show "Unsupported entry", keep it unchanged, allow Delete only | `views/Nutrition.jsx`; hydration in `HydrationCard.jsx` |
| Unreadable saved food | A favourite or recipe this version cannot read (a later schema, a missing field) stays in `S.nutritionFoods` unchanged. It is not listed or editable; the Favourites card says how many were kept | `unsupportedFoods` in `lib/nutrition/foods.js`; `components/nutrition/SavedFoods.jsx` |
| Edited source values | `entry.editedFromSource === true` once the person changed a looked-up number; `sourceSnapshot` itself never changes | `editEntry` in `lib/nutrition/entry.js`; `components/nutrition/SourceSnapshot.jsx` |

---

## 7. Units and formatting

Store canonical units; convert only for display, with these helpers.

| Quantity | Stored as | Display rule | Helpers |
|---|---|---|---|
| Lifted weight | The profile unit `S.unit` (`kg` default, or `lb`) | Decimals from `S.wdec` (1 default, 2 for microplates) | `fmtWeight`, `fmtVol`, `fmtNum`, `setWeightDecimals` (`lib/format.js`); `convertWeight`, `convertBodyWeight`, `LB_KG`, `convertStateUnit` (`lib/units.js`). Switching units: store member `setUnit`. |
| Body weight | Profile unit | as above | `lib/weigh-ins.js`, `lib/bodyweight.js` |
| Lengths (measurements) | cm | `S.measureUnit` `cm` or `in`; null follows the weight unit (lb shows in) | `lengthUnitOf`, `measurementUnit`, `toMeasurementDisplay`, `fromMeasurementDisplay` (`lib/measurements.js`) |
| Custom measurements | cm, kg, percent or plain number, per field | the field's own unit | `customMeasurementUnits`, `measurementUnitLabel` (`lib/measurements.js`) |
| Distance | km | `km` or `mi` follows the speed unit | `distUnitOf`, `fmtDist`, `fmtPace`, `toLen`, `fromLen` (`lib/distance.js`) |
| Speed | km/h | `S.speedUnit` `kmh` or `mph`; null follows the weight unit | `speedUnitOf`, `fmtSpeed`, `toSpeed`, `fromSpeed` (`lib/speed.js`) |
| Food energy | kcal (the only energy unit; no kJ setting) | up to 3 decimals, locale formatted | `formatNutrition` (`lib/nutrition/format.js`) |
| Protein, carbohydrate, fat, fiber, sugars | g | same | labels from `nutrientLabels()` (`components/nutrition/DiarySummary.jsx`) |
| Sodium | mg | same | same |
| Food amount | `amountG` or `amountMl` (never both), or a `serving` | g or mL | `entryAmount`, `servingAmount`, `rescaledNutrients` (`lib/nutrition/entry.js`) |
| Water | mL, positive whole number up to 100000, whatever is shown | `S.waterUnit`: `{n} mL` (default) or `{n} fl oz` (US fluid ounce, 29.5735295625 mL, shown to one decimal); goal shown as `total / goal`. Never converted to mass | `waterUnitOf`, `waterShown`, `waterFieldText`, `waterFromInput`, `waterEdit` (`lib/nutrition/hydration.js`) |
| Food targets | whole numbers: kcal up to 20000, grams up to 2000 | `total / target`, no colours, verdicts or percent | `lib/nutrition/targets.js` header |
| Dates and durations | ISO day strings `YYYY-MM-DD`; nutrition entries also keep `timeZone` | locale formatted | `fmtDate`, `fmtDateRange`, `fmtDur`, `weekStartOf`, `startOfWeek` (`lib/format.js`); `localDay` (`lib/nutrition/entry.js`) |

---

## 8. API and MCP surface

### 8.1 How the frontend calls the API

- `api(path, opts)` in `frontend/src/lib/api.js` is the JSON caller: it adds
  `Content-Type: application/json`, resolves the path against the app's base (subpath
  deployments), and times out after 20 s for GET and 60 s otherwise (`TIMEOUT_GET_MS`,
  `TIMEOUT_MS`; pass `timeout`, 0 means none). Also in that file: `apiBlob` (downloads),
  `apiUpload` (uploads with progress), `beacon` (a "left" signal), and the passkey and password
  sign-in helpers (`passkeyRegister`, `passkeyLogin`, `passwordLogin`, `passwordRegister`,
  `passwordResetRedeem`).
- A few modules call `fetch` directly for addresses that are not this API: `lib/import-hevy.js`
  (Hevy), `lib/webdav-run.js` (WebDAV backups), `lib/sister-nutrition.js` (the sister nutrition
  server), `lib/routine-library.js` and `components/LibraryLink.jsx` (community index),
  `lib/anatomy-scene.js` (3D model file), `lib/cloud/*` (Cloud edition). A redesign adds no new
  direct `fetch`.
- **Errors** thrown by `api()`: an `Error` whose message is the server's English `error` (or a
  translated origin-mismatch sentence), with `status` and `data` (the parsed body). A fetch that
  failed or timed out has no `status` (code `timeout` on timeout); a 2xx that is not JSON throws
  code `bad-response`. Branch on `error.data.code`, never on the message.
- **Server error shape:** `{"error": "<English sentence>", "code"?: "<stable-kebab-code>", ...}`.
  Common statuses: `400` bad body, `401` not signed in, `403` refused, `404` not found or a
  switched-off feature (`sharing-off`, `trainers-off`, `off`), `409` sync conflict, `413` too
  large, `415` wrong content type, `429` rate limited (`retryAfter`), `503` busy or Coach off.
  Full list: [contract section 3](../api/FRONTEND-INTEGRATION-CONTRACT.md#3-request-and-response-conventions-error-shape).
- **Example code map** (`components/nutrition/FoodLookup.jsx` `failure()`):
  `food-lookup-invalid-barcode`, `food-lookup-not-found`, `food-lookup-auth-required`,
  `food-lookup-disabled`, `nutrition-disabled`, `food-lookup-rate-limited`,
  `food-lookup-timeout`, `not-paired`, `food-lookup-upstream`; an error with no `status` reads
  "Could not reach the server. Manual logging still works."

### 8.2 Auth and session

- A signed session cookie (`__Host-gymsid` over https, else `gymsid`; HttpOnly), so the app
  cannot read it: `GET /api/config` says `signed_in`, and `GET /api/me` returns the user.
  [Contract section 4](../api/FRONTEND-INTEGRATION-CONTRACT.md#4-authentication).
- Sign-in methods: passkeys (`account.passkeys`), password when `PASSWORD_LOGIN` is on
  (`account.password`), OIDC when configured (`account.oidc`), device link (`account.device-link`),
  guest when `ALLOW_GUEST` allows it (`account.guest`).
- State-changing requests are checked against `ORIGIN`
  ([contract section 5](../api/FRONTEND-INTEGRATION-CONTRACT.md#5-csrf-and-cors)); a refusal
  carries code `origin-mismatch`.
- `GET /api/config` is the server capability list. Keys by state (anonymous or signed in):
  [contract section 6](../api/FRONTEND-INTEGRATION-CONTRACT.md#6-get-apiconfig-by-state). The store
  caches it as `config` (`loadConfig`, `refreshConfig`).

### 8.3 Reference documents (do not duplicate)

| Document | What it holds |
|---|---|
| [`api/openapi.yaml`](../../api/openapi.yaml) | Every operation (the manifest counts 171); `openapi-routes.test.js` holds it equal to the server's route table |
| [`docs/api/FRONTEND-INTEGRATION-CONTRACT.md`](../api/FRONTEND-INTEGRATION-CONTRACT.md) | Conventions, auth, CSRF and CORS, config by state, sync, media, rate limits, MCP and OAuth discovery, per-endpoint reference |
| [`docs/api/endpoints.json`](../api/endpoints.json) | Machine-readable list: method, path, auth, CSRF class, feature flag, web callers, OpenAPI drift |
| `docs/acceptance/ironvane-capabilities.json` | Which capability each operation belongs to (`api`, `resolvedApi`) |

### 8.4 MCP tools and scopes

The MCP server (`mcp/`, opt-in) lets an assistant read and write through scoped `ogt_` tokens
(`integrations.tokens`). A token sees only the tools its scopes allow (`TOOL_NEEDS` and
`toolAllowed` in `mcp/src/server.js`); the API checks every read and write again. Capability:
`mcp.tools` (23 tools: 15 read, 8 write). The UI for it is Settings, API tokens (`views/ApiTokens.jsx`)
and `/assistants`.

| Tool | Scope (level) | Writes |
|---|---|---|
| `list_routines`, `get_routine`, `get_week_plan`, `preview_session`, `get_programme`, `draft_plan` | `plans` (view) | no |
| `create_routine`, `update_routine`, `delete_routine`, `set_progression`, `create_programme` | `plans` (apply) | yes |
| `list_workouts`, `get_workout`, `estimate_1rm`, `muscle_balance`, `list_gear`, `get_recovery`, `get_training_summary` | `workouts` (view) | no |
| `log_workout` | `workouts` (apply) | yes |
| `search_exercises` | `workouts` or `plans` (view) | no |
| `get_bodyweight` | `bodyweight` (view) | no |
| `log_bodyweight`, `set_weight_goal` | `bodyweight` (apply) | yes |

---

## 9. i18n and accessibility constraints

### 9.1 Language

- **25 locale packs** in `frontend/src/locales/`: `ar`, `bn`, `cs`, `da`, `de`, `es`, `fa`, `fr`,
  `hi`, `hu`, `id`, `it`, `ko`, `lt`, `pl`, `pt`, `pt-BR`, `ru`, `sv`, `th`, `tr`, `uk`, `vi`,
  `zh`, `zh-TW`. English has no pack: **the key is the English string** passed to `t()` or `tn()`
  (`lib/i18n.js`). Packs load lazily; the first load ships English only.
- **Every new or changed `t()` string goes into every pack.** Gates:
  `node scripts/check-locales.mjs` (every pack has every key, not blank, same `{n}` placeholders)
  and `node scripts/check-source-strings.mjs --strict` (every literal `t()` key in `src/` exists
  in a pack). Both run in CI (`.github/workflows/test.yml`). Only literal single-argument `t()`
  calls are checked: keep labels literal.
- **pt-BR inherits from pt.** Brazilian overrides go in `PT_BR_OVERRIDES` in
  `locales/pt-BR.js`. Everything inherited is fingerprinted: `lib/pt-br-locale.test.js` fails
  when the inherited set changes; list it with
  `node scripts/pt-br-inheritance-fingerprint.mjs --list` (from `frontend/`).
- **Right to left:** `ar` and `fa` (`RTL_LANGS` in `lib/i18n-core.js`); `lib/i18n.js` sets
  `document.documentElement.dir` to `rtl` for them, so every layout must also work mirrored.
- `docs/next/IRONVANE-ADAPTIVE-UX.md` records the adaptive UX work verified on 2026-12-09 (its
  own status table); read it before changing layout or navigation.

### 9.2 Browser and bundle gates

- **Safari 15.5 is the oldest target** (iPhones that cannot update past iOS 15).
  `vite.config.js` builds for it, and `node scripts/check-bundle-syntax.mjs [dist]` fails a built
  chunk that uses what Safari 15.5 cannot parse (regex lookbehind, the `v` flag, class static
  blocks, `Object.groupBy` and others). Never weaken the checker (`AGENTS.md`); pin or strip the
  dependency instead.
- **First-load budget** (`frontend/bundle-budget.json`, checked by
  `node scripts/check-bundle-budget.mjs`): script `entryJsGzip` 950000 bytes, styles
  `entryCssGzip` 62000 bytes, gzipped. The 2026-12-14 remediation removes import parsers,
  the routine-library validator graph and the workout-share editor from the first load;
  the [remediation record](IRONVANE-AUDIT-REMEDIATION.md) holds measured before/after sizes.
  Rerun the check before planning a heavier first screen. The same check fails if the exercise
  guides, Learn text, app-import parsers or routine-index validator land in the first load,
  or if a default build contains Cloud code. A new screen should be a lazy view
  (`lazyView` in `App.jsx`), not part of the main bundle.

### 9.3 Accessibility

- `frontend/e2e/a11y.e2e.mjs` runs axe (WCAG 2.0 and 2.1, A and AA) on the core routes,
  Settings and its disabled exercise-name control, mixed nutrition entries and food editor,
  Coach proposal and schedule, workout dialogs, signed-out sign-in and profile creation.
  Any serious or critical violation fails. The baseline of
  allowed violations (`UPSTREAM_BASELINE`) is empty. Notes: `docs/next/a11y.md`.
- Unit gates: `src/a11y-contrast-transparency.test.js` (contrast through transparent layers),
  `src/tap-targets.test.js` (small controls tap like 44 px), `lib/focus-trap.js` with its test
  (focus stays in an open sheet), `src/a11y-list-names.test.jsx`.
- Reduced motion is respected: the system setting, and the in-app Motion "less" choice, which
  ends every CSS animation and makes `prefers-reduced-motion` checks answer yes
  (`lib/display-prefs.js` header; `Skeleton.jsx` drops its shimmer).
- CSS motion uses the existing engine and semantic tokens in `index.css`: `--motion-press`
  (140ms), `--motion-context` (220ms), `--motion-spatial` (340ms), `--motion-enter` (380ms),
  `--motion-dialog` (280ms), `--motion-reward` (550ms), and `--motion-ease`. Existing `--fast`,
  `--med` and `--ease` remain aliases. Keep both system and in-app reduced-motion behavior.
- The English-in-parentheses switch is disabled when English names only is on. Its associated
  description explains how to enable it; disabling never overwrites the saved preference.
- Still manual (the `accessibility.audit` gate): VoiceOver, TalkBack, 200 percent text, and the
  keyboard through the 3D map.

---

## 10. Where to attach new components without touching persistence

| Put it in | When | Rule |
|---|---|---|
| `frontend/src/views/` | A screen with its own route | Register it in `App.jsx` with `lazyView`, behind the same gate as the screen it replaces; then rerun `node scripts/build-capabilities.mjs --check` (the route registry is read from `App.jsx`). |
| `frontend/src/components/` | Shared UI, cards, a new sheet | Prefer a new file here over growing `sheets.jsx`. Nutrition UI lives in `components/nutrition/`; imports are in `ImportSheets.jsx`, schedule previews in `CoachPlanPreview.jsx`, and exercise-name options in `ExerciseNameSettings.jsx`. |
| `frontend/src/sheets.jsx` | Changing an existing bottom sheet | It holds the exercise picker, start and finish flows, plan import and more. Change the markup; keep the calls into `lib/` and `update()`. |
| `components/import-entry.js` | Opening app-file or Hevy imports | Call the existing `sheets.jsx` exports. Loading is coalesced, and a stale request cannot open after another launch, account change, navigation or sheet dismissal. Same-page history unwinding remains valid. |
| `components/DeferredSheet.jsx` | Loading the workout-share editor | Supply its stable translated title before Suspense. A local error boundary keeps the workout mounted and supports Retry/Close. The child suppresses its duplicate heading only in this wrapper. |
| `useUI.getState().openSheet(render, { kind, locked, wide })` | Opening any sheet or centred dialog | `render` gets `close`; `components/Modals.jsx` draws the stack. Example: `views/Nutrition.jsx:41`. |
| `useUI.getState().toast(msg, { action, onAction, ms })` | Short feedback and Undo | Never keep toast text in `S`. |
| CSS beside the view (`frontend/src/*.css`, `components/nutrition/nutrition.css`) | Styles | Watch the 62 kB styles budget. |

**Never edit generated files by hand.** They are rebuilt from `catalogue/` by
`scripts/catalogue/build.mjs` (`--check` in CI): `frontend/src/lib/exercises-data.js`,
`frontend/src/lib/catalogue-langs.js`, `frontend/src/instr/`, `frontend/src/exercise-names/`,
`frontend/src/exercise-desc/` (each says "generated ... do not edit" or is listed in `CLAUDE.md`).
Also generated: `docs/acceptance/ironvane-capabilities.json` (edit the `.source.json` instead)
and `website/api.html` (from `api/openapi.yaml` by `scripts/build-api-docs.mjs`).

**Never touch from UI work:** `store/useStore.js` beyond calling its members, `lib/sync-merge.js`,
`lib/sync-legacy.js`, `lib/sync-changes.js`, `api/sync-stamps.js` (the server copy of the merge
rules), and the server's `DATA_DIR` files.

---

## 11. Known gaps a designer must not paper over

Every capability that is not `VERIFIED_LOCAL`, one line each, then the verified ones that still
carry a gate. "Gate" is the manifest `gate`; where that is empty, the manifest `notes` give the
reason. Show these as unavailable, partial or "needs setup", not as finished features.

### PARTIAL (6)

| Capability | Gate or reason |
|---|---|
| `accessibility.audit` | VoiceOver, TalkBack, 200 percent text and keyboard through the 3D map are manual people tasks. |
| `activity.fit-strength` | Real-file acceptance for Garmin FIT sets and Flex graphs.csv is still owed. |
| `activity.imports` | Real-file acceptance for Health Connect and Gadgetbridge is still owed. |
| `exercises.guides` | All 56 guides are drafts until a named reviewer reads them (ADR 0012). |
| `learning.learn` | Learn content waits for named review (ADR 0012). |
| `workout.pose` | A second movement waits for clips; not checked on real phones (squat only). |

### BLOCKED_EXTERNAL (4)

| Capability | Gate |
|---|---|
| `account.cloud` | Hosted Supabase project and a `VITE_EDITION=cloud` build. |
| `coach.ask` | Needs a provider account and key wired by the server owner (flag `COACH_DISABLED` outranks the admin switch). |
| `coach.plan` | Needs a provider account and key wired by the server owner. |
| `coach.providers` | Needs a provider account and key, or a model server on the home network. |

### DISABLED_BY_POLICY (1)

| Capability | Gate |
|---|---|
| `account.billing` | ADR 0011: functions exist but no paid tier is offered. Draw no pricing or upgrade UI. |

### IMPLEMENTED_UNVERIFIED (0)

No capability has this status in the 2026-12-15 manifest. Two left it that day: `account.invites`,
because `api/test/server-invites.test.js` now calls the three admin endpoints and both sign-up
routes, and `account.recovery`, because all 7 cases of `server-recovery.test.js` passed on Windows
(Node 24.23.0 and 26.12.1) and the Linux api job of GitHub Actions run 49653467260 (commit
`87621398f`, Node 26.13.1, 0 skipped) passed too. Both are `VERIFIED_LOCAL` now.

### VERIFIED_LOCAL with an owner gate (7)

These work and their tests pass, but the manifest `gate` names something only the owner or a
reviewer can do. Do not draw that part as done.

| Capability | Gate | Server flags |
|---|---|---|
| `account.oidc` | Owner must configure the provider (issuer, client id and secret). | `OIDC_ISSUER` |
| `activity.inbox` | Not tried against a real FitoTrack or other posting app. | `ACTIVITY_UPLOADS`, `API_TOKENS` |
| `coach.meal-draft` | A real provider is `BLOCKED_EXTERNAL` (the Coach needs a provider account and key, see `coach.ask`); what is verified is the local mock and fixture path. The feature is implemented: a confirm card with an estimate marker, drawn as the `meal` case of `components/CoachActions.jsx` does (section 5.4). | `COACH_DISABLED` |
| `i18n.packs` | Native-speaker review of machine-translated strings is a people task. | none |
| `integrations.webhooks` | Strava needs the owner client id and secret. | `INTEGRATIONS`, `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` |
| `nutrition.hydration` | The owner phone and desktop check is still owed. | none |
| `nutrition.sister` | Not checked end to end against a real openNutrition or NutriTrace server. | `NUTRITION_SOURCE` |

Three more verified capabilities have an empty gate but a caveat in their `notes`:
`notifications.push` (not checked on real iPhones), `body.focus` (not tried on a real phone with
a real photo) and `account.recovery` (a server run directly on Windows opens no admin socket, by
design: `recover.js` says so and exits 1 there, and the admin dashboard still makes a code for
anyone but the owner).

### NOT_APPLICABLE (1)

`activity.live`: ADR 0016, one universal web app; Bluetooth stays out per owner decision.

---

## 12. Local launch

Node 26 is the version CI and the images use (`CLAUDE.md`). Commands run from the repo root
unless a `cd` says otherwise.

### 12.1 Run it

| Goal | Commands |
|---|---|
| Full stack in Docker (api and web behind nginx) | `cp .env.example .env`, then `docker compose up -d --build`. The app is at `ORIGIN` on `WEB_PORT`. Add the MCP container with `COMPOSE_PROFILES=mcp`. |
| Frontend with hot reload against a local API | Terminal 1: `cd api && npm install && DATA_DIR="$HOME/.ironvane-dev-data" PORT=3000 ORIGIN=http://localhost:8080 node server.js`. Terminal 2: `cd frontend && npm install && npm run dev`. Vite proxies `/api` to `http://127.0.0.1:3000` and presents Origin `http://localhost:8080` (`frontend/vite.config.js`). |
| Safe offline launch, no server | `cd frontend && npm run dev`, then "Continue without account" (guest mode, `localStorage` only). With no API the boot waits at most about 5 s (`BOOT_WAIT_MS`), as `e2e/boot-no-server.e2e.mjs` checks. |
| Demo with seeded history, no server | `cd frontend && VITE_DEMO=1 npm run dev`. Guest mode with the example history from `lib/demoSeed.js`; server features fold away (`lib/demo.js`). |
| Cloud edition build | `VITE_EDITION=cloud` plus the `VITE_SUPABASE_*` names below. Needs a hosted Supabase project (`account.cloud` is blocked). |

The API's own default `DATA_DIR` is `/data` (`api/server.js`), so always set it when running
the API outside Docker. Do not point it at a real profile folder.

### 12.2 Test it

| Check | Command |
|---|---|
| Frontend unit and component tests | `cd frontend && npx vitest run --maxWorkers=8` (the lower worker count avoids CPU-contention flakes, `AGENTS.md`) |
| Build | `cd frontend && npm run build` |
| Bundle syntax (Safari 15.5) | `cd frontend && node scripts/check-bundle-syntax.mjs` and `npx vitest run scripts/check-bundle-syntax.test.mjs` |
| Bundle budget | `cd frontend && node scripts/check-bundle-budget.mjs` |
| Locales | `cd frontend && node scripts/check-locales.mjs && node scripts/check-source-strings.mjs --strict` |
| End to end and axe | `cd frontend && npm run build && npm run test:e2e` (Playwright starts the API on port 3000 and `vite preview` on 4173, `playwright.config.mjs`; any request to another host fails the test) |
| API | `cd api && npm test` |
| MCP | `cd mcp && npm test` |
| Capability manifest drift | `npm ci` once, then `node scripts/build-capabilities.mjs --check` |
| Web acceptance bundle | `npm run web-acceptance` (`scripts/web-acceptance.sh`, includes the budget check) |

### 12.3 Environment variable names (from `.env.example`; values deliberately omitted)

| Area | Names |
|---|---|
| Core and network | `RP_ID`, `RP_NAME`, `ORIGIN`, `ORIGIN_ALIASES`, `WEB_PORT`, `NGINX_PORT`, `PORT`, `BACKEND`, `BASE_PATH`, `DATA_DIR`, `TRUST_PROXY`, `TRUST_PROXY_SECRET`, `CF_CONNECTING_IP`, `SESSION_DAYS`, `SESSION_SAMESITE`, `DEFAULT_LANG`, `COMPOSE_PROFILES`, `API_TARGET` (for `TRUST_PROXY_SECRET` see [CLOUD-SERVER.md](CLOUD-SERVER.md)) |
| Access and admin | `ALLOW_GUEST`, `INVITE_ONLY`, `PASSWORD_LOGIN`, `ADMIN_UIDS`, `FIRST_USER_ADMIN`, `ADMIN_DATA_VIEW`, `AUDIT_LOG`, `AUDIT_DAYS`, `AUDIT_IP`, `AUDIT_MAX` |
| OIDC | `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI`, `OIDC_LABEL`, `OIDC_ONLY`, `OIDC_SCOPES`, `OIDC_TOKEN_AUTH`, `OIDC_LOGOUT`, `OIDC_EMAIL_LINKING`, `OIDC_GROUPS_CLAIM`, `OIDC_ALLOWED_GROUPS`, `OIDC_ROLE_MAP` |
| Tokens, MCP, uploads, integrations | `API_TOKENS`, `TOKEN_READS_PER_MIN`, `TOKEN_WRITES_PER_HOUR`, `MCP_PUBLIC_ORIGIN`, `ACTIVITY_UPLOADS`, `INTEGRATIONS`, `INTEGRATIONS_ALLOW_LAN`, `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `HEVY_API_KEY`, `VAPID_SUBJECT` |
| Trainers and sharing | `TRAINERS`, `TRAINERS_LEAD_ACCESS`, `LIBRARY`, `SHARE_REVIEW`, `SHARE_QUOTA_MB`, `SHARE_VIDEO_MAX_MB`, `SHARE_PERSONAL_MEDIA`, `SHARE_AUTOHIDE_REPORTS`, `SHARE_LOG_DAYS` |
| Media | `MEDIA_UPLOADS`, `MEDIA_UPLOAD_MAX`, `MEDIA_UPLOADS_PER_HOUR`, `MEDIA_IMAGE_MAX_MB`, `MEDIA_GIF_MAX_MB`, `MEDIA_VIDEO_MAX_MB`, `MEDIA_VIDEO_MAX_SEC`, `MEDIA_AUDIO_MAX_MB`, `MEDIA_QUOTA_MB`, `MEDIA_MIN_FREE_MB`, `MEDIA_GC_GRACE_DAYS` |
| Nutrition | `FOOD_LOOKUP`, `FOOD_LOOKUP_CONTACT`, `OPEN_FOOD_FACTS_USER_AGENT`, `ADDON_NUTRITION`, `NUTRITION_SOURCE`, `NUTRITION_URL` |
| Coach | `COACH_DISABLED`, `COACH_EFFORT`, `COACH_JOB_TIMEOUT_MS`, `COACH_CHATGPT_PLAN` |
| Cloud edition build | `VITE_EDITION`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_CLOUD_SERVER`, `VITE_ENTITLEMENT_PUBLIC_JWK` |

Name clash to know about: in `.env.example`, `API_TARGET` picks the API image build target
(`default` or `coach`); in `frontend/vite.config.js` the same name is the dev proxy's backend
URL. `VITE_DEMO` and the Vite-only `API_ORIGIN` and `MEDIA_TARGET` are read by the frontend
build (`lib/demo.js`, `vite.config.js`) and are not in `.env.example`. Some manifest flags
(`MCP`, `SHARING`) are not in `.env.example` either; see the manifest and
`docs/MCP_REMOTE.md`, `docs/TRAINERS.md`, `docs/INTEGRATIONS.md`, `docs/API_TOKENS.md`.

### 12.4 Synthetic data, never runtime fallback data

- **Guest mode** for hand testing: everything stays in the browser.
- **Demo build** (`VITE_DEMO=1`): the seed generator (`lib/demoSeed.js`) is imported dynamically
  and never lands in a self-hosted bundle (`lib/demo.js`).
- **Test fixtures:** `frontend/e2e/fixtures.mjs` (guest flow, state seeding before load, a guard
  that fails on any request to another host), `frontend/e2e/media-safe-fixtures.mjs`,
  `frontend/src/lib/__fixtures__/`.
- **Never** ship placeholder numbers, sample foods, fake totals or a fallback profile in a
  runtime code path. An empty diary is empty; an unknown nutrient is unknown (section 6).
