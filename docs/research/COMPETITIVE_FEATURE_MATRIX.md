# Competitive feature matrix (stage 3)

Date: 2026-12-06. openGym `main` at `b9e2f4aa`. Competitor commits as in
[OPEN_SOURCE_REPOSITORY_AUDIT.md](OPEN_SOURCE_REPOSITORY_AUDIT.md).

Only rows that matter for a decision are listed: the candidate features from stage 2, plus
a few baseline rows for context. Most cells for other apps are "not checked". This matrix
records what was read, not a full feature census.

Legend:

- **Y**: verified in code at the cited commit.
- **P**: partial (verified, with the limit named in the notes).
- **c**: claimed in a README or store listing only.
- **-**: looked for in the code that was read and not found.
- **.**: not checked.

| Feature | openGym | GymMane | wger | Ironvellum | OpenWorkout | GymLog | GymLoga | Flex | SimpleHIIT | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| Self-hosted server, own data | Y | c | Y | . | . | - | - | - | - | openGym: two containers plus `DATA_DIR` |
| MCP server | Y | c | . | . | . | - | - | - | - | openGym: `mcp/`, stdio and HTTP |
| Imports openGym exports | n/a | c | . | . | . | . | . | Y | . | Flex `external_workout_format.dart` |
| Progression policies | Y (10) | Y (5) | Y (configs) | Y | P | P | . | . | - | openGym `POLICIES`; GymMane `ProgressKind`; wger per-iteration configs |
| RPE ceiling holds a progression step | - | Y | . | . | . | P | . | . | - | GymMane `maxRpe` / `NextMove.tough`; GymLog uses easy/hard ratings. openGym logs effort (`effort.js`) but `progression.js` does not read it. ROADMAP #120 |
| Weight reduction after a layoff | - | . | . | . | . | Y | . | . | - | GymLog `suggestWeight`: more than 10 days triggers ×0.80 / ×0.90 |
| To-failure / AMRAP set flag | Y | Y | . | Y | . | . | . | . | - | openGym `isFailureSet`, `lastToFailure`; Greyskull reads the AMRAP set |
| Percentage / wave progression (training max) | - | . | Y | . | . | . | . | . | - | wger percent steps; openGym ROADMAP #70, #153 |
| Typed set shorthand (`135x5x3`) | - | . | . | . | . | . | Y | . | - | GymLoga `parseSets` |
| Swap ranking by muscle overlap | P | . | . | Y (fatigue swap) | Y | . | . | . | - | openGym: 17 reviewed families plus same-target sort |
| Hard-set rule for weekly volume | P | . | . | Y | . | . | . | . | - | openGym: weighted credit exists (`muscleWeights`); no hard-set predicate (#771) |
| Movement pattern and difficulty per exercise | P (78%) | P | . | Y | . | . | . | . | . | openGym `EXERCISE_LEVELS`: 5,135 of 6,554 ids; GymMane `difficulty` |
| Plan generation from constraints | P | . | . | Y (rule-based) | Y (generator) | - | - | . | P (random HIIT) | openGym: AI-model-backed (`api/coach/prompts/create.md`), no rule-based solver |
| Plateau view across exercises | P | . | . | . | . | . | . | . | - | openGym counts stalls per exercise only |
| Interval session composer (random) | - | . | . | . | . | . | . | . | Y | openGym runs intervals and Tabata but the user picks the exercises |
| Flex import | - | Y | . | . | . | . | . | n/a | . | |
| Garmin strength-set import | P | Y | . | . | . | . | . | . | . | openGym imports FIT cardio activities (`addon-activity.js`) but not strength sets |
| Per-field licence records (TASL) | P | . | Y | . | . | . | . | . | . | openGym: `textSource` per record plus `NOTICE.md` |
| Replaced-by pointer for retired exercises | - | . | Y | . | . | . | . | . | . | wger `DeletionLog.replaced_by` |

## What this shows

- openGym leads on breadth: 10 progression policies, effort logging, failure sets, weighted
  muscle credit, an AI Coach, MCP, and imports from nine apps.
- Its gaps are narrow and mostly in **how logged effort and time feed the next prescription**:
  no RPE ceiling and no layoff rule. Both are small, pure-helper changes.
- Ironvellum is the only project with a rule-based plan generator and a hard-set rule. Both are
  GPL, so independent implementation only.
- No competitor does anything with exercise media that openGym could or should take.
