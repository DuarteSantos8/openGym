# openGym feature integration roadmap

Date: 2026-12-06. From the ranking
([FEATURE_OPPORTUNITY_RANKING.md](../research/FEATURE_OPPORTUNITY_RANKING.md)) and the spec
([OPENGYM_EVOLUTION_SPEC.md](../architecture/OPENGYM_EVOLUTION_SPEC.md)). There are no dates:
each phase starts when the owner approves it, and each item is one draft PR with its own plan
under `docs/superpowers/plans/`. Agents never merge.

## Summary for the owner

- The audit found no project worth copying wholesale. openGym is already broader than every
  open-source competitor read: 10 progression policies, effort logging, weighted muscle
  credit, an AI Coach, MCP, and imports from nine apps.
- The best value is small: make the progression engine use what openGym already logs (time
  since the last session, effort) and finish #771.
- Nothing in phases 1 to 3 needs a dependency, a schema migration, third-party data or media.
- Two licence questions block the catalogue work in phase 4 and are yours to answer (below).

## Phases

| Phase | Items | Score | Gate | Size |
|---|---|---|---|---|
| 1. Progression and volume engine | O2 layoff reduction, O1 RPE ceiling (#120), O5 hard-set predicate (#771) | 92, 85, 80 | Owner approval; decision D3 | 3 × S |
| 2. Logging and choosing | O4 swap similarity, O3 set shorthand, O13 plateau view | 80, 79, 79 | Phase 1 merged or approved to run in parallel | 3 × S |
| 3. Programming | O12 wave / percentage policy (#70, #153); O14 interval composer (optional) | 76, 72 | Owner approval | M, S |
| 4. Catalogue foundations | O11 replaced-by (enables #656), O6 metadata validation, O10 provenance | 71, 66, 66 | Decisions D1, D2 | S, M (review effort), S |
| 5. Rule-based plan generator | O7 | 70 | O6 done; separate design review | L |
| 6. Imports | O8 Flex, O9 Garmin strength sets | 68, 66 | Sample export files (D5); FIT reader check for Garmin (done, D7). O9 built 2026-12-08 against standard FIT files, O8 against Flex's own exporter (MIT); a real file from each app (D5) is the acceptance test | M each |

Phase 1 can run as three independent PRs, since they touch separate functions. Every PR
carries its tests, the MCP caller check, and the locale strings.

### Round 2 (proposed 2026-12-08; phases 7 to 9 approved and built the same day)

Phases 1 to 6 are built. Round 2 scored 22 more candidates (N1 to N22) from the upstream
backlog and six more projects: [ROUND2_SOURCES_AUDIT.md](../research/ROUND2_SOURCES_AUDIT.md),
[ROUND2_OPPORTUNITY_RANKING.md](../research/ROUND2_OPPORTUNITY_RANKING.md). All are
reimplementations from descriptions or textbook formulas; none needs a dependency, a migration,
third-party data or media.

| Phase | Items | Score | Gate | Size |
|---|---|---|---|---|
| 7. Use what is logged | N1 weight for a reps-and-RPE target, N2 smoothed weight trend and goal date, N4 top-N rank of a set, N6 anniversaries | 86, 86, 82, 81 | Owner approval; D3-style default for N1 (off until chosen) | 4 × S |
| 8. Goals | N3 goals per exercise, N5 favourite lifts on Home | 83, 81 | Owner approval; one new synced field (both sync sides change together) | M, S |
| 9. Session shape | N7 general AMRAP set, N8 choose which session edits go back into the routine | 80, 78 | Owner approval | S, M |
| 10. Rules and scores | N9 sum-of-reps rule, N10 rule preview, N11 video start time, N12 consistency grades, N13 more relative-strength scores | see ranking | **Approved 2026-12-08, built** | 5 × S |
| 11. Universal health-watch connection | N23: one internal model for workouts, heart rate, resting HR, HRV, sleep, steps, weight and body fat; FIT, GPX/TCX, Apple Health, Health Connect / Gadgetbridge and CSV adapters; no Garmin cloud adapter (D15) | owner request | **Approved 2026-12-08, built** (D13 to D17 at their defaults) | L |

N15 (missed attempts kept out of 1RM, records and progression, score 73): **approved 2026-12-08, built.**
A done work set logged at exactly 0 reps is a missed attempt (`lib/workout-model.js` isMissedAttempt;
no new field). It stays in the history and still reads the session as missed, but it is no load
record, heaviest weight, record baseline, month-story record or Coach working weight, and
progression reads a session at the load lifted (at the load tried only when every set was missed).
The 1RM and rep records already left it out. Ruling: a row with no reps entered is not a miss, so
older and imported records read as before.
N14 and N16 to N22 were built the same day at the owner's request (all eight at once; tables below,
after phase 11). D10 is answered for N16.

Phase 7 as built (plans in `docs/superpowers/plans/2026-12-08-*.md`):

| Item | Where | Note |
|---|---|---|
| N1 | `lib/onerm.js` rpePct, `lib/programmes.js` rpeWeight, the progression line | Shows the weight beside a programme's RPE target ("aim for RPE 8, about 95 kg"). It does not set the session's weight, so no D3-style default was needed. |
| N2 | `lib/bodyweight.js` weightTrend, trendLines, goalDate; LineChart `trend`; WeightRate | Smoothed line on Home and Stats, broken after a gap of over 14 days; "At this rate, goal by ..." with a weight goal, none past two years. |
| N4 | `lib/set-records.js` sessionRank, sessionRankText; workout detail | Per lift in a saved workout, with the trophies. Ruling: "#N ever" needs the top 5 and the top half. |
| N6 | `lib/anniversaries.js`; `components/Anniversary.jsx` on the streak card | The first workout and saved weight records, a year or more ago in the last 7 days. |

### Round 3 (proposed 2026-12-09; phases 12 to 15 approved and built the same day, R11 held)

Rounds 1 and 2 are built. Round 3 read seven more projects and what is left of the upstream backlog:
[ROUND3_SOURCES_AUDIT.md](../research/ROUND3_SOURCES_AUDIT.md),
[ROUND3_OPPORTUNITY_RANKING.md](../research/ROUND3_OPPORTUNITY_RANKING.md). Candidates are R1 to R14,
all reimplementations of ideas with no dependency, migration, third-party data or media. Nothing is
built until the owner approves a phase.

| Phase | Items | Score | Gate | Size |
|---|---|---|---|---|
| 12. Read what is logged | R1 rising effort at the same load in the plateau view, R2 workouts by time of day, R4 hold and cardio records, R6 best set on a folded exercise card | 79, 76, 73, 73 | **Approved 2026-12-09, built** (table below). No new stored state | 4 × S |
| 13. Goals and targets | R3 goals for a month or a year, R8 food targets, R9 step and sleep targets | 75, 70, 70 | **Approved 2026-12-09 with D20, built** (table below). R3 is one new synced map; R8 and R9 are plain settings | M, S, S |
| 14. Logging and programmes | R5 log a past workout from text, R7 programme weeks by sessions done, R10 leave an exercise out of statistics | 73, 70, 68 | **Approved 2026-12-09, built** (table below). R7 keeps the calendar as the default; R10 is one new synced map | M, M, S |
| 15. Imported activities | R11 common mistakes, R12 laps of imported runs, R13 gear, R14 upload address | 63, 63, 62, 60 | **Requested 2026-12-09; R12, R13 and R14 built** (table below), R14 with D18. R11 held for D19 | L (review), S, M, M |

Phase 12 as built:

| Item | Where | Note |
|---|---|---|
| R1 | `lib/effort-creep.js` effortAtLoad, effortReadsOf, risingEffort; `lib/plateaus.js` effortCreepOf; `components/PlateausCard.jsx` | "Getting harder at the same weight: RIR 3 → 2 → 0" under the stalled lifts. Rulings: the last 3 sessions in a row on the plateau view's routine line; effort never eases, falls by 2 or more and ends at RIR 1 or harder; load and reps never rise; done work sets at the session's heaviest weight (no warm-ups, missed attempts, back-off sets, recovery blocks); a session with no rating there gives no signal; rep work only, assisted lifts left out; a lift already stalled is not listed twice. RPE profiles read RPE. |
| R2 | `lib/time-of-day.js` (`daypartOf` and `DAYPARTS` moved here, re-exported by `lib/wrapped.js`); Stats, "When you train" | 24 hour bars and the parts of the day for a chosen range (3M by default), "Most often in the evening" unless two parts tie. Rulings: the workout's own start, counted only when it ended at least a minute later (Wrapped's rule); the device's clock; the list Stats already counts; hidden until 5 workouts have a start time. Known gap: a date-only CSV import with a duration gets the made-up 18:00 start and is counted. |
| R4 | `lib/motion-records.js`; `lib/set-records.js`; `components/SetRecord.jsx`; the workout screen, saved workouts and the exercise history's Records list | Longest hold, longest distance, longest duration and best pace (seconds per km, shown per km or mile) earn trophies like rep sets. Rulings: the mode from `modeForSet`; warm-ups, open sets and recovery blocks never count, a value must be above zero; the first session of a mode is a baseline, ties are no record (rounded to a tenth); distance by speed is speed × time; carry metres never meet run metres; splits inside a run and imported activities are out. The "how close to a record" line stays rep work only. |
| R6 | `lib/exercise-history.js` bestSetIn (bestSetFor now uses it); `views/Workout.jsx` `wl-summary` | A folded card reads "3 sets · 70×3": the count and the best set done, written by `setLabel` in the exercise's own unit. Rulings: the comparison is the history's Best set line, so both agree (heaviest then reps, least help when assisted, longest hold, longest cardio); warm-ups and missed attempts never count; recovery blocks keep the count only; nothing done reads as before. |

Phase 13 as built (D20: every target is the person's own number; none is suggested, coloured or judged):

| Item | Where | Note |
|---|---|---|
| R3 | `lib/period-goals.js`; `components/PeriodGoals.jsx` on Stats after the cardio card; `S.periodGoals`, a stamped map in `lib/sync-merge.js` and `api/sync-stamps.js` (parity test extended) | Workouts, training time, distance or volume in a calendar month or year, for all training or one activity. Rulings: one stamped entry per goal (as `exGoals`), so goals added on two devices both survive and a removal wins over an older copy; the device's local calendar; goals repeat every period, none is dated; stored as counts, minutes, km and kg, shown in the profile's units; time leaves out sessions over 6 hours (the lifetime rule), volume sums as the Stats total does (no warm-ups, missed attempts or recovery blocks), distance needs one cardio activity; the real total shows past the target and the bar stops at full, with no "met" colour. |
| R8 | `lib/nutrition/targets.js`; `components/nutrition/FoodTargets.jsx` on Nutrition; the day's totals and the Home card | Calories, protein, carbs and fat as "1,640 / 2,200". Rulings: four plain settings (`foodTargetKcal`, `foodTargetProteinG`, `foodTargetCarbsG`, `foodTargetFatG`), stamped per key like `waterGoalMl`; each optional and empty until typed; an empty field or 0 clears that one; whole numbers, 1 to 20,000 kcal and 1 to 2,000 g; a field the browser marks invalid saves nothing; kcal only, as the diary has no kJ. Known gap: a sync arriving while a target is being typed resets the form. |
| R9 | `lib/vital-targets.js`; `components/DailyFormCard.jsx` beside the vitals | Steps and sleep as "8,200 / 10,000" and "6 h 40 min / 7 h 30 min". Rulings: two plain settings (`stepsGoal`, `sleepGoalMin`), stamped per key; sleep stored in minutes and entered as hours and minutes, 1 minute to 16 hours; steps 1 to 150,000 (vitals' own limit); a night belongs to the day it ends on; a half-typed number saves nothing; the card shows the latest day only, so there is no count of days reached and no day without data counts as a miss. |

Phase 14 as built:

| Item | Where | Note |
|---|---|---|
| R5 | `lib/log-text.js`; `components/LogFromText.jsx`; "Log from text" in the past-workout sheet (`sheets.jsx` beginBackfill) | Paste a workout, see each line's exercise and sets or why it was left out, then Continue opens the usual workout screen with every set ticked; only Finish saves. Rulings: names match the person's own other names, their own exercises, the importer's common gym names (now with "bench" as the bench press, which CSV imports share), the shown name, then `resolveExercise`; numbers are in the profile's unit unless the line says kg or lb; always freestyle, on the date picked in the sheet; failure, RIR/RPE, drop sets, each/total, timed holds, supersets and notes are read. Left out: cardio and distance, rest-pause, sets per side, bands, more than one session. |
| R7 | `lib/programmes.js` programmeStatus, repeatWeek, setProgrammeAdvance; `views/Programmes.jsx`; `api/coach/core/programme-week.js` (copy, parity test `lib/programme-week-parity.test.js`); MCP get_programme and create_programme | A programme may move on by sessions done (`advance: 'sessions'`); the calendar stays the default. "Repeat this week" marks the week to run again. Rulings: a week asks for every routine slot; a finished workout counts once per distinct programme routine; deleted workouts un-count, backfilled ones count by date after the mark, nothing counts while paused; repeat takes the current week if trained in, else the previous one; a Coach revision keeps the setting. Known gap: the Coach's today is the server's UTC date. |
| R10 | `lib/stats-exclude.js`; "Leave out of statistics" on the exercise sheet; `S.exStatsOff`, a stamped map in `lib/sync-merge.js` and `api/sync-stamps.js`; `api/coach/core/context.js` isStatsExcluded (copy, parity test `api/test/stats-exclude.test.js`) | Charts, totals, muscle sets, strength levels, reports, Wrapped, plateaus, period goals, challenges and records skip the exercise; History, the workout log, CSV export, progression, recovery and streaks keep it. The Coach skips it in records and PR counts only; MCP skips it where a tool computes a statistic. Known gap: PR ids already stored on older workouts still show where a screen reads one workout's own PR list (share card, trainer and admin views). |

Phase 15 as built (R11 is held: D19 has no reviewer, so no new "common mistakes" text is written):

| Item | Where | Note |
|---|---|---|
| R12 | `lib/activities.js` lapsOf (`laps` on an activity entry); `lib/fit-health.js` (FIT lap message 19), `lib/track-files.js` (TCX); `lib/activity-laps.js` lapTable; `components/ActivitySheet.jsx` | A Laps table (time, distance, pace or a ride's speed, heart rate) on an imported activity with 2 laps or more. Rulings: `laps: [{ o, s, m?, hr?, up?, kcal? }]` in seconds and metres; 2 to 50 laps, a longer list keeps none so no table is cut short; laps travel inside their activity (the api stores entries as sent), so no new synced map; a re-import never touches an existing entry, so no duplicates and no backfill; GPX has no laps, Apple Health and Health Connect are not read for laps; the profile's distance unit (`distUnitOf`). |
| R13 | `lib/gear.js`, `lib/gear-totals.js`; `components/Gear.jsx` (Settings, Equipment, "Shoes and gear"); a gear picker on the activity sheet and the workout detail; `S.gear`, a stamped map in `lib/sync-merge.js` and `api/sync-stamps.js` (parity test extended); MCP `list_gear` | Shoes, bikes and other kit with distance and time, and progress to the person's own expected life ("612 of 700 km"), with no colours or verdicts (as D20). Rulings: the link is `gear: '<id>'` on the activity or workout itself; a default per sport, applied to new activities from its "in use since" day; retired gear keeps its totals and is not offered for new links; removal is a stamped tombstone; km stored, profile units shown; token category `workouts`. Known gaps when it was built, all closed since: a hand-entered activity can carry a distance (stored in km, 2026-12-09); an item's expected life can be in distance, in hours or both (`lifeKm`, `lifeMin`, 2026-12-11); gear is a column of the workout CSV (2026-12-09) and of the activities CSV. A watch activity counts as the workout on the same gear only when at least half of its time lies inside that workout; otherwise it is a session of its own (2026-12-15). |
| R14 | `api/inbox.js`, `api/inbox-routes.js`, `kind: 'inbox'` tokens in `api/tokens.js`; `lib/activity-inbox.js`, `lib/activity-inbox-run.js`, `components/ActivityInbox.jsx` (Settings, Integrations, "Upload address"); ADR 0017 | `ACTIVITY_UPLOADS=on` (off by default, needs `API_TOKENS`). FitoTrack or anything that can POST a GPX, TCX or FIT sends each workout to the profile's address; the app collects it on start and on return (at most every 2 minutes), reads it with its own readers and duplicate check, and deletes it on the server only once the import has synced. Rulings: one upload-only token per profile that no other route accepts and that accepts no other credential; the token rides in the URL (FitoTrack 16.3 has only a URL field) or a Bearer header, and the bundled nginx does not log the path; type from the bytes, files named by their hash, 5 MB each, 50 waiting, 64 MB free disk kept, `TOKEN_WRITES_PER_HOUR`, 30 days then swept; an unreadable file is kept for the person to discard; the account's deletion and Reset everything remove the files. Known gaps: not tried against a real FitoTrack; a proxy outside the bundled nginx may log the address. |

## Decisions for the owner

| # | Decision | Blocks | Default if unanswered |
|---|---|---|---|
| D1 | The ExerciseDB-derived text in 1,324 entries: keep, ask Gym visual, or rewrite over time | Phase 4 (O6 import of labels, O10) | Keep as is; no new ExerciseDB-chain data |
| D2 | Use flow-exercise-dataset labels as a cross-check | O6 | Not used; openGym classifies itself |
| D3 | Layoff reduction and RPE cap: off by default, or on for new routines | Phase 1 defaults | Off by default |
| D4 | Wording: "Wave (percentage of training max)", with "5/3/1-style" in help text only | O12 | As proposed |
| D5 | Provide Flex and Garmin export files that may be committed as fixtures | Phase 6 | O8 and O9 are built but not accepted until a real Flex `graphs.csv` and a real Garmin strength `.fit` read as expected |
| D6 | Web Bluetooth heart rate | none (out of scope) | Stays out; it was removed on 2026-12-06 |
| D7 | List `fit-file-parser` (MIT, already shipped inside sports-lib) as a direct frontend dependency, so O9 can read FIT set messages | O9 | **Answered 2026-12-08: yes**, pinned to the 6.2.7 already in the lockfile; since N23 (D16) a dev dependency only, the app reads FIT with `lib/fit-decode.js` |
| D8 | `lib/strength-level.js` thresholds are rounded from strengthlevel.com's tables: keep, re-source from published research, or replace | none (an existing feature) | Keep as is; add no more third-party standards |
| D9 | Friends between two profiles on one server (a feed, as LiftLog does with end-to-end encryption) | Out of round 2 | Out |
| D10 | Show BMR, daily energy and waist ratios (N16), which reads as health guidance | N16 | **Answered 2026-12-08: the owner asked to build it**, labelled as estimates with no advice, ranges or verdicts (N16 built, below) |
| D11 | Sign-in from a trusted reverse proxy's user header (#522) | Out of round 2 | Out; OIDC covers proxies with a login of their own |
| D12 | The masters (40+) age factors in `lib/strength-level.js` (60: 1.30, 75: 1.79) match neither the revised McCulloch table (60: 1.340, 75: 1.835) nor USA Powerlifting's 2023 masters table (60: 1.194, 75: 1.562): keep, or re-source from one of them | none (an existing feature) | Keep as is; N13 only added the Foster factors below 23 |
| D18 | An upload address for activity files (R14): a token-scoped POST that holds a raw GPX under `DATA_DIR` until a signed-in device reads and deletes it | R14 | **Answered 2026-12-09: build as proposed**, off by default (R14 built, above; ADR 0017) |
| D19 | Who reviews new "common mistakes" text (R11); ADR 0012 shows a guide as reviewed only with a named reviewer, and all 56 guides are drafts | R11 | Not built beyond the 56 |
| D20 | Food, step and sleep targets (R8, R9) are the person's own numbers: empty until set, no suggested values, no colours or verdicts | R8, R9 | **Answered 2026-12-09: as proposed** |

## Out of scope

- Any image, GIF, video, SVG or 3D model from an external source.
- GPL code from GymMane, LibreFit, Ironvellum, SimpleHIIT, gymbro or GymRoutines. Their ideas
  are reimplemented from descriptions only.
- RepDB, RepForge's Fitify catalogue, the GetFitPro GIF mirror, and free-exercise-db-api.
- Paid or remote services, telemetry, and device integrations the owner removed.

Phase 8 as built (plan `docs/superpowers/plans/2026-12-08-exercise-goals.md`):

| Item | Where | Note |
|---|---|---|
| N3 | `lib/ex-goals.js`; the exercise history sheet (`ExGoalRow`, `ExGoalSheet`) | A weight for a number of reps, optionally by a date. New synced stamped map `exGoals` (both sync sides, the unit switch, the exercise merge). Rulings: a clear is a stamped entry, so it reaches other devices; a goal on an assisted lift shows reached or best, never a percentage; a pinned-unit lift sets and shows its goal in that unit. |
| N5 | `lib/fav-lifts.js`; `components/FavLifts.jsx` on Home | Starred lifts (up to 5) with their best estimated 1RM, the gain in 8 weeks and any goal. Rulings: lifts with no estimated 1RM (assisted, timed, never logged) are left out; an "On Home" switch, on by default, hides the card. |

Phase 9 as built (plan `docs/superpowers/plans/2026-12-08-amrap-and-routine-choice.md`):

| Item | Where | Note |
|---|---|---|
| N7 | `lib/history.js` setsRepsText; FocusView's badge; the Last set to failure switch | A slot whose last set goes to failure reads "3 × 5+", "3 × 8–12+", "2 × 0:45+" everywhere the plan is written. Ruling: notation only, built on the existing `lastToFailure` flag; the progression is unchanged (Greyskull keeps its double jump). |
| N8 | `lib/routines.js` routineChangesFromEntry / updateRoutineFromEntry; the confirmation's `choices`; the finish summary's KeepInRoutine | Update routine also offers a set added or taken away, and with two or more changes the user keeps only the ones left on. Rulings: the set count is offered only when the session was built with the routine's own count (never a deload, wave or rule), and not for pyramids, set ranges or cardio; reps and weight stay out, as before. |

Phase 10 as built:

| Item | Where | Note |
|---|---|---|
| N9 | `lib/progression.js` `sum` policy, sumTargetOf; the rule picker's "Total reps" stepper; the Coach's validator and payload | Every rep of every set counts toward one total (default sets × reps); reach it and the weight goes up. Rulings: the total is part of the plan, so editing it restarts the rule; a stall is a plain deload after 3, no Epley. A new parity test pins the Coach's copy of the rule list. |
| N10 | `lib/rule-preview.js` previewRule, previewText; the rule picker | "If every rep is done: 3 × 5 @ 100 → ... kg" for the next 4 sessions. Ruling: reps-based work only. |
| N11 | `lib/youtube.js` youtubeStart; YouTubeVideo, CustomMedia | A `t=` or `start=` in a YouTube link (90, 90s, 1m30s) starts the embed there and shows "Starts at m:ss". Ruling: YouTube links only, not uploaded clips. |
| N12 | `lib/consistency-grade.js`; `components/ConsistencyCard.jsx` on Stats | A to F over 4, 13, 26 and 52 weeks against the plan's days a week (or 3). Partial credit per week; short weeks tagged sick, travel or injured are left out; the current week never counts. Ruling: no cap on excused weeks. |
| N13 | `lib/calculators.js` ipfGl events, wilks2020; `lib/strength-level.js` Foster; Tools | IPF GL for classic and equipped, full power and bench only; Wilks 2020; Foster age factors 14 to 22 (below 14 uses 14's). Constants from the IPF and USA Powerlifting publications, checked in tests. The new GL events are checked against the IPF formula; no published meet score was found to compare. |

Phase 11 as built ([N23_HEALTH_WATCH_AUDIT.md](../research/N23_HEALTH_WATCH_AUDIT.md) §6 lists each commit):

| Item | Where | Note |
|---|---|---|
| N23 | `lib/health-records.js` and one adapter per source (`fit-health.js`, `track-files.js`, `apple-health.js`, `health-csv.js`, `health-connect.js`, `gadgetbridge.js`); `sqlite-read.js`, `unzip.js`; `HealthImportSheet.jsx` behind the Watch or health app card | Read on the device, never uploaded. Daily vitals sync in `S.vitals` unless Keep vitals on this device only is on. No new dependency; sports-lib and fit-file-parser left the app bundle. Acceptance with real Health Connect and Gadgetbridge exports is open (D17). |

N17 built (2026-12-08):

| Item | Where | Note |
|---|---|---|
| N17 | `lib/weigh-insights.js` weekdayPattern, unusualReadings, recentUnusual; `components/WeighInsights.jsx` under the weekly rate on Home and Stats; the "Unusual" tag in All weigh-ins and in the chart tooltips | "Monday weigh-ins run about 0.6 kg heavier": each weigh-in against N2's trend as it stood the day before, per weekday over the last 26 weeks, the weekdays' mean taken out (so a cut's lag cancels); at least 5 weigh-ins per weekday and 3 such weekdays; shown from 0.3 kg (0.6 lb). Unusual: \|z\| ≥ 2.5 against the 28 days before, at least 8 weigh-ins, spread floored at 0.5 % of body weight; a flagged one leaves later windows, and a weight that stays at its new level is not flagged. No new stored state. |

N20 built (2026-12-08, upstream backlog #199):

| Item | Where | Note |
|---|---|---|
| N20 | `lib/similar-exercises.js` sameTarget; `lib/exercise-substitutes.js` substituteTypeOf; `lib/backup-suggestions.js`; `lib/plan-share.js` cleanCustom, mergePlan; `lib/routine-link.js` routineLink, readRoutineBundle | Your own exercises are suggested as substitutes and backups like a catalogue one with the same muscles and type, and get catalogue suggestions of their own. Plans and links carry the definition of every custom exercise a routine uses, backups included (never its photo or video), and an import recreates them with fresh ids. Rulings: a custom exercise's type is cardio by body part, calisthenics for body weight, else strength; the reviewed movement families stay catalogue-only; "same exercise" on import is the same name and the same body part, equipment, kit and muscles, where a part only one side states does not count; a different exercise under a taken name arrives as "Name 2"; formats stay at version 1 (an older app drops the custom backups); a link over 2000 characters first leaves out the custom exercises' descriptions, other names and video links; the public routines library stays catalogue-only. |

N18 built (2026-12-08):

| Item | Where | Note |
|---|---|---|
| N18 | `lib/progression.js` `distance` policy ("Add distance"), readSession's distance branch; `lib/distance.js` M_PER_YD, mUnitOf, toLen, fromLen, distanceStepOf; `lib/rule-preview.js`; the exercise settings (Metres or Yards, Step); Workout, FocusView and CircuitPlayer; the Coach's validator and payload rule lists | A carry or sled whose every planned set covered the target goes up a step next session (5 m, or 5 yd, unless the exercise sets its own), and is held when a set fell short. Yards are per exercise (`mUnit: 'yd'` on the routine slot, copied onto each session's target), shown and typed in yards, stored in metres to four places. Rulings: the rule is off unless the exercise picks it (a routine rule never applies to distance work); no deload after misses; no new synced field, so no sync change; charts and Stats stay in metres. |

N21 built (routine variants, backlog #1022):

| Item | Where | Note |
|---|---|---|
| N21 | `lib/routine-variants.js`; `session-merge.js` buildCombinedEntries; `session-start.js` buildPlannedEntry; `finish-workout.js`; RoutineEdit's Variants switcher and "Add a variant"; Start's "Which variant?" sheet; the workout detail's "Variant B" | A routine may carry `variants: [{ id, name, ex }]`; its own `ex` is variant A, so a routine without variants and every older reader see what they always saw. A session stores `variants: { [routineId]: variantId }` (only for a variant other than A) and the next one is read from the routine's latest workout, never from a counter. Rulings: at most 4 (A to D); a lift planned alike in two variants is one line of progress, planned differently each plan goes on from its own last session (`variantLine`); Start always asks when a routine has variants, the next one picked; a past workout logged and a routine added mid-session take the next one without asking; plan files, routine links and the printout carry A only; the Coach and the MCP edit A and keep the variants; `variants` merges as one routine field, like `ex`. |

N14 as built:

| Item | Where | Note |
|---|---|---|
| N14 | `lib/progression.js` `stages` policy, STAGE_SCHEMES, stagesOf, stageSettingsOf; `lib/session-start.js` (rows and `target.stage`); the rule picker's Stages row; `lib/plan-share.js`; the Coach's validator and payload rule lists | GZCLP style: every rep done adds weight at the same stage; a miss keeps the weight and moves to the next set scheme (T1 5 × 3, 6 × 2, 10 × 1; T2 3 × 10, 3 × 8, 3 × 6); a miss on the last stage goes back to the first at the usual 90 % deload. Rulings: the stage is derived, stamped on each session's target like undulating's day, so nothing new is stored or synced; the scheme sets the sets and reps whatever the slot says, and picking the rule writes the first scheme's sets and reps (T2 on a slot of 6 reps or more); a plan edit or a borrowed session restarts at stage 1; a miss is not a stall (no DELOAD_AFTER, so no plateau flag); the RPE cap holds a raise but never the move to the next stage; bodyweight work with no load climbs reps as under every rule. The Coach knows the id but its prompt does not describe the rule. Its validator keeps a slot's own schemes when they read cleanly, gives a 3 × 10 slot T2's, and refuses a start neither default has, so an approved plan builds the sets and reps it showed (review fix); a switch of an existing slot to the rule is refused unless it starts at 5 × 3 or has its own schemes. |

N16 built (2026-12-08, after D10 was answered):

| Item | Where | Note |
|---|---|---|
| N16 | `lib/body-derived.js`; `views/Measurements.jsx` (Body estimates); `api/tokens.js` | BMR by Mifflin-St Jeor, or Katch-McArdle once a body-fat reading exists; daily energy as BMR × 1.2 to 1.9; waist-to-hip and waist-to-height. Tested against hand-worked textbook values. Inputs are the existing profile facts (`heightCm`, `birthYear`, `sex`, the latest weigh-in, the measurements); a missing input shows nothing. Labelled "Estimates from a formula, not measurements.", no ranges, targets, colours or verdicts. One new optional synced setting, `activityLevel` (a plain stamped scalar, so the sync merge needed no change); unset, only the BMR shows. Rulings: waist-to-hip comes from one check-in holding both lengths; Katch-McArdle uses the latest body-fat reading above 0 %; age is this year minus the year of birth, as the strength levels count it; an API token reads `activityLevel` with body weight or measurements, like height. The About you note now says these facts also feed the estimates. |

N19 built (upstream #57, mobility and cool-down blocks): a routine slot may carry
`block: 'mobility' | 'cooldown'` (absent means main work, so old routines read as before).
`lib/workout-model.js` blockOf / isRecoveryBlockEntry, `lib/routine-blocks.js` (ordering and
headings); a "Part of the session" picker in the routine editor's exercise sheet; block headings in
the routine editor and the workout screen. Block work is built without a prescription or warm-ups,
carried onto the saved entry, and kept out of volume, records, 1RM, progression, "last time",
plateaus and the statistics, as warm-up rows are. Recovery counts it at the warm-up floor weight.
Plan files, routine links and the Coach (validator and payload, with a parity test) keep the field.

N22 built (one named cable stack for several exercises, upstream #671):

| Item | Where | Note |
|---|---|---|
| N22 | `lib/dumbbells.js` stackEntryOf, stackOf, namedStacksOf, withNamedStack, withoutNamedStack, withStackRef, stackRefOf; `lib/gym-inventory.js` INV_KEYS; `sheets.jsx` StackEditor and the Shared stacks sheets; Settings, Equipment, Shared stacks | A gym names a stack once (`S.stacks[id] = { name, unit, weights, _ts }`, kept per gym like `stackWeights`) and an exercise links to it with `stackId` in its own `stackWeights` entry. stackOf is the one resolver, so rounding, steps, progression (ownedUp, ownedDeload, ownedAround), warm-ups, drops and the steppers all follow the link. `stacks` is a stamped map on both sync sides. Rulings: while linked, the named stack wins and the exercise's own list waits underneath (unlinking, or deleting or emptying the stack, brings it back); editing the own list ends the link; a removed stack is a stamped tombstone; copying one exercise's stack from another gym copies the weights it uses there as its own list, and the shared stacks themselves are not copied between gyms. |

## Next step

Phases 1 to 6: done apart from the D5 acceptance of O8 and O9.

Round 2: phases 7 to 10 are built and merged (#237). N14 to N22 are built and merged (#238). N23 (phase 11): the Step 1 audit of the
Garmin-specific code is done ([N23_HEALTH_WATCH_AUDIT.md](../research/N23_HEALTH_WATCH_AUDIT.md), decisions D13 to D17) and all seven
steps are built with the decisions at their defaults. Open: a real Health Connect export and a real
Gadgetbridge database to confirm the readers (D17).

Round 3: phases 12 (R1, R2, R4, R6), 13 (R3, R8, R9), 14 (R5, R7, R10) and 15 (R12, R13, R14) are
built. R11 waits for D19. The wrap-up of 2026-12-09 closed the known gaps listed for R2, R5, R10 and R13 and the
reset race and `BASE_PATH` address in R14, and ran a browser check of the round's screens; what is left
is in [CAPABILITIES.md](../CAPABILITIES.md) section 4.
