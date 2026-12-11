# Swap by photo

Design note for a proposed feature: during a workout, the machine on the plan is taken, you walk
to another one, take a picture of it, and openGym swaps the exercise in the session for the one
that machine does. Status: proposal. The pure matching helper exists
(`frontend/src/lib/machine-photo.js`, tested); everything else below is the plan.

## The problem

Busy gyms. The plan says leg press, the leg press is taken, you use the hack squat instead.
openGym already handles the *swap* well (see "What already exists"); the slow part is *finding*
the machine in a library of 5,632 exercises, mid-set, with sweaty thumbs, when you do not know
what the catalogue calls it ("lever", "sled", "45°"...). Sometimes the machine is not in the
library at all.

## What already exists, and is reused as is

| Piece | Where | Role here |
| --- | --- | --- |
| Swap in a running session | `sheets.jsx` swap flow, `lib/active-exercise-swap.js` | Applies the pick. Keeps logged sets, superset groups, `rid`, `noProg`, the rest timer. |
| Sets, reps, weight for the new exercise | `lib/session-start.js` `buildSessionEntry` | Reads the routine slot's prescription and the exercise's own history. "The right number of sets" comes from here, not from the LLM. |
| Backups per slot (#649) and suggested substitutes (#473, #674) | `lib/routine-backups.js`, `lib/similar-exercises.js` | Stay first in the picker. The photo is one more way in, not a replacement. |
| Machine kinds (#923) | `lib/machine-kinds.js`, catalogue `machineKind` | The closed vocabulary the photo is classified into. 27 kinds, 4 to 29 exercises each. |
| Brands per gym (#988, #1082) | `lib/gym-split.js`, `lib/brand-search.js` | A brand read off the machine ranks your earlier pick up, and is offered for the gym split. |
| "Not at my gym" | `components/MachinePicker.jsx` | Unchanged. |
| NFC stickers | `lib/nfc-tags.js` | After a photo match, offer "Put a sticker on it" so next time is a tap, no AI. |
| The Coach and its providers | `api/coach/`, `api/coach/core/` (shared with the phones), `lib/coach-local.js` | Transport, consent, daily caps, BYO key on the phone. Text only today. |
| Custom exercises with your own photo | `CustomExForm` in `sheets.jsx`, `components/OwnExerciseMedia.jsx`, `api/media.js` | The "machine not in the library" path. |
| Camera in the browser | `components/CameraScan.jsx` | Its `getUserMedia` setup is the starting point for a still capture. |

## The flow

1. Swap sheet (`ExercisePicker` with `like` set): a new button **Photo of the machine** beside
   "Ask the Coach for a swap", shown only when the Coach is set up (server or phone key) and the
   person agreed to send photos (see Privacy).
2. Camera opens (`<input type="file" accept="image/*" capture="environment">` is enough on both
   the PWA and the Capacitor WebView, no new plugin). The image is downscaled on the device to
   768 px on the long side, re-encoded as JPEG (about 80 to 150 KB). Re-encoding through a canvas
   also drops EXIF, so no GPS position leaves the phone.
3. One provider call, the `identify` job (below). Answer in a few seconds.
4. `cleanObservation()` drops anything outside the closed sets, then `photoCandidates()` ranks
   the library. The picker shows a **From your photo** section on top with up to five rows, the
   first one preselected only when `sure`. One tap swaps, through the existing path.
5. When `unknown`, or none of the rows is right: **Create it** opens `CustomExForm` filled with
   `customDraft()` (name, equipment, muscle, kind, brand), with the photo attached as the
   exercise's own picture if the person keeps it. Save, and the swap goes through as for any pick.
6. After the swap: if the machine had a brand, offer the gym split; on phones with NFC, offer a
   sticker for that exercise. Both are one toast with an action, never a modal.

Nothing is applied without a tap. A wrong guess costs one tap on "None of these".

## Why the model never names an exercise

The tempting design is "send the photo and the exercise list, get back an id". It is worse on
every axis:

- 5,632 names do not fit a prompt; a shortlist means guessing the kind first anyway.
- An id the model made up looks exactly like a real one. A kind outside 27 known words is
  rejected by one `Set.has`.
- Ranking in `src/lib` is deterministic and unit-tested, as CONTRIBUTING.md asks of anything that
  decides what you lift. Swapping providers does not change which exercise you get.
- The prompt is tiny and identical for every call, so it caches; one photo costs about a cent on
  a hosted vision model, and runs on a local one (Qwen2.5-VL, Llama 3.2 Vision, Gemma 3 via an
  OpenAI-compatible endpoint).

So the model answers "what is in this picture", in the catalogue's own words, and the app decides
which exercise that is.

## The answer the model gives

```json
{
  "gym": true,
  "kind": "leg-curl",
  "eq": "leverage machine",
  "brand": "Technogym",
  "model": "Selection 900",
  "attachment": null,
  "movement": "seated leg curl",
  "target": "hamstrings",
  "confidence": 0.85
}
```

- `kind`: one of `KIND_IDS`, or null for cable stations, free weights, cardio.
- `eq`: one of `PHOTO_EQ` (machine values, cable, bars, dumbbells, cardio machines).
- `brand`, `model`: as printed on the machine, or null. Never guessed from the shape.
- `attachment`: for a cable station, what is clipped on (rope, straight bar, V-bar, handle).
- `movement`: a short English exercise phrase, matched with the app's own `searchExercises`.
- `target`: one of the catalogue's 24 target muscles. On a cable station this is what tells a
  triceps pushdown from a lat pushdown (covered by a test).
- `gym: false` for a picture that is not gym equipment: the sheet says so instead of offering to
  create an exercise.

The prompt (`api/coach/prompts/identify.md`) lists the 27 kinds with their aliases and the
equipment values, generated from `machine-kinds.js` by `scripts/build-coach-assets.mjs` like the
other coach assets, and passes the swapped exercise's name and muscle as context ("they wanted
to train X"). It says: ignore people in the picture, read text only from the machine, return
null rather than guess.

## Changes, piece by piece

### Frontend

- `lib/machine-photo.js` (done, 14 tests): `cleanObservation`, `photoCandidates`, `customDraft`.
  To move to `.ts` before merging, per `docs/dev/TYPESCRIPT.md`.
- `lib/photo-shrink.js` + test: file to 768 px JPEG data, EXIF gone. Pure apart from the canvas.
- `components/MachinePhoto.jsx`: capture, waiting state, the candidates section, "None of these",
  "Create it". Kept out of `sheets.jsx`, which only gains the button and a callback.
- `CustomExForm`: `prefill` accepts an object (`{ n, eq, mk, bp, primaries, brand }`) besides the
  name string it takes today. A custom exercise keeps `mk`, so the next photo of the same machine
  finds it (covered by a test). `mk` on a custom exercise is new: it syncs like any other field,
  and an older app ignores it.
- `lib/coach-api.js` / `lib/coach-local.js`: an `identify(image, like)` call, dispatched to the
  server or to the phone's own key like the other jobs.
- Locales: about a dozen new strings, in every pack.

### Coach core (`api/coach/core/`, shared with the phones)

- Adapters take an optional `images: [{ mediaType, data }]` beside `prompt`:
  - `anthropic.js`: `content: [{ type: 'image', source: { type: 'base64', ... } }, { type: 'text', ... }]`
  - `openai.js`, `compatible.js`, `openrouter.js`: `{ type: 'image_url', image_url: { url: 'data:...' } }`
  - `gemini.js`: `inline_data`
  - A provider or model without vision answers with an error the pipeline already classifies;
    the button then says "This Coach model can't read photos" and stays hidden afterwards.
- `prompts/identify.md`, a schema for the answer in `schemas.js`, validation in `validate.js`
  (the closed sets again: the helper re-checks, but a bad answer should cost the repair round,
  not reach the phone).
- `categories.js`: a new data category, **photo**, listed in the Coach disclosure and off until
  the person turns it on.

### API

- `POST /api/coach/identify` in `api/coach/routes.js` and `openapi.yaml`. Body: `{ image, like,
  lang }`, image as base64 JPEG, refused above 1 MB (well under `MAX_BODY`).
- Unlike the other jobs, the input is **never written to disk**. `jobs.js` persists a job's
  record for restarts and history; for `identify` only the answer and the timing are kept, and
  the image lives in memory for the length of the call. A test pins that no file under
  `DATA_DIR` contains the image bytes after a job.
- Counts against the same daily cap as `ask` and `adapt`. Short timeout (30 s): someone is
  standing at the machine.

## Privacy

- Off by default, its own switch in the Coach consent, and the photo goes only to the provider
  the Coach already uses. No new third party.
- The shot is meant for the machine, but gyms are full of people. Downscaling helps, the prompt
  says to ignore people, and the UI tip says "Frame the machine, not people". The image is not
  kept anywhere unless the person attaches it to a custom exercise they create.
- EXIF dropped on the device.
- The catalogue's licensed media are never sent (NOTICE.md and CLAUDE.md are explicit): the
  matching is on names and metadata, on the phone.

## Phases

1. **Matching helper** (done) and this note, for discussion.
2. **Image-capable adapters** + `identify` job + route, behind the photo consent. Fixture
   provider answers for CI, like the other jobs.
3. **The swap sheet UI** with the candidates section and "None of these".
4. **Unknown machine**: the prefilled create form, `mk` on custom exercises, the photo as the
   exercise's picture.
5. **Shortcuts after a match**: the brand for the gym split, the NFC sticker offer.

Each phase is a pull request that is useful without the next.

## Not in scope, and why

- **An on-device model** (TensorFlow.js, ML Kit image labelling): a new heavy dependency, against
  the project's hard rule, and no labelled dataset of machine photos to train on. The catalogue
  media may not be used for that.
- **Recognising the plate stack or the weight used**: a different question, later if ever.
- **Sharing photos to grow the catalogue**: catalogue changes go through `catalogue/` pull
  requests and the exercise issue template. The create form can link there.

## Open questions for the maintainer

1. A new job kind, or `adapt` with an image? A separate `identify` keeps the closed answer
   format and the no-disk rule simple; `adapt` already knows the running session.
2. Should a confident match (`sure`) swap straight away with Undo, the way "Not at my gym" works,
   instead of preselecting?
3. Is `mk` on custom exercises acceptable, or should the kind of a custom machine live elsewhere?
