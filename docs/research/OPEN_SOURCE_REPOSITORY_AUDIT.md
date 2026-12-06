# Open-source repository audit (stage 2)

Date: 2026-12-06. Compared against: openGym `main` at `b62fd852`, using the stage 1
inventory ([OPENGYM_CURRENT_FEATURE_INVENTORY.md](OPENGYM_CURRENT_FEATURE_INVENTORY.md)).

## How this was done

- Each repository was cloned shallow and read-only into a scratch folder outside the workspace,
  with blobs up to 300 KB. Nothing was installed or built and no script was run. Images, GIFs,
  videos and 3D models were not opened and were not given to any AI tool.
- "Verified" means the code at the cited commit does it: I read the file. "Claimed" means only
  a README or store listing says so.
- The five F-Droid apps were mapped to their upstream source through
  `gitlab.com/fdroid/fdroiddata`, `metadata/<package>.yml`.
- Strategies (from the brief): **A** reuse as is, **B** selective port with attribution,
  **C** independent implementation of a published idea, **D** external service, **E** reject.
  For every repository the licence decides the ceiling. GPL-3.0-only code and code with added
  section 7 terms is never copied into openGym (AGPL-3.0-or-later), so it gets C at best.

## Summary table

| Repository | Commit (date) | Licence | Stack | What is worth taking | Strategy |
|---|---|---|---|---|---|
| InlitX/GymMane | `363ff5e5` (2026-12-05) | GPL-3.0-only, 7(b) attribution term | Flutter | RPE ceiling on progression; Flex and Garmin import formats | C |
| LibreFitOrg/LibreFit | `9ed7d569` (2026-11-20) | GPL-3.0-or-later, added attribution and trademark terms | Kotlin | Nothing new beyond free-exercise-db fields | E |
| warpirate/GetFitPro | `f349ae0d` (2026-07-12) | MIT | Kotlin | Nothing; hotlinks ExerciseDB GIFs from a "community mirror" | E |
| wger-project/wger | `1aab3577` (2026-12-04) | AGPL-3.0; exercise data CC per record | Django | Per-record licence fields (TASL), variation groups, deletion log with `replaced_by`, per-week routine configs | B (ideas and field names) |
| wger-project/flutter | `5234d3d6` (2026-12-05) | AGPL-3.0 | Flutter | Nothing openGym lacks | E |
| Devasy/RepForge | `cd74560b` (2026-12-05) | Apache-2.0 | Kotlin | Nothing; catalogue taken from a proprietary app | E |
| shining-cat/SimpleHIIT | `993130a0` (2026-12-02) | GPL-3.0-or-later | Kotlin | Random interval-session composer with variety rules | C |
| AlexMollard/Ironvellum | `450fa88f` (2026-12-05) | GPL-3.0 | Kotlin | Deterministic plan generator with muscle-coverage floors, weekly hard-set rule, pattern integration, fatigue swap | C |
| open-workout/openworkout-mobile | `5b5c70bd` (2026-09-15) | MIT | React Native | Muscle-overlap similarity score for swaps | B |
| dcmcand/gymlog (F-Droid GymLog) | `8ef95900` (2026-09-29) | MIT | Kotlin | Weight suggestion after a layoff | B |
| noahjutz/GymRoutines (Codeberg) | `842bf763` (2025-09-24) | GPL-3.0-or-later | Kotlin | Nothing openGym lacks | E |
| brokenpip3/gymbro | `9d67f80a` (2026-12-06) | GPL-3.0-only | Kotlin | Nothing openGym lacks | E |
| brandonp2412/Flex | `69790355` (2026-12-04) | MIT | Flutter | Reads openGym exports (interop to keep stable) | none needed |
| GymLoga/GymLoga-Android | `e9fa4633` (2026-04-24) | AGPL-3.0-or-later | Kotlin | Typed set shorthand (`135x5x3`) | A or B |
| xaxoman/iTrack-open-source-workout-app | `24f2575f` (2026-10-02) | MIT | React + Capacitor | Nothing openGym lacks; Gemini coach | E |

## Per repository

### GymMane (InlitX/GymMane)

The closest competitor: Flutter, self-hostable, has an MCP server and even imports openGym.

- **Licence.** `LICENSE` is GPL-3.0-only, with an added section 7(b) term requiring the notice
  "Based on GymMane by InlitX". This is GPL-incompatible with openGym's "or later" licence, and
  the extra term would bind openGym. Copying code is out. Ideas are free.
- **Verified: RPE ceiling.** `lib/models/progression.dart` has `ProgressKind {manual, linear,
  double, volume, amrap}` and a `maxRpe` cap (7 to 9.5). In `lib/state/workout_state.dart`
  `_nextPlan`, when the planned move is "up" or "add a set" and any counted set's RPE is above
  the cap (+0.001), the plan holds and returns `NextMove.tough`. openGym's `lib/progression.js`
  reads RIR for 1RM (`onerm.js`) but no policy holds a step back on effort. **Gap; C.**
