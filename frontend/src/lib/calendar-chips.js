// The month calendar's names view (#1713): what each trained day did, at a glance, in place of a
// dot. One chip per workout, its name, tinted by its routine, so a month of back, legs and cardio
// reads as its colours. Two fit in a day; more say "+n". What a chip cannot hold (the volume, or
// the time for a cardio session) goes in the day's label and tooltip.
//
// Which view is this device's own (localStorage), like Plan's folders: a phone and a laptop may
// want different ones, and a dot calendar is still the default.
import { sessionVolume, workoutDuration, modeOf } from './history.ts'
import { fmtVol, fmtDur } from './format.ts'

export const CAL_CHIPS_MAX = 2
// The app's tints, in an order where neighbours differ; the accent is the routine-less session's.
export const CHIP_TINTS = ['var(--blue)', 'var(--orange)', 'var(--purple)', 'var(--teal)', 'var(--pink)', 'var(--indigo)', 'var(--yellow)', 'var(--mint)', 'var(--red)', 'var(--brown)']

/** A routine's tint: the same id is the same colour every month; a freestyle session the accent. */
export function chipTint(routineId) {
  if (routineId == null || routineId === '') return 'var(--acc)'
  let h = 0
  for (const c of String(routineId)) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return CHIP_TINTS[h % CHIP_TINTS.length]
}

const routineOf = w => [].concat(w?.routineIds ?? [])[0] ?? w?.routineId ?? null
// Cardio by its mode, or, for an imported entry with no target, by its sets: minutes and no reps.
const cardioSets = e => Array.isArray(e?.sets) && e.sets.length > 0 && e.sets.every(s => s && Number(s.min) > 0 && !(Number(s.r) > 0))
const cardioOnly = w => (w?.entries || []).length > 0 && w.entries.every(e => e && (modeOf({ ...(e.target || {}), id: e.id }) === 'cardio' || (!e.target && cardioSets(e))))

/**
 * A day's workouts as chips, in the order done: `{ chips, more, detail }`. `chips` holds at most
 * CAL_CHIPS_MAX `{ key, label, tint }`; `more` counts the rest; `detail` is each workout's name
 * with its volume, or its time when it was cardio only ("Legs · 4,200 kg, Run · 32 min").
 */
export function dayChips(workouts, S, tr = s => s) {
  const ws = [...(workouts || [])].filter(Boolean).sort((a, b) => (a.start || 0) - (b.start || 0))
  const named = ws.map((w, i) => ({ w, key: w.id ?? `${w.d}|${w.start}|${i}`, label: String(w.name || '').trim() || tr('Workout') }))
  const chips = named.slice(0, CAL_CHIPS_MAX).map(({ w, key, label }) => ({ key, label, tint: chipTint(routineOf(w)) }))
  const detail = named.map(({ w, label }) => label + ' · ' + (cardioOnly(w) ? fmtDur(workoutDuration(w)) : fmtVol(sessionVolume(w, S), S?.unit))).join(', ')
  return { chips, more: Math.max(0, named.length - CAL_CHIPS_MAX), detail }
}

const KEY = 'og_cal_style'
/** 'names' or 'dots' (the default), as this device left it. */
export function readCalStyle() {
  try { return localStorage.getItem(KEY) === 'names' ? 'names' : 'dots' } catch { return 'dots' }
}
export function writeCalStyle(v) {
  try { if (v === 'names') localStorage.setItem(KEY, 'names'); else localStorage.removeItem(KEY) } catch { /* private mode: dots next time */ }
}
