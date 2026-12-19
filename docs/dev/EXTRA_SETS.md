# Extra sets: recording exercises without a workout

Status: Slices 1 and 2 implemented in this PR. Slice 1 is the core extra-set log; Slice 2 adds work totals, records, exercise history, work-based challenges and Coach muscle context. Exercise goals are a later follow-up.
Owner: product.
Related: `docs/dev/SET_TYPES.md`, `docs/dev/FATIGUE_SETS_MODEL.md`, `docs/dev/SISTER_APPS.md`, `lib/activities.js`, `lib/log-workout.ts`.

## 1. Decision

openGym will get a third first-class log beside Workout and Activity:

- **Workout**: a session with a start, entries, sets, rest and a finish. It counts as a workout.
- **Activity**: sport outside the gym, such as a run, ride or match. It has duration and distance, no sets.
- **Extra sets**: a small block of exercise work done outside a full workout, for example three sets of abs during the day or pull-ups at home. It has exercise, sets, a date, optional time and note. It is not a workout.

The product rule is:

> An extra set is work, not a session.

This separates three lenses that the current app mostly keeps together:

1. **Session lens**: workout count, routine completion, the plan, the weekly streak, "Recent workouts" and workout sharing.
2. **Work lens**: exercise history, sets, volume, records, recovery and work-based challenges.
3. **Plan lens**: the next target, routine updates and progression policies.

Extra sets use the work lens, never the session lens and never the plan lens by default. The user can still see that they did the work, and their body's recovery reflects it, without the app pretending they did a full workout or changing tomorrow's gym prescription.

The existing "Type a workout" feature is not extended for this. It deliberately creates a workout in `S.workouts`, with the same PR badges and landing on the day as any other workout. Extra sets are a different object with different rules.

## 2. Problem

A lifter does a few sets of abs between meetings, or pull-ups at home. This is real training work, but:

- opening a workout and finishing it misrepresents the day;
- the session count, streak, routine completion and "recent workouts" become noisy;
- a home pull-up set can change the next gym target or the next "next time" comparison if it is allowed into progression;
- it is easy to forget the work altogether, so the recovery model under-reports fatigue;
- the existing workaround, logging a fake "Freestyle" workout, contaminates session statistics and the routine's "last time" data.

Jobs to be done:

- "I did a few sets of X. Keep a record without claiming I did a workout."
- "Show this on the day and in X's history, so I can see what I did."
- "Do not change my plan, streak, workout count or tomorrow's targets because of a few home sets."
- "When my muscles are still tired from it, the recovery view should know."
- "If I change or delete it, it should change everywhere consistently and sync between devices."

Non-jobs for the first release:

- replacing a full gym session;
- counting toward the streak;
- working as an in-gym set that starts rest timers or updates a routine;
- integrating with health-store workouts;
- sharing a public "extra sets" link;
- coaching based on it.

## 3. Product principles

1. **No fake workout.** An extra set must never be inserted into `S.workouts` with a hidden flag. A flag would be missed by one reader and leak into workouts, progression, finish screens or streak.
2. **One canonical place for the data.** Store it once in a separate `S.extraLogs` map. Work-lens readers include it explicitly; session-lens and plan-lens readers never see it.
3. **Not a second progression system.** A home set may be harder than the gym plan, but it does not silently rewrite the plan. The user can add sets to the current workout when they want them in the session.
4. **Low friction.** One sheet, one exercise, one or more sets, date. Time and note are optional.
5. **Keep history honest.** Do not merge accidental saves, do not rewrite records silently, and make deletion sync-safe.
6. **Recover the effort.** The recovery model must consume extra sets even though no workout exists.

## 4. Terms and user-facing language

Use **Extra sets** as the user-facing name in English. Suggested copy:

- Button: `Log extra sets`
- Sheet title: `Extra sets`
- Explanation: `A few sets outside a workout. They do not count as a workout or change your plan.`
- Saved toast: `Extra sets saved`
- History section: `Extra sets`

Avoid "Quick workout", "mini workout", "freestyle workout" and "activity". Those names contradict the promise and collide with existing features.

