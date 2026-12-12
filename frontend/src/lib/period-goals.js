// Your own goals for a month or a year (round 3, R3): "16 workouts in January", "1,000 km of
// running this year", "100 hours of training this year", "500 t lifted this year". An idea from
// Endurain's goals, reimplemented from its description; no code copied.
//
//   S.periodGoals = { '<id>': { period: 'month' | 'year', metric, target, kind?, scope?, _ts }, … }
//
// A stamped map like S.exGoals (lib/sync-merge.js STAMPED_MAPS, api/sync-stamps.js the same), so
// a goal added on one device and another added on a second device both stay, and a removal,
// written as a stamped empty entry `{ _ts }`, wins over an older copy that still had the goal.
// (The weekly cardio goals are one list stamped as a whole, S.cardioGoals; a map keyed by id
// is the shape the newer stamped settings use.)
//
// Rulings:
//  - The period is the calendar month or year of the device's local day, and a goal repeats: a
//    month goal counts every month afresh, a year goal every year. No one-off dated goals.
//  - Targets are stored in fixed units so a kg/lb or km/mi switch converts nothing: workouts and
//    sessions as a count, time in minutes, distance in km (as the cardio goals store it), load in
//    kg. Screens show them in the profile's units.
//  - What counts is what Stats and the cardio goals count:
//      workouts  the finished workouts of the period (Stats' "This month"); with an activity, the
//                sessions of that activity, workouts and activities alike (the cardio goals' count)
//      duration  training time: each workout from start to end, a session longer than six hours
//                left out as a timer left running (lib/lifetime.js); with an activity, the cardio
//                minutes of that activity, logged activities included (lib/cardio-goals.js)
//      distance  the cardio distance of one activity (a distance summed over a swim and a ride
//                means nothing, the cardio goals' rule), logged activities included
//      volume    lifted load as the Stats total sums it (lib/history.js sessionVolume): no
//                warm-ups unless the profile counts them, no missed attempts, no mobility or
//                cool-down block entries; read in kg whatever the profile's unit
//  - A goal may carry the opt-in scope `scope: 'all-activity'`: it counts the workouts of the
//    period and the activities of the period as one number, every sport counted (yoga and
//    climbing too, which count nowhere else). A goal without the flag counts exactly what it
//    always counted, so no goal changes its number when the flag arrives. An activity that lies
//    over a workout logged here is the same session: it is counted once, as the workout.
//  - Progress is the person's own number against their own target: no verdict, no colour of good
//    or bad, nothing filled in (D20's spirit). The real total is reported past the target; only
//    the fraction for a bar stops at 1.
// Pure, from the profile.
import { workoutDay, workoutDuration, sessionVolume } from './history.js'
import { CARDIO_KINDS, unitsOf, entryCardio, kindOfEntry, kindOfSport } from './cardio-goals.js'
import { activitiesOf, overlapsWorkout } from './activities.js'
import { LONGEST_MS } from './lifetime.js'
import { LB_KG } from './units.js'
import { isoOf } from './format.js'
import { statsS } from './stats-exclude.js'

export const PERIODS = ['month', 'year']
export const METRICS = ['workouts', 'duration', 'distance', 'volume']
export const PERIOD_GOALS_MAX = 12
// Upper bounds against a typo, in the stored units: sessions, minutes, km, kg.
export const TARGET_MAX = { workouts: 2000, duration: 2000 * 60, distance: 50000, volume: 100000000 }

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const DISTANCE_KINDS = CARDIO_KINDS.filter(k => unitsOf(k).includes('km'))

/** The activities a metric may name: none for load, the ones with a distance for distance. */
export const kindsFor = metric => (metric === 'volume' ? [] : metric === 'distance' ? DISTANCE_KINDS : CARDIO_KINDS)

// The opt-in scope: the goal counts the workouts and the activities together. Only new code
// reads it, so an old app counts a goal without it exactly as it always did.
export const SCOPES = ['all-activity']

/** The scopes a metric may take: the all-activity one for the sessions and the time, none for load or distance. */
export const scopesFor = metric => (metric === 'workouts' || metric === 'duration') ? SCOPES : []