- **Verified: imports.** `lib/services/workout_import.dart` reads Lyfta, StrongLifts, Flex and
  Garmin exports. openGym already reads FitNotes, Strong, Hevy, GymMane, JEFIT, Fitbod,
  Liftosaur and Liftoff. StrongLifts has a dedicated `parseStrongLifts` reader and dispatch in
  `frontend/src/lib/import-apps.js`; Lyfta CSV is supported by loose header matching in
  `frontend/src/lib/import-csv.js` when date, exercise and measurement columns are present.
  **Gap; C:** Flex and Garmin only (a file format is a fact; write parsers from sample files,
  not from GymMane's code). Existing StrongLifts and Lyfta support is not new implementation work.
- **Catalogue.** `lib/catalog/exercise_catalog.dart` keys exercises by ExerciseDB v1 media ids
  (for example `EIeI8Vf`) and adds a `difficulty` field. Its art is from Workout Guide (bryllim)
  and Everkinetic, both CC BY-SA 4.0, and Open Exercise Art. Nothing to take: openGym has a
  licensed set and may add no media.

### LibreFit

`app/src/main/res/raw/exercises.json` holds 920 exercises built on free-exercise-db, with
`force`, `level` and `mechanic`. Its images are AI-generated and declared copyright-free. The
fields are already available from free-exercise-db (Unlicense) without LibreFit's added terms,
so nothing here is needed. **E.**

### GetFitPro

The same 1,324 ExerciseDB records openGym already has, with GIFs hotlinked through jsDelivr
from a third-party "community mirror". Hotlinking media under an active ownership dispute is
what openGym must not do. **E.**

### wger (server) and wger Flutter

- **Licence fields (verified).** `wger/utils/models.py` `AbstractLicenseModel` gives each
  exercise text, image and video `license`, `license_title`, `license_object_url`,
  `license_author`, `license_author_url` and `license_derivative_source_url` (the TASL model:
  title, author, source, licence). openGym records provenance per exercise (`textSource`) and
  in `NOTICE.md`, not per field. **Gap for the spec; B** (copy the field idea and names, not code).
- **Variation groups and deletions.** Exercises share a `variation_group` UUID, and a
  `DeletionLog` keeps `replaced_by`, so a removed exercise points to its successor. openGym has
  `variantOf` stubs (922) that do the first job. A replaced-by pointer would help imports and
  old logs when an id is retired. **B, small.**
- **Routine configs.** The manager's per-iteration configs (weight, reps, sets, RIR, rest), each
  with `operation`, `step` (absolute or percent), `repeat` and `requirements`, are a general
  week-by-week schedule. openGym's ten progression policies plus programmes cover the common
  cases; this is a reference for the spec, not a gap to fill now.
- **Flutter client.** Nutrition, gallery, measurements, routines and trophies, using drift and
  powersync. openGym already has each. **E.**

### RepForge

`catalogues/fitify-v1.json` says it was "inspected from Fitify 1.136.0", a proprietary app. Its
Gemini coach runs `run_sql_query` on the user's database, and it reads Health Connect, which the
owner removed from openGym on 2026-12-06. **E** for all of it.

### SimpleHIIT

- **Verified.** `ComposeExercisesListForSessionUseCase` builds a random HIIT session from the
  exercise types the user selected, with rules against repeating a type back to back and for
  spreading types evenly. openGym has interval and Tabata timers (`lib/circuit.js`,
  `CIRCUIT_MODES`) but the user picks the exercises. **Gap (low value); C.**
- Multi-user sessions and an Android TV build: out of scope for a PWA.
- Its exercise art was made with PoseMyArt; the licence for redistributing those renders is
  not stated. **E** for the art.

### Ironvellum

The most useful source of ideas, and GPL-3.0, so **C** only.

- `ProgramGenerator.kt` (2,283 lines) builds a weekly plan deterministically: a multi-joint
  backbone per movement pattern first, then volume by deficit, a floor of hard sets per muscle,
  at least two sessions per muscle a week, splits by number of days, loads from e1RM. Each rule
  cites the paper it comes from in comments. openGym's starter plans in `api/coach/core/` are
  fixed templates, but the existing model-backed Coach already creates constrained weekly plans:
  `api/coach/prompts/create.md` specifies training days, duration, equipment, limitations and
  working weights, and `frontend/src/views/CoachChat.jsx` previews and imports the result.
  **Gap; C:** a deterministic, independently testable rule-based generator, not plan creation itself.
- `ProgramCoverage.kt` `HardSets.isHard`: a set counts when its RPE is 7 or more; an unrated set
  counts at 15 reps or fewer; failure and rest-pause sets always count. Counting is fractional
  per muscle share. openGym already supports per-exercise `muscleMap`/`muscleWeights` overrides
  alongside default 1.0/0.4 credit. Its `loadOfWorkouts` accepts a set predicate, but
  `weeklyMuscleSets` does not supply one. **Gap; C:** hard-set policy in weekly targets only.
- `MovementPattern`: SQUAT, HINGE, LUNGE, HORIZONTAL_PUSH, VERTICAL_PUSH, HORIZONTAL_PULL,
  VERTICAL_PULL, ISOLATION, CORE. openGym already has these nine patterns in its generated
  `EXERCISE_LEVELS` mapping; the gap is validation, integration and eligible uncovered IDs, not
  a new taxonomy (see the dataset audit).
- `Progression.kt`: separate strength and hypertrophy rep bands and load steps by movement class.
- `FatigueSwap.kt`: swaps an exercise for one that loads the same pattern with less fatigue.
- Its exercise art comes from Open Exercise Art (CC BY-SA 4.0), generated with an AI image tool.

### OpenWorkout

- **Verified, MIT.** `lib/generateWorkout.ts` `computeSimilarity` scores two exercises by
  weighted overlap of primary and secondary muscles (same role 1, primary against secondary 0.5,
  divided by the size of the union); `findAlternatives` ranks by it. openGym's
  `lib/similar-exercises.js` `sameMuscleFirst` sorts by same target muscle, then same equipment,
  and `lib/exercise-substitutes.js` has 17 reviewed families. A graded score would rank the long
  tail better. **B**, about 40 lines, with the MIT notice kept in the file.
- `lib/progressiveOverload.ts` is simpler than openGym's progression engine. Nothing to take.

### GymLog (dcmcand/gymlog)

**Verified, MIT.** `app/src/main/java/com/gymlog/app/data/WeightSuggestion.kt` `suggestWeight`:

- A lift is "stale" when the last session was more than 10 days ago.
- Stale: a failed or partial session gives ×0.80, a hard one ×0.90, otherwise ×1.0.
- Not stale: failed ×0.95, partial ×1.0, more than one hard set ×1.0, otherwise ×1.05.
- The result rounds to the increment and always moves at least one increment in the
  direction of the multiplier.

openGym's `lib/progression.js` has `DELOAD_FACTOR 0.9` after stalls but nothing reads the time
since the last session. A layoff reduction is a real gap. **B** (the rule is small; a clean
reimplementation with its own unit test is simpler than a port).

### GymRoutines, gymbro, iTrack

- **GymRoutines** (GPL-3.0-or-later, last commit 2025-09-24): routines, workouts and charts.
  Nothing openGym lacks. **E.**
- **gymbro** (GPL-3.0-only): resuming an unfinished workout, trends, session comparison, scoped
  JSON backups. All present in openGym. **E.**
- **iTrack** (MIT): React + Capacitor with a Supabase backend and an optional Gemini coach.
  Routines, history calendar, body weight, reminders. Nothing openGym lacks. The repository
  has a committed `node_modules`; it was not touched. **E.**

### Flex

MIT, Flutter. `lib/data_portability/external_workout_format.dart` has
`enum ExternalWorkoutFormat { openGym, liftLog, fastNFitness }`: Flex already imports openGym
exports. With GymMane that makes two apps that read openGym's format. Keep that format stable
and document it; no code to take.

### GymLoga

**Verified, AGPL-3.0-or-later** (the licence file is named `AGPL-3.0-or-later`), the same
licence as openGym, so even direct reuse is allowed with attribution.
`app/src/main/java/com/mbosse/gymloga/data/Models.kt:64` `parseSets(raw)` reads:

- `135x5x3` (weight × reps × sets) via `^(\d+(?:\.\d+)?)\s*x\s*(\d+)\s*x\s*(\d+)$`
- `135x5` via `^(\d+(?:\.\d+)?)\s*x\s*(\d+)$`
- a bare weight via `^(\d+(?:\.\d+)?)$`
- a free `WxR` match anywhere as a fallback.

openGym has no typed set entry (the "shorthand" hits in `lib/exercises.js` are search
abbreviations). **Gap; A or B.** The parser is about 20 lines, so a fresh helper in `src/lib`
with its own test, crediting GymLoga, is cleaner than a Kotlin port.

## Verified versus claimed

Every row marked "Verified" above was read in code at the cited commit. Everything else
(screenshots, store text, README feature lists of GymRoutines, gymbro, iTrack and Flex) is
claimed. No app was run.

## Gaps this confirms

Carried to stage 3 (scoring):

1. RPE ceiling on progression (GymMane idea, C).
2. Weight reduction after a layoff (GymLog, B).
3. Typed set shorthand (GymLoga, A/B).
4. Graded similarity for swaps (OpenWorkout, B).
5. Validate and integrate existing movement-pattern and difficulty mapping; fill eligible uncovered IDs. Flow labels are optional review evidence (see dataset audit).
6. Hard-set rule for weekly muscle targets (Ironvellum idea, C); retain existing per-exercise shares.
7. Deterministic constraint-based plan generator (Ironvellum idea, C; large); model-backed constrained plan generation already exists.
8. Flex and Garmin imports (formats, C); StrongLifts and Lyfta CSV already supported.
9. Per-field licence and provenance records (wger idea, B).
10. Random interval-session composer (SimpleHIIT idea, C; low value).