Names in other languages must be translated through the normal 29 locale packs. The Russian wording should describe "РїРѕРґС…РѕРґС‹ РІРЅРµ С‚СЂРµРЅРёСЂРѕРІРєРё", not "activity".

## 5. Scope

### 5.1 Must ship

- Create, edit and delete an extra-set block.
- History and day view display.
- Exercise detail/history display.
- Recovery/fatigue includes extra sets.
- Session features completely exclude extra sets.
- Sync, backup/export and restore.
- Accessibility, validation, limits and i18n.
- Regression tests proving the isolation rules.

### 5.2 Follow-up, same stored data

- Work totals in Stats: volume, work sets, muscle volume, PR/records.
- Work-based challenges (`pullups`, `pushups`, `volume`, `prs`, `workSets`, `variety`).
- Exercise goals and coach muscle context.
- Optional streak inclusion as a separate setting.

The stored record must contain everything needed for this follow-up from the first release. Do not ship a new schema later if it can be avoided.

### 5.3 Not in scope

- Logging cardio/distance as extra sets. Use the existing Activity sheet.
- Warm-ups, drop sets, cluster/rest-pause, failure flags, RIR/RPE, bands and rest timers in the extra-set editor.
- Adding an extra set to the current active workout. The user can use "Add exercise" in the workout or finish the workout first.
- Text parsing. "Type a workout" already owns the notes-style parser and creates workouts; a separate parser can come later.
- Import from health stores or Strava.
- Sharing extra sets with a friend or exporting them in a shared plan.
- Auto-converting an extra set into a workout.

## 6. Entry points and flow

### 6.1 Entry points

Primary:

- **History**: alongside `Log a past workout` and `Type a workout`, add `Log extra sets`.
- **Day sheet / calendar**: an action `Add extra sets` for that date.
- **Exercise detail**: `Log extra sets`, with the exercise already selected.
- **Home**: a quiet secondary link in the Today area, not a new full card. It must not look like starting a workout.

Do not put this action inside the workout screen's Finish flow. Do not add it to the routine editor.

### 6.2 The sheet

Fields:

1. Exercise picker (required; search; may be prefilled from exercise detail).
2. Date (default today, maximum today, local calendar date).
3. Optional time. It may be empty. If empty, the record is still dated; the save time is kept internally for ordering.
4. Sets editor (at least one set).
5. Optional block note.

The sheet explains the rule from section 4 at the top. On save:

- require an exercise and at least one valid set;
- require no active workout and no active backfill;
- save one block;
- close and show a toast;
- do not navigate into a workout or create a session.

Do not offer "Start workout" from this sheet.

### 6.3 What the user can enter

- **Reps exercise**: reps per set; load if the exercise is loaded; bodyweight stays at zero; assisted exercises use the existing help convention.
- **Timed exercise**: seconds per set.
- **Per-side exercise**: the editor can collect L and R; storage uses the same normalized shape as a workout set (`r` total and `sides.L` / `sides.R`). The UI may show "per side".
- **Cardio/distance exercise**: not offered here; direct the user to `Log activity`.
- **Custom exercise**: supported like any other exercise in the picker.
- **No warm-up flag and no intensifier controls.** Every stored row is a work set.

The editor should reuse the workout set controls where possible, but not show rest, tempo, RPE/RIR or the set menu in the first release.

### 6.4 Grouping

One save creates one **block**: one exercise, one date, one or more sets, optional time and note.

- Logging the same exercise again later on the same day creates a second block. Do not auto-merge blocks.
- The day view groups blocks by exercise for readability, showing each block's time/note and the total sets.
- If time is empty, blocks keep their save order; the UI must not invent a time label.

Why not merge automatically: the two blocks may be different times, notes, or loads. A later edit should not have to guess which block it changes.

### 6.5 Edit and delete

- Edit opens the same sheet with the block's fields.
- Changing the exercise, date, sets, or time recalculates work-lens readers.
- Delete removes the block from every view and recovery. A confirmed delete may show Undo if the app already has a safe undo pattern; otherwise confirm.
- Editing an extra block never changes a workout, routine or target.
- Undo and sync must not resurrect a deleted block.

## 7. Data model

