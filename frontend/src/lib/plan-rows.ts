// What a slot plans, set by set, for the picture over its numbers (lib/set-chart.ts). The weights
// come from the functions the workout itself is built with (backoff.js, pyramid.js, the training
// max rules, warmup-ramp.js), so the picture cannot promise a set the workout does not open with.
import type { State } from '../types/model.ts'
import type { ExerciseCfg } from '../types/training.ts'
import type { ChartRow, Technique } from './set-chart.ts'
import { backoffAt, backoffPctAt } from './backoff.js'
import { PYRAMID_MAX, isPyramid, pyramidTargetAt, pyramidWeightAt } from './pyramid.js'
import { failureSetsOf } from './failure-selection.ts'
import { nextPrescription, secRange } from './progression.ts'
import { warmupBlock, warmupSource } from './warmup-ramp.js'
import { buildSets, restPauseOnLast, restPauseWhole } from './history/build-sets.ts'
import { isWarmupRow, splitBurstReps } from './workout-model.ts'
import { t } from './i18n-core.ts'

type Grid = number[] | ((w: number) => number) | null
type WarmRow = { w?: number; r?: number; sec?: number; m?: number; sides?: { L: { r: number } } }
// Both are JavaScript, where a default of null or {} is all the types say about them.
const pctAt = backoffPctAt as unknown as (top: number, pct: number, step: number, grid: Grid) => number
const ramp = warmupBlock as unknown as (S: State, cfg: unknown, rows: unknown[], opts: { grid: Grid; floor: number; unit: string }) => WarmRow[] | null

export interface PlanContext {
  S: State
  mode: string
  /** The rule in force ("linear", "double", "wendler"...). */
  policy: string
  /** The slot has a rep range: its rule climbs one, or it is simply what to aim for. */
  ranged: boolean
  /** No weight is asked for on this slot. */
  bodyweight: boolean
  backoff: boolean
  /** The weight step, in the unit shown. */
  step: number
  /** What a counted warm-up is rounded to, as the session does it: the weights owned, or a step. */
  load?: number | number[]
  unit: string
  grid?: Grid
  floor?: number
  /** The default rest, for a slot without its own. */
  rest: number
  warmupRest?: number | null
}

const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0 }
// "2×10": ten on each side. A per-side set of reps is stored as the total of both.
const sided = (text: string, side: boolean): string => side ? '2×' + text : text

/** How many reps of one side a stored total is. */
export const perSideReps = (reps: number, side: boolean): number => side ? reps / 2 : reps

/** The reps after the first stop, of one side: the plan keeps the total of both (build-sets.ts). */
const burstReps = (total: unknown, side: boolean): number => Math.ceil(perSideReps(Math.round(num(total)), side))

export function techniqueOf(cfg: ExerciseCfg): Technique | null {
  const x = (cfg as { intensifier?: Record<string, unknown> }).intensifier
  if (!x || isPyramid(cfg)) return null
  if (x.type === 'dropset') return { type: 'dropset', count: num(x.count) || 1, pct: num(x.pct) || 20, last: x.on === 'last' }
  if (x.type === 'restpause') {
    const total = burstReps(x.totalReps, cfg.side === true)
    return { type: 'restpause', total, pause: num(x.restSec) || 15, pauses: splitBurstReps(total).length, last: x.on === 'last' }
  }
  if (x.type === 'cluster') return { type: 'cluster', size: num(x.size) || 1, pause: num(x.restSec) || 20 }
  return null
}

/** As many sets as Save keeps (sheets.jsx PLAN_MAX_SETS). */
const ROWS_MAX = 50

