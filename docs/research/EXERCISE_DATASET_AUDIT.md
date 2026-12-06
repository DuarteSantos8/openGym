# Exercise dataset and anatomy library audit (stage 2)

Date: 2026-12-06. openGym `main` at `b62fd852`. The catalogue has 6,554 ids: 5,632 full
exercises and 922 `variantOf` stubs. Read only, no media opened (see the method in
[OPEN_SOURCE_REPOSITORY_AUDIT.md](OPEN_SOURCE_REPOSITORY_AUDIT.md)).

openGym exercise records have `bodyPart`, `equipment`, `target`, `secondaryMuscles`,
`category`, `description`, `instructions` and `textSource`. The canonical JSON records lack
separate movement-pattern, mechanic (compound or isolation), force (push, pull or static),
difficulty and per-exercise MET fields. However, `frontend/src/content/exercise-levels.js`
already contains generated `level` and `pattern` metadata, seeded by
`scripts/catalogue/seed-level.mjs` using authored guides and classification rules; aliases
inherit the canonical exercise's classification.

**Coverage at `b62fd852`, measured from generated files:** counting unique IDs in the
`EXERCISE_LEVELS` groups and intersecting them with `EXALIAS` in
`frontend/src/lib/exercises-data.js` yields 5,135 of 6,554 IDs (78.3%): 4,388 of
5,632 canonical exercises and 747 of 922 variant aliases. That leaves 1,244 canonical
exercises and 175 aliases without a mapping. The existing patterns are squat, hinge, lunge,
`push-h`, `push-v`, `pull-h`, `pull-v`, isolation and core. These are generated classifications,
not individually reviewed clinical judgements. Validate labels and integrate the existing
mapping before extending coverage; some unclassified exercises are intentionally outside the
strength-oriented seed rules, so do not force every record into a strength pattern.

## Summary

