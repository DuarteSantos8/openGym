// Rules that run on a training max (TM): 5/3/1 and accumulation / intensification.
//
// Like every rule in progression.ts nothing here is stored as a counter. Each session these rules
// build stamps what it was on its own target (`tm`, `tmU`, and `wk` for the 5/3/1 week or `ph` for
// the phase, see session-start.js), and the next session is read off the last stamped one. An
// older app does not know these rules: it runs the exercise at its plan numbers (policyFor gives
// 'off') and stamps nothing, so its sessions are simply skipped when the next stamp is looked for.
//
// Pure functions of the sessions handed in. The numbers come from giulioleuci's engine v2
// (#823 to #825): the 5/3/1 cycle, a TM of 90 % of the best estimated 1RM, accumulation at 65 %,
// intensification 3 × 4 at 80 % for 4 good sessions.
import { convertWeight, convertStep } from './units.js'
import { ownedAround } from './dumbbells.ts'
import type { ExerciseCfg, Planned, SessionRead, Why } from '../types/training.ts'

export const TM_POLICIES = ['wendler', 'accumulation']
export const isTmPolicy = (p: unknown): boolean => TM_POLICIES.includes(p as string)

export interface CycleSet { pct: number; reps: number; amrap?: boolean }
// Standard 5/3/1: one list per week of the cycle; the last set of weeks 1 to 3 is as many reps as
// you can (AMRAP), the fourth week is the deload.
export const WENDLER_CYCLE: CycleSet[][] = [
  [[65, 5], [75, 5], [85, 5, true]],
  [[70, 3], [80, 3], [90, 3, true]],
  [[75, 5], [85, 3], [95, 1, true]],
  [[40, 5], [50, 5], [60, 5]],
].map(week => week.map(([pct, reps, amrap]) => ({ pct: pct as number, reps: reps as number, ...(amrap ? { amrap: true } : {}) })))

/** A training max from the best estimated 1RM, when the plan names none. */
export const TM_FACTOR = 0.9
export const TM_DEFAULTS = { accPct: 65, intSets: 3, intReps: 4, intPct: 80, intWins: 4 }

const inRange = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = Number(v)
  return Number.isFinite(n) && n >= lo && n <= hi ? n : fallback
}
const whole = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = Number(v)
  return Number.isInteger(n) && n >= lo && n <= hi ? n : fallback
}
/** The accumulation / intensification numbers of a slot, each one its default when missing or out of range. */
export function tmParams(cfg: ExerciseCfg | null | undefined): typeof TM_DEFAULTS {
  return {
    accPct: inRange(cfg?.accPct, 30, 100, TM_DEFAULTS.accPct),
    intSets: whole(cfg?.intSets, 1, 10, TM_DEFAULTS.intSets),
    intReps: whole(cfg?.intReps, 1, 30, TM_DEFAULTS.intReps),
    intPct: inRange(cfg?.intPct, 30, 100, TM_DEFAULTS.intPct),
    intWins: whole(cfg?.intWins, 1, 20, TM_DEFAULTS.intWins),
  }
}

/**
 * A stored training max in `unit`. `tmU` is the unit it was stored in: an older app's kg/lb switch
 * converts every weight it knows and leaves the TM as it was, and this puts it right.
 */
