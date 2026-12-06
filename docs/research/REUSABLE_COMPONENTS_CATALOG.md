# Reusable components catalogue (stage 2)

Date: 2026-12-06. openGym `main` at `b62fd852`. Only items that pass the licence audit
([LICENSE_AND_PROVENANCE_AUDIT.md](LICENSE_AND_PROVENANCE_AUDIT.md)) and fill a gap from the
inventory ([OPENGYM_CURRENT_FEATURE_INVENTORY.md](OPENGYM_CURRENT_FEATURE_INVENTORY.md)) are
listed. Nothing here is implemented or imported yet; that is stage 4, after approval.

Every logic item lands as a pure helper in `frontend/src/lib/` with a `*.test.js` beside it
(CONTRIBUTING.md). No new dependencies. Any new state field gets its sync stamp in both
`lib/sync-merge.js` and `api/sync-stamps.js`.

## Logic

| # | Component | Source (file, commit) | Licence | Strategy | Lands in openGym | Size | Notes |
|---|---|---|---|---|---|---|---|
| 1 | Typed set shorthand parser (`135x5x3`, `135x5`, bare weight) | GymLoga `app/src/main/java/com/mbosse/gymloga/data/Models.kt:64` `parseSets`, `e9fa4633` | AGPL-3.0-or-later | A/B (write fresh, credit) | new `lib/set-shorthand.js`; used by set entry in the workout view | S | Must respect kg/lb, decimal comma locales, bodyweight and timed sets |
| 2 | Layoff weight reduction | GymLog `app/.../data/WeightSuggestion.kt` `suggestWeight`, `8ef95900` | MIT | B (reimplement) | `lib/progression.js` (a step before `nextPrescription`) | S | 10-day threshold, ×0.80/×0.90 when stale; round to the active gym's plates (`plates.js`). Off by default or per policy |
| 3 | Graded similarity for swaps | OpenWorkout `lib/generateWorkout.ts` `computeSimilarity` / `findAlternatives`, `5b5c70bd` | MIT | B (port, keep notice) | `lib/similar-exercises.js` ranking, after the 17 reviewed families in `exercise-substitutes.js` | S | Primary 1, primary-vs-secondary 0.5, over union. Reviewed families still win |
| 4 | RPE ceiling on progression | GymMane `lib/state/workout_state.dart` `_nextPlan` + `lib/models/progression.dart` `maxRpe`, `363ff5e5` | GPL-3.0-only + 7(b) | C | `lib/progression.js` as a shared policy option (hold when any counted set exceeds the cap) | S | Sets without RPE never block |
| 5 | Hard-set rule for weekly volume | Ironvellum `ProgramCoverage.kt` `HardSets.isHard`, `450fa88f` | GPL-3.0 | C | `lib/muscle-targets.js` (optional predicate through existing `loadOfWorkouts`; retain per-exercise weights and default credit) | S | RPE ≥7; unrated counts at ≤15 reps; failure and rest-pause always count |
| 6 | Validate and integrate movement-pattern/difficulty metadata | Existing `EXERCISE_LEVELS`, `scripts/catalogue/seed-level.mjs`; Ironvellum and Flow labels as comparison evidence | Existing project terms; GPL (idea only) / MIT (labels) | C preferred; B for external labels only with owner approval | Existing mapping and catalogue build/retrieval integration | M | 4,388/5,632 canonical and 747/922 aliases already mapped. Preserve nine existing pattern names; review eligible uncovered IDs and any justified taxonomy extensions. |
| 7 | Deterministic constraint-based plan generator | Ironvellum `ProgramGenerator.kt`, `450fa88f` | GPL-3.0 | C | `api/coach/core/` (so app, Coach and MCP share it) | L | Reuse validated metadata from 6; deterministic rules with cited rationale. Complements existing model-backed constrained plan generation (`api/coach/prompts/create.md`, `CoachChat.jsx`). |
| 8 | Imports: Flex and Garmin | GymMane `lib/services/workout_import.dart` (format reference only), `363ff5e5` | GPL-3.0-only | C (from sample export files) | `lib/import-apps.js` / `lib/import-csv.js` | M each | Needs real sample files with permission to commit as fixtures. StrongLifts already has a dedicated importer; Lyfta CSV is covered by loose header matching. |
| 9 | Random interval-session composer | SimpleHIIT `ComposeExercisesListForSessionUseCase`, `993130a0` | GPL-3.0-or-later | C | `lib/circuit.js` | S | Low value |
| 10 | Replaced-by pointer for retired exercise ids | wger `DeletionLog.replaced_by`, `1aab3577` | AGPL-3.0 | B (idea) | catalogue build + `lib/exercises.js` lookup | S | Keeps old logs and imports resolving |

## Data

| # | Item | Source | Licence | Strategy | Coverage | Notes |
|---|---|---|---|---|---|---|
| D1 | Optional movement-pattern comparison labels | flow-exercise-dataset `data/exercises.json`, `961bb273` | MIT | C preferred; B only after owner decisions 1 and 2 | 1,324 matched IDs; additional unmapped intersection not measured | Cross-check against existing `EXERCISE_LEVELS`; review disagreements and eligible gaps, not a blanket import. |
| D2 | `force`, `level`, `mechanic` hints | free-exercise-db `dist/exercises.json`, `1932bd84` | Unlicense | C preferred (reuse existing difficulty mapping; derive/review force and mechanic); B as review hints | 169 exact name matches | Review against existing metadata; images and instructions excluded. |
| D3 | Per-field licence and provenance (TASL) | wger `AbstractLicenseModel` | AGPL-3.0 (idea) | B (field design) | all records | Extends today's single `textSource` |

## Interoperability to protect

GymMane and Flex (`lib/data_portability/external_workout_format.dart`) both read openGym
exports. Changing the export shape breaks them. Any schema change in stage 4 should keep the
export backward compatible and the format documented.

## Rejected (for the record)

Every image, GIF, video, SVG and 3D model from any source; RepDB data; RepForge's Fitify
catalogue; GetFitPro's GIF mirror; free-exercise-db and wrkout images and instructions;
free-exercise-db-api videos; GymMane or LibreFit code; Health Connect and watch features
(removed by the owner on 2026-12-06); Gemini or other paid coach backends.
