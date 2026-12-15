// Gear (R13, lib/gear.js): how far and how long each piece has gone. Pure, from the profile.
//
// What counts, per gear, from every session linked to it (`gear: '<id>'`):
//   - an activity (lib/activities.js): its distance and its minutes. A removed one is a stamped
//     empty entry, no session, so it counts nothing.
//   - a workout: the distance of its finished cardio sets (lib/cardio-goals.js entryCardio, the
//     treadmill run in the same shoes) and the length of the session, the kit being worn for all
//     of it. A session longer than six hours adds no time, as a timer left running
//     (lib/lifetime.js); a removed workout is no longer in the list at all.
//   - the distance and the time already on the gear when it was added (startKm, startMin).
// A session is counted once. A watch run and the same run logged as a workout are one session, and
// an activity that lies over a workout linked to the same gear is that workout (the rule that keeps
// it out of an import and of the period goals, lib/activities.js overlapsWorkout): it adds no
// session, and no distance or time the workout already counts. What the workout leaves out stays:
// a lift has no distance, a timer left running has no time, so the run beside it keeps its own.
// An activity with no start time cannot be placed over anything and counts as it always did.
// Distance and time are two separate counts. Neither is ever made from the other: a swim has
// minutes and no distance, a runaway timer has distance and no time.
// The wear is the wear: an exercise left out of statistics (lib/stats-exclude.js) still counts.
import { activitiesOf, overlapsWorkout } from './activities.js'
import { entryCardio } from './cardio-goals.js'
import { workoutDuration } from './history.js'
import { LONGEST_MS } from './lifetime.js'
import { gearOf, gearIdOf } from './gear.js'

const round3 = v => Math.round(v * 1000) / 1000

/** A workout's link to gear, or null. */
export const workoutGear = w => gearIdOf(w?.gear)

/** `{ [gearId]: { km, min, n } }` over the linked sessions, without the distance gear came with. */
export function gearTotals(S) {
  const out = {}
  const add = (id, km, min, n = 1) => {
    const o = out[id] || (out[id] = { km: 0, min: 0, n: 0 })
    o.km += km; o.min += min; o.n += n
  }
  // The workouts first, per gear: all of them, and those that count a distance and those that count
  // time, so an activity lying over one can be told from a session of its own (below).
  const linked = {}, withKm = {}, withMin = {}
  const keep = (by, id, w) => { (by[id] || (by[id] = [])).push(w) }
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    const id = workoutGear(w)
    if (!id) continue
    let km = 0
    for (const e of Array.isArray(w.entries) ? w.entries : []) km += entryCardio(e).km || 0
    const ms = workoutDuration(w)
    const min = ms >= 60000 && ms <= LONGEST_MS ? Math.round(ms / 60000) : 0
    add(id, km, min)
    keep(linked, id, w)
    if (km > 0) keep(withKm, id, w)
    if (min > 0) keep(withMin, id, w)
  }
  const over = (by, id, a) => a.at > 0 && overlapsWorkout({ workouts: by[id] || [] }, a.at, a.at + a.min * 60000)
  for (const a of activitiesOf(S)) {
    const id = gearIdOf(a.gear)
    if (!id) continue
    if (!over(linked, id, a)) add(id, a.km || 0, a.min)
    else add(id, over(withKm, id, a) ? 0 : a.km || 0, over(withMin, id, a) ? 0 : a.min, 0)
  }
  for (const o of Object.values(out)) o.km = round3(o.km)
  return out
}

/**
 * The gear list with its sums, in lib/gear.js gearOf's order: each `{ id, …gear, km, min, n }`,
 * `km` including the distance it came with, `min` the time it came with.
 */
export function gearSummary(S) {
  const list = gearOf(S)
  if (!list.length) return []
  const T = gearTotals(S)
  return list.map(g => {
    const t = T[g.id] || { km: 0, min: 0, n: 0 }
    return { ...g, km: round3((g.startKm || 0) + t.km), min: t.min + (g.startMin || 0), n: t.n }
  })
}