const roundTarget = (metric, v) => (metric === 'distance' ? Math.round(v * 1000) / 1000 : Math.round(v))

/** One stored goal read back, `{ period, metric, target, kind?, scope? }`, or null for a cleared or broken one. */
export function readPeriodGoal(g) {
  if (!isMap(g) || !PERIODS.includes(g.period) || !METRICS.includes(g.metric)) return null
  const target = roundTarget(g.metric, Number(g.target))
  if (!Number.isFinite(target) || target <= 0 || target > TARGET_MAX[g.metric]) return null
  const kinds = kindsFor(g.metric)
  // The scope is read only where it means something: load and distance keep their own meaning.
  const scope = scopesFor(g.metric).includes(g.scope) ? g.scope : null
  // A scoped goal names no activity of its own: it counts all of them.
  const kind = scope ? null : (kinds.length && kinds.includes(g.kind) ? g.kind : null)
  if (g.metric === 'distance' && !kind) return null
  return { period: g.period, metric: g.metric, ...(kind ? { kind } : {}), ...(scope ? { scope } : {}), target }
}

const keyOf = g => `${g.period}|${g.metric}|${g.kind || ''}|${g.scope || ''}`

/**
 * The profile's goals, `[{ id, period, metric, target, kind?, scope? }]`: month goals first, then year
 * goals, each in the order they were added (by id). One per period, metric and activity, the one
 * set last when two devices added the same, and no more than PERIOD_GOALS_MAX.
 */
export function periodGoalsOf(S) {
  const map = isMap(S?.periodGoals) ? S.periodGoals : {}
  const best = new Map()
  for (const [id, e] of Object.entries(map)) {
    const g = readPeriodGoal(e)
    if (!g) continue
    const k = keyOf(g), ts = Number(e._ts) || 0
    const had = best.get(k)
    if (!had || ts > had.ts || (ts === had.ts && id > had.id)) best.set(k, { id, ts, g })
  }
  return [...best.values()]
    .sort((a, b) => PERIODS.indexOf(a.g.period) - PERIODS.indexOf(b.g.period) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, PERIOD_GOALS_MAX)
    .map(({ id, g }) => ({ id, ...g }))
}

/**
 * `map` with goal `id` set, or cleared with `goal` null (a stamped empty entry). Two devices can
 * each add the same goal before they sync; periodGoalsOf shows only the one set last. Any other
 * copy of the goal as it was, or as it becomes, is cleared too, so a removed or changed goal never
 * hands its place back to a hidden older copy.
 */
export function withPeriodGoal(map, id, goal, now = Date.now()) {
  const base = isMap(map) ? map : {}
  const g = goal ? readPeriodGoal(goal) : null
  const was = readPeriodGoal(base[id])
  const keys = new Set([was && keyOf(was), g && keyOf(g)].filter(Boolean))
  const out = { ...base }
  for (const [k, e] of Object.entries(base)) {
    const other = k !== id && readPeriodGoal(e)
    if (other && keys.has(keyOf(other))) out[k] = { _ts: now }
  }
  out[id] = g ? { ...g, _ts: now } : { _ts: now }
  return out
}

let seq = 0
/** A new goal's id: the time it was made, so the list keeps the order goals were added in. */
export const newPeriodGoalId = (now = Date.now()) => 'g' + Math.max(0, Math.round(now)).toString(36).padStart(9, '0') + (seq++ % 1296).toString(36).padStart(2, '0')

/** The calendar month or year `now` is in, in local time: `{ start, end }` as ISO days. */
export function periodOf(period, now = Date.now()) {
  const d = new Date(now)
  const y = d.getFullYear()
  if (period === 'year') return { start: `${y}-01-01`, end: `${y}-12-31` }
  const m = d.getMonth()
  return { start: isoOf(new Date(y, m, 1, 12)), end: isoOf(new Date(y, m + 1, 0, 12)) }
}

// An activity that lies over a workout logged here is the same session, already counted as the
// workout: it is not counted a second time.
const overlapsActivity = (S, a) => a.at > 0 && overlapsWorkout(S, a.at, a.at + a.min * 60000)

