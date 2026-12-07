# openGym: current feature inventory (stage 1 of the feature-discovery audit)

Research only. No application code was changed to write this.

| | |
|---|---|
| Date | 2026-12-06 |
| Branch | `claude/kind-ptolemy-8f24cy`, at `main`'s merge of PR 202 |
| Commit | `5c8368189783be51bc5a3dfbfd09639226785a5b` |
| Open PRs | 203 (six more MCP tools, not draft, awaiting CI and the owner). Not touched; its tools are listed as "in review" below. |
| Open issues on the fork | none |
| Method | Read `CLAUDE.md`, `AGENTS.md`, `docs/next/NEXT-STEPS.md` §0, `ROADMAP.md`, `README.md`, `catalogue/README.md`; listed every source directory; grepped and read the exports of the helpers named below; ran the test suites (see "Baseline"). The running app, the hosted deployment and the exercise media were not inspected (media are never fed to an AI tool). |

## Status legend

- **IMPLEMENTED**: code and a test exist on `main`.
- **PARTIAL**: works, but covers only part of what the name promises (the gap is stated).
- **BROKEN**: implemented but known not to work (none found; see "Loose ends").
- **PLANNED**: in `ROADMAP.md` or a milestone, no code.
- **MISSING**: neither code nor plan.
- **REMOVED (owner)**: removed on the owner's instruction on 2026-12-06. Re-adding is an owner decision, not a gap.
- **N/A**: does not fit the architecture (for example SQL migrations for training data).
- **UNVERIFIED**: code exists but this audit could not confirm it works end to end (needs a device, a provider key or hosted QA).

## 1. Architecture facts that constrain everything later

