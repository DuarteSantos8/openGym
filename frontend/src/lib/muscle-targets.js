// Weekly sets per muscle against a target range: "Chest 14 / 10–20 sets this week" (Stats card,
// and a line on Home when switched on).
//
// WHAT COUNTS. This calendar week's working sets (the profile's week start), ticked, warm-ups
// left out, through the same muscle weights every muscle map and the fatigue model use
// (muscles.js musclesOf → loadOfWorkouts): a set credits each primary muscle with 1.0 and each
// supporting muscle with 0.4 (muscles.js SECONDARY). So 3 sets of bench press are 3 chest sets
// and 1.2 triceps and shoulder sets. A per-side set is one set, a timed hold counts like a rep set,
// cardio counts towards no main muscle.
//
// THE RANGES. Per main muscle group, a low and a high end of weekly working sets, in the spirit
// of the hypertrophy "volume landmarks": below the low end little growth is expected (roughly a
// minimum effective volume, MEV), past the high end more sets stop paying (towards a maximum
// recoverable volume, MRV). Defaults are rounded from Israetel, Hoffmann & Smith, "Scientific
// Principles of Hypertrophy Training" / RP Strength's volume landmarks, and sit inside the 10 to
// 20 sets per muscle per week that Schoenfeld, Ogborn & Krieger (2017, J Sports Sci 35(11),
// "Dose-response relationship between weekly resistance training volume and increases in muscle
// mass") found to keep paying. They are a starting point, not a verdict: every muscle's range can
// be changed (Settings → Plan & schedule → Weekly sets per muscle), stored as
// S.muscleTargets = { [slug]: [low, high] }, synced like any setting.
//
// WHICH MUSCLES. The list is the 13 defaults unless the profile changed it: S.weeklyMuscles =
// { [slug]: true | false } holds only the differences (true adds a body-map muscle such as
// forearms, false takes a default one off) and is deleted when empty, so an untouched profile has
// no field and gets TARGET_MUSCLES itself. A removed muscle keeps its saved range.
//
// Below the range is "room for more", never a failing grade.
import { loadOfWorkouts, MUSCLE_NAME, MUSCLES } from './muscles.js'
import { weekKey, weekStartOf, todayISO } from './format.js'

// The main groups, in body order, with their default [low, high] weekly working sets.
export const DEFAULT_TARGETS = {
  chest: [10, 20],
  lats: [10, 20],
  'upper-back': [6, 16],
  // Pressing already trains the front of the shoulder, so its own range starts low (RP's
  // landmarks put front delts' MEV near zero for anyone who benches); the side and rear heads
  // are the ones that need sets of their own.
  'front-delts': [4, 12],
  'side-delts': [8, 20],
  'rear-delts': [6, 16],
  biceps: [8, 18],
  triceps: [6, 16],
  quadriceps: [8, 18],
  hamstring: [6, 16],
  gluteal: [4, 16],
  calves: [8, 16],
  abs: [6, 16],
}
export const TARGET_MUSCLES = Object.keys(DEFAULT_TARGETS)
export const TARGET_MAX = 40
/** The range a muscle gets when it is added to the list. */
export const ADDED_TARGET = [4, 12]
/** Body-map muscles that can be added: every counted muscle that is not a default. */
export const ADDABLE_MUSCLES = MUSCLES.filter(m => !DEFAULT_TARGETS[m])

const isDefault = slug => Object.prototype.hasOwnProperty.call(DEFAULT_TARGETS, slug)
const isKnown = slug => isDefault(slug) || ADDABLE_MUSCLES.includes(slug)

/** `S.weeklyMuscles` cleaned: only known muscles, only real differences from the default list. */
export function withMuscle(map, slug, on) {
  const src = { ...(map && typeof map === 'object' ? map : {}) }
  if (slug !== undefined) src[slug] = on
  const out = {}
  for (const k of Object.keys(src)) {
    if (!isKnown(k) || typeof src[k] !== 'boolean') continue
    if (src[k] !== isDefault(k)) out[k] = src[k]
  }
  return out
}

