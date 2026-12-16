# openGym: what it can do, and what is left

The current capability map of this repository. It replaces the 2026-12-06 snapshot in
[research/OPENGYM_CURRENT_FEATURE_INVENTORY.md](research/OPENGYM_CURRENT_FEATURE_INVENTORY.md),
which was written before rounds 1 to 3 of the feature roadmap were built.

| | |
|---|---|
| Written | 2026-12-09 |
| Updated | 2026-12-15: sections 2.1, 2.7, 2.9, 2.11, 2.22 and 4a for the completion work (favourites and recipes, water in mL or US fl oz, a gear session counted once when at least half of the shorter of a watch activity and a workout lies inside the other, the admin invite tests, recovery on Windows, the Settings screen). The code reached `main` with PR #286 (merged 2026-12-15 at 21:45:55Z, merge commit `821425d6e`), PR #290 (merge commit `9c8c98c9a`) and PR #291 (merge commit `bae13fe3b`), the last two merged on 2026-12-16. `main` is at `bae13fe3b` and nothing is deployed; the results of the runs on it are in the [readiness record](acceptance/RELEASE-READINESS-2026-12-15.md). The test counts in 2.21 and the appendix are from the original run and were not redone |
| Commit | `6f9895d3c` for the capability map; section 4 and the appendix updated after the two wrap-up rounds on the same branch (PR #244) |
| Method | Every capability below was looked up in the code at that commit; the file named is where it lives. Counts come from commands run on that tree (listed in the appendix). Where a doc claims something the code does not show, section 6 says so. |
| Not looked at | The hosted deployment, real phones, browsers other than Chromium, the exercise media themselves (they are never opened or fed to an AI tool). A headless Chromium check of the round 3 screens against a local API is in [next/evidence/2026-12-09-round3-browser-acceptance.md](next/evidence/2026-12-09-round3-browser-acceptance.md). |

Paths that start with `lib/`, `components/`, `views/`, `store/` or `content/` are under
`frontend/src/`. Paths that start with `api/`, `mcp/`, `catalogue/`, `scripts/` or `docs/` are
from the repository root.

**Status words used below**

- **Built**: in the code with tests beside it.
- **Built, needs real-file acceptance**: built and tested against files made from the published
  formats; a real export from the other app has not been read yet.
- **Partial**: works, with the gap stated.
- **Off by default (`SWITCH`)**: built, but the server's owner has to turn it on.
- **Owner-gated**: built or prepared, but it waits on the owner (a decision, an account, a review).
- **Not built**: no code.

---

## 1. What openGym is

openGym is a gym and body-weight tracker you host yourself. A server is two containers, `api`
(plain Node, `api/server.js`) and `web` (nginx serving the React app and proxying `/api`), plus a
`./data` folder the owner keeps: every profile is a JSON file in that folder, written
temp-then-rename (`api/durable.js`). There is no third-party account, no telemetry and no
third-party runtime call in the default build; optional pieces (the AI Coach, the MCP server,
webhooks, Strava, the food lookup) only talk to the outside when the server's owner switches them
on. The same web app runs on desktop, Android, iPhone and iPad and installs as a PWA; there are
no native shells any more ([ADR 0016](next/adr/0016-universal-web-app.md)). Without an account it
runs as a guest, keeping everything in the browser. The code is AGPL-3.0-or-later.
The exercise stills and clips are licensed separately from Gym visual (`NOTICE.md`,
`catalogue/media/NOTICE.md`): only 180 px files may be in the repository, CI, the image, the demo
or a server, a CI step checks it (`scripts/catalogue/check-media.mjs`), and they are never given
to a model or put in a build that takes payment ([ADR 0009](next/adr/0009-media-licence.md)).

This fork (openGym Next, also called Ironvane in older notes) adds a separate **Cloud edition**,
built only with `VITE_EDITION=cloud`, which signs in through a hosted Supabase project
([ADR 0008](next/adr/0008-cloud-edition.md), [ADR 0013](next/adr/0013-cloud-sign-in-through-oidc.md)).
That is the one approved exception to "no third-party runtime calls"; its code lives in
`lib/cloud/`, `views/cloud/` and `supabase/` and is never imported statically from the default
build.

---

## 2. Capability map

### 2.1 Accounts and sign-in

| What a person can do | Where it lives | Status |
|---|---|---|
| Sign in with a passkey (Face ID, Touch ID, a security key); several passkeys per profile | `api/server.js` (`/api/register/*`, `/api/login/*`, `@simplewebauthn/server`), `api/passkeys-store.js`, `components/Passkeys.jsx`, `views/Login.jsx` | Built |
| Sign in with a name and password | `api/password.js`, `api/rate-limit.js` (wrong answers pause sign-in), `components/PasswordAuth.jsx` | Off by default (`PASSWORD_LOGIN`) |
| Use the app without an account ("Continue without account"), then carry the guest's workouts and weigh-ins into an account later | `lib/guest.js`, `lib/sync-merge.js` (`adoptWeighIns`, guest adoption), `docs/dev/WEIGH_IN_ADOPTION.md` | Built (`ALLOW_GUEST`, on by default) |
| Sign in through an OIDC identity provider (the hosted deployment uses its Supabase project as one), with group to role mapping, link and unlink | `api/oidc/` (`config.js`, `provider.js`, `accounts.js`, `routes.js`), `api/role-claims.js`, `components/OidcAccount.jsx`, `components/AdminOidc.jsx` | Off by default (`OIDC_ISSUER`) |
| Pair a new device with a one-time code or QR from a signed-in one | `api/device-link.js`, `lib/device-link.js`, `views/Login.jsx` | Built |
| Get back in when every passkey is lost (an admin or `node recover.js` hands out a one-time code) | `api/recover.js`, `api/admin-socket.js`, `components/LostAccess.jsx`, `docs/SELF_HOSTING.md` | Built and tested on Windows and on Linux CI (run 49653467260, 2026-12-15). A server run directly on Windows opens no admin socket by design, so `recover.js` does not work there (it says so; an admin can still make a code for anyone but the owner) |
| Sign out everywhere; sessions last `SESSION_DAYS` | `api/server.js` (signed session cookie, HMAC with `DATA_DIR/secret`) | Built |
| Delete my account and all its data | `components/DeleteAccount.jsx`, `api/server.js` | Built |
| Invite-only sign-up with invite codes | `api/server.js` (invites in `db.json`) | Off by default (`INVITE_ONLY`) |
| Admin dashboard: profiles, invites, activity log, password resets, the Coach's setup, the community library | `views/Admin.jsx`, `views/AdminCoach.jsx`, `views/AdminCommunity.jsx`, `api/server.js` (`/api/admin/*`) | Built; needs `ADMIN_UIDS` or `FIRST_USER_ADMIN` |
| Activity log of sign-ins and admin actions | `api/server.js` (`AUDIT_*`) | Built (on by default; `AUDIT_IP=off` by default) |
| Gyms, gym leads and trainers: a trainer sees and plans for members who agreed, sends notices and photos | `api/trainers/` (routes, permissions in `api/permissions.js`), `views/Trainer.jsx`, `views/MyTrainer.jsx`, `components/TrainerMember.jsx`, `docs/TRAINERS.md` | Off by default (`TRAINERS`) |
| Admins see members' training data again | `views/Admin.jsx` | Off by default (`ADMIN_DATA_VIEW`) |
| Cloud edition account: sign-up, email confirmation, password reset, export, linked deletion | `lib/cloud/`, `views/cloud/Account.jsx`, `supabase/`, ADR 0013 and 0014 | Owner-gated (built with `VITE_EDITION=cloud`; production runs it) |
| Billing (Stripe checkout and portal) | `supabase/functions/` | Partial: functions exist, parked by [ADR 0011](next/adr/0011-payments-iap.md); no paid tier is offered |

### 2.2 Workouts and logging

| What a person can do | Where it lives | Status |
|---|---|---|
| Start today's session from the plan; weights pre-filled from last time; records shown as they happen | `views/Workout.jsx`, `lib/session-start.js`, `lib/workout-model.js`, `lib/finish-workout.js` | Built |
| Card, list or focus layout; a guided mode with one exercise's cues at a time | `views/FocusView.jsx`, `lib/guided.js`, `components/GuidedCard.jsx`, `components/WorkoutSettingsSheet.jsx` | Built |
| Sets with weight, reps, RIR or RPE; per-side reps; timed holds; distance carries; cardio by time, speed and incline | `lib/effort.js`, `lib/duration.js`, `lib/distance.js`, `lib/speed.js`, `lib/incline.js` | Built |
| Type sets as text ("100x5x3" for three sets of 100 × 5) | `lib/set-shorthand.js` (roadmap O3) | Built |
| Drop sets, rest-pause, cluster sets, back-off sets, pyramids | `lib/per-set.js`, `lib/backoff.js`, `lib/pyramid.js`, `docs/dev/SET_TYPES.md` | Built |
| Supersets, circuits, AMRAP, EMOM and intervals with a full-screen player | `lib/supersetFlow.js`, `lib/circuit.js` (`CIRCUIT_MODES`: circuit, amrap, emom, intervals), `components/CircuitPlayer.jsx`, `store/useCircuit.js` | Built |
| Automatic warm-ups by load, rounded to the plates of the gym in use | `lib/warmup-ramp.js`, `lib/warmup-snap.js`, `components/WarmupConfig.jsx` | Built |
| Rest timer per exercise or per set, docked, up to 15:00, own sounds, screen flash, Web Push when the phone is locked | `components/RestTimer.jsx`, `store/useUI.js`, `lib/rest-sounds.js`, `lib/push.js` | Built |
| Mobility and cool-down blocks in a session, kept out of volume, records and progression | `lib/routine-blocks.js`, `lib/workout-model.js` (`blockOf`, `isRecoveryBlockEntry`), roadmap N19 | Built |
| A set logged at 0 reps counts as a missed attempt: kept in history, never a record or a working weight | `lib/workout-model.js` (`isMissedAttempt`), roadmap N15 | Built |
| Log a past workout; edit, move or undo a finished one; repeat a past workout | `lib/backfill.js`, `lib/session-edit.js`, `lib/session-repeat.js`, `sheets.jsx` (`beginBackfill`) | Built |
| Paste a workout as text and log it (roadmap R5) | `lib/log-text.js`, `components/LogFromText.jsx` | Built (reads cardio, carries, rest-pause, per side, bands and `3x8 @ 60kg`); a second session in one paste is flagged, not logged; it logs on the day picked |
| A folded exercise card shows the count and the best set ("3 sets · 70×3") | `lib/exercise-history.js` (`bestSetIn`), `views/Workout.jsx` (roadmap R6) | Built |
| Swap to a planned backup or a similar exercise; machine stacks with their real steps | `lib/routine-backups.js`, `lib/similar-exercises.js`, `lib/dumbbells.js`, `lib/machine-kinds.js` | Built |
| Plate math for barbell, EZ, trap and Smith; dumbbell, band and machine-stack inventories per gym; named cable stacks shared by several exercises (N22); numbers kept per gym and machine brand | `lib/plates.js`, `lib/gym-inventory.js`, `lib/dumbbells.js`, `lib/bands.js`, `lib/gym-split.js` | Built |
| NFC stickers that start today's workout, show a gym membership code or jump to a machine's exercise (Web NFC, Chrome on Android) | `lib/nfc.js`, `lib/nfc-tags.js`, `components/Nfc.jsx`, `views/CheckIn.jsx` | Built |
| "Find my weight" on an exercise never logged | `lib/load-finder.js`, `components/LoadFinder.jsx` | Built |
| Tempo, set notes, set videos, set tags, spoken cues, keyboard shortcuts, wake lock, pause and resume | `lib/tempo.js`, `lib/set-notes.js`, `lib/set-videos.js`, `lib/set-tags.js`, `lib/spoken-cues.js`, `lib/workout-keys.js`, `lib/wakelock.js`, `lib/workout-pause.js` | Built |
| Camera rep counting (squat), on the device, opt-in | `lib/pose-session.js`, `lib/pose-core.js`, `components/MovementLab.jsx`, [ADR 0006](next/adr/0006-ep10-mediapipe.md) | Partial: one movement; not checked on real phones; a second movement waits for clips (EP10-T04) |
| Coming back after a break starts lighter (roadmap O2) | `lib/layoff.js` (`cfg.layoff`, off unless the exercise asks) | Built, off by default (D3) |

### 2.3 Routines, plans and programmes

| What a person can do | Where it lives | Status |
|---|---|---|
| A routine per weekday, a moved or skipped day, a rotation (A, B, C) instead of weekdays | `views/Plan.jsx`, `lib/planner.js`, `lib/rotation.js`, `lib/day-sessions.js` | Built |
| Edit routines: folders, favourites, colours, archive, copy, drag to reorder | `views/RoutineEdit.jsx`, `lib/routine-folders.js`, `lib/routine-favs.js` | Built |
| Progression rules per routine or per exercise: 13 rules plus off (linear, Greyskull, double, steady double, triple, undulating, wave, density, skill ladder, total reps, stages, add time, add distance) | `lib/progression.js` (`POLICIES`), `lib/progression-copy.js` (why each number), `components/ProgressionLab.jsx` | Built |
| Wave (percentage of a training max, 5/3/1 style) (O12) | `lib/progression.js` (`wave`) | Built |
| GZCLP-style stages (N14), sum of reps (N9), distance steps in metres or yards (N18) | `lib/progression.js` (`stages`, `sum`, `distance`), `lib/distance.js` | Built (the Coach's prompt describes stages; it does not yet describe `ladder` and `distance`) |
| See the next four sessions a rule would give (N10) | `lib/rule-preview.js` | Built (reps-based work only) |
| RPE ceiling: a raise is held when the last top set was too hard (O1) | `lib/progression.js` (`rpeCap`), `lib/session-start.js` | Built, off by default (D3) |
| A weight beside a programme's RPE target ("aim for RPE 8, about 95 kg") (N1) | `lib/onerm.js` (`rpePct`), `lib/programmes.js` (`rpeWeight`) | Built |
| Programmes: weeks with %1RM or RPE per week, deloads, repeat with a bump; move on by calendar (default) or by sessions done; "Repeat this week" (R7) | `lib/programmes.js`, `views/Programmes.jsx`, `api/coach/core/programme-week.js` (copy, parity test) | Built |
| Planned deload every N weeks | `lib/deload-cycle.js`, `components/DeloadCard.jsx` | Built |
| Weekly sets per muscle against ranges; optionally hard sets only (O5) | `lib/muscle-targets.js` (`hardSetsOnly`), `lib/weekly-sets.js`, `components/WeeklySets.jsx`, `components/RoutineWeeklySets.jsx` | Built (hard sets off by default, D3) |
| Routine variants A to D (N21) | `lib/routine-variants.js`, `views/RoutineEdit.jsx`, `components/StartSheets.jsx` | Built (plan files, links and the printout carry variant A only) |
| Choose which session edits go back into the routine (N8); "3 × 5+" notation for a last set to failure (N7) | `lib/routines.js` (`routineChangesFromEntry`), `lib/history.js` (`setsRepsText`) | Built |
| Four starter plans and four "away" plans (eight entries in `STARTER_PLANS`); "Find my plan" from goal, days, minutes, equipment and experience (rule-based generator, O7) | `api/coach/core/starter-plans.js` (`STARTER_PLANS`: ppl, upper-lower, full-body, 5x5, home-bw, dumbbells, bands, hotel; `AWAY_PLANS`), `api/coach/core/plan-generator.js`, `lib/planner.js`, `views/Onboarding.jsx` (`/start`) | Built |
| "Compose for me": fill an interval or circuit block from a pool (O14) | `components/IntervalComposer.jsx`, `lib/interval-pool.js` | Built |
| Combine routines in one session; save a logged workout as a routine | `lib/session-merge.js`, `components/RoutineFromWorkout.jsx` | Built |
| Share a plan as a file, link or QR, with custom exercises carried along (N20); print it as a PDF with pictures | `lib/plan-share.js`, `lib/routine-link.js`, `components/RoutineShare.jsx`, `components/PrintPlanSheet.jsx` | Built |
| Routine library the Coach can suggest and import; the public routines site | `api/coach/core/routine-library.js`, `lib/routine-library.js`, `routines/`, `scripts/routines/`, `docs/ROUTINES_LIBRARY.md` | Built |
| Community library on one's own server (shared exercises, photos, sounds, with moderation) | `api/library/`, `views/Community.jsx`, `views/AdminCommunity.jsx` | Off by default (`LIBRARY`) |

### 2.4 Exercises and catalogue

| What a person can do | Where it lives | Status |
|---|---|---|
| Browse and search 5,632 exercises (6,554 ids with 922 `variantOf` entries), typo-tolerant, by muscle on a body map, filtered by the equipment owned | `catalogue/exercises/*.json`, generated `lib/exercises-data.js`, `lib/exercises.js`, `lib/typo-check.js`, `views/Library.jsx`, `components/MuscleExplorer.jsx`, `lib/equipment.js` | Built |
| Exercise names and instructions in 22 catalogue languages | `catalogue/i18n/*.json` (22 files) | Built |
| A 180 px still and clip for every id (6,554 each) | `catalogue/media/still`, `catalogue/media/clip` (counted, not opened) | Built; licensed separately |
| Level and movement pattern per exercise (O6) | generated `content/exercise-levels.js` (`EXERCISE_LEVELS`, 5,170 ids); 31 catalogue records carry their own `level` and `pattern` | Partial: generated mapping, not reviewed record by record (D1, D2 at their defaults) |
| A text source on every exercise (O10) | `textSource` in every record: 1,324 `exercisedb`, 4,308 `opengym` | Built |
| A retired exercise points to its replacement (O11) | `replacedBy` in `scripts/catalogue/validate.mjs`, `lib/exercises.js` | Built (mechanism; no record uses it yet) |
| Custom exercises with an own photo, GIF or video (EXIF location stripped on the device) | `lib/media-ingest.js`, `lib/exif-date.js`, `components/CustomMediaField.jsx`, `api/media.js` | Built (`MEDIA_UPLOADS` on by default) |
| Merge two exercises; aliases (machine brands, own names) | `lib/exercise-merge.js`, `lib/exercise-aliases.js`, `components/ExerciseAliases.jsx` | Built |
| Substitutes: 17 reviewed movement families, then same target muscle, same equipment first; custom exercises as substitutes (N20); swap similarity (O4) | `lib/exercise-substitutes.js` (`SUBSTITUTE_FAMILIES`), `lib/similar-exercises.js`, `lib/backup-suggestions.js` | Built (reviewed families cover about 100 ids; the rest fall back to "same muscle") |
| Written form guides (cues, mistakes, breathing, easier and harder) | `content/exercise-guides.js` (56 guides), `lib/exercise-guide.js`, `components/ExerciseGuide.jsx` | Owner-gated: all 56 are `review: 'draft'` until a named reviewer reads them (ADR 0012, D19) |
| Mannequin movement demos, 2D body map, 3D muscle model (lazy WebGL, SVG fallback) | `components/mannequin/`, `components/BodyMap.jsx`, `components/AnatomyViewer.jsx`, `lib/anatomy-scene.js`, `public/anatomy/` (CC BY-SA, `ATTRIBUTION.md`) | Built |
| "Suggest a fix" for a catalogue entry | `sheets.jsx`, `catalogue/README.md` | Built |

### 2.5 Statistics and records

| What a person can do | Where it lives | Status |
|---|---|---|
| Estimated 1RM per exercise (7 formulas plus a weighted blend, RIR-aware) and its curve | `lib/onerm.js` (`FORMULAS`), `views/Stats.jsx`, `lib/exercise-history.js` | Built |
| Records and trophies: load, reps, longest hold, longest distance or duration, best pace (R4); "#N ever" rank of a set (N4) | `lib/set-records.js`, `lib/motion-records.js`, `components/SetRecord.jsx` | Built (the "how close to a record" line is rep work only) |
| Stalled lifts, and "getting harder at the same weight" (R1) | `lib/plateaus.js`, `lib/effort-creep.js`, `components/PlateausCard.jsx` (O13) | Built |
| Workouts by time of day (R2) | `lib/time-of-day.js`, `views/Stats.jsx` | Built (date-only imports are left out) |
| Strength levels and relative strength; IPF GL, Wilks 2020, Foster age factors (N13); calculators | `lib/strength-level.js`, `lib/relative-strength.js`, `lib/calculators.js`, `components/StrengthLevel.jsx`, `views/Tools.jsx` | Built (thresholds rounded from strengthlevel.com, D8; masters factors questioned, D12) |
| Structural Balance ratios (Poliquin, Thibaudeau, ATG) | `lib/structuralBalance.js`, `views/StructuralBalance.jsx` | Built |
| Wrapped (the year), month story, challenges, streaks with rest-day freezes, year heatmap | `lib/wrapped.js`, `components/Wrapped.jsx`, `api/wrapped.js`, `lib/month-story.js`, `lib/challenges.js`, `lib/streak.js`, `components/Heatmap.jsx` | Built |
| Consistency grades A to F over 4 to 52 weeks (N12) | `lib/consistency-grade.js`, `components/ConsistencyCard.jsx` | Built |
| Anniversaries of the first workout and old records (N6) | `lib/anniversaries.js`, `components/Anniversary.jsx` | Built |
| A report to print or save | `lib/report.js`, `lib/report-print.js`, `components/ReportSheet.jsx` | Built |
| Goals per exercise (N3); favourite lifts on Home (N5); goals for a month or a year (R3) | `lib/ex-goals.js`, `lib/fav-lifts.js`, `components/FavLifts.jsx`, `lib/period-goals.js`, `components/PeriodGoals.jsx` | Built |
| Leave an exercise out of statistics (R10) | `lib/stats-exclude.js` (`S.exStatsOff`), `api/coach/core/context.js` (copy, parity test) | Built (Stats and History still count such a workout differently: owner call, 4b) |
| Lifetime totals, volume per exercise, set trend, time per exercise | `lib/lifetime.js`, `lib/exercise-volume.js`, `lib/set-trend.js`, `lib/exercise-time.js` | Built |

### 2.6 Body

| What a person can do | Where it lives | Status |
|---|---|---|
| Weigh-ins (several per day), a goal, the weekly rate, a smoothed trend and a goal date (N2) | `lib/bodyweight.js`, `lib/weigh-ins.js`, `components/WeightRate.jsx`, `components/LineChart.jsx` | Built |
| Weigh-in insights: a weekday pattern and unusual readings (N17) | `lib/weigh-insights.js`, `components/WeighInsights.jsx` | Built |
| Body measurements, one check-in per day, custom fields with their own unit | `lib/measurements.js`, `views/Measurements.jsx` | Built |
| Body estimates: BMR, daily energy, waist ratios, labelled as estimates with no verdicts (N16, D10) | `lib/body-derived.js`, `views/Measurements.jsx` | Built |
| Progress photos with a compare slider | `views/ProgressPhotos.jsx`, `components/PhotoCompare.jsx` | Built |
| Reminders to weigh in, measure or take a progress photo every so many days, bundled into one push | `lib/checkin-reminder.js`, `api/checkin-reminder.js` | Built |
| Tap the drawn body or a photo of yourself to see exercises for that area (photos stay in the browser) | `lib/body-focus.js`, `components/BodyFocus.jsx` (module `bodyfocus`) | Built; not tried on a real phone with a real photo |

### 2.7 Nutrition

| What a person can do | Where it lives | Status |
|---|---|---|
| Food diary with portions | `views/Nutrition.jsx`, `components/FoodDiary.jsx`, `components/nutrition/`, `lib/nutrition/diary.js`, `lib/nutrition/entry.js` | Built (module `nutrition`) |
| Favourites and recipes: save a food once from a diary row or a lookup; build a recipe from favourites, past foods or ingredients typed in; log some servings of it, after a preview, as an ordinary diary entry | `lib/nutrition/foods.js`, `components/nutrition/SavedFoods.jsx`, `components/nutrition/RecipeSheet.jsx`, `components/nutrition/RecipeLogSheet.jsx`, `components/nutrition/FavouriteToggle.jsx` | Built (module `nutrition`): one optional synced collection, `nutritionFoods`, kept out of the Coach's payload; a nutrient an ingredient lacks stays unknown and grams are never converted to millilitres |
| Barcode and name lookup through the server (Open Food Facts) | `api/food-lookup.js`, `lib/barcode.js`, `components/ScanCode.jsx`, `components/nutrition/FoodLookup.jsx` | Off by default (`FOOD_LOOKUP`) |
| Water with an own daily goal, shown and typed in mL or US fl oz (stored in whole mL) | `lib/nutrition/hydration.js`, `components/nutrition/HydrationCard.jsx` | Built; the owner's phone and desktop check is still owed |
| Calorie and macro targets, empty until set (R8, D20) | `lib/nutrition/targets.js`, `components/nutrition/FoodTargets.jsx` | Built |
| Import an OpenNutriTracker export | `lib/nutrition/ont-import.js`, `components/nutrition/OntImport.jsx` | Built |
| Read-only link to openNutrition or NutriTrace | `lib/sister-nutrition.js`, `api/sources/nutrition.js`, `components/NutriTraceCard.jsx` | Off by default (`NUTRITION_SOURCE`); not checked end to end |

### 2.8 Recovery and readiness

| What a person can do | Where it lives | Status |
|---|---|---|
| Muscle recovery map (half-life decay, effort-weighted) and a recovery sheet | `lib/recovery.js`, `lib/recovery-view.js`, `components/RecoverySheet.jsx`, `components/RecoveryHint.jsx`, `docs/dev/FATIGUE_SETS_MODEL.md` | Built |
| Daily form before a workout: four optional 1-to-5 answers, and an offer to go lighter on a rough day (never chosen for you) | `components/DailyCheckin.jsx`, `lib/daily-form.js` | Built (off until switched on) |
| Steps and sleep targets beside the day's vitals (R9, D20) | `lib/vital-targets.js`, `components/DailyFormCard.jsx` | Built |

### 2.9 Health and activities

All files are read on the device and never uploaded, except through the upload address, which
the server holds only until a device collects it.

| What a person can do | Where it lives | Status |
|---|---|---|
| Import activities and vitals from a FIT, GPX or TCX file, an Apple Health export, a Health Connect export, a Gadgetbridge database or a CSV (N23) | `lib/health-records.js`, `lib/fit-decode.js` (own FIT decoder), `lib/fit-health.js`, `lib/track-files.js`, `lib/apple-health.js`, `lib/health-connect.js`, `lib/gadgetbridge.js`, `lib/health-csv.js`, `lib/sqlite-read.js`, `lib/unzip.js`, `components/HealthImportSheet.jsx` | Built, needs real-file acceptance for Health Connect and Gadgetbridge (D17). On Safari before 16.4 a zip must be unzipped first (D14) |
| Daily vitals (resting HR, HRV, sleep, steps, weight, body fat) kept and synced, or kept on this device only | `lib/vitals.js` (`S.vitals`) | Built |
| Activity history with laps (R12) and a gear picker | `lib/activities.js`, `lib/activity-laps.js`, `components/ActivitySheet.jsx` | Built: laps from FIT, TCX, Apple Health and Health Connect (Health Connect lap names inferred, needs real-file acceptance, D17); a hand-entered activity can carry a distance |
| Shoes and gear with distance, time and an expected life in distance, hours or both (R13); a watch activity and a workout on the same gear are one session, counted once with the larger distance and the longer time of the two, when at least half of the shorter of the two lies inside the other (the same run from two sources counts once too); otherwise it is a session of its own with its full distance and time | `lib/gear.js`, `lib/gear-totals.js` (`sameSession`), `components/Gear.jsx`, MCP `list_gear` | Built; gear is in the workout and activities CSV and in the JSON backup. The period goals keep their own rule, any overlap with a workout |
| An upload address FitoTrack or any app can POST a GPX, TCX or FIT file to (R14, ADR 0017) | `api/inbox.js`, `api/inbox-routes.js`, `kind: 'inbox'` tokens in `api/tokens.js`, `lib/activity-inbox.js`, `lib/activity-inbox-run.js`, `components/ActivityInbox.jsx` | Off by default (`ACTIVITY_UPLOADS`, needs `API_TOKENS`); not tried against a real FitoTrack |
| Garmin `.fit` strength sets into workouts (O9) | `lib/import-fit.js`, `lib/fit-exercise-names.js` | Built, needs real-file acceptance (D5) |
| Flex `graphs.csv` (O8) | `lib/import-apps.js` | Built, needs real-file acceptance (D5) |
| Export a workout as FIT | `lib/fit-export.js` | Built |
| Live phone health stores, watch apps, Web Bluetooth heart rate | removed on the owner's instruction (#191 to #194); D6 keeps Bluetooth out | Not built (removed) |

### 2.10 Data import, export and backups

| What a person can do | Where it lives | Status |
|---|---|---|
| Import Strong, FitNotes, Hevy (CSV and API key), GymMane, JEFIT, Fitbod, Liftosaur (with Liftoscript), Liftoff, Flex, Apple Health weight | `lib/import-csv.js`, `lib/import-apps.js`, `lib/import-hevy.js`, `lib/liftoscript-parity.js`, `lib/apple-health.js`, `components/ImportChoices.jsx`, `docs/DATA_IMPORTS.md` | Built (date-only rows carry no made-up time) |
| Export everything as one JSON backup and restore it | `lib/state-json.js`, `lib/backup-sane.js`, `components/backup-restore.js` | Built |
| Export workouts and body data as CSV that openGym reads back | `lib/export-csv.js`, `components/CsvExportSheet.jsx` | Built |
| Daily backup to an own WebDAV or Nextcloud folder, restore on a new device (from the browser, password kept in the browser) | `lib/webdav.js`, `lib/webdav-run.js`, `lib/use-daily-webdav.js`, `components/WebDavBackup.jsx`, `lib/coach-secrets.js`, `docs/WEBDAV_BACKUP.md` | Built |
| Server backup: archive the whole `./data` folder | `docs/SELF_HOSTING.md` (section on backups) | Built (a procedure, not code) |

### 2.11 Sync and offline

| What a person can do | Where it lives | Status |
|---|---|---|
| Use the app offline: service worker app shell and media cache, local state, a sync banner | `public/sw.js`, `lib/media-store-idb.js`, `components/SyncBanner.jsx`, `store/useStore.js` (`gym_state_v1`) | Built |
| Two devices editing at once: one document per profile with a revision; a 409 returns the server copy, the client merges field by field and retries. Stamped maps (`exGoals`, `vitals`, `periodGoals`, `exStatsOff`, `gear`, `stacks`) merge entry by entry, deletions stay deleted, and the deletion maps of collections a version does not know yet are kept; a saved recipe's servings, ingredients and cooked total settle as one group | `lib/sync-merge.js`, `api/sync-stamps.js` (parity test), `lib/sync-changes.js`, `lib/queue.js` | Built |
| Media (custom exercise photos and videos) sync owed uploads | `lib/media-sync.js`, `lib/media-owed.js` | Built |

### 2.12 AI Coach

The Coach proposes; the app computes and the person approves. It needs a server and is off
until the server's owner connects a provider.

| What a person can do | Where it lives | Status |
|---|---|---|
| Build a plan from an intake, review a training block, debrief a workout, ask questions, adapt the workout in progress | `api/coach/jobs.js` (job kinds create, review, debrief, ask, adapt), `api/coach/core/pipeline.js`, `views/CoachChat.jsx`, `views/CoachIntake.jsx`, `components/CoachActions.jsx`, `components/WorkoutCoachSheet.jsx`, `lib/coach-adapt.js` | Owner-gated (needs a provider) |
| Start from the rule-based generator's draft | `api/coach/core/coach-draft.js`, `plan-coach.js` | Built |
| Find something in the app ("App help") | `views/AppHelp.jsx`, `lib/app-help.js`, [ADR 0015](next/adr/0015-coach-app-help.md) | Built |
| Providers: Anthropic, OpenAI, Google Gemini, MiniMax, OpenRouter, any OpenAI-compatible endpoint (Azure, Ollama, LM Studio, llama.cpp, vLLM); in the `coach` image the Claude Agent SDK and the Codex CLI; a ChatGPT plan sign-in (preview) | `api/coach/core/providers.js` (`HTTP_PROVIDERS`), `api/coach/config.js` (`PROVIDERS`), `api/coach/adapters/`, `api/coach/core/adapters/` | Built; not checked with real providers in hosted QA (MiniMax was used on the hosted preview) |
| Local inference: find a model server on the home network and use it with no key | `api/coach/core/local-discovery.js` (ports 11434, 1234, 8080), [ADR 0007](next/adr/0007-ep14-local-inference.md) | Built; one real-model run on 2026-11-15 (qwen2.5:7b, weak reasoning, `docs/next/devices.md`) |
| What it reads: an allowlist by category (plan, training, body weight, profile, preferences; records, measurements and health switchable; an opt-in cohort of medians), at most 12 weeks or 60 sessions, never the name, user id, credentials or other profiles | `api/coach/core/payload.js`, `api/coach/core/categories.js`, `api/coach/core/context.js`, `components/CoachSees.jsx` | Built |
| Consent before anything leaves, per provider and host; daily caps per profile and instance | `lib/coach-consent.js`, `components/CoachConsentSheet.jsx`, `api/consent.js`, `api/budgets.js` | Built |
| Answers checked against schemas and a plan validator the app shares | `api/coach/core/schemas.js`, `api/coach/core/validate.js` | Built |
| Turn it off everywhere | `COACH_DISABLED` | Built |

### 2.13 MCP server

`mcp/src/`: stdio (`index.js`, reads `DATA_DIR` or the api) and Streamable HTTP (`http.js`, the
opt-in `mcp` container behind `/mcp`, OAuth sign-in or scoped tokens). The server reports version
`0.4.0` (`mcp/src/server.js`; 0.3.0 had no `draft_plan` or `list_gear`). It offers **23 tools**: 15 read, 8 write. A scoped token sees only
the tools its scopes allow (`TOOL_NEEDS`); the api checks every read and write again
(`api/tokens.js`). Every write goes through the api the way a device syncs; the MCP server never
writes the data file.

| Tool | Reads or writes | Scope needed | File |
|---|---|---|---|
| `list_routines`, `get_routine`, `get_week_plan`, `preview_session`, `get_programme` | read | Plans: see | `mcp/src/tools.js` |
| `draft_plan` (the generator behind Find my plan; saves nothing) | read | Plans: see | `mcp/src/plan-tools.js` |
| `list_workouts`, `get_workout`, `estimate_1rm`, `muscle_balance`, `list_gear` | read | Workouts: see | `mcp/src/tools.js` |
| `get_recovery`, `get_training_summary` | read | Workouts: see | `mcp/src/assistant-tools.js` |
| `get_bodyweight` | read | Body weight: see | `mcp/src/tools.js` |
| `search_exercises` | read | Workouts or Plans: see | `mcp/src/tools.js` |
| `log_workout` (dry run first) | write | Workouts: change | `mcp/src/write-tools.js` |
| `create_routine`, `update_routine`, `delete_routine` (delete is marked destructive) | write | Plans: change | `mcp/src/routine-tools.js` |
| `set_progression`, `create_programme` | write | Plans: change | `mcp/src/assistant-tools.js` |
| `log_bodyweight`, `set_weight_goal` | write | Body weight: change | `mcp/src/assistant-tools.js` |

The MCP container is off by default (`docker compose --profile mcp`, and `MCP=on` on the api for
the connector sign-in). See `mcp/README.md` and [MCP_REMOTE.md](MCP_REMOTE.md).

### 2.14 API tokens, integrations, calendar feed, webhook, WebDAV

| What a person can do | Where it lives | Status |
|---|---|---|
| Scoped API tokens (`ogt_`) for workouts, plans, body weight, measurements (see or change) and notes (see), 7 to 365 days or until revoked, at most 10 | `api/tokens.js` (`TOKEN_CATEGORIES`), `views/ApiTokens.jsx`, `docs/API_TOKENS.md` | Built (`API_TOKENS`, on by default) |
| Connect an assistant (Claude, ChatGPT) with OAuth consent | `api/oauth.js`, `views/Connect.jsx`, `views/Assistants.jsx`, `lib/connect-resume.js` | Off by default (`MCP`) |
| Calendar feed of planned sessions and finished workouts | `api/integrations/calendar.js`, `components/CalendarFeed.jsx`, `docs/CALENDAR.md` | Built (needs a server and `API_TOKENS`) |
| Signed webhooks to Home Assistant, n8n, ntfy, Node-RED | `api/integrations/providers/webhook.js`, `api/integrations/outbox.js`, `docs/INTEGRATIONS.md` | Off by default (`INTEGRATIONS=webhook`) |
| Strava upload of finished workouts | `api/integrations/providers/strava.js` | Off by default (`STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`) |
| Integrations page | `views/Integrations.jsx`, `lib/integrations.js` | Built |
| WebDAV backup | see 2.10 | Built |

### 2.15 Notifications

| What a person can do | Where it lives | Status |
|---|---|---|
| Web Push for rest over, workout and check-in reminders, nudges, trainer notices | `lib/push.js`, `api/server.js` (`web-push`, VAPID keys in `data/vapid.json`), `api/push-messages.js`, `api/checkin-reminder.js`, `api/nudge.js`, `api/trainers/notify.js` | Built; not checked on real iPhones |
| Sounds and vibration for set checks, records, rest end | `lib/feedback.js`, `lib/sound.js`, `lib/user-sounds.js` | Built |

### 2.16 Internationalisation

| What | Where it lives | Status |
|---|---|---|
| 26 languages: English plus 25 locale packs (ar, bn, cs, da, de, es, fa, fr, hi, hu, id, it, ko, lt, pl, pt, pt-BR, ru, sv, th, tr, uk, vi, zh, zh-TW), 6,146 keys each, in sync | `locales/`, `lib/i18n.js`, `lib/i18n-core.js`, `frontend/scripts/check-locales.mjs` | Built |
| pt-BR inherits from pt, with a fingerprint check | `frontend/scripts/pt-br-inheritance-fingerprint.mjs` | Built |
| Right-to-left (Arabic, Persian) | `lib/bidi.js` | Built |
| Native-speaker review of machine-translated strings | `docs/next/NEXT-STEPS.md` section 3, task 7 | Owner-gated (people task) |

### 2.17 Accessibility

| What | Where it lives | Status |
|---|---|---|
| axe (WCAG 2.0 and 2.1 A and AA) on Home, Plan, Stats, Library and Add-ons, failing on serious or critical violations | `frontend/e2e/a11y.e2e.mjs`, [next/a11y.md](next/a11y.md) | Built; the baseline is empty (passed on Chromium; WebKit not run in this container) |
| Contrast and tap-target unit tests; focus traps in sheets; reduced motion respected | `a11y-contrast-transparency.test.js`, `tap-targets.test.js`, `lib/focus-trap.js`, `lib/a11y-name.js` | Built |
| VoiceOver, TalkBack, 200 % text, keyboard through the 3D map | `docs/next/a11y.md` | Not done (manual, people task) |

### 2.18 Learning and beginner help

| What a person can do | Where it lives | Status |
|---|---|---|
| Experience levels, a shorter Settings for beginners, a replayable tour, first wins | `lib/experience.js`, `lib/levels.js`, `components/Tour.jsx`, `components/FirstWins.jsx`, `lib/wins.js` | Built |
| Learn: playable sessions, skill ladders, a glossary on Workout, Plan and Progress | `views/Learn.jsx`, `lib/learn-sessions.js`, `lib/ladders.js`, `components/Ladders.jsx`, `components/Term.jsx`, `components/ScreenGlossary.jsx` | Built; the Learn content waits for named review (ADR 0012) |
| Modules: switch whole parts off (14 modules, presets "Just training" to "Everything") | `lib/modules.js`, `views/Modules.jsx`, `docs/MODULES.md` | Built |

### 2.19 Self-hosting and deployment

| Way to run it | Where it lives | Status |
|---|---|---|
| Docker Compose: `api` and `web`, optional `mcp` profile, `API_TARGET=coach` for the image with the Agent SDK and Codex | `docker-compose.yml`, `api/Dockerfile`, `web/Dockerfile`, `web/nginx.conf.template` | Built (CI builds and boots all images) |
| Helm chart | `helm/` | Built |
| Plain Kubernetes manifests (kustomize) | `kubernetes/`, `docs/SELF_HOSTING_KUBERNETES.md` | Built |
| NixOS flake packages and module | `contrib/nix/`, `docs/NIX.md` | Built |
| Render blueprint (the hosted API) | `render.yaml`, `api/test/render-blueprint.test.js`, `docs/next/CLOUD-SERVER.md` | Built |
| Cloudflare failover Worker for opengym.ch | `cloudflare/` | Built (upstream's own site) |
| Serve under a sub-path | `BASE_PATH` (api and web) | Built |

### 2.20 Security and privacy controls

| Control | Where it lives |
|---|---|
| Passkeys bound to `RP_ID`; HTTPS required outside localhost | `api/server.js`, `docs/SELF_HOSTING.md` |
| Signed session cookie (HMAC with `DATA_DIR/secret`), `SameSite` Lax or Strict | `api/server.js` (`SESSION_SAMESITE`) |
| Password and sign-in throttling; OIDC and OAuth bursts limited | `api/rate-limit.js`, `OIDC_BURST_PER_MIN`, `OAUTH_ANON_PER_MIN` |
| Who may connect out (push endpoints, webhooks) is checked against private and loopback addresses | `api/net-guard.js`, `ALLOWED_PRIVATE_IPS`, `INTEGRATIONS_ALLOW_LAN` |
| One permission check for trainers, gyms and the library | `api/permissions.js` |
| Scoped tokens with per-minute reads and per-hour writes | `api/tokens.js`, `TOKEN_READS_PER_MIN`, `TOKEN_WRITES_PER_HOUR` |
| CORS names only `ORIGIN`, `ORIGIN_ALIASES` and `MCP_PUBLIC_ORIGIN` | `api/server.js`, `api/origin-aliases.js`, `api/connector-origin.js` |
| Content Security Policy set by nginx | `web/nginx.conf.template` (`CONTENT_SECURITY_POLICY`) |
| Provider keys and webhook secrets sealed with a key from `DATA_DIR/secret` | `api/coach/config.js`, `api/integrations/crypto.js` |
| The Coach sends only allowlisted fields, after consent | `api/coach/core/payload.js`, `lib/coach-consent.js` |
| Location stripped from photos on the device | `lib/media-ingest.js` |
| Audit log with configurable retention and address recording | `api/server.js` (`AUDIT_*`) |
| No telemetry; every E2E test fails on an external request | `frontend/e2e/`, `AGENTS.md` |
| Vulnerability reporting | `SECURITY.md` |

### 2.21 Quality gates

| Gate | Where | Result at `6f9895d3c` |
|---|---|---|
| Frontend unit and component tests (Vitest) | `cd frontend && npx vitest run` | 972 files, 11,055 tests passed, 0 failed |
| API tests (`node --test`) | `cd api && npm test` | 1,562 tests: 1,559 passed, 0 failed, 3 skipped |
| MCP tests | `cd mcp && npm test` | 13 files, 203 tests: 202 passed, 1 skipped |
| Locale packs in sync | `node scripts/check-locales.mjs` | 25 packs, 6,146 keys each |
| Route table equals the OpenAPI spec | `api/test/openapi-routes.test.js` | 171 operations on 158 paths (103 POST, 59 GET, 5 DELETE, 3 PUT, 1 PATCH) |
| Safari 15.5 bundle syntax guard | `frontend/scripts/check-bundle-syntax.test.mjs` | in the unit suite |
| CI (`.github/workflows/test.yml`) | jobs `frontend`, `ui-layout`, `e2e` (4 shards, Chromium, Pixel and iPhone WebKit, two Cloud projects), `api`, `mcp`, `catalogue` (validation, generated files, 180 px media, `replacedBy`, levels, text source), `routines`, `images` (builds and boots every image), `nodered`, `report`, gate `tests-ok` | not run for this document |
| Other workflows | `audit.yml`, `docker-publish.yml`, `windows-web-acceptance.yml`, `pages.yml`, `release-check.yml`, `mirror.yml`, `cla.yml` | not run for this document |
| One local gate with WebKit | `npm run web-acceptance` (`scripts/web-acceptance.sh`) | not run since 2026-12-05 |

Test files counted: 970 frontend files named `*.test.*` under `frontend/src` and `frontend/scripts` (969 ran in Vitest), 167 api,
13 mcp, 31 Playwright specs in `frontend/e2e`.

### 2.22 Settings

| What a person can do | Where it lives | Status |
|---|---|---|
| Open Settings at `/settings`: an account card, a search over every row, and a row per page in four groups (Training, Set once, Connections, then Data and About); a beginner sees five pages until the full list is asked for | `views/Settings.jsx` (`SettingsRoute`), `views/settings-pages.js` (`PAGES`, `ROOT_GROUPS`, `BEGINNER_ROOT`, `searchSettings`) | Built |
| Open one page at `/settings/:page`: modules, workout, alerts, reminders, plan, units, equipment, look, integrations, data, about and account, and five sub-pages under a parent: advanced (workout), voice (alerts), api-tokens (integrations), trainer (account) and themes (look) | `views/Settings.jsx`, `views/settings-pages.js` | Built |
| A page that does not apply is not offered, and its address goes back to `/settings`: reminders needs a signed-in profile; trainer needs `TRAINERS`, a signed-in profile and not the demo; api-tokens needs `API_TOKENS`, a signed-in profile and not the demo; a page of a module that is switched off is gone from the root and the search | `pageVisible` in `views/settings-pages.js`, `lib/modules.js` | Built; the redirect and the back arrow are tested in `views/Settings.route.test.jsx` |

---

## 3. Environment switches

Every switch the api, the web container and the MCP server read, from the code. "On" values are
`1`, `true`, `yes` or `on`. Full explanations are in [SELF_HOSTING.md](SELF_HOSTING.md) and the
README's quick-start table.

### Required for a real deployment

| Switch | Default | What it does |
|---|---|---|
| `RP_ID` | `localhost` | Hostname passkeys are bound to |
| `ORIGIN` | `http://localhost:8080` | Full URL the app is served from |
| `ORIGIN_ALIASES` | none | Other origins whose sessions keep working |
| `PORT` | `3000` | API port; the web container proxies to it |
| `WEB_PORT` | `8080` | Host port for the web UI (Compose) |
| `NGINX_PORT` | `80` | Port nginx listens on in the container |
| `BACKEND` | `api` | Service `/api` is proxied to |
| `DATA_DIR` | `/data` in the image | Where all data lives |
| `BASE_PATH` | none | Serve under a sub-path |
| `RP_NAME` | `openGym` | Name in the passkey prompt |

### Accounts and sign-in

| Switch | Default | What it enables |
|---|---|---|
| `ALLOW_GUEST` | on | "Continue without account" |
| `PASSWORD_LOGIN` | off | Name-and-password sign-in |
| `INVITE_ONLY` | off | Invite codes for new profiles |
| `ADMIN_UIDS` | none | Admins by user id |
| `FIRST_USER_ADMIN` | off | The first profile becomes admin |
| `SESSION_DAYS` | `90` | Sign-in lifetime |
| `SESSION_SAMESITE` | `Lax` | `strict` for a stricter cookie |
| `TRUST_PROXY`, `TRUST_PROXY_SECRET` | `1` in Compose | Read the client address from proxy headers |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI` | none | OIDC sign-in |
| `OIDC_ONLY` | off | The provider is the only way in for members |
| `OIDC_LABEL` | `SSO` | Button text |
| `OIDC_SCOPES` | `openid profile email` | Requested scopes |
| `OIDC_TOKEN_AUTH` | `basic` | `post` for client_secret_post |
| `OIDC_EMAIL_LINKING` | off | Link an existing profile by email |
| `OIDC_GROUPS_CLAIM`, `OIDC_ALLOWED_GROUPS`, `OIDC_ROLE_MAP` | `groups`, none, none | Group gate and roles |
| `OIDC_LOGOUT` | off | Sign out at the provider too |
| `OIDC_BURST_PER_MIN`, `OAUTH_ANON_PER_MIN` | `30`, `30` | Throttles |
| `AUDIT_LOG` | on | Activity log |
| `AUDIT_MAX`, `AUDIT_DAYS` | `5000`, `90` | Log retention |
| `AUDIT_IP` | `off` | `net` or `full` records addresses |

### Optional features

| Switch | Default | What it enables |
|---|---|---|
| `API_TOKENS` | on | Scoped `ogt_` tokens, the calendar feed |
| `TOKEN_READS_PER_MIN`, `TOKEN_WRITES_PER_HOUR` | `120`, `60` | Token budgets |
| `ACTIVITY_UPLOADS` | off | The upload address for activity files (needs `API_TOKENS`) |
| `MCP` | off | The connector sign-in on the api |
| `MCP_PUBLIC_ORIGIN` | none | A separate public address for the connector |
| `MCP_PORT`, `MCP_PATH`, `MCP_ALLOWED_ORIGINS`, `MCP_BACKEND` | `3100`, `/mcp`, `ORIGIN`, `mcp` | The MCP container |
| `OPENGYM_API_URL`, `OPENGYM_URL`, `OPENGYM_TOKEN`, `OPENGYM_DATA`, `OPENGYM_UID`, `OPENGYM_SOURCE` | Compose sets `OPENGYM_API_URL` | Where the MCP server reads and writes |
| `INTEGRATIONS` | none | `webhook` turns on webhooks |
| `INTEGRATIONS_ALLOW_LAN` | off | Webhooks may reach the home network |
| `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` | none | Strava upload |
| `TRAINERS`, `TRAINERS_LEAD_ACCESS` | off, `row` | Gyms, leads and trainers |
| `ADMIN_DATA_VIEW` | off | Admins see training data |
| `LIBRARY`, `SHARING` | off, on | Community library (`SHARING=off` closes it) |
| `SHARE_TYPES`, `SHARE_PERSONAL_MEDIA`, `SHARE_REVIEW`, `SHARE_*_MAX_*`, `SHARE_QUOTA_MB`, `SHARE_LOG_DAYS` | all types but personal, off, off, see code, `50`, `365` | Library limits (`api/library/config.js`) |
| `MEDIA_UPLOADS` | on | Own photos and videos for custom exercises |
| `MEDIA_QUOTA_MB`, `MEDIA_*_MAX_MB`, `MEDIA_VIDEO_MAX_SEC`, `MEDIA_UPLOADS_PER_HOUR`, `MEDIA_MIN_FREE_MB`, `MEDIA_GC_GRACE_DAYS`, `MEDIA_UPLOAD_MAX` | `200`, see SELF_HOSTING, `60`, `600`, `512`, `14`, `112m` | Upload limits |
| `FOOD_LOOKUP`, `FOOD_LOOKUP_CONTACT`, `OPEN_FOOD_FACTS_USER_AGENT` | off | Barcode and name lookup |
| `ADDON_NUTRITION` | off | The nutrition add-on routes |
| `NUTRITION_SOURCE`, `NUTRITION_URL` | none | Link to an openNutrition server |
| `COACH_DISABLED` | off | Forces the Coach off |
| `COACH_EFFORT` | the model's default | Effort for the Claude provider |
| `COACH_CHATGPT_PLAN` | off | ChatGPT plan sign-in (preview) |
| `COACH_CREDENTIAL_DIR`, `COACH_JOB_TIMEOUT_MS` | `/coach-auth`, 10 min | Runtime Coach settings |
| `API_TARGET` (build) | `default` | `coach` builds the image with the Agent SDK and Codex |
| `DEFAULT_LANG` | none | Language for profiles set to automatic |
| `VAPID_SUBJECT` | `ORIGIN` | Contact sent with push |
| `ALLOWED_PRIVATE_IPS` | none | Private addresses push may reach |
| `CONTENT_SECURITY_POLICY`, `RESOLVER`, `CF_CONNECTING_IP` | set in Compose | nginx |

### Tuning and tests

`STATE_CACHE_TTL_MS` (10 min), `BODY_TIMEOUT_MS` (5 min), `REMINDER_TICK_MS` (10 s),
`ADMIN_SOCKET_DIR`, `TMPDIR`, `FIXTURE_MODE` (tests only).

### Build switches (frontend)

| Switch | Default | What it does |
|---|---|---|
| `VITE_EDITION` | default edition | `cloud` builds the Cloud edition |
| `VITE_CLOUD_SERVER`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | none | Cloud edition addresses |
| `VITE_DEMO` | off | The in-browser demo build |

---

## 4. What needs to be done

Sizes: **S** is an hour or two of focused work, **M** a day, **L** several days. "Agent" means a
coding agent can do it alone and open a draft PR; "owner" means only the owner can.

### 4a. Agent-executable work

#### Fixed in the wrap-up (2026-12-09)

Each was confirmed in the code first, then fixed with a test that failed before the change. The
browser check is [next/evidence/2026-12-09-round3-browser-acceptance.md](next/evidence/2026-12-09-round3-browser-acceptance.md).

| What was wrong | What changed | Where |
|---|---|---|
| Records of left-out exercises still showed on the share and workout cards, the printed workout, Coach insights and debrief, the trainer and admin views, webhooks and the finish summary of a backfilled workout | Every reader of stored `w.prs` skips an exercise left out of statistics; the live Workout card shows "Left out of statistics" | `lib/workout-card.js`, `lib/share-card.js`, `lib/report-print.js`, `lib/coach-insights.js`, `lib/coach-demo.js`, `sheets.jsx`, `views/Admin.jsx`, `views/Workout.jsx`, `api/trainers/projections.js`, `api/integrations/events.js` |
| "Log from text" read Copy as text's facts line back as "Left out." | The facts line under the heading is recognised and dropped, in any language | `lib/log-text.js` |
| A note under an exercise name that matched nothing vanished from the preview | The note is kept on the item, shown, and saved once an exercise is picked | `lib/log-text.js`, `components/LogFromText.jsx` |
| A date-only CSV import got a made-up 18:00 start counted in "When you train" and Wrapped | Such workouts carry `noClock: true`; time-of-day views skip them; a real start clears it | `lib/import-csv.js`, `lib/time-of-day.js`, `lib/wrapped.js`, `lib/workout-date.js` |
| Activity distances followed the weight unit, so km and miles could share a screen | History, the PDF report and the month story use the distance unit rule | `lib/activities.js` (`fmtActivityDist`), `components/ActivitySheet.jsx`, `lib/report.js`, `lib/month-story.js` |
| A hand-entered run, ride, swim, hike, row or ski had no distance | Optional distance field, stored in km; gear totals count it | `components/ActivitySheet.jsx`, `lib/cardio-goals.js` |
| The workout CSV export had no gear | A trailing `gear` column; the importer ignores it | `lib/export-csv.js` |
| An inbox check could save files after the upload address was reset or the account switched | The check stops when the reset stamp or the account changes, also right after a file is read | `lib/activity-inbox.js`, `lib/activity-inbox-run.js` |
| A file whose records were all rejected (a 20 s GPX) was deleted without a word | `importRecords` reports `usable`; such a file stays for the "needs attention" flow | `lib/health-records.js`, `lib/activity-inbox-run.js` |
| Under `BASE_PATH` the upload address and the calendar feed address left out the prefix | Both are built from `ORIGIN` plus `BASE_PATH`, the path nginx forwards | `api/server.js` (`WEB_APP`, `calUrl`) |
| A sync reset the food, step and sleep target fields while they were typed in | Per-field drafts keep what is being typed; month/year goals and gear were already safe (tests added) | `lib/use-draft-fields.js`, `components/nutrition/FoodTargets.jsx`, `components/DailyFormCard.jsx` |
| The Coach dated everything by the server's UTC day | Each Coach request sends the device's date; the server takes it when it is a real date within two days of its own | `lib/coach-api.js`, `api/coach/core/payload.js` (`deviceDate`), `api/coach/routes.js`, `api/openapi.yaml` |
| "Imported 1 new entries." | A plural-aware toast with ru, uk and pl forms | `components/HealthImportSheet.jsx`, locales |
| React warned about two children with key "1" when snow, sleigh and sparkle overlapped in December | Distinct keys | `seasonal/christmas.jsx` |
| The programme chip read "Week 2 Of 4" | The existing `nocap` class on Programmes, Home and Plan | `views/Programmes.jsx`, `views/Home.jsx`, `views/Plan.jsx` |

#### Fixed in the second wrap-up (2026-12-09)

Same rule: each confirmed in the code first, then fixed with a test that failed before the change.

| What was wrong | What changed | Where |
|---|---|---|
| "Squat 3x8 @ 60kg" was not read in "Log from text" | `@` followed by a number with kg, lb or lbs is the weight; without a unit it stays RPE. The "Type sets" field reads it too | `lib/set-shorthand.js`, `lib/log-text.js` |
| A workout copied with no name read back with its date as the name | A heading that is only a date (in the app's language, English, ISO or the Thai year) is a date item, not the name | `lib/log-text.js` |
| "Log from text" dropped cardio, carries, rest-pause, per side, bands and a second session (R5) | Read into the fields the app already stores: runs by distance and time, minutes or speed; carries in m, yd or km; "60x10+4+2"; "per side" and Copy as text's "L … · R …"; bands by your own band names. A second session is shown as "Another workout starts here", not merged | `lib/log-text.js`, `components/LogFromText.jsx` |
| A CSV round trip turned a made-up 18:00 into a real start | A `noClock` workout exports its day alone as the start; our importer marks it again | `lib/export-csv.js` |
| No CSV export of activities | "Activities (CSV)" in the CSV export sheet: date, start, sport, title, minutes, km, heart rate, kcal, gear, note; it imports back through the health CSV reader | `lib/export-csv.js`, `components/CsvExportSheet.jsx`, `lib/health-csv.js` |
| Stats showed metres for exercises logged in yards (N18) | The picker, chart, best and session rows use the exercise's distance unit; distance-mode charts plot the longest distance per workout (they plotted load) | `views/Stats.jsx` |
| The "Leave out of statistics" switch was hidden in a folded section | It sits above the fold, always visible | `sheets.jsx` |
| The `/home` axe baseline entry (`label-content-name-mismatch`) | Card headers are named by all their visible words; the baseline is empty. The a11y e2e passed on Chromium (WebKit not run here) | `components/CardHead.jsx`, `e2e/a11y.e2e.mjs` |
| A guest who opened a connector consent link was told it had expired (confirmed still true) | A 401 offers sign-in and comes back to the consent screen; a dead session signs in again in place and the request is asked for again | `views/Connect.jsx` |
| The trainer's key-lift numbers and weekly volume counted left-out exercises | Left out the same way the app's statistics are; the workout log still lists them | `api/trainers/projections.js` |
| Under `BASE_PATH` the OIDC redirect, the Strava callback and landing, the trainer invite and the gym join links left out the prefix | All built from `WEB_APP`; the Strava landing now uses the hash route (it never showed its toast before). Calendar, upload address and MCP OAuth were already right; WebAuthn, CORS and origin checks stay on `ORIGIN` on purpose | `api/server.js`, `api/trainers/routes.js`, `api/dashboard-routes.js`, `.env.example`, `docs/SELF_HOSTING.md`, `helm/values.yaml` |
| The Coach's prompt did not describe the stages rule (N14) | Described beside the other rules, with schemes read from the validator in its test; the payload now carries a slot's own stages | `api/coach/prompts/common.md`, `api/coach/core/payload.js` |
| The MCP server said `0.3.0` | `0.4.0` in the code and `package.json`; `/mcp/health` reports it | `mcp/src/server.js`, `mcp/package.json` |
| Apple Health and Health Connect laps were not read (R12) | Lap events (segments only when there are no laps) and Health Connect lap rows become laps in the FIT/TCX shape | `lib/apple-health.js`, `lib/health-connect.js` |
| Documentation drift (section 6) | Corrected in `CLAUDE.md`, `docs/AI_COACH.md`, the inventory and the roadmap; upstream's `ROADMAP.md` has a note pointing here | see section 6 |
| Review findings on the PR: an inbox reset that could not reach the server let the next check import the wiped runs; the activities CSV did not import back; a re-signed-in consent screen stayed on the sign-in prompt | A check deletes waiting files older than the last reset; headers such as `distance_km` are read; the request is asked for again after sign-in | `lib/activity-inbox-run.js`, `lib/health-csv.js`, `views/Connect.jsx` |
| Review finding: an exported activities CSV lost every start time on import (`start_time` holds a whole date and time), and two like runs on one day became one | A time cell that is itself a date and time is read alone, so the start is kept and goes into the record id | `lib/health-csv.js` |

#### Fixed after the second wrap-up (2026-12-09)

The CSV fix follows the same rule: confirmed in the code first, then fixed with a test that
failed before the change. The contract pointer was checked against `api/server.js`.

| What was wrong | What changed | Where |
|---|---|---|
| An activities CSV exported by the app read its own "Racket sports" and "Ball games" rows back as "Other sport" | The sport cell is read against the app's own exported sport names first, in any case, then the existing lookups; every exported sport reads back as itself | `lib/health-csv.js` |
| `docs/api/FRONTEND-INTEGRATION-CONTRACT.md` cited `api/server.js:2371-2378` for `readForm`, which had moved | The pointer names the `readForm` symbol, with a note that the document's line numbers refer to commit `a4d830df7` | `docs/api/FRONTEND-INTEGRATION-CONTRACT.md` |

#### Fixed in PR #245 (2026-12-09)

Same rule: each confirmed in the code first, then fixed with a test that failed before the change.

| What was wrong | What changed | Where |
|---|---|---|
| The Coach's prompt did not describe the `ladder` and `distance` progression rules, though the validator accepts them | Both are described beside the other policies, from the engine's own behaviour; a test reads `POLICIES` from the validator and requires every accepted policy to be named and both described | `api/coach/prompts/common.md`, `api/test/prompts.test.js` |
| "Log from text" logged on the day picked, not the day the text names | The day the text names is proposed in the preview, confirmed or corrected there, and once confirmed it is the day the workout is logged on; the picked day stays the default when the text names none, two days, or one still ahead | `lib/log-text.js`, `components/LogFromText.jsx`, `sheets.jsx` |
| A timed hold per side, and a band name that was not set up, were shown as not understood | Holds per side read onto the existing side-tagged rows; an unfamiliar band is named with the band editor one tap away, and nothing is created silently | `lib/log-text.js`, `components/LogFromText.jsx` |
| A second session in one text had to be logged on its own | Every session is reviewed on its own tab and one submission saves them all, with a day check and a same-day question per session, no duplicate writes on retry, and a summary of what was saved, failed or skipped | `lib/log-text-sessions.js`, `components/LogFromText.jsx`, `sheets.jsx` |

#### Fixed in the completion work (2026-12-15)

Each was read from the code and its commit first. The code changes reached `main` with PR #286
(merged 2026-12-15 at 21:45:55Z, merge commit `821425d6e`), PR #290 (merge commit `9c8c98c9a`) and
PR #291 (merge commit `bae13fe3b`, which holds the gear rule below), the last two merged on
2026-12-16. `main` is at `bae13fe3b` and nothing is deployed. The results of the runs on it are in the
[readiness record](acceptance/RELEASE-READINESS-2026-12-15.md).

| What was wrong | What changed | Where |
|---|---|---|
| This list held an open item for gear life measured in hours (R13) | It was already built on 2026-12-11: an item's expected life can be in distance, in hours or both (`lifeKm`, `lifeMin`; the gear sheet shows hours). The line is gone from Still open | `lib/gear.js`, `components/Gear.jsx` |
| A watch activity lying over a workout on the same gear counted that session twice | It counts once when at least half of the shorter of the two lies inside the other: it adds no session, and the gear gets the larger distance and the longer time of the two, so a timer started late or stopped early no longer cuts a run down. Within one workout, copies of a run count once and the parts add up. A time-only record cannot combine two distances, and a missing duration cannot combine two times. An activity that only brushes a workout (a run that starts as a lift ends) is a session of its own with its full distance and time. The period goals keep their own rule, any overlap | `lib/gear-totals.js` (`sameSession`), MCP `list_gear` |
| The food diary could not save a favourite or build a recipe | One optional synced collection, `nutritionFoods`. Favourites are saved from a diary row or a lookup; a recipe holds ingredient snapshots and logs as an ordinary diary entry. None of it reaches the Coach | `lib/nutrition/foods.js`, `components/nutrition/SavedFoods.jsx` |
| Water could be shown and typed only in mL | A Water unit choice on the Water card, mL or US fl oz (`S.waterUnit`). Amounts and the goal stay whole mL | `lib/nutrition/hydration.js`, `components/nutrition/HydrationCard.jsx` |
| A server one release behind lost the removals of a collection it did not know | The app and the server keep the deletion maps of collections they do not know (plain names, at most 64) | `lib/sync-merge.js`, `api/sync-stamps.js` |
| A pasted invite code with a space around it could be used to sign up but not revoked | Revoke reads a code the way sign-up does. The admin list, make and revoke now have their own tests, including two people racing with one code | `api/server.js`, `api/test/server-invites.test.js` |
| `recover.js` on Windows said the server was not running, though a server run there is running | A server run directly on Windows opens no admin socket, by design. `recover.js` says so and where the command works, the server says so once at start, and the recovery tests assert the contract of each platform; they passed on Windows and in the Linux api job of CI run 49653467260 | `api/recover.js`, `api/server.js`, `docs/SELF_HOSTING.md`, `api/test/server-recovery.test.js` |
| `/settings` and `/settings/:page` belonged to no capability in the manifest | They are the capability `settings.pages`, with their page ids and tests, among them a test of the route itself (`views/Settings.route.test.jsx`) | `docs/acceptance/ironvane-capabilities.source.json` |

#### Still open

| What | Why it matters | Where | Who, size |
|---|---|---|---|
| Stats "Recent workouts" and History count a workout with a left-out exercise differently (10 sets, 0 kg against 15 sets, 2,125 kg) | Two screens disagree; may be intended, owner to say (4b) | `views/Stats.jsx` | owner call, then agent S |
| Plan files, routine links and the printout carry variant A only (N21) | A shared routine loses its B to D | `lib/plan-share.js`, `lib/routine-link.js` | agent, M (format change, owner call) |
| Health Connect lap table and column names (`exercise_laps_table`, `parent_key`, `lap_start_time`, `lap_end_time`, `lap_length`) are inferred, not read from a real export | A real export may name them differently; without the table a file reads as before, with no laps | `lib/health-connect.js` | owner provides a file (4c), agent S |
| The a11y e2e was not run on WebKit here (the container has no WebKit) | Safari users are the ones the baseline protects most | `e2e/a11y.e2e.mjs` | CI or owner, S |
| Clean-up kept on purpose so far: `finishWorkoutNow` used only by tests, the "Ended by itself" label nothing sets, about 119 test-only exports, old `watch-<uid>.json` files, bearer sessions from old pairings | Dead weight; each needs an owner yes because it touches upstream code or is a breaking change | NEXT-STEPS section 0a | agent after owner yes, S each |

### 4b. Owner decisions still open

From the roadmap's decisions table and the N23 audit. Answered and not listed: D7 (yes), D10
(build), D18 (build as proposed), D20 (as proposed).

| # | Decision | Default while unanswered | Blocks |
|---|---|---|---|
| D1 | The ExerciseDB-derived text in 1,324 entries: keep, ask Gym visual, or rewrite over time | Keep; no new ExerciseDB-chain data | nothing now |
| D2 | Use flow-exercise-dataset labels as a cross-check | Not used | nothing now |
| D3 | Layoff reduction, RPE cap and hard sets: off by default, or on for new routines | Off by default (built that way) | nothing |
| D4 | Wording "Wave (percentage of training max)" | As proposed | nothing |
| D5 | Real Flex and Garmin strength files to commit as fixtures | O8 and O9 built but not accepted | acceptance (4c) |
| D6 | Web Bluetooth heart rate | Stays out | nothing |
| D8 | Strength-level thresholds rounded from strengthlevel.com | Keep; no more third-party standards | nothing |
| D9 | Friends between profiles on one server | Out | nothing |
| D11 | Sign-in from a trusted proxy's user header | Out (OIDC covers it) | nothing |
| D12 | Masters (40+) age factors match neither published table | Keep as is | nothing |
| D13 | Sync daily vitals | Sync daily aggregates; "on this device only" switch off | nothing (built at default) |
| D14 | Hand-written SQLite reader; Safari 15.5 users unzip first | As default (built) | nothing |
| D15 | A Garmin cloud adapter | Not built; Garmin users import `.fit` files | nothing |
| D16 | Replace sports-lib and fit-file-parser with own readers | Done at default (both are dev dependencies only now) | nothing |
| D17 | Real sample files (running FIT, GPX/TCX with HR, Apple Health, Health Connect, Gadgetbridge) | Synthetic fixtures; acceptance waits | acceptance (4c) |
| D19 | Who reviews new "common mistakes" text | Not built beyond the 56 draft guides | R11 |

Raised by the browser check (2026-12-09), each with the current behaviour as the default:

| Question | Today |
|---|---|
| A programme week counted by sessions ends after any N sessions (5×5 A twice plus B ends the week though C was never done). Should each planned session be needed? | Any N sessions count; the on-screen text reads as if each is needed |
| Should a left-out exercise still show its rep records and PR badge in its own history? | It does |
| Should a monthly "Workouts" goal count imported runs? | It does not |
| Should a run collected from the upload address take its title from the GPX name? | It has no title |
| Should Stats "Recent workouts" count a left-out exercise's sets, as History does? | Stats leaves them out, History keeps them |

Other owner calls recorded in NEXT-STEPS: whether `scripts/media/make-pack-manifests.mjs` still has a
use; the media route for any paid build (ADR 0009); a Supabase project, a Stripe account, the price
and the Pro list before any paid deploy (ADR 0011); EP09-T03 (apply a rule to a routine) only if
users ask; EP15 (rehab) only with a named licensed reviewer.

### 4c. Acceptance that needs real files or devices

| What | Why it matters | Who, size |
|---|---|---|
| D5: a real Flex `graphs.csv` and a real Garmin strength `.fit` | O8 and O9 were built against the formats, not against real exports | owner provides files, agent runs them, S |
| D17: a real Health Connect export and a Gadgetbridge database (plus a running FIT, GPX/TCX with heart rate, an Apple Health excerpt) | The readers have only seen synthetic files | owner provides files, agent runs them, S to M |
| FitoTrack against the upload address (R14) | Not tried against the real app; also check a proxy outside the bundled nginx does not log the address | owner on a phone, S |
| Real phones (iPhone Safari, Android Chrome) with the checklist in `docs/next/devices.md` | [Samsung checks](acceptance/KINELAB-DEVICE-CHECKS.md) cover a subset. Mid-range Android, iPhone, spoken accessibility and complete camera acceptance remain open | owner, M |
| Two signed-in devices: hydration sync, offline workout durability, guest weigh-in adoption (PR #214), push teardown on navigation | Tier A store and sync changes need the owner's phone and desktop journey (`docs/next/START-HERE.md` evidence tiers) | owner, M |
| `npm run web-acceptance` with WebKit on a local machine | Last full local gate is from 2026-12-05; CI ran on #238's head without it | agent on a machine with browsers, S |
| `docker compose up` of the actual containers | CI boots the images, but nobody ran the stack locally for rounds 1 to 3 | agent or owner, S |
| The Coach with a real provider on a real profile after rounds 1 to 3 | Prompts and validators changed (stages, sum, distance, blocks, variants) | owner (provider key), S |

### 4d. Release and deployment

| What | State | Who, size |
|---|---|---|
| Release verdict | `BACKEND_AND_FUNCTIONAL_WEB_BLOCKED` ([RELEASE_BLOCKERS.md](acceptance/RELEASE_BLOCKERS.md)): local web acceptance passed on 2026-12-05; hosted and production acceptance not granted | owner |
| What is live versus the repo | Per [ROLLBACK.md](deployment/ROLLBACK.md): hosted API runs #201 (`a71f7318f`), the MCP service #203 (`9224fd0db`, 0.3.0), the web app the build of `b9e2f4aaf` (#206, plus #207 which is docs only). NEXT-STEPS puts it as "nothing from #207 on is live": none of rounds 1 to 3, the upload address, gear, or `draft_plan`/`list_gear` | owner approves each deploy; agent can prepare, M |
| Production differs from the repo | Details are in the server's private ops ledger, not in the repo | owner |
| Isolated hosted QA | Never run: two accounts, real email and OIDC, sync, backup and restore, scoped MCP, a real-provider Coach, restart | owner provides resources, agent runs, L |
| Production health, OIDC and MCP routing | Earlier drift recorded; recheck the current configuration | owner, S |
| Credentials | An old SSH key is still listed on the account; confirm the recorded revocation of the private-runbook credential | owner, S |
| Before the next update | No `/data` backup was taken before the 2026-12-06 update; the four MCP write tools, a write grant and the Coach were not checked on production | owner, S |
| Railway cutover | Railway is a frozen candidate; traffic moves only by `vercel promote` ([CUTOVER.md](deployment/CUTOVER.md)) | owner, L |
| Legal text | `website/privacy.html` still describes app stores and live Health Connect / Apple Health; the README CLA paragraph; the Garmin paragraph in `NOTICE.md` (Connect IQ SDK, watch app) | owner decides wording, agent drafts, S |
| Baseline tag | Not created; point the proposal at current `main` before approving | owner, S |
| Development-tool advisories | Revalidated 2026-12-09 at `9445c4a`: `npm audit` reports 0 vulnerabilities in the root, `frontend/`, `api/` and `mcp/`, and `tar`, `glob` and `minimatch` appear in none of the four lockfiles. The 2026-12-05 findings no longer apply and no dependency or lockfile changed | done |

### 4e. People tasks

| What | Why it matters | Who, size |
|---|---|---|
| Native-speaker review of machine-translated strings: cs, da, fa, id, lt, vi, the EP13 labels, Learn and glossary text, every string added since (rounds 1 to 3 added many to all 25 packs) | Machine text in 25 languages has not been read by a speaker | reviewers per language, L |
| The 56 draft exercise guides and the Learn sessions (ADR 0012, D19) | A guide may only say "reviewed" with a named reviewer and date; R11 waits on it | owner or a named reviewer, M to L |
| Named review of the movement-pattern examples (E5b) and the weekly volume defaults | Drafts adapted from public sources | named reviewer, M |
| Manual accessibility: VoiceOver, TalkBack, 200 % text, keyboard through the 3D map list | Automation catches only part of it | owner, M |
| Three short phone clips of a hinge or lunge for EP10-T04 | Thresholds for a second camera movement need real footage | owner, S |
| Five-person usability study (`docs/next/usability/script.md`) | Prepared, never run | owner, M |
| Report the `/home` a11y baseline upstream | It belongs to upstream's design | owner, S |

---

## 5. Where to look next

| Document | What it is for |
|---|---|
| [AGENTS.md](../AGENTS.md), [CLAUDE.md](../CLAUDE.md) | Start here as an agent: rules and the code map |
| [next/NEXT-STEPS.md](next/NEXT-STEPS.md) | Current state, what is merged, what waits (section 0 wins) |
| [roadmap/OPENGYM_FEATURE_INTEGRATION_ROADMAP.md](roadmap/OPENGYM_FEATURE_INTEGRATION_ROADMAP.md) | Rounds 1 to 3, the "as built" tables, the decisions |
| [next/adr/](next/adr/) | Decisions already taken (0001 to 0017) |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the app and server fit together, with diagrams |
| [SELF_HOSTING.md](SELF_HOSTING.md) | Every switch, HTTPS, backups, updates |
| [acceptance/RELEASE_BLOCKERS.md](acceptance/RELEASE_BLOCKERS.md), [acceptance/FINAL-PUBLICATION-2026-12-05.md](acceptance/FINAL-PUBLICATION-2026-12-05.md) | Release gates and the last full local run |
| [deployment/ROLLBACK.md](deployment/ROLLBACK.md), [deployment/CUTOVER.md](deployment/CUTOVER.md) | What is live, every change and its revert |
| [AI_COACH.md](AI_COACH.md), [../mcp/README.md](../mcp/README.md), [MCP_REMOTE.md](MCP_REMOTE.md), [API_TOKENS.md](API_TOKENS.md), [INTEGRATIONS.md](INTEGRATIONS.md) | The optional server features |
| [research/OPENGYM_CURRENT_FEATURE_INVENTORY.md](research/OPENGYM_CURRENT_FEATURE_INVENTORY.md) | The 2026-12-06 snapshot this map replaces |

---

## 6. Doc claims the code does not bear out

Found while writing this map. None is a bug in the app; each is a document that has drifted. All
below were corrected in the second wrap-up (2026-12-09); the list stays as the record.

- `CLAUDE.md` says the frontend is "React + Router + Zustand"; `frontend/package.json` has ten runtime
  dependencies (also `three`, `echarts`, `motion`, `@mediapipe/tasks-vision`, `jsqr`, `lean-qr`).
  `sports-lib` and `fit-file-parser` are now dev dependencies only.
- `CLAUDE.md` puts the pt-BR fingerprint at `scripts/pt-br-inheritance-fingerprint.mjs`; it is at
  `frontend/scripts/pt-br-inheritance-fingerprint.mjs`.
- `docs/AI_COACH.md`'s "Asking before it goes" paragraph still describes a Coach called "straight from the phone with your
  key"; its own "On the phone" section and ADR 0016 say that path is gone, and the frontend makes no
  provider call.
- `ROADMAP.md` (upstream's) still lists as future: merge exercises (#656), per-stack cable weights
  (#671), account recovery (#584), wave progression, AMRAP, mobility and cool-down phases (#57),
  weekly set coefficients (#771), routine variants, distance progression, exercise goals and
  favourite lifts. All are in the code (sections 2.2 to 2.5).
- The 2026-12-06 inventory listed Azure as a provider of its own; Azure works through the
  OpenAI-compatible provider (`api/coach/core/providers.js`), as `docs/AI_COACH.md` says.
- The roadmap's D16 says `fit-file-parser` was listed as a direct dependency (D7); after N23 it is a
  dev dependency only, and the app reads FIT with its own `lib/fit-decode.js`.

---

## 7. Appendix: how the numbers were counted

Run in a Linux container, Node 22.23.5, with the repository's installed `node_modules` (no install).
Test counts are from the branch after the second wrap-up; the other counts from `6f9895d3c`, which the
wrap-ups did not change except the locale keys and the MCP version.

| Number | Command or source |
|---|---|
| Frontend tests | `cd frontend && npx vitest run`: 972 files, 11,055 tests passed, 0 failed (after the second wrap-up) |
| API tests | `cd api && npm test`: 1,562 tests, 1,559 passed, 0 failed, 3 skipped |
| MCP tests | `cd mcp && npm test`: 13 files, 203 tests, 202 passed, 1 skipped |
| API routes | `'METHOD /path':` keys in the nine route files that `api/test/openapi-routes.test.js` reads: 171 unique; `api/openapi.yaml`: 171 operations on 158 paths |
| MCP tools | `name:` entries in `mcp/src/tools.js` (12), `plan-tools.js` (1), `write-tools.js` (1), `routine-tools.js` (3), `assistant-tools.js` (6) |
| Locales | `ls frontend/src/locales` (25) and `node scripts/check-locales.mjs` (6,146 keys) |
| Catalogue | `ls catalogue/exercises \| wc -l` (6,554), records with `variantOf` (922), `catalogue/i18n` (22), media folders (6,554 each, counted by name only) |
| Guides | `EXERCISE_GUIDES` in `content/exercise-guides.js`: 56, all `review: 'draft'` |
| Progression rules | `POLICIES` in `lib/progression.js`: 14 including `off` |
| Substitute families | `SUBSTITUTE_FAMILIES` in `lib/exercise-substitutes.js`: 17 |
| Modules | `MODULE_IDS` in `lib/modules.js`: 14 |