Working names, to be finalized with implementation:

```js
S.extraLogs = {
  '<log-id>': {
    d: 'YYYY-MM-DD',        // local calendar date; the grouping key
    at?: 1760000000000,      // optional epoch ms; must fall on d in the user's local day
    exId: '0025',            // catalogue or custom exercise id
    n?: 'Bench press',       // display-name fallback if the custom exercise is deleted
    sets: [                  // at least 1; no `done` field; every stored row is done
      { w: 60, r: 8 },
      { w: 60, r: 8, note?: 'paused at the bottom' },
      { sec: 45 }            // a timed hold
      // per-side rows use the workout shape: { w, r, sides: { L: {w,r}, R: {w,r} } }
    ],
    note?: 'between meetings',
    src?: 'manual' | 'import' | 'mcp',
    _ts: 1760000000000
  }
}
```

Rules:

- `S.extraLogs` is a map, like `S.activities` and `S.recoverySessions`, so a stamped map merge and tombstones work naturally.
- A cleared entry is `{ _ts }`. Never delete the key silently.
- `d` is authoritative for the day. `at` is optional and is only displayed as time when present. If `at` and `d` disagree in the local day, reject the edit at the boundary; do not shift the user's day silently.
- `sets` uses the existing workout row model for reps, holds and per-side rows. Values obey the same limits as `log-workout.js` (`LOG_LIMITS`) and the same unit conversion rules. The block is never a cardio set.
- `note` uses the existing note length limit. Per-set note is allowed in storage; the first UI may expose only the block note.
- `n` is only a fallback name snapshot. If the exercise still exists, display its current name.
- Max 50 sets per block, following `LOG_LIMITS.maxSets`. The sheet rejects an empty set list.
- IDs are stable client-generated ids. A retry after a network timeout must not create a second block.
- `src` is reserved for future import/MCP writers. Manual entry uses `manual`.

### 7.1 Why not `S.activities`?

`S.activities` means sport outside the gym: duration and distance, no sets. Extending it with a `kind` and a sets array would force every activity reader, recovery calculation, CSV export and sport UI to branch, and would make the user-facing word "activity" mean two things. Reuse the **sync pattern**, not the entity.

### 7.2 Why not `S.workouts` with a flag?

Because dozens of readers currently treat every `workouts` item as a session: streak, Home, Stats, recent workouts, routine completion, progression, finish summaries, PR history, coach payload, sharing, exports. A hidden flag would create a permanent risk of a missed reader and a second definition of "workout". The new map is safer and testable.

## 8. Counting and impact matrix

Legend: yes = included; no = excluded; opt = only with the existing or a new explicit setting.

| Surface | Workout | Activity | Recovery session | Extra sets |
|---|---|---|---|---|
| `S.workouts` / workout count | yes | no | no | **no** |
| Streak | yes | opt (`activityStreak`) | opt (`recoveryStreak`) | **no** (later: separate opt-in) |
| Weekly routine completion, queue, plan day | yes | no | no | **no** |
| "Recent workouts", Home "logged today", History header count | yes | no | no | **no** |
| Routine/programme progression and next target | yes | no | no | **no** |
| Finish summary "last time" / "Next time" | yes | no | no | **no** |
| `lastEntryFor`, `lastRowFor`, `exWeights` prefill | yes | no | no | **no** |
| PR / e1RM / records (work lens) | yes | no | no | **yes** |
| Lifetime/period training volume, work sets, muscle volume (work lens) | yes | no | no | **yes** |
| Recovery / fatigue | yes | yes (`activityRecovery`) | no | **yes** |
| Work-based challenges: reps, volume, PRs, sets, muscles, variety | yes | no | no | **yes** |
| Session challenges: workouts, weeks, morning, weekend, max week | yes | no | no | **no** |
| Day sheet / calendar | yes | yes | yes | **yes, separate label** |
| History search | yes | yes | yes | **yes** |
| Share workout / share plan / finish share | yes | no | no | **no** |
| JSON backup and restore | yes | yes | yes | **yes** |
| Workout CSV export | yes | no | no | **no** (separate extra-set CSV if export is added) |
| Coach workout history / progression | yes | no | no | **no** |
| Coach muscle/recovery context | yes | yes | no | **yes in work-lens follow-up** |
| Exercise detail charts and history | yes | no | no | **yes, marked Extra** |
| `Stats` "Workouts" and "This month" counts | yes | no | no | **no** |
| `Stats` "Lifted in total" volume | yes | no | no | **yes, with a breakdown** |