export function tmIn(tm: unknown, tmU: unknown, unit: string): number | null {
  const v = Number(tm)
  if (!(v > 0) || !Number.isFinite(v)) return null
  return (tmU === 'kg' || tmU === 'lb') && tmU !== unit ? Number(convertWeight(v, tmU, unit)) : v
}
/** The step a TM grows by each cycle: the slot's own, else the exercise's weight step. */
export function tmIncOf(cfg: ExerciseCfg | null | undefined, step: number, unit: string): number {
  const own = Number(cfg?.tmInc)
  if (!(own > 0) || !Number.isFinite(own)) return step
  const u = cfg?.tmU
  return (u === 'kg' || u === 'lb') && u !== unit ? Number(convertStep(own, u, unit)) || step : own
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000
const snap = (v: number, step: number): number => (step > 0 ? round3(Math.round(v / step) * step) : Math.round(v * 10) / 10)

/** `pct` % of a TM on what can be loaded: the step's grid, or the owned bell or stack plate nearest it. */
export function loadAt(tm: number, pct: number, step: number, owned: number[] | null = null): number {
  const ideal = (tm * pct) / 100
  if (Array.isArray(owned) && owned.length) {
    const near = ownedAround(ideal, owned, Math.max(...owned))
    return near.length ? near.reduce((a, b) => (Math.abs(b - ideal) < Math.abs(a - ideal) ? b : a)) : owned[0]!
  }
  return Math.max(step > 0 ? step : 0, snap(ideal, step))
}

type Read = Pick<SessionRead, 'target' | 'ok'> & { low?: number; planned?: Planned }

const PHASES = ['acc', 'int']
/** Whether a session was built and stamped under `prog`. A session an older app built carries no week or phase. */
export function isStamped(s: Read | null | undefined, prog: string): boolean {
  const t = s?.target
  if (!t || t.prog !== prog || !(Number(t.tm) > 0)) return false
  if (prog === 'wendler') return Number.isInteger(t.wk) && (t.wk as number) >= 0 && (t.wk as number) < WENDLER_CYCLE.length
  return PHASES.includes(t.ph as string)
}
/** The index of the last session stamped under `prog`, or -1: across the exercise's whole history, the way the undulating day is found. */
export function lastStamped(sessions: Read[], prog: string): number {
  for (let i = sessions.length - 1; i >= 0; i--) if (isStamped(sessions[i], prog)) return i
  return -1
}

export interface TmStart { tm: number; from: 'plan' | 'last' | '1rm' }
/**
 * Where the TM stands: the plan's own when it was edited since the last stamped session (or there
 * is none), else the last stamped TM (a slot an older app saved without its `tm` falls back here),
 * else 90 % of the best estimated 1RM on the step. Null when there is nothing to start from.
 */
export function startTm({ cfg, last, best1RM, step, unit }: { cfg: ExerciseCfg; last: Read | null; best1RM: number | null | undefined; step: number; unit: string }): TmStart | null {
  const own = tmIn(cfg.tm, cfg.tmU, unit)
  const edited = own != null && (!last || (last.planned?.tm ?? null) !== cfg.tm)
  if (edited) return { tm: own, from: 'plan' }
  const was = last ? tmIn(last.target.tm, last.target.tmU, unit) : null
  if (was != null) return { tm: was, from: 'last' }
  if (own != null) return { tm: own, from: 'plan' }
  if (Number(best1RM) > 0) return { tm: Math.max(step, snap(Number(best1RM) * TM_FACTOR, step)), from: '1rm' }
  return null
}

export interface TmPlan {
  kind: 'up' | 'hold'
  tm: number
  wk?: number
  ph?: 'acc' | 'int'
  sets: number
  reps: number
  weight: number
  rowReps: number[]
  rowWeights: number[]
  rowAmrap?: boolean[]
  why: Why
}
interface TmInput { cfg: ExerciseCfg; sessions: Read[]; best1RM?: number | null; step: number; unit: string; owned?: number[] | null; stride?: number }


/**
 * The 5/3/1 week (0 to 3) the next session opens at, the way wendlerPrescription picks it: the
 * first week with no stamped session or a TM edited since, else the week after the last one.
 * Needs no TM or step, so a routine row can say "3 × 3+" in week 2 without building a session.
 */
export function wendlerWeekNext(cfg: ExerciseCfg, sessions: Read[]): number {
  const i = lastStamped(sessions, 'wendler')
  if (i < 0) return 0
  const last = sessions[i]!
  if (Number(cfg.tm) > 0 && (last.planned?.tm ?? null) !== cfg.tm) return 0
  return ((last.target.wk as number) + 1) % WENDLER_CYCLE.length
}

/** The next 5/3/1 session: the week after the last stamped one, the TM up a step when the cycle starts again. */
export function wendlerPrescription({ cfg, sessions, best1RM, step, unit, owned = null, stride = 1 }: TmInput): TmPlan | null {
  const i = lastStamped(sessions, 'wendler')
  const last = i >= 0 ? sessions[i]! : null
  const start = startTm({ cfg, last, best1RM, step, unit })
  if (!start) return null
  let tm = start.tm
  let wk = 0
  let kind: TmPlan['kind'] = 'hold'
  let why: Why
  if (start.from === 'last') {
    wk = ((last!.target.wk as number) + 1) % WENDLER_CYCLE.length
    if (wk === 0) {
      const by = tmIncOf(cfg, step, unit)
      tm = round3(tm + by)
      kind = 'up'
      why = ['New 5/3/1 cycle: training max up {0} {1} to {2} {1}.', by, unit, tm]
    } else why = wk === 3 ? ['5/3/1 deload week. Training max {0} {1}.', tm, unit] : ['5/3/1 week {0}: the last set is as many reps as you can. Training max {1} {2}.', wk + 1, tm, unit]
  } else {
    why = start.from === '1rm'
      ? ['5/3/1 starts at week 1 on a training max of {0} {1}, 90 % of your best estimated 1RM.', tm, unit]
      : ['5/3/1 starts at week 1 on a training max of {0} {1}, from your plan.', tm, unit]
  }
  const week = WENDLER_CYCLE[wk]!
  const rowWeights = week.map(s => loadAt(tm, s.pct, step, owned))
  const rowReps = week.map(s => s.reps * stride)
  return { kind, tm, wk, sets: week.length, reps: rowReps[0]!, weight: rowWeights[0]!, rowReps, rowWeights, rowAmrap: week.map(s => !!s.amrap), why }
}

/**
 * The next accumulation / intensification session. Accumulation: the plan's sets from the bottom
 * of its rep range at `accPct` of the TM, a rep more after every clean session; clean at the top of
 * the range moves to intensification: `intSets` × `intReps` at `intPct`. After `intWins` good
 * sessions there (in total, not in a row) it is back to accumulation with the TM a step higher.
 */
export function accumulationPrescription({ cfg, sessions, best1RM, step, unit, owned = null, stride = 1, range }: TmInput & { range: { reps: number; repsMin: number } }): TmPlan | null {
  const i = lastStamped(sessions, 'accumulation')
  const last = i >= 0 ? sessions[i]! : null
  const start = startTm({ cfg, last, best1RM, step, unit })
  if (!start) return null
  const p = tmParams(cfg)
  const sets = Math.max(1, Math.round(Number(cfg.sets)) || 1)
  const top = range.reps
  const bottom = range.repsMin
  const acc = (tm: number, aim: number, kind: TmPlan['kind'], why: Why): TmPlan => {
    const w = loadAt(tm, p.accPct, step, owned)
    return { kind, tm, ph: 'acc', sets, reps: aim, weight: w, rowReps: Array(sets).fill(aim), rowWeights: Array(sets).fill(w), why }
  }
  const int = (tm: number, kind: TmPlan['kind'], why: (w: number, reps: number) => Why): TmPlan => {
    const w = loadAt(tm, p.intPct, step, owned)
    const reps = p.intReps * stride
    return { kind, tm, ph: 'int', sets: p.intSets, reps, weight: w, rowReps: Array(p.intSets).fill(reps), rowWeights: Array(p.intSets).fill(w), why: why(w, reps) }
  }
  if (start.from !== 'last') {
    return acc(start.tm, bottom, 'hold', start.from === '1rm'
      ? ['Accumulation starts at {0} reps on a training max of {1} {2}, 90 % of your best estimated 1RM.', bottom, start.tm, unit]
      : ['Accumulation starts at {0} reps on a training max of {1} {2}, from your plan.', bottom, start.tm, unit])
  }
  const tm = start.tm
  const t = last!.target
  if (t.ph === 'int') {
    // The good sessions of this intensification run: the stamped sessions back to the last
    // accumulation one. Sessions of another rule in between are not part of it.
    let wins = 0
    for (let j = i; j >= 0; j--) {
      const s = sessions[j]
      if (!isStamped(s, 'accumulation')) continue
      if (s!.target.ph !== 'int') break
      if (s!.ok) wins++
    }
    if (wins >= p.intWins) {
      const by = tmIncOf(cfg, step, unit)
      const next = round3(tm + by)
      return acc(next, bottom, 'up', ['Intensification done. Training max up {0} {1}, back to {2} reps.', by, unit, bottom])
    }
    return int(tm, 'hold', (w, reps) => ['Intensification: {0} reps at {1} {2} ({3} of {4} good sessions).', reps, w, unit, wins, p.intWins])
  }
  const aim = Math.min(top, Math.max(bottom, Number(t.reps) || bottom))
  if (last!.ok && (last!.low ?? 0) >= top) return int(tm, 'up', (w, reps) => ['Top of the range in every set. Intensification: {0} reps at {1} {2}.', reps, w, unit])
  if (last!.ok) {
    const next = Math.min(top, aim + stride)
    const w = loadAt(tm, p.accPct, step, owned)
    return acc(tm, next, 'up', ['Every set clean. Accumulation goes to {0} reps at {1} {2}.', next, w, unit])
  }
  const w = loadAt(tm, p.accPct, step, owned)
  return acc(tm, aim, 'hold', ['Not every set made it. Same {0} reps at {1} {2} again.', aim, w, unit])
}