| Dataset / library | Commit (date) | Licence (data / media) | Size | Overlap with openGym | Strategy |
|---|---|---|---|---|---|
| ozansozuozgit/flow-exercise-dataset | `961bb273` (2026-09-13) | MIT data; CC0 SVG art (AI-generated) | 1,324 | **All 1,324 ids exist in openGym; 1,320 names identical** | B for `movementPattern` (reviewed); E for art |
| yuhonas/free-exercise-db | `1932bd84` (2026-12-06) | Unlicense; images scraped | 880 | 169 exact name matches | B/C for `force`, `level`, `mechanic` as review hints; E for images |
| wrkout/exercises.json | `5994bea0` (2025-02-16) | Unlicense; images scraped | (free-exercise-db's source) | as above | E |
| hasaneyldrm/exercises-dataset | `7455efae` (2026-07-16) | MIT data; Gym visual media "with permission", 180×180 | 1,324 | openGym's current `exercisedb` source | already used; nothing new |
| RepDB/exercise-dataset | `240f8021` (2026-11-27) | code MIT; data "RepDB Free Tier License v1.0" | n/a | n/a | E |
| michael-lemarec/free-exercise-db-api | `38c5670c` (2026-07-24) | MIT (claimed for all) | 317 | not measured | E |
| HichamELBSI/react-native-body-highlighter | `8ed39ac2` (2026-09-13) | MIT | 4 SVG body maps | openGym has its own 2D map | E (not needed) |
| sesgigikimo/gym-muscle | `5da07758` (2026-06-14) | CC BY-SA 4.0 (Z-Anatomy derived) | web tool | openGym already ships Z-Anatomy | E (not needed) |
| LluisV/Z-Anatomy | `6c7f9016` (2024-12-25) | models CC BY-SA 4.0 | 3D atlas | already integrated (`public/anatomy/muscles.glb`) | already used |

## flow-exercise-dataset: the one directly useful find

- **Fields:** `id, name, bodyPart, equipment, target, secondaryMuscles, movementPattern,
  instructions, dataLicense, mediaStatus, animation`.
- **Overlap, measured:** every one of its 1,324 ids is a file in `catalogue/exercises/`, and 1,320
  names are identical. These are the same ExerciseDB-origin records openGym marks
  `textSource: "exercisedb"` (for example `0001` "3/4 sit-up").
- **`movementPattern` counts:** isolation 510, push_h 204, core 167, pull_h 135, squat 78,
  pull_v 64, push_v 54, hinge 45, lunge 35, cardio 29, carry 3.
- **Licence of the data:** MIT, inherited from hasaneyldrm, the same chain openGym already relies
  on. The pattern labels are Flow's own addition. Its `NOTICE.md` says they are a "coarse
  movement-pattern classification" and the dataset is "not a professionally certified exercise
  library".
- **Art:** 1,257 SVG frame sets, CC0, made with an OpenAI image model and vectorised; only 13 of
  the prompts survive. openGym may not add media, and the art has thin provenance. **E.**
- **Use:** optional comparison evidence for the 1,324 matched `exercisedb` IDs (about 23% of
  the full catalogue), not an automatic replacement or a count of missing patterns. Compare
  Flow's labels to the existing `EXERCISE_LEVELS` mapping, review disagreements and eligible
  uncovered IDs, and integrate the validated internal mapping. The full-catalogue shortfall
  is 1,244 canonical IDs, not 4,308. The Flow-specific unmapped intersection has not been
  measured; do not equate overlap with new coverage. Any import requires the stage 4 owner
  decision, the MIT notice and source attribution.
- **Caveat:** it inherits the ExerciseDB provenance question below, no more and no less than
  openGym's existing records do.

## free-exercise-db (and wrkout/exercises.json)

- 880 records. `force`: push 371, pull 371, static 104. `level`: beginner 528, intermediate 295,
  expert 57. `mechanic`: compound 491, isolation 298.
- Only 169 names match openGym exactly, so any use needs a reviewed name map.
- **Images were scraped.** wrkout issue 305 and its contributing notes say so; free-exercise-db
  issue 13 points at ExRx, and reverse image search points to bodybuilding.com. **E.**
- **Instructions:** origin uncertain for the same reason. **E.**
- **Classification fields:** facts, not expression, and Unlicense. Usable as review hints (B).
  Prefer C: validate and reuse openGym's existing generated difficulty and pattern metadata,
  and derive or review dedicated force and mechanic fields from its own exercise data.
  Review eligible uncovered IDs separately; do not assume all 5,632 exercises can be classified
  automatically or that the 169 name matches are new coverage.

## RepDB

Data licence term 3 forbids redistributing the data "as a dataset", and term 5 forbids using the
images with generative AI. openGym publishes its catalogue per exercise under its own terms, so
the data cannot go in. **E.**

## free-exercise-db-api

A Next.js API over 317 exercises with 593 1080p videos hosted on a Cloudflare R2 bucket. The
README says the videos were "filmed for both a male and a female model" and calls everything
MIT, but names no filmmaker, model release or source. It is also a remote service (D), against
the no-external-dependency rule. **E.**

## Anatomy libraries

- **react-native-body-highlighter** (MIT): four SVG maps (male and female, front and back) with
  muscle slugs. openGym already draws its own 2D map and a 3D model. Nothing gained. **E.**
- **gym-muscle** (CC BY-SA 4.0): a static web tool that cuts Z-Anatomy's FBX into Draco GLB
  parts, and a three-tier role model (prime mover, synergist, stabiliser). openGym has primary
  and secondary only. The three tiers are an idea worth noting for the spec (C). The models
  add nothing: openGym already ships Z-Anatomy as a separate CC BY-SA work.
- **Z-Anatomy** (models CC BY-SA 4.0): already integrated, attribution in
  `frontend/public/anatomy/ATTRIBUTION.md`. Licence re-checked; no change.

## Provenance risk in openGym's own catalogue (owner decision)

`NOTICE.md` (lines 68 to 75) says the 1,324 `textSource: "exercisedb"` entries come from
ExerciseDB v1 (AscendAPI) via hasaneyldrm/exercises-dataset under MIT. Since then:

- GitHub's DMCA repository has notices dated 2025-11-24 and 2026-04-23 from the owner of
  exercisedb.io, which a Hugging Face notice of 2026-09-28 names as DevWorx Consulting LLC.
- Gym visual also claims the ExerciseDB media.
- hasaneyldrm issue 5 says that dataset came from a Kaggle re-host of ExerciseDB v1.

openGym uses the text and data, not ExerciseDB's media (its media are licensed from Gym
visual directly). Whether the MIT grant on the text holds is a legal question for the owner. It
is recorded, not acted on. Any import of flow-exercise-dataset labels sits on the same chain and
should wait for that call.