The distinction matters in two places:

- **Exercise detail** may show a combined chart and a list labeled "Extra sets". It must not make the chart look like a workout count.
- **Stats** can say "Lifted in total" while the Workouts tile stays unchanged. If a tile is a count of sessions, it excludes extras; if it is a count of work, it includes them. The label must tell the user which it is.

### 8.1 Planning rules

- `sessionsFor`, `nextPrescription`, `applyPrescription`, `buildPlannedEntry` and the routine update path never read `S.extraLogs`.
- A progression policy must not learn from extra sets. The user may have done 50 push-ups at home and still follow the gym double-progression schedule.
- "Update routine" never offers changes caused by extra sets.
- Finish "Last time" compares workouts only. Exercise history can still show extra blocks.
- A planned exercise in the queue remains unfinished on a day where the user logged only extra sets.
- `S.active` is not created and no rest timer, auto-hold, rest-pause or set menu state is involved.

### 8.2 Work-lens rules

- Work totals include all extra-set work rows, using the same bodyweight, per-side, assisted and warm-up rules as workouts. Extra rows are never warm-ups.
- PR/e1RM use the same existing rules. An extra set cannot create a record through a different formula.
- Recovery includes extra blocks as stimuli. With no start/end, use the optional `at`; without it use local noon for that date, the same convention as activities. This keeps a 23:50 set on the right day.
- Cap a single block's recovery contribution the same way a workout is capped, so a 50-set typed block cannot produce an absurd fatigue map.
- Work-based challenges include the work; session-based challenges do not.

## 9. Edge cases and required behaviour

| Case | Required behaviour |
|---|---|
| No sets entered | Save disabled. No empty block is stored. |
| Unknown exercise name | No free-text creation. Use the picker; a custom exercise must be created through the normal custom-exercise flow. |
| Exercise was deleted later | Keep the log; display the saved `n` fallback and a `Deleted exercise` hint. Do not crash or drop the block. |
| Exercise renamed | Show the current name if it exists; the log stays attached by id. |
| Two blocks, same exercise, same day | Both allowed; no automatic merge. Day view groups them visually. |
| Time omitted | Date-only display; `at` absent; order by save time but do not fabricate a visible time. |
| Future date | Reject. The date field has `max = today`. |
| Invalid date / DST boundary | Validate as a real local ISO date. `d` is the grouping key. A record at 23:59 stays on that day. |
| Today has a planned routine | Extra sets do not mark it done; Home and the queue still show the routine as pending. |
| Today has only extra sets | No workout day, no streak day, no "trained today" workout message. History and day view show the work. |
| Active workout or active backfill | Block with the same guidance as other past logging: finish the current session first. Do not attach silently to the current session. |
| Backdated extra sets | Allowed. They are not a backfill workout; no start/end or routine completion is created. |
| Same extra sets saved twice by double-tap | One block. The save button is disabled while saving; client idempotency and stable ID prevent a duplicate. |
| Offline save, later sync | Block syncs by id. A failed retry does not duplicate it. |
| Same block edited on two devices | Last-write-wins for the block, using `_ts`, in line with other stamped maps. The conflict must not merge half of one block's sets into another. |
| Deleted on one device | Tombstone `{ _ts }` syncs; other devices remove it; it is never recreated by a stale write. |
| Delete exercise, keep history | Log remains; exercise deletion is not allowed to cascade-delete training history. |
| Unit switch kg/lb | Store and display through the existing unit rules. Do not silently reinterpret a value. |
| Per-side exercise | L/R weights and reps are stored with the normal side model. One extra block's side rows count as the same work rows as a workout. |
| Timed exercise | Seconds per set; no reps/load controls. |
| Assisted exercise | Help is the load, as everywhere else. It never creates a progression target from extras. |
| Bodyweight/band/assisted exercise | Use the existing work-row rules for volume and recovery; do not invent a new PR formula. |
| Cardio/distance selected | Not an extra set; point to Activity. |
| Warm-up/drop/cluster/rest-pause | Not offered in the extra editor in this release. A plain set only. |
| Huge values or many sets | Reject through the normal limits; show which field is invalid. |
| Long note | Limit with the existing note limit; show a counter or validation message. |
| No workout history | Extra sets still work; History can show an empty workout state plus extra-set rows. |
| Delete all workouts | Does not delete extra sets. "Reset all data" does clear both. |
| JSON backup | Includes `extraLogs` and restores ids, dates, sets, notes, tombstones and `_ts`. Old backups without the key load as empty. |
| Old client / new server | Server and sync must round-trip `extraLogs` without stripping it when an older client pushes a state. Verify this before release. |
| Plan share/import | Does not carry extra sets. Extra sets are personal history, not a routine. |
| Workout share | Does not include extra sets. A shared workout must remain the workout. |
| Search | Finds exercise name and note; results label "Extra sets" so they are not mistaken for workouts. |
| Streak with `activityStreak` | Still only sports. Do not silently count extra sets because the user once opted into activities. |
| Recovery setting off | Existing recovery controls still apply; extra sets follow the same recovery toggle and do not bypass it. |
| Coach | No workout history changes. If muscle context is added later, extra sets may appear there but not in routine progression. |
| A11y | The save button and each block have a meaningful name; the explanation and date are programmatically associated. A block reads as "Extra sets, Bench press, 3 sets, 10 reps". |
| Small screens | The sheet scrolls with the keyboard open; the primary save action remains reachable. |

