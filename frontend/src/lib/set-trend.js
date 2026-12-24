// Each set against the same set last time (#907, idea and first version by @lodepav): a small
// ↑, = or ↓ beside a finished set, in the workout and on a saved workout's detail sheet.
//
// The finish summary (#324, lib/finish-compare.js) answers "did today beat last time" once per
// lift. This asks it set by set, which is where a session usually goes wrong: the first two sets
// are up and the third drops off.
//
//  - "Last time" is what the workout screen already calls last time (history.js lastEntryFor:
//    the same routine first, or any workout with Settings → "Last time means: Any workout"),
//    read from the log as it stood BEFORE the workout in question, so an old workout is held
//    against the one before it, never a later one.
//  - Work set N today against work set N last time. Warm-ups are never marked, a set with no
//    counterpart has nothing to say, and neither has a set that is not done yet.
//  - Better is decided weight first, then reps: more of one and no less of the other is up.
//    When they pull in different directions (heavier but fewer reps), the estimated 1RM with the
//    profile's formula (onerm.js) settles it, so 70 × 6 beats 60 × 8. On an assisted machine less
//    help is more. A set with no load goes by reps, a hold by its seconds, cardio by its minutes
//    and then its speed. A per-side set compares its summary (the heavier side, both sides' reps).
//  - Bands count (.cognative on Discord): when every band on both sets has a resistance, a set's
//    load is its added weight plus its bands, so a heavier band for fewer reps can be up. On an
//    assisted exercise (a machine, or one named so like the band assisted pull-up, bands.js
//    bandsHelp) the bands are help, so more band is less. A band with
//    no resistance set leaves both sets as they always were: nothing is guessed.
//
// Nothing is stored: it is worked out from the log whenever a row is drawn.
import { isWarmupRow, isSideSet, hasCompletedWork } from './workout-model.ts'
import { lastEntryFor, modeOf, workoutAt, entryRoutineId } from './history.ts'
import { isAssisted } from './exercises.ts'
import { entryReadings, entryDbLoad } from './dumbbells.ts'
import { entryContext } from './gym-split.js'
import { estimate1RM } from './onerm.ts'
import { t, tn } from './i18n-core.ts'
import { fmtNum } from './format.ts'
import { fmtSec } from './history.ts'
import { setBandLoad, bandLoadUnknown, bandsHelp, knownBands } from './bands.js'

const EPS = 1e-6
const num = v => Number(v) || 0
const sign = n => (n > EPS ? 1 : n < -EPS ? -1 : 0)
const doneOf = s => (isSideSet(s) ? s.sides.L.done === true && s.sides.R.done === true : s?.done === true)

/** Whether the arrows are shown (Settings → Workout → Set rows → Compare sets with last time). On unless switched off. */
export const setTrendOn = S => S?.setTrend !== false

/**
 * One set against its counterpart: `{ dir, by, delta }` or null when there is nothing honest to
 * say. `dir` is 1 (better), 0 (the same) or -1. `by` names what decided it: 'w' (weight; on an
 * assisted machine the help), 'r' (reps), 'e1rm', 'sec' (a hold), 'min' or 'speed' (cardio).
 * `delta` is the raw difference of that measure (today minus last time), for the label.
 */
export function setTrend(cur, prev, { mode = 'reps', assisted = false, formula } = {}) {
  if (!cur || !prev || isWarmupRow(cur) || isWarmupRow(prev)) return null
  if (mode === 'time') {
    const a = num(cur.sec), b = num(prev.sec)
    if (!(a > 0) || !(b > 0)) return null
    const d = a - b
    return { dir: sign(d), by: 'sec', delta: d }
  }
  if (mode === 'cardio') {
    const a = num(cur.min), b = num(prev.min)
    if (!(a > 0) || !(b > 0)) return null
    const d = a - b
    if (sign(d)) return { dir: sign(d), by: 'min', delta: d }
    const ds = num(cur.speed) - num(prev.speed)
    return sign(ds) && num(cur.speed) > 0 && num(prev.speed) > 0 ? { dir: sign(ds), by: 'speed', delta: ds } : { dir: 0, by: 'min', delta: 0 }
  }
  const r = num(cur.r), pr = num(prev.r)
  if (!(r > 0) || !(pr > 0)) return null
  const w = num(cur.w), pw = num(prev.w)
  const rawW = w - pw
  const dw = sign(assisted ? -rawW : rawW)
  const dr = sign(r - pr)
  if (!dw && !dr) return { dir: 0, by: 'w', delta: 0 }
  if (!dw) return { dir: dr, by: 'r', delta: r - pr }
  if (!dr || dw === dr) return { dir: dw, by: 'w', delta: rawW }
  // Heavier for fewer reps, or lighter for more: the estimated 1RM decides. Not on an assisted
  // machine (the load is the help, there is no max to estimate): there the help decides.
  if (assisted || !(w > 0) || !(pw > 0)) return { dir: dw, by: 'w', delta: rawW }
  const a = estimate1RM(w, r, formula), b = estimate1RM(pw, pr, formula)
  if (a == null || b == null) return { dir: dw, by: 'w', delta: rawW }
  const de = a - b
  return { dir: Math.abs(de) < 0.05 ? 0 : Math.sign(de), by: 'e1rm', delta: de }
}

