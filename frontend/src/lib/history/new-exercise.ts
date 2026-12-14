// What a newly added exercise starts with: its default plan, the shape it was logged in last
// time (timed, per side), and the profile's own pick of sets, reps and seconds.
import { speedUnitOf } from '../speed.js'
import { cardioStartSpeed } from '../cardio-kind.js'
import { stairsFits } from '../stairs.ts'
import { isCardio, isHold, isDistanceEx, isOneLimb, isBodyweightEq, exerciseOf } from '../exercises.ts'
import { isSideSet } from '../workout-model.ts'
import { modeOf } from './modes.ts'
import { lastEntryFor } from './lookups.ts'
import type { StartConfig, StartState } from '../../types/history.ts'

type NewExKey = 'sets' | 'reps' | 'sec'

// Default config for a freshly added exercise. A catalogue hold starts timed; `modeOf` itself is
// left alone, so an entry saved without a mode (a plank logged as reps) still reads as it did.
// Cardio starts at a pace that fits what it is (lib/cardio-kind.js): a walk at 5 km/h, a run at 8.
// With the profile's state `S` it is a round number in the unit that profile reads (3 mph).
export function defaultConfig(id: string | undefined, mode?: string | null, S?: StartState | null): StartConfig {
  const m = mode || (isHold(id) ? 'time' : isDistanceEx(id) ? 'distance' : modeOf({ id }))
  if (m === 'cardio') {
    const ex = exerciseOf(id)
    // A stair climber has no speed: its rows ask for steps per minute and the climb (lib/stairs.ts).
    if (stairsFits(ex)) return { sets: 1, min: 20 }
    return { sets: 1, min: 20, speed: cardioStartSpeed(ex?.n, ex?.eq, speedUnitOf(S)) }
  }
  // Written only when it is true, so a barbell config is byte-for-byte what it was before
  // the flag existed and a plan file gains nothing it does not need.
  const bw = isBodyweightEq(id) ? { bodyweight: true } : {}
  if (m === 'time') return { sets: 3, sec: 45, weight: 0, mode: 'time', ...bw }
  if (m === 'distance') return { sets: 3, m: 20, weight: 0, mode: 'distance', ...bw }
  return { sets: 3, reps: 10, weight: 0, mode: 'reps', ...bw }
}
// How `id` was logged last time, for the next time it is picked: `time` when its work sets were
// all timed holds (no reps, a time), `side` when they were all per side. Read from the sets, not
// the settings, so an imported history counts too. Both false with no history, or for cardio.
export function lastLoggedShape(S: StartState | null | undefined, id: string | null | undefined): { time: boolean; side: boolean } {
  // lastEntryFor keeps the done work sets only.
  const work = (S && id && !isCardio(id) ? lastEntryFor(S, id)?.sets : null) || []
  if (!work.length) return { time: false, side: false }
  return {
    time: work.every(s => !(s.r! > 0)) && work.some(s => s.sec! > 0),
    side: work.every(isSideSet),
  }
}
// What an exercise picked from the library starts with: `defaultConfig`, and per side for a
// one-arm or one-leg exercise, at ten reps a side (per-side reps are both sides' total). Kept out
// of `defaultConfig` itself, which is also spread under saved targets: a lift switched off per
// side is stored without the flag, and must not get it back. With the profile's state `S`, an
// exercise also starts the way it was logged last time (`lastLoggedShape`): a timed hold, per
// side, or both, unless `mode` names the mode.
export function pickedExerciseConfig(id: string | undefined, mode?: string | null, S?: StartState | null): StartConfig {
  const last = lastLoggedShape(S, id)
  const cfg = ownStart(defaultConfig(id, mode || (last.time ? 'time' : undefined), S), S)
  if (!(isOneLimb(id) || last.side) || !('mode' in cfg)) return cfg
  return { ...cfg, side: true, ...(cfg.mode === 'reps' ? { reps: cfg.reps! * 2 } : {}) }
}

// What a newly added exercise starts with, the profile's own pick (Settings → Workout → New
// exercises start with, QOL Q10): S.newExDefaults = { sets, reps, sec }, each optional, clamped.
// Not cardio, which starts as one block of time. Without a pick it is 3 × 10 and 3 × 0:45.
export const NEW_EX_DEFAULTS: Record<NewExKey, number> = { sets: 3, reps: 10, sec: 45 }
const NEW_EX_LIMITS: Record<NewExKey, [number, number]> = { sets: [1, 10], reps: [1, 50], sec: [5, 600] }
export function newExDefaultsOf(S: StartState | null | undefined): Record<NewExKey, number> {
  const own: { [key: string]: unknown } = S?.newExDefaults && typeof S.newExDefaults === 'object' ? S.newExDefaults : {}
  const out = {} as Record<NewExKey, number>
  for (const [k, [lo, hi]] of Object.entries(NEW_EX_LIMITS) as [NewExKey, [number, number]][]) {
    const v = Math.round(Number(own[k]))
    out[k] = Number.isFinite(v) && v >= lo ? Math.min(hi, v) : NEW_EX_DEFAULTS[k]
  }
  return out
}
function ownStart(cfg: StartConfig, S: StartState | null | undefined): StartConfig {
  if (!S?.newExDefaults || !('mode' in cfg) || cfg.mode === 'distance') return cfg
  const d = newExDefaultsOf(S)
  return cfg.mode === 'time' ? { ...cfg, sets: d.sets, sec: d.sec } : { ...cfg, sets: d.sets, reps: d.reps }
}
