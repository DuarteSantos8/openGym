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
// Workouts in a group add up. Overlapping copies of a run in that group count once, at their
// largest value. Separate parts add up. Compare those sums separately for distance and time.
// A record missing one measurement must never link two others for that measurement. For example,
// an hour without distance may cover two half-hour runs, but both runs still contribute kilometres.
// An activity outside any workout counts in full, even if another activity overlaps it.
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

// Count a run from several sources once within its session. For each measurement, only
// records with positive values can link runs to one another or to a workout.
function measure(works, acts, inGroup, links, key) {
  const nw = works.length
  const run = sets(acts.length)
  for (const js of inGroup.values()) {
    for (let p = 0; p < js.length; p++) {
      const a = js[p]
      if (!(acts[a][key] > 0)) continue
      for (let q = p + 1; q < js.length; q++) {
        const b = js[q]
        if (acts[b][key] > 0 && sameRun(acts[a], acts[b])) {
          run.join(a, b)
          links.join(nw + a, nw + b)
        }
      }
    }
  }
  // What a group counts: its workouts added up against its runs added up, the larger of the two.
  const sums = new Map()
  const sumOf = i => {
    const g = links.find(i)
    if (!sums.has(g)) sums.set(g, { w: 0, a: 0 })
    return sums.get(g)
  }
  works.forEach((x, i) => { sumOf(i).w += x[key] })
  const runs = new Map()   // a run counts its largest figure, once
  acts.forEach((a, j) => {
    if (!(a[key] > 0)) return
    const r = run.find(j)
    runs.set(r, { g: sumOf(nw + j), v: Math.max(runs.get(r)?.v || 0, a[key]) })
  })
  for (const { g, v } of runs.values()) g.a += v
  let total = 0
  for (const g of sums.values()) total += Math.max(g.w, g.a)
  return total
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
    // Keep the original session count. Each workout counts, plus each unmatched activity.
    // Join records as we go so even a long timer needs no stored list of matching pairs.
    const nw = works.length, size = nw + acts.length
    const group = sets(size), distance = sets(size), time = sets(size)
    let n = size
    acts.forEach((a, j) => {
      if (!(a.at > 0)) return
      const end = a.at + a.min * 60000
      let matched = false
      works.forEach((x, i) => {
        if (!sameSession(x.w, a.at, end)) return
        matched = true
        group.join(nw + j, i)
        if (a.km > 0 && x.km > 0) distance.join(nw + j, i)
        if (a.min > 0 && x.min > 0) time.join(nw + j, i)
      })
      if (matched) n--
    })
    const inGroup = new Map()
    acts.forEach((a, j) => {
      const g = group.find(nw + j)
      if (!inGroup.has(g)) inGroup.set(g, [])
      inGroup.get(g).push(j)
    })
    out[id] = {
      km: round3(measure(works, acts, inGroup, distance, 'km')),
      min: measure(works, acts, inGroup, time, 'min'),
      n,
    }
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
