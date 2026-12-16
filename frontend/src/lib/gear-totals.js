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
// A session is counted once. An activity and a workout linked to the same gear are the same session
// when at least half of the shorter of the two lies inside the other (see sameSession). The gear
// then gets the larger distance and the longer time of the two, each on its own: a timer started late
// or stopped early leaves the workout the shorter record, and what one leaves out (a lift has no
// distance, a runaway timer no time) the other supplies. Half, not any overlap: a run that starts in
// the last ten minutes of a lift is a session of its own. (lib/activities.js overlapsWorkout, the
// any-overlap rule the importer and the period goals keep, is only the first test.)
// Records that lie over each other form a group. Its workouts add up. Its activities that are the
// same session as each other are one run (the same run from two sources) and count at their larger
// figures; the runs add up (a run saved in two parts). The gear gets the larger of the two totals,
// the distance and the time each on its own. Only workouts are sessions: an activity in a group adds
// none. An activity over no workout counts in full, even over another activity, and one with no
// start time cannot be placed over anything.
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

// At least half of the shorter of the spans [s1, e1) and [s2, e2) lies inside the other. A span with
// no length (a workout with a start and no end, which overlapsWorkout reads as a moment) has no half
// to take: any overlap is enough, as it always was.
const halfInside = (s1, e1, s2, e2) =>
  !(e1 > s1) || !(e2 > s2) || (Math.min(e1, e2) - Math.max(s1, s2)) * 2 >= Math.min(e1 - s1, e2 - s2)

// Whether the activity from `start` to `end` is the same session as workout `w`. Never wider than
// overlapsWorkout, which is asked first, so nothing it keeps apart is joined here.
function sameSession(w, start, end) {
  return overlapsWorkout({ workouts: [w] }, start, end) && halfInside(Number(w.start), Number(w.end), start, end)
}

// Whether two activities are the same session as each other, by the same rule over their own spans.
function sameRun(a, b) {
  const ae = a.at + a.min * 60000, be = b.at + b.min * 60000
  return a.at < be && ae > b.at && halfInside(a.at, ae, b.at, be)
}

// Records put into sets: join(i, j) merges the sets of i and j, find(i) names the set i is in.
function sets(n) {
  const up = Array.from({ length: n }, (_, i) => i)
  const find = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i }
  return { find, join: (i, j) => { up[find(i)] = find(j) } }
}

/** `{ [gearId]: { km, min, n } }` over the linked sessions, without the distance gear came with. */
export function gearTotals(S) {
  // Per gear: its workouts, each with the distance and the time it counts, and its activities.
  const by = {}
  const slot = id => by[id] || (by[id] = { works: [], acts: [] })
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    const id = workoutGear(w)
    if (!id) continue
    let km = 0
    for (const e of Array.isArray(w.entries) ? w.entries : []) km += entryCardio(e).km || 0
    const ms = workoutDuration(w)
    slot(id).works.push({ w, km, min: ms >= 60000 && ms <= LONGEST_MS ? Math.round(ms / 60000) : 0 })
  }
  for (const a of activitiesOf(S)) {
    const id = gearIdOf(a.gear)
    if (id) slot(id).acts.push(a)
  }
  const out = {}
  for (const [id, { works, acts }] of Object.entries(by)) {
    // The records that lie over each other form groups: the workouts are 0..nw - 1, the activities follow.
    const nw = works.length
    const group = sets(nw + acts.length)
    acts.forEach((a, j) => {
      if (!(a.at > 0)) return
      const end = a.at + a.min * 60000
      works.forEach((x, i) => { if (sameSession(x.w, a.at, end)) group.join(nw + j, i) })
    })
    // Inside a group, the activities that are the same session as each other are one run.
    const run = sets(acts.length), inGroup = new Map()
    acts.forEach((a, j) => {
      const g = group.find(nw + j)
      if (!inGroup.has(g)) inGroup.set(g, [])
      inGroup.get(g).push(j)
    })
    for (const js of inGroup.values()) {
      for (let p = 0; p < js.length; p++) {
        for (let q = p + 1; q < js.length; q++) if (sameRun(acts[js[p]], acts[js[q]])) run.join(js[p], js[q])
      }
    }
    // What a group counts: its workouts added up against its runs added up, the larger of each.
    const groups = new Map()
    const groupOf = i => {
      const g = group.find(i)
      if (!groups.has(g)) groups.set(g, { wKm: 0, wMin: 0, workouts: 0, aKm: 0, aMin: 0 })
      return groups.get(g)
    }
    works.forEach((x, i) => { const g = groupOf(i); g.wKm += x.km; g.wMin += x.min; g.workouts++ })
    const runs = new Map()   // a run counts its larger distance and its longer time, once
    acts.forEach((a, j) => {
      const r = run.find(j)
      if (!runs.has(r)) runs.set(r, { g: groupOf(nw + j), km: 0, min: 0 })
      const best = runs.get(r)
      best.km = Math.max(best.km, a.km || 0); best.min = Math.max(best.min, a.min)
    })
    for (const { g, km, min } of runs.values()) { g.aKm += km; g.aMin += min }
    const o = out[id] = { km: 0, min: 0, n: 0 }
    for (const g of groups.values()) {
      o.km += Math.max(g.wKm, g.aKm)
      o.min += Math.max(g.wMin, g.aMin)
      o.n += g.workouts || 1   // a group with no workout is one activity on its own
    }
    o.km = round3(o.km)
  }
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
