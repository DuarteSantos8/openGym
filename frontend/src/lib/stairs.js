// Stair climbers: a StepMill, a StairMaster, a stepper, real stairs. Logged by the steps per minute
// and how much was climbed, not by a speed and a resistance level. They used to get the treadmill's
// columns, so a stepmill asked for km/h or mph, a speed no stair machine shows, and a "level" that
// stopped at 30 when the console's floor count runs past 100.
//
// A stairs set: { min: 20, spm: 75, floors: 62, done: true }. `spm` is the average steps per minute
// the console shows. The climb is one of three totals, whichever the machine counts: `floors`,
// `steps`, or `climbM`, the height in metres (shown in feet with an mph profile, the way `km` is
// shown in miles, lib/distance.js). None of them has a ceiling. Which one a new row asks for is the
// profile's choice per exercise, S.climbBy[exId] = 'steps' | 'height' (absent: floors).
// All optional and additive, as `incline` and `level` are (lib/incline.js): a set without them is
// what it always was, and the server keeps keys an older app does not know (api/sync-stamps.js).
// A stairs set has no `speed`, so nothing works a distance out of it (Apple Health, the FIT file,
// Stats): a stepmill goes nowhere.
import { kindOfName } from './cardio-kind.js'
import { speedUnitOf } from './speed.js'
import { fmtNum } from './format.js'
import { t, tn } from './i18n-core.js'

/** Whether a cardio exercise is a stair climber, by its name or its machine (lib/cardio-kind.js). */
export function stairsFits(ex) {
  if (!ex || typeof ex !== 'object') return false
  return kindOfName(ex.n, ex.eq) === 'stairs'
}

// Steps per minute move in fives on the + and −: a StepMill's levels sit about seven apart.
export const SPM_STEP = 5

/** A typed or stepped count (steps per minute, floors, steps): a whole number; nothing or 0 is none. */
export function clampCount(v) {
  if (v == null || v === '') return null
  const n = Math.round(Number(v))
  return Number.isFinite(n) && n > 0 ? n : null
}

/* ---------------------------------------------------------------- the climb ---- */

export const CLIMB_BY = ['floors', 'steps', 'height']
const FIELD = { floors: 'floors', steps: 'steps', height: 'climbM' }
export const climbField = by => FIELD[by] || 'floors'

/** Which climb total this exercise's new rows ask for: 'floors' (the default), 'steps' or 'height'. */
export function climbByOf(S, exId) {
  const by = S?.climbBy && S.climbBy[exId]
  return by === 'steps' || by === 'height' ? by : 'floors'
}

/** S.climbBy with `exId` on `by`; back on floors the key goes. */
export function withClimbBy(map, exId, by) {
  const out = { ...(map && typeof map === 'object' && !Array.isArray(map) ? map : {}) }
  if (by === 'steps' || by === 'height') out[exId] = by
  else delete out[exId]
  return out
}

/** The total after `by` on the heading's switch: floors, steps, height, floors... */
export const nextClimbBy = by => CLIMB_BY[(CLIMB_BY.indexOf(by) + 1) % CLIMB_BY.length]

/**
 * The climb column for these rows: the total they already carry, so a log never changes column
 * under you, else the profile's choice for the exercise.
 */
export function climbCol(S, exId, sets = []) {
  for (const by of CLIMB_BY) if (sets.some(s => Number(s?.[FIELD[by]]) > 0)) return by
  return climbByOf(S, exId)
}

/** Whether any of these rows already carries a climb total, which pins the column. */
export const climbLogged = (sets = []) => sets.some(s => CLIMB_BY.some(by => Number(s?.[FIELD[by]]) > 0))

// The height unit follows the speed unit, as the distance does: feet with mph, metres otherwise.
export const climbUnitFor = speedUnit => (speedUnit === 'mph' ? 'ft' : 'm')
export const climbUnitOf = S => climbUnitFor(speedUnitOf(S))

// Exact: the international foot is 0.3048 m.
const M_PER_FT = 0.3048
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d

/** Metres to the unit on screen, to a tenth. */
export const toClimb = (m, unit) => (m == null || m === '' || !Number.isFinite(Number(m)) ? m : round(unit === 'ft' ? Number(m) / M_PER_FT : Number(m), 1))

/**
 * A typed or stepped height back into metres, kept to a tenth of a millimetre so any height typed
 * in feet reads back as typed. Nothing or 0 is none, as for the counts.
 */
export function fromClimb(v, unit) {
  if (v == null || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return null
  return round(unit === 'ft' ? n * M_PER_FT : n, 4)
}

/* ---------------------------------------------------------------- a stairs row ---- */

const FIELDS = ['spm', 'floors', 'steps', 'climbM']

/** Whether a set carries anything a stair climber logs. */
export const isStairsSet = s => FIELDS.some(f => Number(s?.[f]) > 0)

/**
 * Whether these cardio rows log stairs. Rows that carry steps per minute or a climb do; rows logged
 * before stairs had their own columns (a speed, a distance, a level or a grade) keep theirs; fresh
 * rows follow the exercise.
 */
export function stairsRows(ex, sets = []) {
  if (sets.some(isStairsSet)) return true
  if (sets.some(s => ['speed', 'km', 'level', 'incline'].some(f => Number(s?.[f]) > 0))) return false
  return stairsFits(ex)
}

/**
 * What a new row takes over from the row or plan before it: the steps per minute, a pace you set.
 * The climb is what you did, read off the console at the end, so a new row starts without one.
 */
export const stairsFrom = s => (Number(s?.spm) > 0 ? { spm: Number(s.spm) } : {})

/** A stairs set's numbers, shown: ["75 steps/min", "62 floors"]. `unit` is the height's, 'ft' or 'm'. */
export function stairsParts(s, unit) {
  const out = []
  if (Number(s?.spm) > 0) out.push(t('{0} steps/min', fmtNum(Number(s.spm))))
  // Counted, so a language with more than two forms gets the right one (2 этажа, 5 этажей).
  if (Number(s?.floors) > 0) out.push(tn('{0} floor', '{0} floors', Number(s.floors)))
  if (Number(s?.steps) > 0) out.push(tn('{0} step', '{0} steps', Number(s.steps)))
  if (Number(s?.climbM) > 0) out.push(t('{0} climbed', `${fmtNum(toClimb(s.climbM, unit))} ${unit}`))
  return out
}

/** The heading of a climb column: "Floors", "Steps", "Climbed (ft)". */
export const climbHeading = (by, unit) => (by === 'steps' ? t('Steps') : by === 'height' ? t('Climbed ({0})', unit) : t('Floors'))
