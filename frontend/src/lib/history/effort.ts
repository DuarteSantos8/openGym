// The effort scales a set can be rated on (RIR, RPE), which one a profile logs, and the stepper
// that walks them.
import { isOn } from '../modules.js'
import { fmtNum } from '../format.ts'
import type { SetRow, State } from '../../types/model.ts'

/** One effort scale: the set field it is stored in, its column heading and the stepper's range. */
export interface EffortScale { f: 'rir' | 'rpe'; hd: string; step: number; min: number; max: number }

// How hard a set felt, if the profile logs it at all. Two scales for the same thing, kept in
// their own fields: RIR counts the reps still in the tank, RPE reads the same effort off a
// 10-point scale from the top (RPE 8 ≈ RIR 2). A set logged on one scale is never silently
// rewritten as the other — switching the setting changes what new sets ask for, nothing else.
// `min`..`max` is the range the stepper walks. RIR bottoms out at 0 (a set taken to failure);
// RPE bottoms out at 6, since the scale is only meaningful for working sets and anything
// lighter is a warm-up nobody rates.
export const EFFORT: { rir: EffortScale; rpe: EffortScale } & Partial<Record<string, EffortScale>> = {
  rir: { f: 'rir', hd: 'RIR', step: 0.5, min: 0, max: 10 },
  rpe: { f: 'rpe', hd: 'RPE', step: 0.5, min: 6, max: 10 }
}
// One tap of an effort stepper. Empty is not 0 — an unlogged effort must not become "went to
// failure" from one stray tap — so − on an empty cell leaves it empty, and + starts at the
// bottom of the scale and walks up from there in even steps. Stepping back off the bottom
// clears the cell again, so a mistap is undoable. null means "nothing logged"; the caller
// stores that by dropping the key rather than writing a null.
export function stepEffort(kind: string, cur: number | null | undefined, dir: number): number | null {
  const e = EFFORT[kind]
  if (!e) return cur ?? null
  if (cur == null) return dir < 0 ? null : e.min
  const n = Math.round((cur + dir * e.step) * 100) / 100
  if (dir < 0 && n < e.min) return null
  // only the ceiling is enforced on the way up: a value typed below the floor (nothing stops
  // someone entering RPE 3) still steps in even increments instead of snapping to the floor.
  return dir > 0 ? Math.min(e.max, n) : Math.max(e.min, n)
}
// A typed effort is capped but not floored — clamping up while someone types "10" would turn
// the first keystroke into the floor and fight the input.
export const capEffort = <V extends number | null | undefined>(kind: string, v: V): V | number =>
  (v == null || !EFFORT[kind] ? v : Math.min(EFFORT[kind].max, v))
// Which scale a profile logs. `showRir` is the boolean this replaced and is only consulted
// when the profile has no answer of its own — an explicit 'none' has to win over it, or a
// backup or another device that still carries the old flag would switch the column back on.
// Settings → Modules: with Effort off there is no column to rate in; the ratings already logged stay.
export const effortOf = (S: Partial<State> | null | undefined): string => {
  if (S && !isOn(S, 'effort')) return 'none'
  const e = S && S.effort
  return e === 'none' || EFFORT[e!] ? e! : (S && S.showRir ? 'rir' : 'none')
}
// Settings → Workout → Rate warm-ups too (#1374). On unless switched off: off leaves warm-up rows
// without an effort cell, so the column asks only about the sets that count.
export const warmupEffortOn = (S: Partial<State> | null | undefined): boolean => S?.warmupEffort !== false
// The "(RIR 2)" / "(RPE 8)" tail on a set summary, empty when nothing was logged.
export const effortTail = (s: SetRow): string => {
  const k = s.rir != null ? 'rir' : s.rpe != null ? 'rpe' : null
  return k ? ` (${EFFORT[k].hd} ${fmtNum(s[k]!)})` : ''
}
