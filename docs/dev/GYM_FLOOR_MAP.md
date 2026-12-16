# Gym floor map (#1583)

Draw your gym once, pin its machines and areas to the exercises they are for, and during a workout
see where the current exercise is and where the next one waits. Aimed at beginners who lose time
walking around looking for the machine their plan names.

## Where it lives

- `frontend/src/lib/gym-floor.ts`: the model and every rule, pure, with `gym-floor.test.js`.
- `frontend/src/components/FloorPlan.jsx`: the drawing (one SVG), shared by the editor and the guide.
- `frontend/src/views/GymFloor.jsx`: Settings → Equipment → Floor map, the editor (`/gym-floor`).
- `frontend/src/components/FloorGuide.jsx`: the small map under the current exercise in a workout.
- Module `floor` in `lib/modules.js` ("Gym floor map"). Off hides the editor row, the route and the
  guide; the maps stay.

## The data

`S.gymFloors = { '<gymId>': Floor }`, one floor per equipment profile (gym). A profile without gyms
keeps one floor under `'_'`. A floor is `{ w, d, entrance: { x, y }, pins: Pin[], _ts }`: the room in
metres, spots from 0 to 1 from the top-left corner. A pin is
`{ id, x, y, name, ex: exerciseId[], kind: 'machine' | 'area', state: 'ok' | 'out' | 'gone', checked }`.

`gymFloors` is a stamped map (`STAMPED_MAPS` in `lib/sync-merge.ts` and `api/sync-stamps.js`): the
newer floor of a gym wins a sync, two devices drawing two different gyms keep both, and a deleted
floor stays as `{ _ts }` so an older copy cannot bring it back.

## The guide

For the unit at the cursor (one exercise, or a superset's members) and the first exercise of the
next unit, `guideFor` picks a pin per exercise: working pins before out-of-order ones, the nearest
first, starting from the entrance before the first set and from the previous stop after. Removed
pins (`gone`) never guide, but keep their exercises saying the machine is gone instead of looking
unmapped. Distances are straight lines in metres, only a rough "about 12 m".

## Not in this version

- GPS arrival at the gym and indoor position from NFC or QR stickers on machines: the stickers
  already exist (`lib/nfc-tags.js`), so a later step could mark "you are here" when one is tapped.
- Walls and real paths: the route is straight lines between stops.
- Photos on pins and importing an equipment list.
- Sharing is by export file only (`opengym-gym-floor`, version 1), never through a server.
