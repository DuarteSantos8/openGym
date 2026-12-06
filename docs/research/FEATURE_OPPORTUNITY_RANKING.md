# Feature opportunity ranking (stage 3)

Date: 2026-12-06. openGym `main` at `b9e2f4aa`. Inputs: the stage 1 inventory, the stage 2
audits, and `ROADMAP.md` ("After v1.4.6"). Every candidate was rechecked against the code
on 2026-12-06, so nothing already shipped is scored as new.

## Method

Each criterion is scored 1 to 5, then weighted as the brief sets:

| Criterion | Weight | 5 means |
|---|---|---|
| User value | 25 | Many lifters notice it every week |
| Differentiation | 15 | Few or no open-source trackers do it |
| Architecture fit | 15 | A pure helper behind an existing seam, no new state shape |
| Feasibility | 15 | Small, well specified, testable in isolation |
| Maintenance | 10 | Little ongoing cost, no data to curate |
| Licensing | 10 | Own work or a permissive source |
| Performance | 10 | No bundle or runtime cost worth measuring |

The total is the sum of weight × score / 5, out of 100. The scores are engineering judgement
from the evidence in the audits, not user research.

## Candidates removed before scoring

| Candidate | Why it is out |
|---|---|
| General AMRAP / to-failure sets | Already shipped: `workout-model.js` `isFailureSet`, `history.js` `applyFailurePlan` (`lastToFailure`) |
| Per-exercise weekly-set shares | Already shipped: `muscleMap.weights` becomes `muscleWeights`, honoured by `muscleWeightsOf` and `weeklyMuscleSets` |
| StrongLifts and Lyfta imports | Already shipped: `parseStrongLifts`; Lyfta via loose header matching in `import-csv.js` |
| Model-backed plan creation | Already shipped: `api/coach/prompts/create.md`, `CoachChat.jsx` |
| Web Bluetooth heart rate, Health Connect, watch | Device features the owner removed on 2026-12-06; re-adding is an owner decision |
| Any third-party media | Licence rule: only Gym visual media, 180 px |

## Scores

| # | Opportunity | Roadmap link | Value | Diff | Arch | Feas | Maint | Lic | Perf | **Total** |
|---|---|---|---|---|---|---|---|---|---|---|
| O2 | Weight reduction after a layoff | new | 4 | 4 | 5 | 5 | 5 | 5 | 5 | **92** |
| O1 | RPE ceiling on progression | #120 | 4 | 3 | 5 | 5 | 4 | 4 | 5 | **85** |
| O4 | Graded swap similarity (muscle overlap) | new | 3 | 3 | 5 | 5 | 4 | 5 | 4 | **80** |
| O5 | Hard-set predicate for weekly muscle targets | #771 (remainder) | 3 | 3 | 5 | 5 | 4 | 4 | 5 | **80** |
| O3 | Typed set shorthand (`100x5x3`) | new | 3 | 4 | 4 | 4 | 4 | 5 | 5 | **79** |
| O13 | Plateau view across exercises | new | 4 | 3 | 4 | 4 | 4 | 5 | 4 | **79** |
| O12 | Percentage / wave progression with a training max | #70, #153 | 4 | 3 | 4 | 3 | 3 | 5 | 5 | **76** |
| O14 | Random interval-session composer | new | 2 | 2 | 5 | 5 | 4 | 4 | 5 | **72** |
| O11 | Replaced-by pointer for retired exercise ids | supports #656 | 2 | 1 | 5 | 5 | 4 | 5 | 5 | **71** |
| O7 | Rule-based plan generator with coverage floors | new | 4 | 5 | 3 | 2 | 2 | 4 | 4 | **70** |
| O8 | Flex import | new | 2 | 2 | 5 | 3 | 4 | 5 | 5 | **68** |
| O6 | Validate pattern/difficulty metadata; cover the 1,244 unmapped exercises | new | 3 | 2 | 4 | 3 | 3 | 5 | 4 | **66** |
| O9 | Garmin FIT strength-set import | new | 3 | 3 | 4 | 2 | 3 | 5 | 4 | **66** |
| O10 | Per-field licence and provenance records | owner decision 1 | 2 | 2 | 4 | 4 | 3 | 5 | 5 | **66** |

## Why each score

- **O2 layoff (92).** Everyone takes breaks. A user coming back after three weeks today gets the
  old weight, or a deload only after stalling. The fix is one pure step in `progression.js`
  with the session date, which is already in the logged workout. GymLog's rule is MIT and is
  re-derived here anyway.
- **O1 RPE ceiling (85).** Effort is logged already (`effort.js`) but no policy reads it.
  GymMane shows the pattern: hold a planned increase when a set is above the cap. The setting is
  per exercise, so the default stays absent and old plans are unchanged. Licensing is 4
  because the source is GPL: clean-room only.
- **O4 similarity (80).** Swaps work today but rank by same target, then same equipment. A
  weighted muscle overlap, with the 17 reviewed families still first, improves the long tail.
  About 40 lines, MIT.
- **O5 hard sets (80).** Finishes #771. One predicate passed through `loadOfWorkouts`, with the
  existing weights untouched. Lower value than O1 and O2 because it changes a chart, not what
  you lift.
- **O3 shorthand (79).** Fast entry for people who log after the fact. Must handle kg/lb,
  decimal commas and per-side loads. Fits a single input in the set editor. GymLoga is AGPL,
  but a fresh helper is simpler.
- **O13 plateau view (79).** `stallCount` already exists per exercise. A view listing every
  lift stalled for N sessions, with a link to the Coach's review, is mostly presentation.
- **O12 percentage/wave (76).** Long requested (#70, #153). A new policy in an interface that
  already has ten. Medium because it needs a training max per exercise and a cycle position.
- **O14 composer (72).** Easy, but few will use it. Keep it as an optional extra in the
  Circuit tool.
- **O11 replaced-by (71).** Invisible to users, but #656 (merge exercises) needs it so old logs
  and imports still resolve.
- **O7 plan generator (70).** The most differentiating item, but large. It also depends on O6
  metadata and duplicates part of what the Coach already does with the model. Do it last, as a
  deterministic core the Coach and MCP can call.
- **O8 Flex (68)** and **O9 Garmin (66).** Small audiences. Both need real export files to write
  fixtures from. Garmin may reuse the existing FIT reader (`@sports-alliance/sports-lib`),
  but whether it exposes strength set messages is **unverified**.
- **O6 metadata (66).** 78% is already covered. The rest needs human review per exercise, and
  some exercises (stretches, cardio) should stay unclassified on purpose.
- **O10 provenance (66).** Matters for the project's legal footing more than for users. Its
  shape depends on owner decision 1.

## Recommendation

Do O2, O1 and O5 together first: three pure-helper changes to the progression and volume
engine, each behind a per-exercise or profile option. Then O4, O3 and O13. Everything from O12
down waits for the roadmap phases in
[OPENGYM_FEATURE_INTEGRATION_ROADMAP.md](../roadmap/OPENGYM_FEATURE_INTEGRATION_ROADMAP.md).