/**
 * What the profile did from `start` to `end` (ISO days, both included): `{ workouts, min, kg, by, all }`,
 * `by` the cardio per activity like lib/cardio-goals.js cardioWeekTotals, `{ min, km, n }` each,
 * `all` the sessions and the minutes of the all-activity scope: the workouts of the period and
 * the activities of the period, whatever their sport, each one counted once.
 */
export function periodTotals(S, start, end) {
  // An exercise left out of statistics (R10, lib/stats-exclude.js) adds no volume or cardio; its
  // workouts still count.
  S = statsS(S)
  const inside = d => !!d && d >= start && d <= end
  let workouts = 0, ms = 0, vol = 0
  let actN = 0, actMin = 0
  const by = {}
  const add = (kind, min, km, n) => { const o = by[kind] || (by[kind] = { min: 0, km: 0, n: 0 }); o.min += min; o.km += km; o.n += n }
  const counted = []
  const timeCounted = []
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    if (!w || !inside(workoutDay(w))) continue
    counted.push(w)
    workouts++
    const dur = workoutDuration(w)
    if (dur >= 60000 && dur <= LONGEST_MS) { ms += dur; timeCounted.push(w) }
    vol += sessionVolume(w, S)
    const seen = new Set()
    for (const e of Array.isArray(w.entries) ? w.entries : []) {
      const { min, km } = entryCardio(e)
      if (!(min > 0) && !(km > 0)) continue
      for (const kind of ['any', kindOfEntry(e, S)]) {
        if (!kind) continue
        add(kind, min, km, seen.has(kind) ? 0 : 1)
        seen.add(kind)
      }
    }
  }
  // Only a workout this period counts can make an activity the same session: one that falls
  // outside it (a session that started the night before and ran past midnight) would otherwise
  // drop an activity with nothing counted in its place. The minutes are dropped only by a
  // workout whose time the period actually counts: a timer left running past LONGEST_MS adds a
  // session but no time, and must not take the activity's minutes with it.
  const inThisPeriod = { ...S, workouts: counted }
  const timeInThisPeriod = { ...S, workouts: timeCounted }
  for (const a of activitiesOf(S)) {
    const kind = kindOfSport(a.sport)
    const inPeriod = inside(a.d)
    // The all-activity count: every activity of the period, whatever its sport (yoga and
    // climbing included, they count nowhere else), unless it lies over a workout logged here.
    if (inPeriod) {
      if (!overlapsActivity(inThisPeriod, a)) actN++
      if (!overlapsActivity(timeInThisPeriod, a)) actMin += a.min
    }
    if (!kind || !inPeriod) continue
    add('any', a.min, a.km || 0, 1)
    if (kind !== 'any') add(kind, a.min, a.km || 0, 1)
  }
  for (const o of Object.values(by)) o.km = Math.round(o.km * 1000) / 1000
  const min = Math.round(ms / 60000)
  return { workouts, min, kg: S?.unit === 'lb' ? vol * LB_KG : vol, by, all: { n: workouts + actN, min: min + actMin } }
}

/** What a goal has reached in periodTotals, in its stored unit. */
export function goalDone(T, goal) {
  // The all-activity scope: the workouts and the activities of the period as one number.
  if (goal.scope === 'all-activity') {
    if (goal.metric === 'workouts') return T.all?.n ?? T.workouts
    if (goal.metric === 'duration') return T.all?.min ?? T.min
  }
  const c = goal.kind ? T.by[goal.kind] || { min: 0, km: 0, n: 0 } : null
  if (goal.metric === 'workouts') return c ? c.n : T.workouts
  if (goal.metric === 'duration') return c ? Math.round(c.min) : T.min
  if (goal.metric === 'distance') return c ? c.km : 0
  return T.kg
}

/**
 * A goal's progress in the period `now` is in: `{ done, target, fraction, start, end }`. `done` is
 * the real total, past the target too; `fraction` (for a bar) stops at 1. Null without a goal.
 */
export function progressOf(S, goal, now = Date.now()) {
  if (!goal) return null
  const { start, end } = periodOf(goal.period, now)
  const done = goalDone(periodTotals(S, start, end), goal)
  return { done, target: goal.target, fraction: goal.target > 0 ? Math.min(1, done / goal.target) : 0, start, end }
}