## 10. Sync, API and storage impact

Follow the same pattern as `S.activities` and `S.recoverySessions`:

- add `extraLogs` to the state default;
- add it to the stamped maps in `frontend/src/lib/sync-merge.js` and the parity copy `api/sync-stamps.js`;
- add it to the API payload/state allowlist and size limits, so a sync round-trip does not strip it;
- include it in the JSON backup/restore path;
- validate the new field in the same way as activities: dates, array length, numeric limits, note length, unknown exercise handling on read;
- keep the server unaware of progression: no routine logic runs on this map;
- do not add a new HTTP endpoint. Existing state sync carries it;
- MCP read/write support is not required for the first release. If added later, the write tool must use the same idempotency and validation rules.

Deletion must use a stamped empty entry, not a missing key. A missing key would look like "never existed" and could be recreated from another device.

## 11. Localization and accessibility

New strings must exist in all 29 locale packs. The pt-BR inheritance fingerprint must be updated as the existing locale test requires. Avoid adding the word "workout" to the title of the action; the explanation may mention workouts.

String candidates:

- `Extra sets`
- `Log extra sets`
- `A few sets outside a workout. They do not count as a workout or change your plan.`
- `Extra sets saved`
- `Add extra sets`
- `Date`
- `Time (optional)`
- `Note (optional)`
- `Extra sets, {0}, {1} sets`

The block summary should use existing set formatting and unit conversion; do not create a second formatter.

## 12. Implementation map

Likely touched areas, not an implementation plan:

- new pure helper/tests, for example `frontend/src/lib/extra-sets.js` and `.test.js`;
- `frontend/src/store/useStore.js` for the default map and persistence;
- a new sheet component or a section in `components/`, opened from `History`, day sheet and exercise detail;
- `frontend/src/views/History.jsx` for the new section/action;
- `frontend/src/sheets.jsx` or the day-sheet component for the action and display;
- `frontend/src/views/Stats.jsx` only for the work-lens follow-up;
- `frontend/src/lib/recovery.js` and every caller that passes history, so extra blocks load the same muscles;
- work-lens readers only: records, exercise history, challenges and goals, with explicit tests for each;
- no changes to `lib/history.js` session readers, `lib/progression.js`, `lib/finish-workout.js`, `lib/finish-compare.js`, `lib/queue.js`, `lib/streak.js` except tests proving exclusion;
- sync parity and API payload tests;
- i18n packs and the pt-BR fingerprint;
- backup/restore and export tests.