/**
 * The trend of every row of `entry` against `last` (lastEntryFor's answer: its `sets` are the
 * done work sets of last time, in order), as an array aligned with `entry.sets`; null where a
 * row has none (a warm-up, a set not done, a set with no counterpart).
 */
export function setTrendsFor(entry, last, { formula, mode, assisted, unit = 'kg', bands = knownBands() } = {}) {
  const rows = Array.isArray(entry?.sets) ? entry.sets : []
  // Dumbbells logged as the total of both bells last time and per bell today (or the other way
  // round) are compared in today's meaning (#1657), the way records and progression read them
  // (historyAs): 2 × 12 kg each is not less than 20 kg in total. Where one of the two was logged
  // "as entered", the old weight can be read two ways, and an arrow needs both to say the same.
  const readings = last?.sets && entry?.id ? entryReadings({ ...last, id: entry.id }, entryDbLoad(entry)) : [last]
  const [prev, alt] = readings.map(x => (Array.isArray(x?.sets) ? x.sets.filter(s => s && !isWarmupRow(s)) : []))
  if (!prev.length) return rows.map(() => null)
  const cfg = { ...(entry.target || {}), id: entry.id }
  const m = mode || modeOf(cfg)
  // A hold today against reps last time (or the other way round) compares nothing.
  const lastMode = last?.target ? modeOf({ ...last.target, id: entry.id }) : m
  if (lastMode !== m) return rows.map(() => null)
  const helped = assisted ?? isAssisted(entry)
  // Bands that help (an assisted machine, a band assisted pull-up) count as help: more is less.
  const bandHelp = assisted ?? bandsHelp(entry)
  let n = -1
  return rows.map(s => {
    if (!s || isWarmupRow(s)) return null
    n++
    if (!doneOf(s) || !hasCompletedWork(s)) return null
    const against = p => {
      const [a, b] = withBands(s, p, unit, bands)
      return setTrend(a, b, { mode: m, assisted: a !== s || b !== p ? bandHelp : helped, formula })
    }
    const tr = against(prev[n])
    return tr && alt && against(alt[n])?.dir !== tr.dir ? null : tr
  })
}

// Both sets with their bands' load on top of their weight (in `unit`, the unit the sets are in),
// or both as they are when either names a band with no resistance or neither has any bands.
function withBands(cur, prev, unit, list) {
  if (!cur || !prev || bandLoadUnknown(cur, list) || bandLoadUnknown(prev, list)) return [cur, prev]
  const a = setBandLoad(cur, unit, list), b = setBandLoad(prev, unit, list)
  if (a == null && b == null) return [cur, prev]
  const add = (s, kg) => (kg ? { ...s, w: num(s.w) + kg } : s)
  return [add(cur, a), add(prev, b)]
}

/**
 * Last time as of a saved workout `w`: the log as it stood before it (the workouts that came
 * earlier), asked the way the workout screen asks (lastEntryFor, by the entry's own routine). An
 * exercise kept per gym is held against the gym `w` was done at, wherever you look at it from.
 */
export function lastTimeBefore(S, w, entry) {
  const at = workoutAt(w)
  const before = (S?.workouts || []).filter(x => x && x !== w && (w?.id == null || x.id !== w.id) && workoutAt(x) < at)
  return lastEntryFor({ ...S, workouts: before }, entry.id, entryRoutineId(w, entry), entryContext(w, entry))
}

/** The glyph for a trend. */
export const trendGlyph = tr => (!tr ? '' : tr.dir > 0 ? '↑' : tr.dir < 0 ? '↓' : '=')

/**
 * What a trend says out loud, for the screen reader and the tooltip: "2.5 kg more than last
 * time", "1 rep fewer than last time", "Same as last time". `unit` is the weight unit shown.
 */
export function trendLabel(tr, unit = 'kg') {
  if (!tr) return ''
  if (tr.dir === 0) return t('Same as last time')
  const up = tr.dir > 0
  const d = Math.abs(tr.delta)
  if (tr.by === 'w') {
    const amount = fmtNum(Math.round(d * 100) / 100) + ' ' + unit
    // On an assisted machine the weight is the help: less of it is the better set.
    if (tr.delta < 0 && up) return t('{0} less help than last time', amount)
    if (tr.delta > 0 && !up) return t('{0} more help than last time', amount)
    return t(up ? '{0} more than last time' : '{0} less than last time', amount)
  }
  if (tr.by === 'r') {
    const n = Math.round(d)
    return up ? tn('{0} more rep than last time', '{0} more reps than last time', n) : tn('{0} rep fewer than last time', '{0} reps fewer than last time', n)
  }
  if (tr.by === 'e1rm') return t(up ? 'Better estimated 1RM than last time' : 'Lower estimated 1RM than last time')
  if (tr.by === 'sec') return t(up ? '{0} longer than last time' : '{0} shorter than last time', fmtSec(Math.round(d)))
  if (tr.by === 'min') return t(up ? '{0} longer than last time' : '{0} shorter than last time', fmtNum(Math.round(d * 10) / 10) + ' min')
  if (tr.by === 'speed') return t(up ? 'Faster than last time' : 'Slower than last time')
  return ''
}