| Fact | Evidence |
|---|---|
| One React 19 + Vite web app for every screen; no native shells | `frontend/`, `docs/next/adr/0016-universal-web-app.md` |
| API is plain `node:http`, three runtime dependencies | `api/server.js`, `api/package.json` (`@simplewebauthn/server`, `undici`, `web-push`) |
| Training data is JSON per user under `DATA_DIR` (`state-<uid>.json`, `db.json`), written temp-then-rename | `api/durable.js`, `CLAUDE.md` "API" |
| No SQL for training data. Supabase holds hosted accounts and (parked) billing only | `supabase/migrations/20261123013131_profiles.sql`, `…_billing.sql`, `supabase/functions/*`, ADR 0008, ADR 0011 |
| Sync: one document per profile with a server revision; 409 + field-level merge | `frontend/src/lib/sync-merge.js`, `api/sync-stamps.js` (parity test) |
| Database storage is a planned, separate compatibility break | `ROADMAP.md` "Later: database storage" (#191) |
| Frontend runtime dependencies are more than "React + Router + Zustand" | `frontend/package.json`: also `three`, `echarts`, `motion`, `@mediapipe/tasks-vision`, `@sports-alliance/sports-lib`, `jsqr`, `lean-qr`. `CLAUDE.md` understates this. |
| Exercise media are licensed (Gym visual), 180 px only | `NOTICE.md`, `catalogue/media/NOTICE.md`, `scripts/catalogue/check-media.mjs`, ADR 0009 |

Consequence for later stages: any "database schema change" in the brief maps to a new optional field in
the state document plus its sync stamp and merge rule, not a SQL migration.

## 2. Inventory

### 2.1 Exercise catalogue and library

| Capability | Status | Evidence |
|---|---|---|
| Catalogue of 5,632 exercises (6,554 ids incl. 922 `variantOf` stubs), one JSON file each, ids never reused | IMPLEMENTED | `catalogue/exercises/*.json`, `catalogue/README.md`, `scripts/catalogue/validate.mjs`, `node scripts/catalogue/build.mjs --check` |
| Fields: `bodyPart`, `equipment`, `target`, `secondaryMuscles`, `category`, `description`, `instructions`, `hold`, `track`, `needs`, `machineKind`, `muscleMap`, `femaleVariant`/`variantOf` | IMPLEMENTED | field census over all files (5,632 have the core fields; `machineKind` 464, `muscleMap` 269, `hold` 135, `needs` 110, `track` 31) |
| Translations, 22 catalogue languages; 25 app locale packs | IMPLEMENTED | `catalogue/i18n/*.json`, `frontend/src/locales/`, `frontend/scripts/check-locales.mjs` |
| Stills and 180 px clips for every id | IMPLEMENTED | `catalogue/media/still` and `clip`, 6,554 files each (counted, not opened) |
| Search: ranking, typo tolerance, gym shorthand, plurals, similar exercises | IMPLEMENTED | `frontend/src/lib/exercises.js`, `similar-exercises.js`, `typo-check.js`; `search-*.test.jsx` |
| Filters by muscle, equipment profile, type; muscle explorer on a body map | IMPLEMENTED | `components/MuscleExplorer.jsx`, `lib/muscle-filter.js`, `lib/equipment.js`, `lib/gym-inventory.js`, `sheets.picker-equipment.test.jsx` |
| Machine brand aliases and user aliases | IMPLEMENTED | `lib/exercise-aliases.js`, `components/ExerciseAliases.jsx`, `api/test/exercise-aliases.test.js` |
| Custom exercises with own photo, GIF or video (EXIF location stripped) | IMPLEMENTED | `lib/media-ingest.js`, `lib/exif-date.js`, `components/CustomMediaField.jsx`, `api/media.js` |
| Merge exercises | IMPLEMENTED | `lib/exercise-merge.js`, `sheets.merge.test.jsx` (ROADMAP still lists #656; it has landed) |
| Swap by same target muscle, same equipment first | IMPLEMENTED | `lib/similar-exercises.js` `sameMuscleFirst`, `sheets.swap-same-muscle.test.jsx` |
| Reviewed substitution families | PARTIAL | `lib/exercise-substitutes.js`: 17 hand-reviewed families (~100 ids) out of 5,632; everything else falls back to "same target muscle" |
| Planned backup exercise per routine slot | IMPLEMENTED | `lib/routines.js`, `sheets.backups.test.jsx` |
| Movement-pattern classification (squat, hinge, push, pull…) | PARTIAL | Stage 2 recheck at `b62fd852`: `frontend/src/content/exercise-levels.js` has generated `pattern` and `level` for 4,388 of 5,632 full exercises and 747 of 922 aliases. `scripts/catalogue/seed-level.mjs` seeds the mapping; catalogue-field integration, validation and eligible uncovered IDs remain. |
| Unilateral vs bilateral | PARTIAL | derived from the name by regex (`lib/exercises.js:232` `ONE_LIMB`) and per-side logging; no catalogue field |
| Mechanics (compound/isolation), force (push/pull) | MISSING | No dedicated catalogue fields; derive or review them independently of movement-pattern classification. |
| Exercise difficulty level | PARTIAL | Stage 2 recheck: the existing generated `EXERCISE_LEVELS` mapping covers the same 5,135 IDs as movement pattern; validate, integrate and extend eligible coverage rather than create a second mapping. |
| MET values | PARTIAL | `lib/active-energy.js` `MET` holds a few values by activity kind, not per exercise |
| Written exercise guides (form cues, mistakes) | PARTIAL | 55 guides, draft, awaiting named review (ADR 0012); `lib/exercise-guide.js`, `components/ExerciseGuide.jsx` |
| Community exercise library on one's own server | IMPLEMENTED | `api/library/*`, `api/test/server-library.test.js` |
| "Suggest a fix" for a catalogue entry | IMPLEMENTED | `catalogue/README.md`, `sheets.jsx` ("Suggest a fix") |
| Exercise provenance per entry | PARTIAL | `textSource: "exercisedb"` on the original 1,324; no source field on later entries or per-field provenance |

### 2.2 Anatomy and muscle visualisation

| Capability | Status | Evidence |
|---|---|---|
| 2D body map: volume, recovering, untrained modes | IMPLEMENTED | `components/BodyMap.jsx`, `lib/body-paths.js`, `lib/recovery-view.js`, `BodyMap.test.jsx` |
| Mini body map on each routine and in the workout | IMPLEMENTED | `components/MiniBodyMap.jsx`, `Workout.muscle-map.test.jsx` |
| 3D anatomical muscle model (WebGL, lazy) | IMPLEMENTED | `components/AnatomyViewer.jsx`, `lib/anatomy-scene.js`, `lib/muscle-3d.js`, `public/anatomy/muscles.glb` (Z-Anatomy/BodyParts3D, CC BY-SA 4.0, `public/anatomy/ATTRIBUTION.md`, build scripts in `docs/next/anatomy/`) |
| Muscle taxonomy: 21 groups, front/side/rear delts, canonicalisation | IMPLEMENTED | `lib/muscles.js` (`MUSCLES`, `canonicalMuscle`, `MUSCLE_MODEL = 2`), `exercise-muscle-map.json` |
| Mannequin demos (pose-based figure) | IMPLEMENTED | `components/mannequin/*`, `MannequinDemo.test.jsx` |
| Activity heatmap (year) | IMPLEMENTED | `components/Heatmap.jsx`, `Heatmap.test.jsx` |

### 2.3 Planning: routines, schedule, programmes

| Capability | Status | Evidence |
|---|---|---|
| Routines per weekday; day override; missed-day note | IMPLEMENTED | `views/Plan.jsx`, `lib/planner.js`, `sheets.dayoverride.test.jsx`, `sheets.missed-day.test.jsx` |
| Rotation (A, B, C…) with rest days | IMPLEMENTED | `lib/rotation.js`, `Plan.rotation.test.jsx` |
| Routine folders, favourites, colours, archive, copy, reorder | IMPLEMENTED | `lib/routine-folders.js`, `routine-favs.js`, `Plan.folders.test.jsx`, `Plan.routine-order.test.jsx` |
| Starter plans (PPL, Upper/Lower, Full Body, 5×5), "Find my plan" | IMPLEMENTED | `api/coach/core/starter-plans.js`, `lib/starter.js`, `sheets.starter.test.jsx` |
| Routine library | IMPLEMENTED | `api/coach/core/routine-library.js`, `lib/routine-library.js`, `docs/ROUTINES_LIBRARY.md`, `routines/` |
| Programmes: multi-week blocks, %1RM or RPE per week, deload weeks, repeat with bump | IMPLEMENTED | `lib/programmes.js`, `views/Programmes.jsx`, `Programmes.test.jsx` |
| Planned deload cycle (every N weeks, auto suggestion) | IMPLEMENTED | `lib/deload-cycle.js`, `components/DeloadCard.jsx` |
| Weekly sets per muscle against target ranges | IMPLEMENTED | `lib/muscle-targets.js`, `lib/weekly-sets.js`, `components/WeeklySets.jsx`, `RoutineWeeklySets.jsx` |
| Share a plan as a file or QR; print as PDF with pictures | IMPLEMENTED | `lib/plan-share.js`, `components/RoutineShare.jsx`, `PrintPlanSheet.jsx` |
| Save a logged workout as a routine | IMPLEMENTED | `components/RoutineFromWorkout.jsx` |
| Session phases (mobility, cool-down) | PLANNED | ROADMAP "After v1.4.6" (#57) |
| Routine variants | PLANNED | ROADMAP v1.4.6 candidates (#1022) |

### 2.4 Progression and training logic

| Capability | Status | Evidence |
|---|---|---|
| Progression rules: off, linear, Greyskull LP, double, steady double, triple, undulating (DUP), density (shorter rests), skill ladder, add time | IMPLEMENTED | `lib/progression.js:29` `POLICIES`, `nextPrescription`; `progression.test.js` |
| Per-rule stall count and deload (factor 0.5 to 0.95, default 0.9) | IMPLEMENTED | `lib/progression.js` `stallCount`, `DELOAD_AFTER`, `selectDeloadCandidate` |
| Explanation of each target ("why this number") | IMPLEMENTED | `lib/progression-copy.js`, `components/ProgressionLab.jsx` |
| Estimated 1RM, 7 formulas plus a blend, RIR-aware | IMPLEMENTED | `lib/onerm.js` `FORMULAS`, `estimate1RM(w, r, formula, rir)` |
| PR detection during and after a session | IMPLEMENTED | `lib/set-records.js`, `lib/finish-workout.js`, `Workout.set-records.test.jsx` |
| Automatic warm-up ramp by load, snapped to the active gym's plates | IMPLEMENTED | `lib/warmup-ramp.js`, `lib/warmup-snap.js`, `components/WarmupConfig.jsx` |
| Plate math per gym (barbell, EZ, trap, Smith, stacks, dumbbell inventory) | IMPLEMENTED | `lib/plates.js`, `lib/dumbbells.js`, `lib/machine-kinds.js`, `sheets.plates.test.jsx` |
| Back-off sets, pyramids, drop sets, rest-pause, cluster sets | IMPLEMENTED | `lib/backoff.js`, `lib/pyramid.js`, `lib/per-set.js`, `lib/workout-model.js` |
| Structural Balance ratios (Poliquin, Thibaudeau, ATG) | IMPLEMENTED | `lib/structuralBalance.js`, `views/StructuralBalance.jsx` |
| Strength level / relative strength | IMPLEMENTED | `lib/strength-level.js`, `lib/relative-strength.js` |
| Wave / percentage progression (5/3/1 style) | IMPLEMENTED (Phase 3, O12) | `wave` policy in `lib/progression.js` (`wavePrescription`): sets at % of a training max, weeks in turn, training max up one step when the closing week's last set makes its reps; programmes still give %1RM per week (ROADMAP #70, #153) |
| AMRAP as a set type inside straight sets | PARTIAL | Greyskull's last set to failure, "to failure" sets, AMRAP circuits (`lib/circuit.js`); no general AMRAP set with rep-range target (ROADMAP #154) |
| Auto-regulation on RPE/RIR (load adjusts from logged effort) | MISSING (planned) | no `autoreg` code; RIR feeds 1RM and fatigue only. ROADMAP #120 |
| Plateau detection as a user-facing insight across exercises | PARTIAL | stalls are counted per exercise inside progression; Coach review reads history; no standalone plateau view |
| Weekly set coefficients (indirect sets count less) | PARTIAL | `lib/muscles.js` defaults to 1.0 primary / 0.4 secondary; `catalogue` `muscleMap.weights` becomes `muscleWeights` through `scripts/catalogue/build.mjs` and `lib/exercises.js`. `muscleWeightsOf` and `loadOfWorkouts` honour explicit per-exercise weights and historical snapshots. `weeklyMuscleSets` in `lib/muscle-targets.js` uses that existing credit but does not pass a hard-set (RPE/reps) predicate. The remaining #771 gap is the weekly hard-set policy, not per-exercise shares. |

### 2.5 Workout experience

| Capability | Status | Evidence |
|---|---|---|
| Guided session: auto start, prefill from last time, rest timer, PRs live | IMPLEMENTED | `views/Workout.jsx`, `lib/session-start.js`, `lib/guided.js`, `components/GuidedCard.jsx` |
| Card, list and focus views | IMPLEMENTED | `views/FocusView.jsx`, `Workout.redesign.test.jsx` |
| Rest timer: per exercise, per set, docked, wheel to 15:00, flash, own sounds | IMPLEMENTED | `components/RestTimer.jsx`, `store/useUI.js`, `lib/rest-sounds.js`, `useUI.rest-*.test.js` |
| Spoken cues (next set, countdown, holds) | IMPLEMENTED | `lib/spoken-cues.js`, `lib/speech.js`, `components/VoiceSettings.jsx` |
| Supersets, circuits, AMRAP, EMOM, intervals/Tabata, run/walk, full-screen player | IMPLEMENTED | `lib/supersetFlow.js`, `lib/circuit.js` `CIRCUIT_MODES`, `components/CircuitPlayer.jsx`, `store/useCircuit.js` |
| Tempo | IMPLEMENTED | `lib/tempo.js`, `components/Tempo.jsx` |
| RIR/RPE effort column, colour-coded | IMPLEMENTED | `lib/effort.js`, `sheets.effort-picker.test.jsx` |
| Timed holds, per-side, distance carries, cardio by time/speed/incline | IMPLEMENTED | `lib/duration.js`, `lib/distance.js`, `lib/incline.js`, `lib/speed.js` |
| Pause and resume, draft survives reload | IMPLEMENTED | `lib/workout-pause.js`, `useStore.draft.test.jsx`, `useUI.work-reload.test.js` |
| Set notes, set videos, set tags | IMPLEMENTED | `lib/set-notes.js`, `lib/set-videos.js`, `lib/set-tags.js` |
| Keyboard shortcuts on desktop | IMPLEMENTED | `lib/workout-keys.js`, `Workout.keys.test.jsx` |
| Wake lock | IMPLEMENTED | `lib/wakelock.js` |
| Camera rep counting (MediaPipe, on-device, opt-in) | IMPLEMENTED, UNVERIFIED on devices | `lib/pose-session.js`, `lib/pose-core.js`, `components/MovementLab.jsx`, ADR 0006 |
| Edit a finished workout; log a past one; undo finish; repeat a past workout | IMPLEMENTED | `lib/session-edit.js`, `lib/session-repeat.js`, `sheets.workout-edit-exit.test.jsx` |
| Learn sessions, skill ladders, glossary, tour | IMPLEMENTED | `views/Learn.jsx`, `lib/learn-sessions.js`, `lib/ladders.js`, `components/Tour.jsx`, `components/Term.jsx` |

### 2.6 Analytics and progress

| Capability | Status | Evidence |
|---|---|---|
| Per-exercise 1RM curve, history, volume, time, set trend | IMPLEMENTED | `views/Stats.jsx`, `lib/exercise-history.js`, `lib/set-trend.js`, `lib/exercise-volume.js` |
| Fatigue and recovery model (half-life decay, RIR-weighted, acute/chronic) | IMPLEMENTED | `lib/recovery.js`, `components/RecoverySheet.jsx` |
| Muscle balance (over/under-trained) | IMPLEMENTED | `lib/structuralBalance-view.js`, MCP `muscle_balance` |
| Streaks with rest-day freeze; challenges; month story; yearly "Wrapped" | IMPLEMENTED | `lib/streak.js`, `lib/challenges.js`, `lib/month-story.js`, `lib/wrapped.js` |
| Body weight chart, goal line, weekly rate | IMPLEMENTED | `lib/bodyweight.js`, `components/WeightRate.jsx` |
| Body measurements with typed custom units | IMPLEMENTED | `lib/measurements.js`, `views/Measurements.jsx` |
| Progress photos with compare slider | IMPLEMENTED | `views/ProgressPhotos.jsx`, `components/PhotoCompare.jsx` |
| Daily check-in / readiness form | IMPLEMENTED | `components/DailyCheckin.jsx`, `lib/daily-form.js` |
| Report and print | IMPLEMENTED | `lib/report.js`, `components/ReportSheet.jsx` |

### 2.7 Nutrition

| Capability | Status | Evidence |
|---|---|---|
| Food diary, barcode lookup (Open Food Facts via the api), hydration | IMPLEMENTED | `components/FoodDiary.jsx`, `components/nutrition/*`, `api/food-lookup.js`, `lib/barcode.js` |
| openNutrition / NutriTrace bridge, ONT import | IMPLEMENTED, UNVERIFIED end to end | `api/sources/nutrition.js`, `components/NutriTraceCard.jsx`, `components/nutrition/OntImport.jsx` |
| Nutrition kept out of the default via Modules | IMPLEMENTED | `lib/modules.js`, `docs/MODULES.md` |

### 2.8 AI Coach

| Capability | Status | Evidence |
|---|---|---|
| Job kinds: plan/create, review, debrief, ask, adapt (mid-workout) | IMPLEMENTED | `api/coach/jobs.js`, `api/coach/core/pipeline.js`, `lib/coach-adapt.js`; `api/coach/prompts/create.md` constrains model-backed weekly plans by days, session time, equipment, limitations and working weights; `CoachChat.jsx` previews and imports them. A separate deterministic constraint solver is a proposed addition, not a missing create-plan flow. |
| Providers: Anthropic, OpenAI, Gemini, OpenRouter, OpenAI-compatible/Ollama, Azure; CLI adapters | IMPLEMENTED, UNVERIFIED with real providers in hosted QA | `api/coach/core/providers.js`, `api/coach/adapters/*`, `api/test/adapters*.test.js` |
| Output validated against schemas; plan validator shared with the app | IMPLEMENTED | `api/coach/core/schemas.js`, `validate.js`, `api/test/coach-schemas.test.js` |
| Deterministic logic kept separate (app computes, Coach proposes, user approves) | IMPLEMENTED | `lib/coach-adapt.js`, preview/approve in `components/CoachActions.jsx` |
| Consent, budgets, quota guidance | IMPLEMENTED | `components/CoachConsentSheet.jsx`, `api/budgets.js`, `api/consent.js` |
| Structured knowledge retrieval over the catalogue | PARTIAL | `api/coach/core/library.js`, `library-data.js` shortlist exercises; integrate the existing generated movement-pattern mapping and reviewed substitution families where useful to retrieval. |

### 2.9 MCP and integrations

| Capability | Status | Evidence |
|---|---|---|
| MCP stdio and Streamable HTTP, scoped `ogt_` tokens, OAuth for connectors | IMPLEMENTED | `mcp/src/index.js`, `http.js`, `remote.js`, `api/tokens.js`, `api/oauth.js`, `docs/MCP_REMOTE.md` |
| Read tools: `list_routines`, `get_routine`, `get_week_plan`, `list_workouts`, `get_workout`, `get_bodyweight`, `muscle_balance`, `preview_session`, `get_programme`, `search_exercises` (+ `estimate_1rm`) | IMPLEMENTED | `mcp/src/tools.js` |
| Write tools: `log_workout`, `create_routine`, `update_routine`, `delete_routine` (via the api, dry run first) | IMPLEMENTED | `mcp/src/write-tools.js`, `routine-tools.js` |
| Weigh-ins, goal, progression, programmes, recovery, summary tools | IN REVIEW | PR 203, not merged |
| Imports: Strong, Hevy (CSV and API), FitNotes, GymMane, JEFIT, Fitbod, Liftosaur (incl. Liftoscript), Liftoff | IMPLEMENTED | `lib/import-csv.js`, `lib/import-apps.js`, `lib/import-hevy.js`, `lib/liftoscript-parity.js` |
| Activity import GPX/TCX/FIT; FIT export | IMPLEMENTED | `lib/addon-activity.js`, `lib/fit-export.js` |
| Export JSON backup, CSV; WebDAV backup; calendar feed; Strava; signed webhooks | IMPLEMENTED | `lib/export-csv.js`, `lib/webdav.js`, `api/integrations/*`, `docs/INTEGRATIONS.md` |
| Health Connect / Apple Health live read-write, watch apps, native-app endpoints, animation packs | REMOVED (owner) | PRs 191 to 194; `docs/next/NEXT-STEPS.md` §0 |
| BLE heart-rate straps (Web Bluetooth) | MISSING | `lib/heart-rate.js` only keeps fields the removed watch wrote; ADR 0003 discussed BLE |

### 2.10 Platform, accounts, offline

| Capability | Status | Evidence |
|---|---|---|
| Passkeys, optional password, OIDC sign-in, Supabase (Cloud edition), guest mode | IMPLEMENTED | `api/server.js`, `api/oidc/*`, `api/supabase-jwt.js`, `lib/guest.js`, ADR 0008, 0013 |
| Account recovery when every passkey is lost | IMPLEMENTED | `api/recover.js`, `components/LostAccess.jsx` (ROADMAP #584 has landed) |
| Account and data deletion, linked deletion | IMPLEMENTED | `components/DeleteAccount.jsx`, ADR 0014 |
| Offline: service worker app shell and media cache, local state, sync banner | IMPLEMENTED | `public/sw.js`, `lib/media-store-idb.js`, `components/SyncBanner.jsx` |
| Multi-device field-level merge | IMPLEMENTED | `lib/sync-merge.js`, `useStore.sync*.test.jsx` |
| Web Push for rest end and reminders | IMPLEMENTED, UNVERIFIED on iOS devices | `lib/push.js`, `api/push-messages.js` |
| Trainers and gyms, admin dashboard, invites, audit log | IMPLEMENTED | `api/trainers/*`, `views/Trainer.jsx`, `views/Admin.jsx` |
| Modules (switch parts of the app off) | IMPLEMENTED | `lib/modules.js`, `views/Modules.jsx` |
| 25 locales, RTL | IMPLEMENTED | `frontend/src/locales/`, `lib/bidi.js` |
| Accessibility: axe e2e, contrast and tap-target tests | IMPLEMENTED (one known baseline entry, `/home`) | `frontend/e2e/a11y.e2e.mjs`, `a11y-*.test.js`, `tap-targets.test.js` |
| Billing (Stripe) | PARTIAL, parked | `supabase/functions/*checkout*`, ADR 0011 |
| Database storage for training data | PLANNED | ROADMAP #191 |

## 3. Loose ends found (not bugs in the brief's sense)

- `CLAUDE.md` "Dependency-light" lists React + Router + Zustand; `frontend/package.json` has seven more runtime dependencies.
- `README.md` still lists Apple Health / Health Connect reads and the release table mentions watch apps; `docs/ADDONS.md:129` names Health Connect. The legal texts are already an owner-gated item in NEXT-STEPS.
- `ROADMAP.md` lists merge exercises (#656) and account recovery (#584) as future; both exist.
- From NEXT-STEPS §0: `finishWorkoutNow` unused by the app; `lib/anim-quality.js` used only by a release script; `autoEnded` workouts still say "Ended by itself".
- No IMPLEMENTED-BUT-BROKEN capability was found. The test suites are the only runtime evidence; hosted QA has not been run (release verdict `BACKEND_AND_FUNCTIONAL_WEB_BLOCKED`).

## 4. What this means for stage 2

Already present, so an external project must be measurably better to be worth anything:
progression rules, 1RM, warm-ups, plates, circuits/intervals, imports (GymMane included), 2D and 3D anatomy
(Z-Anatomy is already integrated), offline PWA, MCP.

Real gaps worth testing competitors and datasets against:

1. Exercise metadata: validate and integrate existing movement-pattern and difficulty mappings and fill eligible uncovered IDs; add dedicated mechanics, force, unilateral, MET and per-field provenance where appropriate.
2. Substitution coverage beyond 17 reviewed families.
3. RPE/RIR auto-regulation, 5/3/1-style training max with AMRAP top sets, general AMRAP sets.
4. A plateau insight that spans exercises.
5. A hard-set filter for weekly muscle targets; preserve existing per-exercise `muscleMap`/`muscleWeights` overrides and default fractional credit.
6. Web Bluetooth heart rate (would be a new capability; check it against the removal decision with the owner).

## 5. Baseline

Run on this commit in the session container (Linux, Node 22.23.5, 4 cores), dependencies from the
project's own lockfiles (`npm ci`). Nothing else installed.

| Suite | Command | Result |
|---|---|---|
| api | `cd api && npm test` | 1,432 tests: 1,429 passed, 0 failed, 3 skipped |
| mcp | `cd mcp && npm test` | 162 tests: 161 passed, 1 skipped |
| frontend | `cd frontend && npx vitest run --maxWorkers=4` | 873 files, 9,713 tests passed, 0 failed (188 s) |

Not run: the build, the Safari 15.5 bundle guard, locale/catalogue/coach-asset/API-doc checks, Playwright
e2e and a11y, `docker compose up`, hosted QA. The counts are slightly above NEXT-STEPS §0 (head of PR 196)
because PRs 197 to 202 added tests.