The best place for the isolation guarantee is a small set of pure readers with tests, for example:

- `sessionWorkouts(S)` for the session lens (expected: `S.workouts` only);
- `workSetsFrom(S)` for the work lens (expected: workouts plus extra logs);
- never a `workouts` array containing extra logs.

## 13. Acceptance criteria

1. **Log without a session.** Given no active workout, when I log 3 sets of abs for today, then History and the day view show the extra block and `S.workouts.length` is unchanged.
2. **No session effects.** Given that extra block, the workout count, weekly routine progress, Home "logged today", streak and "Recent workouts" do not change.
3. **No plan effects.** Given a routine for pull-ups, logging extra pull-ups does not change the next pull-up target, the finish summary, "Update routine", queue, or `lastEntryFor`.
4. **Work is visible.** Exercise history shows the extra block labeled Extra, and recovery/fatigue reflects the abs/pull-up work.
5. **Multiple blocks.** Logging pull-ups twice on one day creates two blocks, both visible, with no merge; editing one leaves the other unchanged.
6. **Past date.** An extra block on a past day appears on that day, not today; no future date can be entered.
7. **Active workout.** With a workout active, the log action is blocked with a clear message and no parallel log is created.
8. **Edit/delete.** Editing sets and deleting a block updates History, exercise history and recovery; deletion survives a reload and sync.
9. **Sync.** A block created on one device appears on another; a delete on one device removes it everywhere; a retried save does not duplicate it.
10. **Backup.** A JSON backup containing extra logs restores them with dates, sets, notes and ids; an older backup without the field still opens.
11. **Deleted custom exercise.** The block remains readable with its fallback name, and no crash occurs.
12. **Units and types.** kg/lb, bodyweight, assisted, timed, per-side and custom exercise cases display and count consistently.
13. **Limits.** Empty sets, invalid date, too many sets or out-of-range values are rejected with a clear field error.
14. **No false streak.** Even with `activityStreak` on, extra sets alone do not increase the streak.
15. **No regression.** Existing workout, routine, progression, finish, share, CSV and Coach tests continue to pass.

## 14. Open decisions for the team

These do not block the core entity, but must be answered before the follow-up work:

1. **Work-total visibility**: show extra sets in `Stats` from the first release, or ship History/recovery first and add Stats in the next release? Recommendation: ship the stored record and History/recovery first; add work totals only when all work-lens readers can be updated together.
2. **PR/record behavior**: include extra sets in PRs and records? Recommendation: yes in the target model, using the same rules as workouts; no new "home PR" formula. If the first release does not include work totals, keep the data ready and add PRs with the work-lens release.
3. **Streak opt-in**: a separate `extraSetsStreak` setting later, or never count? Recommendation: never by default; do not overload `activityStreak`.
4. **Coach**: whether extra work appears in the Coach's muscle context. Recommendation: work-lens context later, never in progression or routine updates.
5. **Label**: `Extra sets` versus `Quick sets`. Recommendation: `Extra sets`; it explains the semantics and avoids implying a workout.
6. **Active workout shortcut**: later, offer "Add to current workout" as an explicit second action. Do not merge it silently now.

## 15. Product success criteria

Without adding telemetry, success is visible in user behavior and in invariants:

- a user can record three sets in one sheet without creating a workout;
- the number of workout days, streak and routine completion do not increase from extra sets;
- a loaded home set does not change a gym target;
- recovery and exercise history show the work;
- a block can be corrected or deleted without residue on other devices;
- no existing workout, routine, progression or finish flow changes behaviour.

## 16. Release slicing

**Slice 1 (core request)**

- entity, store default, validation and limits;
- sheet and History/day view;
- exercise detail listing;
- recovery inclusion;
- sync, backup, i18n, accessibility;
- isolation tests for session and plan lens.

**Slice 2 (work totals)**

- Stats work totals and labels;
- PR/records and exercise charts;
- work-based challenges and exercise goals;
- Coach muscle context if desired.

Slices must not change the meaning of "workout" between releases. Extra logs stored in Slice 1 are already included in work totals when Slice 2 ships.
