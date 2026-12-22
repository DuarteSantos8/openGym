// How a planned exercise is logged: its mode (reps, time, cardio, distance), the bodyweight and
// per-side flags on top of it, and the duration and distance formats its lines use.
import { fmtNum } from '../format.ts'
import { isCardio, isBodyweightEq } from '../exercises.ts'
import { hasCal } from '../cardio-kind.js'
import type { SetMode } from '../../types/model.ts'

/** What the mode helpers read off a plan, a target, a routine slot or a bare `{ id }`. */
export interface ModeCfg {
  id?: string | null
  mode?: unknown
  min?: unknown
  speed?: unknown
  bodyweight?: unknown
  side?: unknown
  [key: string]: unknown
}
type Cfg = ModeCfg | null | undefined

// How an exercise is logged (issue #16). This used to be derived from the body part alone,
// which meant a plank or a farmer's carry could only be timed by filing it under cardio.
// A routine entry can now say so explicitly:
//   reps   — weight × reps      sets look like { w, r }
//   time   — a work duration    sets look like { sec, w }   (w = 0 for bodyweight)
//   cardio — duration + speed   sets look like { min, speed }, or { cal } for an erg's monitor
// Older cardio configs have min/speed but no mode. Keep reading those as cardio even if the
// catalogue later corrects the exercise's body part (e.g. jumping jacks, issue #678).
export function modeOf(cfg: Cfg): SetMode {
  const m = cfg && cfg.mode
  if (m === 'reps' || m === 'time' || m === 'cardio' || m === 'distance') return m
  if (cfg?.min != null || cfg?.speed != null || hasCal(cfg)) return 'cardio'
  return isCardio(cfg && cfg.id) ? 'cardio' : 'reps'
}
export const isTimed = (cfg: Cfg): boolean => modeOf(cfg) === 'time'

// Two flags that ride on top of a mode rather than making new ones (issues #31/#32), because
// "bodyweight" and "per side" are true of a rep set and of a timed hold alike:
//   bodyweight — the exercise carries no load of its own, so `w` means *added* weight and is
//                asked for only once you say there is some. Seeded from the equipment field.
//                Spelled out rather than `bw`, which a workout already uses for the weigh-in
//                it was logged at — two different things one letter apart is a bug waiting.
//   side       — the exercise is unilateral. You still log what you did: 16, the total across
//                both sides. The split is derived for planning ("8 per side"), never entered
//                — a number that sometimes means one side and sometimes both is the thing
//                that made this ambiguous in the first place, and one rep count that always
//                means the same thing beats two that need a legend.
// Both are absent on every plan, workout and backup written before they existed, and absent
// reads as false, so nothing needs migrating.
export const isBw = (cfg: Cfg): boolean => (cfg && cfg.bodyweight != null ? !!cfg.bodyweight : isBodyweightEq(cfg && cfg.id))
export const isPerSide = (cfg: Cfg): boolean => !!(cfg && cfg.side)
// What one side did, for display only. Half of an odd total is shown as it falls (8.5) rather
// than rounded away: it means the sides were not even, which is worth seeing.
export const sideReps = (reps: number | null | undefined): number => (reps || 0) / 2
// Unilateral work moves in pairs, so its rep target steps by two — 16, 18, 20 — and a total
// that stayed odd would put a rep on one side and not the other.
export const repStep = (cfg: Cfg): number => (isPerSide(cfg) ? 2 : 1)
// How many planned sets a count of logged work rows stands for: the inverse of buildSets, which
// lays a per-side timed hold out as one left and one right row per set. Without it a copy of
// such a session (Repeat today, Save as routine) read 2 sets as 4 and buildSets doubled them
// again. A pair with only one side logged still counts as its set.
export const setsFromRows = (cfg: Cfg, rows: unknown): number => {
  const n = Math.max(0, Number(rows) || 0)
  return modeOf(cfg) === 'time' && isPerSide(cfg) ? Math.ceil(n / 2) : n
}

// mm:ss for a work duration — seconds alone read badly past a minute ("90 s" vs "1:30").
/** Metres on screen: "40 m", "1.2 km" from a kilometre on. */
export function fmtMetres(m: unknown): string {
  const v = Math.max(0, Number(m) || 0)
  return v >= 1000 ? `${fmtNum(Math.round(v / 10) / 100)} km` : `${fmtNum(Math.round(v))} m`
}

export function fmtSec(sec: unknown): string {
  const n = Math.max(0, Math.round(Number(sec) || 0))
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0')
}
