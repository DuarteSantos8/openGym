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
| 6. Imports | O8 Flex, O9 Garmin strength sets | 68, 66 | Sample export files (D5); FIT reader check for Garmin | M each |

Phase 1 can run as three independent PRs, since they touch separate functions. Every PR
carries its tests, the MCP caller check, and the locale strings.

## Decisions for the owner

| # | Decision | Blocks | Default if unanswered |
|---|---|---|---|
| D1 | The ExerciseDB-derived text in 1,324 entries: keep, ask Gym visual, or rewrite over time | Phase 4 (O6 import of labels, O10) | Keep as is; no new ExerciseDB-chain data |
| D2 | Use flow-exercise-dataset labels as a cross-check | O6 | Not used; openGym classifies itself |
| D3 | Layoff reduction and RPE cap: off by default, or on for new routines | Phase 1 defaults | Off by default |
| D4 | Wording: "Wave (percentage of training max)", with "5/3/1-style" in help text only | O12 | As proposed |
| D5 | Provide Flex and Garmin export files that may be committed as fixtures | Phase 6 | Phase 6 waits |
| D6 | Web Bluetooth heart rate | none (out of scope) | Stays out; it was removed on 2026-12-06 |

## Out of scope

- Any image, GIF, video, SVG or 3D model from an external source.
- GPL code from GymMane, LibreFit, Ironvellum, SimpleHIIT, gymbro or GymRoutines. Their ideas
  are reimplemented from descriptions only.
- RepDB, RepForge's Fitify catalogue, the GetFitPro GIF mirror, and free-exercise-db-api.
- Paid or remote services, telemetry, and device integrations the owner removed.

## Next step

On approval of phase 1, write three plans under `docs/superpowers/plans/` (one per item, in the
`EP-xx` format already used there), then implement them test-first, one draft PR each.
