# Licence and provenance audit (stage 2)

Date: 2026-12-06. openGym `main` at `b62fd852`. This is an engineering reading of licence
files, not legal advice. Items marked **owner** need a decision before anything is imported.

## openGym's own position

- Code: AGPL-3.0-or-later.
- Exercise media: licensed from Gym visual. Only 180 px files may be in the repository, CI,
  the web image, the demo or a self-hosted server, enforced by `scripts/catalogue/check-media.mjs`.
  Never fed to an AI tool. Nothing is to be added to `catalogue/media/`.
- 3D anatomy: `frontend/public/anatomy/muscles.glb` from Z-Anatomy / BodyParts3D, CC BY-SA 4.0,
  kept as a separate work with its own `ATTRIBUTION.md`.
- Exercise text: openGym's own, except 1,324 `textSource: "exercisedb"` entries under MIT via
  hasaneyldrm (`NOTICE.md` lines 68 to 75).

## Compatibility rules applied

| Source licence | Into openGym code (AGPL-3.0-or-later) | Strategy ceiling |
|---|---|---|
| MIT, Unlicense, Apache-2.0, CC0 | Compatible; keep the notice (Apache: and NOTICE file) | A/B |
| AGPL-3.0-or-later, AGPL-3.0 | Compatible | A/B |
| GPL-3.0-or-later | Combinable under GPLv3 §13, but the combined work then carries GPL terms for that part; avoid | C |
| GPL-3.0-only | Not "or later"; the combination ties openGym to version 3 | C |
| Any GPL with added §7 terms (GymMane, LibreFit) | The extra terms would bind openGym | C |
| CC BY-SA 4.0 assets | Only as a separate work with attribution, as `muscles.glb` is | separate asset only |
| Custom data licences with use limits (RepDB) | Incompatible with a public catalogue | E |
| No licence, unclear or scraped | Not usable | E |

An idea, an algorithm described in prose, a file format or a fact (a muscle a lift trains, a
movement pattern) is not covered by copyright. C means: write it from the description and a
test, without the other code open beside the editor.

## Per source

| Source | Licence evidence | Provenance concerns | Verdict |
|---|---|---|---|
| GymMane | `LICENSE` GPL-3.0-only plus §7(b) "Based on GymMane by InlitX" | Catalogue keyed by ExerciseDB v1 media ids | C for ideas and import formats |
| LibreFit | GPL-3.0-or-later plus attribution and trademark terms | Images AI-generated | E |
| GetFitPro | MIT | Hotlinks ExerciseDB GIFs from a third-party mirror | E |
| wger server | AGPL-3.0; data CC per record (`AbstractLicenseModel`) | Per record, well kept | B for field design |
| wger Flutter | AGPL-3.0 | none | E (nothing needed) |
| RepForge | Apache-2.0 | `catalogues/fitify-v1.json` "inspected from Fitify 1.136.0" (proprietary) | E |
| SimpleHIIT | GPL-3.0-or-later | Art made with PoseMyArt, redistribution terms not stated | C for the composer idea; E for art |
| Ironvellum | GPL-3.0 | Art from Open Exercise Art, CC BY-SA 4.0, AI-generated | C |
| OpenWorkout | MIT | none found | B |
| GymLog | MIT | none found | B |
| GymRoutines | GPL-3.0-or-later | none | E (nothing needed) |
| gymbro | GPL-3.0-only | none | E (nothing needed) |
| Flex | MIT | none | interop only |
| GymLoga | AGPL-3.0-or-later | none | A/B |
| iTrack | MIT | Committed `node_modules`; Gemini coach | E (nothing needed) |
| flow-exercise-dataset | MIT data; CC0 art | Data from hasaneyldrm (ExerciseDB chain). Art from an OpenAI image model; 13 of 1,257 prompts kept | B for `movementPattern`, **owner**; E for art |
| free-exercise-db | Unlicense | Images scraped (ExRx, bodybuilding.com); instruction origin uncertain | C for classification fields; E for images and text |
| wrkout/exercises.json | Unlicense | Same as free-exercise-db (its upstream) | E |
| hasaneyldrm | MIT data; Gym visual media "with permission" | Its issue 5: data from a Kaggle re-host of ExerciseDB v1 | already used, **owner** |
| RepDB | code MIT; data RepDB Free Tier v1.0 (term 3: no redistribution as a dataset; term 5: no generative-AI use of images) | n/a | E |
| free-exercise-db-api | MIT claimed | 593 videos, no filmmaker, release or source named; hosted remotely | E |
| react-native-body-highlighter | MIT | none | E (not needed) |
| gym-muscle | CC BY-SA 4.0 | Derived from Z-Anatomy | E (not needed) |
| Z-Anatomy | CC BY-SA 4.0 for models | Already integrated | unchanged |

## Owner decisions

1. **ExerciseDB chain.** GitHub DMCA notices dated 2025-11-24 and 2026-04-23 from the owner of
   exercisedb.io (DevWorx Consulting LLC per a Hugging Face notice of 2026-09-28). Gym visual
   also claims the ExerciseDB media. The 1,324 `exercisedb` text entries in openGym rest on the
   MIT grant from hasaneyldrm, whose own issue 5 traces the data to a Kaggle re-host. Options:
   keep as is with the existing notice; ask Gym visual (openGym's licensor) whether its licence
   also covers the text; or plan to rewrite those 1,324 names and instructions over time, as
   was already done for descriptions. No action is taken in this audit.
2. **flow-exercise-dataset labels.** Taking `movementPattern` adds Flow's labels to the same
   chain. Decide after item 1. A pattern is close to a fact, so openGym could also assign
   patterns itself (C) and use Flow's labels only as a cross-check.
3. **GymLoga code.** Same licence, so reuse is allowed. Credit in the file header and in
   `NOTICE.md` if any code is copied; none is needed if the helper is written fresh.

## What will never be imported

Images, GIFs, videos, SVG frames or 3D models from any source above. openGym's media come only
from Gym visual, and `catalogue/media/` takes no additions.
