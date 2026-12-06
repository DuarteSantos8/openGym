# openGym evolution spec

Date: 2026-12-06. Based on `main` at `b9e2f4aa` and
[FEATURE_OPPORTUNITY_RANKING.md](../research/FEATURE_OPPORTUNITY_RANKING.md). This is a design
for review. Nothing here is implemented. Each item becomes its own plan under
`docs/superpowers/plans/` and its own PR once approved.

## Rules every item follows

1. **Pure helper first.** Logic goes in `frontend/src/lib/` with a `*.test.js` beside it.
   Views only call it (CONTRIBUTING.md: anything that decides what you lift next is a tested
   pure helper).
2. **No new dependency** in the frontend or the api.
3. **Old data reads the same.** A new per-exercise option is absent by default, and absent means
   today's behaviour. This is the pattern `progression.js` already uses for `deloadFactor`
   ("keep the default out of saved configs so plans written before this policy stay
   byte-for-byte compatible").
4. **Sync.** Per-exercise options live in the routine's exercise `cfg`, which already syncs
   through the routine's `_ts`/`_f` stamps, so they need no new stamp. A new **profile-level**
   setting needs a stamp in both `lib/sync-merge.js` (`stampEdits`) and `api/sync-stamps.js`,
   kept equal by the existing parity test.
5. **Every reader stays in step.** Anything that changes the next prescription is also read by
   the MCP server (`mcp/src/tools.js`, `assistant-tools.js` import `progression.js`) and the
   Coach payload (`api/coach/core/payload.js`). Each PR checks those callers and adds an MCP
   test where the output changes. Two places list exercise `cfg` keys by name and must learn a
   new one: `lib/plan-share.js` (shared plans; it writes `deloadFactor` only when it differs
   from the default) and `mcp/src/tools.js` (it exposes `deload_factor`).
6. **Text.** Every new `t()` string goes into every locale pack (`scripts/check-locales.mjs`).
   Plain words, no em dashes.
7. **Guards.** The Safari 15.5 bundle guard, `npm test` in frontend, api and mcp, and the
   locale, catalogue, coach-asset and API-doc checks pass before a PR leaves draft.

## Phase 1: the progression and volume engine

### O2. Weight reduction after a layoff

- **Behaviour.** When the last session of an exercise is more than `gapDays` before today, the
  next prescription is scaled down before the policy runs. Proposal, written fresh with GymLog
  (MIT) as the reference:

  | Days since last session | Factor |
  |---|---|
  | up to `gapDays` (default 10) | 1.0 (unchanged) |
  | `gapDays` to 2 × `gapDays` | 0.95 |
  | 2 × `gapDays` to 4 × `gapDays` | 0.90 |
  | more than 4 × `gapDays` | 0.80 |

  The result is snapped with `snapWeight` / `stepWeight` to the active gym's load grid
  (`plates.js`, dumbbell inventory). It never goes below the empty bar or the lightest
  dumbbell. The reason is shown with the suggestion ("3 weeks since you last did this: 90%").
- **Data.** Per-exercise `cfg.layoff`: absent means off; `{ gapDays: 10 }` means on. The session
  day comes from the logged workout. `readSession` / `sessionsFor` must carry it; check this in
  the plan.
- **Owner decision.** Off by default for everyone (proposed), or on by default for new routines
  only.
- **Tests.** Factor table edges (10, 11, 20, 21, 40, 41 days); snapping on plates and dumbbells;
  bodyweight and timed exercises untouched; absent `cfg.layoff` gives exactly today's output.
- **Where.** `lib/progression.js` (a step before `nextPrescription` builds the target), the
  exercise config sheet in `sheets.jsx`.

### O1. RPE ceiling on progression (#120)

- **Behaviour.** With `cfg.maxRpe` set (7 to 10 in 0.5 steps), a planned increase (weight, reps
  or an added set) is held when any counted work set of the last session was rated above the
  cap. Effort is read with `effort.js` `rirOf`, so RIR and RPE logs both work and a failure set
  counts as RPE 10. Sets with no rating never block. The suggestion says why ("last top set was
  RPE 9.5, holding at 100 kg").
- **Data.** Per-exercise `cfg.maxRpe`; absent means no cap. Stored as RPE whatever scale the
  profile displays, with the editor converting through `toScale`.
- **Interaction.** It only holds; it never deloads. The policy's own `stallCount` still
  decides deloads. A held session counts as not-progressed for the stall count only if the
  policy would also have failed it: no double penalty.
- **Tests.** One test per policy that can step up (linear, greyskull, double, triple, steady,
  density, ladder, time); unrated sets; a failure flag with no rating; RIR-scale profiles.
- **Where.** `lib/progression.js` and the exercise config sheet.

### O5. Hard-set predicate for weekly muscle targets (#771 remainder)

- **Behaviour.** An optional profile setting "Count only hard sets" for the weekly targets. A
  work set counts when `rirOf(set) <= HARD_RIR` (already 3 in `effort.js`, which is the same
  as Ironvellum's RPE 7 or more), or when it is unrated with 15 reps or fewer, or a failure or
  rest-pause set. The existing weights (`muscleWeights`, 1.0 / 0.4 defaults) are applied on top,
  unchanged.
- **Data.** A profile setting, `hardSetsOnly: true` when on. It needs a stamp in both
  `sync-merge.js` and `api/sync-stamps.js`.
- **Tests.** Each counting rule; weights preserved; off gives exactly today's numbers.
- **Where.** A predicate parameter through `muscles.js` `loadOfWorkouts` into
  `muscle-targets.js` `weeklyMuscleSets`; the toggle on the muscle targets screen.

## Phase 2: logging and choosing

### O4. Graded swap similarity

- `similar-exercises.js`: add `muscleOverlap(a, b)` using `muscleWeightsOf`. It sums
  `min(wa, wb)` over shared muscles and divides by the sum of `max(wa, wb)` over the union.
  This is a weighted Jaccard score, the same idea as OpenWorkout's primary 1 / secondary 0.5,
  but using openGym's own weights. Keep the MIT notice only if code is ported; none is needed
  if written fresh.
- Ranking order: the reviewed families in `exercise-substitutes.js` first, then overlap
  descending, then same equipment and owned equipment.
- No state. Tests: symmetric, 1 for identical, 0 for disjoint, families still first.

### O3. Typed set shorthand

- `lib/set-shorthand.js` `parseShorthand(text, { unit, perSide, decimal })` returns
  `[{ w, r }]` or `null`. Accepts `100x5`, `100x5x3`, `100 x 5 x 3`, `100*5`, `100,5x5` (with a
  decimal-comma locale), and a bare `5` for bodyweight exercises. Anything else returns `null`
  and the field keeps the text, so nothing is guessed.
- Used by one optional input in the set editor. Logged rows are built by the same function the
  current editor uses, so records, volume and sync are unchanged.
- Credit GymLoga in a comment only if its code is followed; the format itself is common.

### O13. Plateau view

- `lib/plateaus.js` `plateausOf(S, { minStalls: 3 })` returns one entry per exercise whose
  latest run has `stallCount` at or over the threshold: the exercise, the weight it is stuck at,
  the number of sessions, and the policy. It reuses `sessionsFor` and `stallCount`; nothing is
  stored.
- Shown as a section on the progress screen with a link to the Coach's review. Read-only.

## Phase 3: programming

### O12. Percentage / wave progression (#70, #153)

- A new policy, `wave`, in the existing `POLICIES` interface. Per exercise: `cfg.tm` (training
  max), `cfg.wave` (the week pattern, default 3 weeks of 65/75/85, 70/80/90, 75/85/95% plus an
  optional deload week), and the position in the cycle, derived from logged sessions rather
  than stored so that sync cannot desynchronise it. The last set uses the existing
  `lastToFailure` flag. The training max rises by one increment per cycle when the last set
  meets its rep target.
- Named "Wave (percentage of training max)" in the app. "5/3/1-style" may appear in the help
  text as a description.

### O14. Interval composer (optional)

- `lib/circuit.js` `composeIntervals({ kinds, rounds, seed })`. It is seeded, so a shared or
  synced plan is reproducible. It avoids the same exercise kind twice in a row and spreads the
  kinds evenly. No state beyond the circuit it produces.

## Phase 4: catalogue foundations (gated on owner decision 1)

- **O11 replaced-by.** Catalogue record field `replacedBy: "<id>"` on a retired id. The build
  (`scripts/catalogue/build.mjs`) emits an alias map and `exercises.js` resolves through it, so
  old workouts, routines and imports keep their exercise. This is a prerequisite for #656
  (merge exercises).
- **O6 metadata.** Validate `EXERCISE_LEVELS` (`frontend/src/content/exercise-levels.js`,
  seeded by `scripts/catalogue/seed-level.mjs`). Review the 1,244 unmapped canonical
  exercises, leaving stretches and cardio unclassified on purpose. Move `pattern` and `level`
  into the catalogue records so they are edited where everything else is. The generated
  frontend files stay generated (`build.mjs --check`). Flow labels are used only as a
  cross-check, and only if decisions 1 and 2 allow.
- **O10 provenance.** Extend `textSource` to a per-field record (title, author, source URL,
  licence) only if decision 1 calls for it.

## Phase 5: rule-based plan generator (O7)

- `api/coach/core/plan-generator.js`, so the app, the Coach and MCP share one implementation,
  like the starter plans and the plan validator today. It is deterministic: the same inputs
  give the same plan.
- Inputs: days per week, session length, equipment owned, limitations, and goal (strength or
  hypertrophy). Rules, written from published principles and not from Ironvellum's GPL code:
  one compound lift per movement pattern first; at least two sessions per muscle a week; then
  volume by deficit up to per-muscle floors, counted in hard sets (O5); loads from the existing
  e1RM.
- Output: the same routine shape `create.md` produces, so the existing preview and import flow
  accept it. The Coach may call it as a tool and explain or adjust the result.
- Depends on O6. Large: its own design review before a plan is written.

## Phase 6: imports (gated on sample files)

- **O8 Flex** and **O9 Garmin FIT strength sets** in `lib/import-apps.js`, each needing a
  real export file the owner can commit as a test fixture. For Garmin, first check whether the
  existing FIT reader (`@sports-alliance/sports-lib`, used by `addon-activity.js`) exposes set
  messages. If it does not, the import is not done: no new dependency and no hand-written FIT
  decoder without a separate decision.

## Rollback

Every item is behind an absent-by-default option or is read-only, so rolling back is a revert.
An older client ignores an option it does not know. If it saves the routine without that key,
the server puts it back from the stored copy (`api/sync-stamps.js` `keepKeys`: a missing key
that is not in that version's known-drop list is restored). No data needs repair.