/** The muscles on the profile's list: the defaults still on it (default order), then added ones (body order). */
export function targetMusclesOf(S) {
  const diff = withMuscle(S?.weeklyMuscles)
  if (!Object.keys(diff).length) return TARGET_MUSCLES
  return [...TARGET_MUSCLES.filter(m => diff[m] !== false), ...ADDABLE_MUSCLES.filter(m => diff[m] === true)]
}

// Ranges saved before the 1.4.5 split (#638): "Shoulders" set the side and rear heads' (the ones
// that need their own sets), "Lats & upper back" both of its halves. A range set since wins.
const LEGACY_TARGET = { 'side-delts': 'deltoids', 'rear-delts': 'deltoids', lats: 'upper-back' }
/** The `[low, high]` range of a muscle on the profile's list: its own when it set one, else the default; null off the list. */
export function targetOf(S, slug) {
  if (!targetMusclesOf(S).includes(slug)) return null
  const own = S?.muscleTargets?.[slug] ?? (LEGACY_TARGET[slug] ? S?.muscleTargets?.[LEGACY_TARGET[slug]] : undefined)
  if (Array.isArray(own) && own.length === 2) {
    const lo = Math.round(Number(own[0])), hi = Math.round(Number(own[1]))
    if (Number.isFinite(lo) && Number.isFinite(hi) && lo >= 0 && hi >= lo && hi <= TARGET_MAX) return [lo, hi]
  }
  return [...(DEFAULT_TARGETS[slug] || ADDED_TARGET)]
}

/** 'below', 'in' or 'above' the range. */
export const statusOf = (sets, [lo, hi]) => (sets < lo - 1e-9 ? 'below' : sets > hi + 1e-9 ? 'above' : 'in')

/** Sets rounded for the screen: whole, or one decimal when the supporting-muscle share leaves one. */
export const roundSets = n => Math.round((Number(n) || 0) * 10) / 10

/**
 * Every main muscle's working sets this week against its range:
 * [{ slug, name, sets, lo, hi, status }], in body order. `today` pins the week for tests.
 */
export function weeklyMuscleSets(S, today = todayISO()) {
  const ws = weekStartOf(S)
  const wk = weekKey(today, ws)
  const workouts = (S?.workouts || []).filter(w => w && weekKey(w.d, ws) === wk)
  const load = loadOfWorkouts(workouts)
  return targetMusclesOf(S).map(slug => {
    const [lo, hi] = targetOf(S, slug)
    const sets = roundSets(load[slug] || 0)
    return { slug, name: MUSCLE_NAME[slug], sets, lo, hi, status: statusOf(sets, [lo, hi]) }
  })
}

/** The muscle with the most room left this week (furthest under its low end), or null when none is. */
export function mostRoom(rows) {
  const below = (rows || []).filter(r => r.status === 'below')
  if (!below.length) return null
  return below.reduce((a, b) => ((b.lo - b.sets) / b.lo > (a.lo - a.sets) / a.lo ? b : a))
}

/** S.muscleTargets with `slug` set to [lo, hi] (put in order and bounds), or back on the default. */
export function withTarget(targets, slug, range) {
  const out = { ...(targets && typeof targets === 'object' ? targets : {}) }
  if (!range) { delete out[slug]; return out }
  let [lo, hi] = range.map(n => Math.max(0, Math.min(TARGET_MAX, Math.round(Number(n) || 0))))
  if (hi < lo) [lo, hi] = [hi, lo]
  const d = DEFAULT_TARGETS[slug] || (ADDABLE_MUSCLES.includes(slug) ? ADDED_TARGET : null)
  if (d && d[0] === lo && d[1] === hi) delete out[slug]
  else out[slug] = [lo, hi]
  return out
}
