# Owner decision packet — Phase B (B07–B15)

Investigation only. Nothing in this packet approves, changes, or schedules any
behaviour; each section ends with the exact question the owner answers.
Code citations were read at the checked-out branch
`mimo/opengym-engineering-continuation`. Where the ledger
([CAPABILITIES.md](../CAPABILITIES.md), [NEXT-STEPS.md](NEXT-STEPS.md)) disagrees
with the code, the code wins and the section says so.

Ledger sections covered: CAPABILITIES 4b (D1–D19 plus the five 2026-12-09
browser-check questions), 4c, 4d, 4e, and NEXT-STEPS section 0 / 0a.

How to use this packet: read one section at a time, answer its question, then
fill the [answer table](#answer-table) at the end in one pass.

- [B07 — Stats versus History](#b07--stats-versus-history)
- [B08 — Gear lifespan in hours](#b08--gear-lifespan-in-hours)
- [B09 — Shared routine variants A–D](#b09--shared-routine-variants-ad)
- [B10 — Programme weeks by sessions](#b10--programme-weeks-by-sessions)
- [B11 — Records for excluded exercises](#b11--records-for-excluded-exercises)
- [B12 — Imported runs and monthly goals](#b12--imported-runs-and-monthly-goals)
- [B13 — Uploaded activity titles](#b13--uploaded-activity-titles)
- [B14 — Dead-code and legacy-data clean-up](#b14--dead-code-and-legacy-data-clean-up)
- [B15 — Earlier decisions that stay closed](#b15--earlier-decisions-that-stay-closed)
- [Answer table](#answer-table)

---

## B07 — Stats versus History

### 1. Current behaviour (verified)

Two screens show the same workout with different numbers, through the same
component with different inputs:

- Stats reads the log through `countedS(raw)`
  (`frontend/src/views/Stats.jsx:656-657`). Its “Recent workouts” rows
  (`frontend/src/views/Stats.jsx:1002`, rendered at
  `frontend/src/views/Stats.jsx:1198-1201`) come from the counted log.
- History reads the raw log (`frontend/src/views/History.jsx:37-38`) and
  renders the same `WorkoutRow` (`frontend/src/views/History.jsx:60`).
- `WorkoutRow` (`frontend/src/sheets.jsx:4555-4566`) prints `setsDone(w)` and
  `sessionVolume(w, st)` from the workout object it is handed, so the counted
  copy shows fewer sets and less volume than the raw copy. The ledger’s
  example (10 sets / 0 kg vs 15 sets / 2,125 kg) is this mechanism.

The two counting layers differ in one more way the ledger does not mention:

- `countedWorkouts` (`frontend/src/lib/counted-log.js:31-46`) drops a workout
  left with no counted entry entirely (`:42` `if (!left.length) continue`).
- `statsWorkouts` (`frontend/src/lib/stats-exclude.js:55-77`) keeps such a
  workout, empty, and recomputes its `vol` (`:69-71`), because “the workout
  was done, so workout counts and streaks still count it” (`:15-16`).

Every statistical reader already uses the excluded view: the report
(`frontend/src/lib/report.js:222` `statsS`), the printed report
(`frontend/src/lib/report-print.js:306` `statsPrs`), Coach insights
(`frontend/src/lib/coach-insights.js:98`), the Coach demo
(`frontend/src/lib/coach-demo.js:137`), the share/workout cards
(`frontend/src/lib/share-card.js:103`,
`frontend/src/lib/workout-card.js:47`), month story
(`frontend/src/lib/month-story.js:83`), Wrapped
(`frontend/src/lib/wrapped.js:159,297`), plateaus
(`frontend/src/lib/plateaus.js:63,94`), strength levels
(`frontend/src/lib/strength-level.js:128`), favourite lifts
(`frontend/src/lib/fav-lifts.js:29`), period goals
(`frontend/src/lib/period-goals.js:130`), challenges
(`frontend/src/lib/challenges.js:170`), anniversaries
(`frontend/src/lib/anniversaries.js:69`), muscle targets
(`frontend/src/lib/muscle-targets.js:49`), webhooks
(`api/integrations/events.js:28`), and trainer projections
(`api/trainers/projections.js:24-25,173-175,204`). What stays factual:
History, the workout’s own page, the exercise history sheet, progression,
recovery/fatigue (`frontend/src/lib/stats-exclude.js:21-23`,
`frontend/src/lib/counted-log.js:19-20`).

### 2. Proposed direction (proposal, not approval)

- History stays the factual record: every set, every kilo, always.
- Stats shows only statistically eligible work, and says what it left out: a
  per-row “excludes N sets left out of statistics” line on Recent workouts,
  plus recorded-vs-counted totals on the workout detail
  (`sessionVolume` raw vs counted).
- Exclusions stay visible where they already are (the “Left out of
  statistics” marks in `frontend/src/sheets.jsx:2023,4262-4263` and
  `frontend/src/views/Workout.jsx:1056-1058`).

### 3. Compatibility

- Must not change: stored workouts, `w.vol`, `w.prs`, History output,
  progression, recovery. All of these already ignore or preserve the raw log.
- No version field or migration needed: the counted view is computed at read
  time (`statsS`, `countedS`); nothing new would be stored.
- Risk: unifying the two “empty workout” rules (drop vs keep) would change
  Stats workout counts; keep both rules as they are unless the owner picks
  one.

### 4. Tests that would be written

- `frontend/src/views/Stats.recent-counted.test.jsx`: Recent-workouts row
  shows counted sets/volume and the exclusion note; pins the divergence.
- `frontend/src/lib/counted-log.empty.test.js`: pins drop-vs-keep for the
  two layers so a later change is deliberate.
- `frontend/src/lib/report.counted.test.js`: recorded vs counted totals on
  the detail sheet.
- `api/test/trainer-projections-stats.test.js`: trainer weekly volume and
  lifts still exclude; the workout log still lists.

### 5. Size and blockers

Size **S**. Blocked only on this decision.

### 6. Question for the owner

> **B07:** Keep History factual and Stats counted, with the exclusion shown on
> each Stats row — yes, or should both screens show the same (factual)
> numbers? Answer **KEEP-DIVERGENT** or **UNIFY-FACTUAL**.

---

## B08 — Gear lifespan in hours

### 1. Current behaviour (verified)

- Stored shape (`frontend/src/lib/gear.js:6-7`): `startKm`, `lifeKm`, `from`,
  `sport`, `retired`, stamped per entry. Distances in km so unit switches
  convert nothing (`:18-20`).
- Reader (`frontend/src/lib/gear.js:52-68` `readGear`) drops unknown fields;
  `kmOf` (`:43-46`) clamps to (0, 100000).
- Totals (`frontend/src/lib/gear-totals.js:24-44` `gearTotals`) already sum
  **both** km and minutes per gear (`{ km, min, n }`); `gearSummary`
  (`:50-58`) adds `startKm`. Time is collected but has no life to compare
  against.
- Display (`frontend/src/components/Gear.jsx:26-28` `gearLine`) shows
  “{done} of {life}” only for distance; the edit sheet writes `startKm` /
  `lifeKm` (`:62,121`).
- Pickers: `GearChips` on the activity sheet
  (`frontend/src/components/ActivitySheet.jsx:116`) and the workout sheet
  (`frontend/src/sheets.jsx:4399`); link stored as `gear: '<id>'` on the
  session, validated by `gearIdOf` (`frontend/src/lib/gear.js:49`).
- Sync: `gear` is in `STAMPED_MAPS` on both sides
  (`frontend/src/lib/sync-merge.js:101`, `api/sync-stamps.js:235,248`);
  removal is a stamped empty entry, so unknown fields on a surviving entry
  merge entry-by-entry.
- Import/export: CSV carries gear **by name** on workout rows
  (`frontend/src/lib/export-csv.js:99-104`) and activity rows (`:215-223`);
  the importer ignores the column, so no totals depend on it.
- MCP `list_gear` (`mcp/src/tools.js:821-838`) reports `distance_km`,
  `time_min`, `starting_km`, `expected_life_km` — time present, life in km
  only.

### 2. Proposed direction (proposal, not approval)

Add optional `startMin` / `lifeMin` (minutes, same “own number, no verdict”
rule as `lifeKm`) beside the km fields. `gearLine` shows “{min} of {life}”
when an hours life is set, the km line when a km life is set, both when both
are set; totals and stored values untouched.

### 3. Compatibility

- Must not change: existing `km`/`min`/`n` totals, `startKm`/`lifeKm` values,
  CSV shape, MCP field names.
- Backwards-compatible readers: older apps ignore unknown `*Min` fields
  (their `readGear` already drops unknown fields), and older sync sides pass
  stamped entries through. No version field or migration needed; additive
  optional fields only.
- MCP: add `starting_min` / `expected_life_min` (or hours) as new optional
  keys; never rename `expected_life_km`.

### 4. Tests that would be written

- `frontend/src/lib/gear.hours.test.js`: `readGear`/`withGear` round-trip of
  `startMin`/`lifeMin`; old readers drop them; totals unchanged.
- `frontend/src/components/Gear.hours.test.jsx`: line shows hours life,
  both, or neither.
- `frontend/src/lib/sync-merge.gear-hours.test.js`: an hours-life entry
  merges entry-by-entry across devices.
- `mcp/test/list-gear-hours.test.js`: new keys present, old keys identical.

### 5. Size and blockers

Size **S**. Blocked only on this decision (field names: minutes vs hours).

### 6. Question for the owner

> **B08:** Add an optional gear lifespan in hours (`startMin`/`lifeMin`)
> beside the km life, with old apps ignoring it — yes or no? Answer **YES**
> or **NO**.

---

## B09 — Shared routine variants A–D

### 1. Current behaviour (verified)

- Model (`frontend/src/lib/routine-variants.js:5`): `routine.variants =
  [{ id, name, ex }]`; the routine’s own `ex` is variant A (`:6-7`); at most
  4 (`MAX_VARIANTS`, `:28`); sessions record non-A in `w.variants[rid]`
  (`:12-15,88-98`).
- Plan files carry variant A only: `buildPlanBundle`
  (`frontend/src/lib/plan-share.js:295-324`) writes `ex: (r.ex||[]).map(...)`
  (`:303`) and never `r.variants`. The parser (`parsePlan`, `:347-420`)
  spreads unknown routine fields through (`:359-360` `{...r, ex...}`), so a
  `variants` array would survive parsing today but `mergePlan` (`:470-500`)
  rebuilds routines with `ex` only (`:500`) and would drop it.
- Links carry variant A only: `routineLinkBundle`
  (`frontend/src/lib/routine-link.js:104-121`) builds a plan bundle of
  `[routine]`; limits are `LINK_FMT=1` (`:24`), `MAX_LINK=2000` (`:27`),
  `MAX_PAYLOAD=16000` (`:29`), `MAX_JSON=256KB` (`:30`); oversize falls back
  to a plan file, with a slim-customs retry (`:171-186`).
- Print carries variant A only: routine HTML iterates `r.ex`
  (`frontend/src/lib/plan-share.js:629-743`) and filters on `r.ex`
  (`:789,792`).
- Other readers see A only by design: the Coach and MCP
  (`frontend/src/lib/routine-variants.js:7`), the Coach validator
  (`api/coach/core/validate.js` rebuilds `ex` per slot, `:622`), MCP
  routine tools (no `variants` key found).

### 2. Proposed direction (proposal, not approval)

Versioned format, additive: `opengym_plan: 1` files gain an optional
per-routine `variants: [{ name, ex }]` (cleaned with the same `cleanEx`;
unit conversion applied to each variant’s `ex`). Readers: new apps import
all variants; old apps ignore the key and import A (their `mergePlan`
rebuild keeps `ex`). Links: same key inside the bundle while under
`MAX_LINK`, else the existing file fallback must carry it. Print: one
section per variant (A–D headings). Hard rule: B–D are never silently
discarded — an importer that cannot represent them refuses with a message
naming the variants, or imports A and says so.

### 3. Compatibility

- Must not change: `PLAN_FMT=1` semantics for A; old readers must still open
  new files and get exactly today’s A.
- Precedent for additive versioning: programmes ride as `programme_fmt`
  (`frontend/src/lib/plan-share.js:40-42`); a `variants_fmt` key (or a
  `PLAN_FMT=2` with a v1 reader path) follows the same pattern.
- Migration: none for stored data (variants already stored); only the
  share/print/link writers and `mergePlan`/`readRoutineBundle` change.
- Link size: variants multiply payload; the `tooLong → file` path
  (`frontend/src/lib/routine-link.js:171-186`) must stay the guarantee.

### 4. Tests that would be written

- `frontend/src/lib/plan-share.variants.test.js`: bundle carries B–D; old
  reader (simulated: strip `variants`) gets A identical to today; never
  silent-drop (refuse-or-warn pinned).
- `frontend/src/lib/routine-link.variants.test.js`: small variants fit the
  link; large ones fall back to file with variants intact.
- `frontend/src/lib/plan-share.print-variants.test.js`: printout has one
  section per variant.
- `api/test/coach-validate-variants.test.js`: validator preserves or
  explicitly drops variants (pinned, not silent).

### 5. Size and blockers

Size **M**. Blocked on this decision plus the B07-style wording for the
“variants not carried” warning.

### 6. Question for the owner

> **B09:** Carry routine variants B–D in plan files, links (or file fallback)
> and print with a versioned additive format, never silently discarded — yes
> or no? Answer **YES** or **NO**.

---

## B10 — Programme weeks by sessions

### 1. Current behaviour (verified)

- Two advance modes (`frontend/src/lib/programmes.js:152-153` `advanceOf`):
  `calendar` (default; every programme from before R7) and `sessions`.
- A sessions week asks for `sessionsPerWeek`
  (`frontend/src/lib/programmes.js:159-163`): every routine of every weekday
  (or every loop session once round), counting repeats — a week with A, A, B
  asks for 3.
- Counting (`sessionsSince`, `:246-256`): each finished workout counts once
  **per programme routine in it** (`:253`); repeats count; other routines
  don’t; deleted workouts stop counting (weeks can step back); backfilled
  workouts count by the day/time they happened; the mark (`from`) bounds the
  window (`:232-237`).
- The ledger’s example is confirmed: 5×5 A twice plus B ends a 3-session
  week though C was never done — any N sessions count, per-routine identity
  beyond “is it one of ours” is not required.
- Week math (`programmeStatus`, `:266-300`): `week = from.week +
  floor(n / of)`; `sessions: { done, of }` while running.
- Repeat/pause/reschedule: `repeatWeek` (`:398-410`) restarts the week from
  now; pause/resume rewrite the mark (`:352-373`); `setProgrammeAdvance`
  (`:417-434`) keeps a running programme on its week when the mode changes.
- The Coach reads a hand copy
  (`api/coach/core/programme-week.js:1-7`) held by a parity test
  (`frontend/src/lib/programme-week-parity.test.js`).
- Progression is per exercise/routine and session-based already
  (`sessionsFor`, `frontend/src/lib/progression.js:406`; variant lines in
  `frontend/src/lib/routine-variants.js:135-147`), so programme counting
  does not drive progression numbers.
- Ledger wording claim (“the on-screen text reads as if each is needed”):
  partially verified — `programmeChip` (`:469-475`) shows “Week W of N” and
  a `{done, of}` pair exists, but the exact sessions-facing copy was not
  traced to a single line in this pass.

### 2. Proposed direction (proposal, not approval)

Count each planned session, not any N: a sessions week ends when every
scheduled routine has been done its scheduled number of times (repeats of A
cover A’s slots only; skipped sessions wait; substitutions count when the
logged routine is the scheduled one; rescheduled workouts count by
scheduled-routine match). Legacy programmes keep any-N unless migrated or a
per-programme setting opts in.

### 3. Compatibility

- Must not change: calendar mode, existing sessions runs’ current week,
  progression, the Coach parity copy (both sides change together or not at
  all).
- Needs: a per-programme setting or format marker (e.g.
  `advance: 'sessions-each'`), so old apps keep any-N; a migration offered,
  never forced, that recomputes the mark under the new rule.
- Edge cases to pin: merged A+B sessions (count one each, as today),
  deleted workouts (week steps back, as today), routines removed from the
  programme (shrink `of`, as `sessionsPerWeek` already does by filtering to
  existing routines).

### 4. Tests that would be written

- `frontend/src/lib/programmes.each-session.test.js`: A,A,B with A,A,A done
  stays in week; A,A,B done advances; skips wait; substitutions and
  reschedules pinned.
- `frontend/src/lib/programmes.legacy-any-n.test.js`: old programmes keep
  any-N; opt-in setting migrates the mark explicitly.
- `frontend/src/lib/programme-week-parity.each.test.js`: Coach copy agrees
  on the new rule.
- `frontend/src/views/Programmes.sessions-copy.test.jsx`: the week line
  names what is missing (“B ×1 to go”) rather than a bare count.

### 5. Size and blockers

Size **M**. Blocked on this decision; copy review for the new week line.

### 6. Question for the owner

> **B10:** Should a sessions-counted week require each planned session
> (repeats cover only their own slots), with legacy programmes keeping any-N
> unless migrated — yes or no? Answer **YES-EACH** or **NO-ANY-N**.

---

## B11 — Records for excluded exercises

### 1. Current behaviour (verified)

One consistent rule in most places, with one deliberate exception:

- Excluded exercises earn no live trophies, hints, or session ranks:
  `recordBaseline` returns empty (`frontend/src/lib/set-records.js:68-70`),
  `sessionRank` returns null (`:302-303`).
- Stored `w.prs` are filtered at every reader via `statsPrs`: workout card
  (`frontend/src/lib/workout-card.js:47`), share card
  (`frontend/src/lib/share-card.js:103`), printed report
  (`frontend/src/lib/report-print.js:306`), Coach insights
  (`frontend/src/lib/coach-insights.js:98`), Coach demo
  (`frontend/src/lib/coach-demo.js:137`), webhooks
  (`api/integrations/events.js:28`), trainer projections
  (`api/trainers/projections.js:24-25`), trainer key lifts (`:204`
  exclusion-filtered input), workout rows and detail sheets
  (`frontend/src/sheets.jsx:4258,4564`), the finish path
  (`frontend/src/lib/finish-workout.js:123`,
  `frontend/src/lib/log-workout.js:366,371`). Stored `w.prs` themselves are
  never rewritten.
- The exception (ledger confirmed): the exercise’s own history still shows
  its rep-record table — `repRecordTable`
  (`frontend/src/lib/set-records.js:250-274`) has no exclusion check, and the
  history sheet calls it with the raw store (`frontend/src/sheets.jsx:2002`
  table, `:2107` “how close” best). The sheet does mark the exercise
  “Left out of statistics” (`:2023,4262-4263`).
- Not fully traced in this pass: `motionRecordList`
  (`frontend/src/lib/motion-records.js:150`) — whether the hold/distance/
  duration/pace lists check exclusion needs one read before implementation.

### 2. Proposed direction (proposal, not approval)

One policy: historical rep records remain visible as facts **inside the
excluded exercise’s own history only**, labelled “Left out of statistics”;
the exercise contributes to no global PR, ranking, Coach insight,
statistical summary, trainer key lift, or webhook record anywhere else
(which is already the behaviour — it would be pinned, not built).

### 3. Compatibility

- Must not change: stored `w.prs`, History, the rep table’s facts.
- No version field or migration: all filtering is at read time.
- If the owner instead wants the rep table hidden too, that is a display
  toggle on `ExerciseHistory`, still with no stored change.

### 4. Tests that would be written

- `frontend/src/lib/set-records.excluded-policy.test.js`: baseline empty,
  rank null, rep table still factual, motion lists pinned either way.
- `frontend/src/sheets.excluded-records.test.jsx`: history shows table +
  label; rows/detail show no PR badge.
- `api/test/trainer-projections-prs.test.js`: excluded ids in no flag, lift,
  or `prs` projection.
- `api/test/webhook-records-excluded.test.js`: no webhook record for an
  excluded exercise.

### 5. Size and blockers

Size **S**. Blocked only on this decision (and the one-line
`motionRecordList` verification, done during implementation).

### 6. Question for the owner

> **B11:** Keep rep records visible only inside the excluded exercise’s own
> history (labelled), and out of every global PR, ranking, insight and
> summary — yes, or hide them there too? Answer **KEEP-LOCAL** or
> **HIDE-EVERYWHERE**.

---

## B12 — Imported runs and monthly goals

### 1. Current behaviour (verified)

- A “Workouts” period goal without an activity counts `S.workouts` only:
  `periodTotals` (`frontend/src/lib/period-goals.js:127-160`) increments
  `workouts` for workouts (`:135-137`); imported/manual activities go only
  into the per-activity cardio map (`:152-157`). `goalDone` (`:163-169`)
  returns `T.workouts` without a kind, `c.n` (workouts + activities of that
  kind) with one. The ledger (“monthly Workouts goal does not count imported
  runs”) is confirmed for the plain goal; a run-kind goal does count them.
- Weekly cardio goals count both: `cardioWeekTotals`
  (`frontend/src/lib/cardio-goals.js:91-122`) adds workout cardio (`:99-113`)
  and activities (`:114-120`), one session each (`n`).
- Classification: activities live in `S.activities`, never `S.workouts`
  (`frontend/src/lib/activities.js:1-3`); sports map to cardio kinds via
  `kindOfSport` (`frontend/src/lib/cardio-goals.js:57-58`; yoga/climb/other
  count nowhere); Hevy/Strong sport-only sessions split out by name
  (`splitSportWorkouts`, `frontend/src/lib/activities.js:409-426`).
- Duplicate credit prevention: import ids are content fingerprints, so
  re-import is the same entry (`mergeImportedActivities`, `:429-441`, skips
  known ids; health-store merge `:301-314` likewise); health reads skip
  sessions overlapping a logged workout (`overlapsWorkout`, `:270-276`,
  via `activityFromHealth`, `:285-295`); removals are stamped empty entries
  never revived.
- Strength vs activity separation already exists: cardio minutes/sessions of
  one activity vs plain workout counts are different goals (`kindsFor`,
  `frontend/src/lib/period-goals.js:52`).

### 2. Proposed direction (proposal, not approval)

Keep strength goals distinct from activity goals: plain “Workouts” /
“Duration” / “Volume” goals keep counting workouts only; activity-kind goals
keep counting both (they already do). Add an explicit opt-in “all-activity”
target for users who want one number, rather than changing any default.

### 3. Compatibility

- Must not change: current goal counts for existing goals, `periodTotals`
  shape, cardio weekly sums.
- Needs: a new goal flag (e.g. `scope: 'all-activity'`) read only by new
  code; old apps ignore it and show the workouts-only number — acceptable
  only if the flag is additive and clearly labelled; otherwise gate on the
  decision.
- No migration: existing goals keep their meaning bit-for-bit.

### 4. Tests that would be written

- `frontend/src/lib/period-goals.scope.test.js`: plain goals ignore
  activities; kind goals include them; `all-activity` includes both;
  duplicates counted once.
- `frontend/src/lib/activities.overlap.test.js`: health import overlapping
  a workout creates no double credit (already true; pinned).
- `frontend/src/components/PeriodGoals.scope.test.jsx`: the opt-in reads
  unambiguously; no silent recount of old goals.

### 5. Size and blockers

Size **S**. Blocked only on this decision.

### 6. Question for the owner

> **B12:** Keep strength and activity goals distinct, adding an explicit
> opt-in all-activity target — yes, or should plain goals count everything?
> Answer **KEEP-DISTINCT** or **COUNT-ALL**.

---

## B13 — Uploaded activity titles

### 1. Current behaviour (verified)

- Today a run collected from the upload address has **no title** (ledger
  confirmed). Mechanism: inbox files are named by kind only —
  `inboxFile` (`frontend/src/lib/activity-inbox.js:27-34`) names them
  “.gpx”/“.tcx”/“.fit” — and every reader takes the title from the **file
  name**: `trackRecords` (`frontend/src/lib/track-files.js:122-138`, title
  at `:128`), `fitRecords` (`frontend/src/lib/fit-health.js:205-216`, title
  at `:215`), `activityFromPreview`
  (`frontend/src/lib/addon-activity.js:103-119`, title at `:113`).
  Strip “.gpx”’s extension and nothing remains, so no title is stored.
- **Code beats comment here:** `activity-inbox.js:24-25` claims “the session
  keeps the title the file itself gives it”, but no reader parses an
  embedded activity name: `gpxSessions` reads `<name>` only to guess the
  sport (`frontend/src/lib/track-files.js:76` via `:40-44`), TCX reads no
  name at all, FIT reads no session name. Only Health Connect
  (`frontend/src/lib/health-connect.js:101` `r.title`) and CSV
  (`frontend/src/lib/health-csv.js:40` name columns) carry embedded titles.
- Display fallback: `activityName`
  (`frontend/src/lib/activities.js:190-191`) shows the title or the localized
  sport label; titles clamp to 80 chars (`readActivity`, `:82-89`,
  `TITLE_MAX`, `:53`).
- User edits and dedupe are safe: re-import skips known ids
  (`mergeImportedActivities`, `:429-441`; health merge `:301-314`), and ids
  derive from content fingerprints
  (`frontend/src/lib/addon-activity.js:61-66`,
  `frontend/src/lib/track-files.js:130`,
  `frontend/src/lib/fit-health.js:117`) — never from the title — so a new
  title source cannot duplicate or overwrite an edited title.

### 2. Proposed direction (proposal, not approval)

Prefer a valid embedded GPX (`<trk><name>`) / TCX activity name as the
proposed title, filename next, localized sport label as fallback. Treat the
embedded text as untrusted display text (length-clamped, no markup, rendered
through the same escaping as today’s titles); never let it change the id.

### 3. Compatibility

- Must not change: record ids, dedupe, existing titles (only newly imported
  sessions gain titles), the localized fallback.
- No version field or migration: titles are per-entry display text.
- Security: embedded names are stranger data — clamp, strip control chars,
  render escaped (React text today); audit CSV/print paths that interpolate
  titles before shipping.

### 4. Tests that would be written

- `frontend/src/lib/track-files.embedded-title.test.js`: GPX `<name>` /
  TCX name becomes the title; absent/invalid → filename → sport fallback.
- `frontend/src/lib/fit-health.title.test.js`: FIT sessions pinned (name
  or documented absence).
- `frontend/src/lib/activity-inbox.title.test.js`: inbox run keeps the
  embedded title; id unchanged; user-edited title never overwritten.
- `frontend/src/components/ActivitySheet.title-escape.test.jsx`: hostile
  title text renders inert.

### 5. Size and blockers

Size **S**. Blocked only on this decision.

### 6. Question for the owner

> **B13:** Prefer a valid embedded GPX/TCX activity name as the proposed
> title (filename next, localized label fallback), treated as untrusted text
> — yes or no? Answer **YES** or **NO**.

---

## B14 — Dead-code and legacy-data clean-up

Each candidate is proposed independently. Nothing was deleted; “remove”
below means a future change the owner approves per item.

### B14a. `finishWorkoutNow`

- References: defined `frontend/src/sheets.jsx:5406` (`doFinishWorkout`
  alias). **Ledger correction:** it is imported by **four** test files, not
  three — `sheets.backfill.test.jsx:9,141,233,243`,
  `sheets.finish-keep-routine.test.jsx:9,53,70,84`,
  `sheets.finish-share.test.jsx:9,41,56`,
  `sheets.runwalk-level.test.jsx:11,70,95,128` — plus two mocks
  (`views/Workout.freestyle-empty.test.jsx:15`,
  `views/Workout.start-rows.test.jsx:15`). No app (non-test) caller found.
- Runtime usage: none. Test usage: reaches the finish path directly.
- Public interface: none (internal sheet helper).
- Compatibility/rollback: removal changes the module’s exports; tests would
  drive the sheet instead. Rollback: re-add the one-line alias.
- Proposal: remove the export and convert the four test files to the sheet
  path, or keep as a documented test seam. Size **S**.

### B14b. `lib/anim-quality.js`

- References: app runtime imports: none found. The only importer was the
  release script `scripts/media/make-pack-manifests.mjs`, plus its own tests
  (`anim-quality.test.js`, `anim-data-safety.test.js`,
  `pack-manifests.test.js`). Ledger confirmed.
- Runtime usage: none in the shipped app. Test usage: unit tests of pack
  ids/quality choice.
- Public interface: none shipped; the script is release tooling for store
  packs.
- Compatibility/rollback: removing the module breaks the script, so the
  script kept the pack rule and the module went alone. Data retention: none
  (no stored data). Rollback: restore the module and the script's import.
- Proposal: remove module + script + its tests together, only if the owner
  confirms store packs are gone for good (see also B15 media). Size **S**.
- Answered 2026-12-11: **YES**, limited to the unused animation-pack code.
  `lib/anim-quality.js`, `anim-quality.test.js`, `anim-data-safety.test.js` and
  its fixture are gone (branch `mimo/b14b-animation-pack-cleanup`); the release
  script stays, self-contained, and writes the same manifests as before.
  Whether that script still has a use is still an owner question.

### B14c. The “Ended by itself” label

- References: read at `frontend/src/sheets.jsx:5473-5481` (`autoEnded`:
  `'left'` → “when you left the gym”, else “after a quiet spell”; comment
  at `:4373`). Locale strings in all 25 packs (e.g.
  `frontend/src/locales/de.js:5321-5322`).
- **Ledger correction:** the label is not “unused” — no code *sets*
  `autoEnded` any more, but old workouts that carry it still *display* it.
  Removing the strings hides history facts on legacy records.
- Runtime usage: legacy display only. Test usage: none found in this pass.
- Compatibility/rollback: removal drops two keys from every locale pack
  (locale sync churn) and silences legacy marks. Rollback: restore strings
  and the branch.
- Proposal: keep (frozen legacy display), or remove strings + branch
  together. Size **S**.

### B14d. ~119 test-only exports

- References: pattern confirmed by example (B14a; reset hooks across store
  and lib modules). The exact “119 across 80 files” count could not be
  re-run here (no shell in this pass) — treat the number as ledger-carried,
  the pattern as verified.
- Runtime usage: none by definition; risk is merge friction with upstream,
  which is why they were kept (NEXT-STEPS 0a).
- Public interface: internal module exports; some may be imported by
  downstream tooling — each removal needs its own reference check.
- Compatibility/rollback: per-export removal; rollback per file.
- Proposal: do not bulk-remove; approve a per-file rule (e.g. “remove on
  touch”) or leave frozen. Size **S** per batch.

### B14e. Legacy `watch-<uid>.json` files and `db.watchLinks`

- References: `watchFile` defined `api/server.js:270`; deleted with the
  account (`:1568`); `db.watchLinks` filtered only on account delete
  (`:1563`). Counted by `api/scripts/data-manifest.mjs:52`; fixture in
  `api/test/data-manifest.test.js:21`. Nothing reads them — ledger
  confirmed.
- Runtime usage: none. Data retention: they are user data on servers;
  deletion is irreversible without a backup.
- Compatibility/rollback: a cleanup that deletes files needs a server backup
  first and a manifest diff; rollback is restore-from-backup.
- Proposal: leave on disk (delete-with-account already handles it), or run
  a one-shot backed-up purge. Size **S**.

### B14f. Legacy bearer sessions

- References: still accepted and renewed — `sessionOf`
  (`api/server.js:797-799`), renewal past half lifetime (`:2635`, `:1733`),
  paired-phone checks (`:2851`, CSRF shortcut `:899-916`); documented in
  `api/openapi.yaml:20,56-71,562-579`. No route issues new ones (pairing
  routes removed). Tests: `server-token-refresh.test.js`,
  `server-csrf-bearer.test.js`. Ledger confirmed.
- Runtime usage: old paired phones stay signed in until expiry or global
  sign-out.
- Compatibility: removing support signs those devices out — a breaking
  change, announced or versioned.
- Rollback: restore the bearer branches (sessions are stateless HMAC; no
  data migration either way).
- Proposal: keep accepting until a stated end date, or remove now with a
  notice. Size **S**.

### B14 questions for the owner

> **B14a:** Remove `finishWorkoutNow` (tests drive the sheet instead)?
> Answer **YES** or **NO**.
> **B14b:** Remove `anim-quality.js` + `make-pack-manifests.mjs` + its tests?
> Answer **YES** or **NO**. Answered **YES**, but only for the unused
> animation-pack code: the module and its tests go, the release script stays.
> **B14c:** Remove the “Ended by itself” legacy display and its locale
> strings? Answer **YES** or **NO** (default NO — it shows legacy facts).
> **B14d:** Bulk-remove test-only exports, remove-on-touch, or leave frozen?
> Answer **BULK**, **ON-TOUCH**, or **FROZEN**.
> **B14e:** Purge legacy watch files/links (with backup), or leave them?
> Answer **PURGE** or **LEAVE**.
> **B14f:** End legacy bearer sessions now, or keep to an end date? Answer
> **END-NOW**, **KEEP**, or **END-DATE:** + date.

---

## B15 — Earlier decisions that stay closed

No proposal here except preservation. Each item must not be reopened,
reworded, or “approved” by anyone but its named owner-side decider.

### 1. Current behaviour (verified)

- **D19 / R11 / guides:** all 56 exercise guides are `review: 'draft'`
  (CAPABILITIES 2.4; NEXT-STEPS §3 task 10); R11 (common mistakes) waits on
  D19. ADR 0012 (`docs/next/adr/0012-health-content.md`) requires review
  status as data (`:13`), a named human for `reviewed`, no injury/pain
  content without EP15’s reviewer (`:8,20`), and tests holding the line
  (`:15`).
- **Media licensing:** ADR 0009 (`docs/next/adr/0009-media-licence.md`):
  Cloud edition ships without Gym visual media until replacement (A,
  default) or a bought licence filed under `docs/next/licences/` (B,
  `:8-13`); never feed media to a model (`:17`); owner confirms the reading
  with Gym visual in writing (`:26`).
- **Payments:** ADR 0011 (`docs/next/adr/0011-payments-iap.md`): Stripe
  Checkout + portal, web/PWA first (`:8-9`); starting price 3.99/mo or
  29.99/yr **to be confirmed by the owner** (`:22`); exact Pro list not
  decided (`:31-33`); functions exist but no paid tier is offered
  (CAPABILITIES 2.1).
- **Supabase project selection:** cloud build variables unset by default
  (CAPABILITIES §3: `VITE_SUPABASE_URL`,
  `VITE_SUPABASE_PUBLISHABLE_KEY`); no project is named in the repo.
- **Rehab/EP15:** blocked until a licensed PT reviewer is named in writing
  (NEXT-STEPS §3 task 9; ADR 0012 `:4,8`).

### 2–5. Proposal, compatibility, tests, size

None. There is no agent-executable change; any future change in these areas
arrives as its own owner-approved decision with its own packet.

### 6. Question for the owner

> **B15:** Confirm these stay closed with no new reviewer identity, legal
> approval, payment setting, or owner consent invented or assumed — yes or
> no? Answer **YES** or **NO**.

---

## Answer table

| # | Question | Answer |
|---|---|---|
| B07 | Keep History factual + Stats counted with exclusions shown? | **KEEP-DIVERGENT** — answered 2026-12-11. History shows all recorded data; Stats shows only statistically eligible data and says which sets and how much volume it left out. |
| B08 | Add optional gear lifespan in hours? | **YES** / **NO** |
| B09 | Carry variants B–D in files/links/print, never silently dropped? | **YES** / **NO** |
| B10 | Sessions weeks require each planned session? | **YES-EACH** / **NO-ANY-N** |
| B11 | Excluded-exercise records local-only vs hidden everywhere? | **KEEP-LOCAL** — answered 2026-12-11. Records stay inside the excluded exercise's own history, labelled as left out of statistics, and reach no global record, ranking, Coach insight, trainer projection or statistical summary. |
| B12 | Strength/activity goals distinct + opt-in all-activity? | **KEEP-DISTINCT** / **COUNT-ALL** |
| B13 | Prefer embedded GPX/TCX name as proposed title? | **YES** / **NO** |
| B14a | Remove `finishWorkoutNow`? | **YES** / **NO** |
| B14b | Remove `anim-quality.js` + pack script + tests? | **YES, CODE ONLY** — answered 2026-12-11. `lib/anim-quality.js` and its tests are gone; `scripts/media/make-pack-manifests.mjs` stays for the owner to decide on later. |
| B14c | Remove “Ended by itself” legacy display + strings? | **YES** / **NO** |
| B14d | Test-only exports? | **BULK** / **ON-TOUCH** / **FROZEN** |
| B14e | Legacy watch files/links? | **PURGE** / **LEAVE** |
| B14f | Legacy bearer sessions? | **END-NOW** / **KEEP** / **END-DATE:** … |
| B15 | Earlier decisions stay closed, nothing invented? | **YES** / **NO** |

B11 and B07 are implemented on `mimo/phase-b11-b07` (B11 first, both through one shared
exclusion policy in `frontend/src/lib/stats-exclude.js`). Every other question above is still open.

*Ledger discrepancies found (code won): B13 inbox comment vs readers;
B14a four test files, not three; B14c label still displays legacy facts;
B10 on-screen copy only partially traced; B14d count carried, not re-run.*