export function planRows(cfg: ExerciseCfg, ctx: PlanContext): ChartRow[] {
  // A count is capped here and not only on Save: the chart follows every keystroke, and "99999"
  // on the way to another number would draw as many bars.
  const count = Math.min(ROWS_MAX, Math.max(1, Math.round(num(cfg.sets)) || 1))
  const c = { ...cfg, sets: count } as ExerciseCfg & Record<string, unknown>
  const { mode, policy, ranged, bodyweight, step, unit, grid = null } = ctx
  const side = c.side === true && (mode === 'reps' || mode === 'time')
  const rest = c.restOff === true ? 0 : num(c.restSec) || ctx.rest
  const weight = num(c.weight)
  const warmUps = (w: number): ChartRow[] => warmupRows(c, ctx, w, rest, side)
  if (mode === 'cardio') return Array.from({ length: count }, () => ({ w: 0, n: num(c.min) || 20, label: String(num(c.min) || 20), rest }))
  if (mode !== 'reps') {
    // "Add time, then weight" climbs a range of seconds, as a rep range is climbed (#1621).
    const span = mode === 'time' && ranged ? secRange(cfg) : null
    const n = span ? span.secMin : mode === 'time' ? num(c.sec) || 45 : num(c.m) || 20
    const words = span ? `${n}–${span.sec}` : String(n)
    return [...warmUps(weight), ...Array.from({ length: count }, (_, i) => ({ w: weight, n, ...(span ? { to: span.sec } : {}), label: sided(words, side), rest, fail: isFail(c, i, count) }))]
  }

  const work: ChartRow[] = []
  const plan = policy === 'wendler' || policy === 'accumulation' ? tmPlan(ctx.S, cfg) : null
  if (isPyramid(c)) {
    const list = c.pyramid as unknown[]
    const real = list.filter(v => typeof v === 'number').map(v => perSideReps(v as number, side))
    const least = real.length ? Math.min(...real) : 8
    list.forEach((_, i) => {
      const target = pyramidTargetAt(list, i) as unknown
      const own = num((c.pyramidRest as unknown[] | undefined)?.[i])
      const w = bodyweight ? weight : pyramidWeightAt(c, i)
      if (target === PYRAMID_MAX) work.push({ w, n: least * .75, to: least * 1.35, open: true, label: t('Max'), rest: own || rest })
      else { const n = perSideReps(num(target), side); work.push({ w, n, label: sided(String(n), side), rest: own || rest }) }
    })
  } else if (plan) {
    plan.forEach((s, i) => {
      const n = perSideReps(s.reps, side)
      work.push({ w: s.weight, n, ...(s.amrap ? { to: n * 1.45, open: true } : {}), label: sided(String(n), side) + (s.amrap ? '+' : ''), rest, fail: !!s.amrap || isFail(c, i, plan.length) })
    })
  } else {
    const oneSet = restPauseWhole(c.intensifier), lastOnly = restPauseOnLast(c.intensifier)
    const total = oneSet ? 1 : count
    const hi = perSideReps(num(c.reps) || 10, side)
    const lo = ranged ? Math.min(hi, perSideReps(num(c.repsMin) || num(c.reps) || 10, side)) : hi
    const pct = ctx.backoff ? num(c.backoffPct) : 0
    const back = perSideReps(num(c.backoffReps) || num(c.reps) || 10, side)
    for (let i = 0; i < total; i++) {
      const lighter = ctx.backoff && i > 0
      const w = !lighter ? weight : pct ? pctAt(weight, pct, step, grid) : backoffAt(weight, i, step)
      const own = lighter && pct ? { n: back } : { n: lo, ...(hi > lo ? { to: hi } : {}) }
      const more = oneSet || (lastOnly && i === total - 1) ? burstReps((c.intensifier as { totalReps?: unknown }).totalReps, side) : 0, extra = more ? '+' + more : ''
      work.push({ w, ...own, label: sided('to' in own ? `${lo}–${hi}` : String(own.n), side) + extra, rest, fail: isFail(c, i, total) })
    }
  }

  return [...warmUps(work[0]!.w), ...work]
}

/** The warm-ups in front of a first set of `w`, as the session builds them (session-start.js). */
function warmupRows(c: ExerciseCfg & Record<string, unknown>, ctx: PlanContext, w: number, rest: number, side: boolean): ChartRow[] {
  const { S, mode, step, unit, grid = null } = ctx
  // The older "number of ramp sets" is built by the workout's own set builder, on any kind of set and
  // without a weight too; the rest by the ramp, which needs one. No log: the plan's weight counts.
  const counted = (warmupSource(S, c) as { kind?: string } | null)?.kind === 'count'
  const rows: WarmRow[] = counted
    ? buildSets({ ...S, workouts: [] }, { ...c, weight: w } as Parameters<typeof buildSets>[1], { useTarget: true, step: ctx.load ?? step } as Parameters<typeof buildSets>[2]) as WarmRow[]
    : mode === 'reps' && w > 0 ? ramp(S, c, [{ w, r: num(c.reps) || 5 }], { grid, floor: ctx.floor ?? 0, unit }) ?? [] : []
  const between = c.warmupRestOff === true ? 0 : num(c.warmupRestSec) || (ctx.warmupRest ?? rest)
  const warm = rows.filter(r => isWarmupRow(r as Parameters<typeof isWarmupRow>[0]))
  return warm.map((r, i) => {
    // The one before the first work set gets that set's full rest (supersetFlow.js warmupRestSecFor).
    const after = i < warm.length - 1 ? between : rest
    // A warm-up hold is held once, not once a side: half of what a side counts for, twice.
    if (mode === 'time') return { w: num(r.w), n: side ? num(r.sec) / 2 : num(r.sec), label: String(num(r.sec)), warm: true, rest: after }
    const n = mode === 'distance' ? num(r.m) : r.sides ? r.sides.L.r : num(r.r)
    return { w: num(r.w), n, label: sided(String(n), side), warm: true, rest: after }
  })
}

const isFail = (c: Record<string, unknown>, i: number, n: number): boolean => {
  const f = failureSetsOf(c)
  return f === 'all' || (f === 'last' ? i === n - 1 : f.includes(i + 1))
}

function tmPlan(S: State, cfg: ExerciseCfg): { weight: number; reps: number; amrap: boolean }[] | null {
  let p: { rowWeights?: number[]; rowReps?: number[]; rowAmrap?: boolean[] } | null
  // The rule reads the log, and a log can hold anything an old import left in it.
  try { p = nextPrescription(S, cfg) as unknown as typeof p } catch { return null }
  if (!p?.rowWeights?.length) return null
  return p.rowWeights.map((weight, i) => ({ weight, reps: p.rowReps?.[i] ?? 0, amrap: !!p.rowAmrap?.[i] }))
}
