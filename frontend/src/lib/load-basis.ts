// Loads given as a percentage (#2303): a slot's target load, the load it opens at and the step it
// goes up by as a share of a rep max, beside the kg/lb the app always took.
//
// The share is of a reference: a set that says how strong the lifter is, `{ w, reps, u, d }` (100 kg
// × 5, in `u`, logged on `d`). It is the slot's own (`loadRef`), else the one the exercise's last
// session ran on (stamped on its target, session-start.js, the way a training max is), else the
// best estimated 1RM in the log. So a reference stays put until it is updated, and the weights do
// not move under a plan because of one good day. The log answers by itself; only where it has no
// set to work a 1RM out from does the exercise sheet ask for one, kept without a day (`d: ''`).
//
// All of it is optional: a slot without these fields never gets here. An older app does not know
// them and trains the slot at its `weight` and `inc`. Pyramids, holds, carries, cardio and the
// training-max rules plan their weights their own way, and do not read them.
import { best1RM, formulaOf, weightedEstimate, FORMULAS, REP_CAP } from './onerm.ts'
import { isTmPolicy, loadAt, tmIn } from './training-max.ts'
import { dbLoadFor, historyAs, ownedFloor } from './dumbbells.ts'
import { gymSplitView } from './gym-split.js'
import { isPyramid } from './pyramid.js'
import { isBw, modeOf } from './history/modes.ts'
import { isAssisted } from './exercises.ts'
import type { State, Workout } from '../types/model.ts'
import type { ExerciseCfg, LoadRef, Loads, LoadShare, Why } from '../types/training.ts'

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v as Record<string, unknown> : {})
const positive = (v: unknown): number | null => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null)
/** The reps of a rep max: whole, 1 to 12 (past that no formula is worth reading), else null. */
const repsOf = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= REP_CAP ? v as number : null)

/** The 1RM one kilo lifted for `reps` stands for. Every formula is linear in the weight, so it works both ways. */
function perKilo(S: State, reps: number): number {
  if (reps === 1) return 1
  const f = formulaOf(S)
  return f === 'weighted' ? weightedEstimate(1, reps) : FORMULAS[f](1, reps)
}

export interface LoadBasis { oneRm: number; ref: LoadRef; from: 'typed' | 'last' | 'best' }

function readRef(S: State, value: unknown, from: LoadBasis['from']): LoadBasis | null {
  const ref = obj(value)
  const reps = repsOf(ref.reps)
  const w = tmIn(ref.w, ref.u, S.unit || 'kg')
  return w != null && reps ? { oneRm: w * perKilo(S, reps), ref: value as LoadRef, from } : null
}

/** The reference a slot's percentages are taken of, or null when there is nothing to take them of yet. */
export function loadBasis(S: State, cfg: ExerciseCfg): LoadBasis | null {
  // The weight on an assistance machine is the help, which has no max.
  if (!cfg.id || isAssisted(cfg)) return null
  const typed = readRef(S, cfg.loadRef, 'typed')
  if (typed) return typed
  const workouts = logOf(S, cfg).workouts
  for (let i = workouts.length - 1; i >= 0; i--) {
    for (const e of workouts[i]!.entries || []) {
      // One a routine typed or took ("Update to") is that routine's own: its slot has it already.
      const last = e?.id === cfg.id && !obj(e.planned).loadRef ? readRef(S, obj(e.target).loadRef, 'last') : null
      if (last) return last
    }
  }
  return bestOf(S, cfg)
}

/** The best set after the day `since`, in the slot's dumbbell meaning (best1RM alone takes the profile's). */
const bestOf = (S: State, cfg: ExerciseCfg, since = ''): LoadBasis | null => {
  const as = dbLoadFor(S, cfg)
  const best = best1RM(logOf(S, cfg, since), cfg.id!, undefined, as === 'as' ? undefined : as)
  return best ? { oneRm: best.est, ref: refOf(S, best), from: 'best' } : null
}
/** The log as the slot reads it, from after the day `since` on. */
const logOf = (S: State, cfg: ExerciseCfg, since = ''): State => {
  const V = historyAs(gymSplitView(S, cfg.id!), cfg.id!, dbLoadFor(S, cfg))
  return { ...V, workouts: (V.workouts || []).filter((w: Workout) => String(w.d) > since) }
}

/** The best set in the log as a reference, or null when it has none a 1RM can be worked out from. */
export const logRef = (S: State, cfg: ExerciseCfg): LoadRef | null =>
  (cfg.id && !isAssisted(cfg) ? bestOf(S, cfg)?.ref ?? null : null)

/** A logged best as a reference: the set itself, or the 1RM it showed when reps in reserve say more than the set. */
function refOf(S: State, best: { est: number; w: number; r: number; d: string }): LoadRef {
  const same = repsOf(best.r) && Math.abs(best.w * perKilo(S, best.r) - best.est) < 0.06
  return { w: same ? best.w : best.est, reps: same ? best.r : 1, u: S.unit || 'kg', d: best.d }
}

/**
 * The best set logged since the slot's reference that says more than it: what the workout offers to
 * update it to. Only sets of later days count, so a record from before it is never offered (#1630);
 * against a set that was typed in, which has no day, the whole log does.
 */
export function betterRef(S: State, cfg: ExerciseCfg): LoadRef | null {
  const basis = usesRm(cfg) ? loadBasis(S, cfg) : null
  const best = basis && bestOf(S, cfg, basis.ref.d || '')
  return best && best.oneRm > basis.oneRm + 0.05 ? best.ref : null
}

/** The slot's `rm`-rep max (1RM unless it says otherwise), or null without a reference. */
export function xrmOf(S: State, cfg: ExerciseCfg, rm: unknown): number | null {
  const basis = loadBasis(S, cfg)
  return basis ? basis.oneRm / perKilo(S, repsOf(rm) || 1) : null
}

/** Whether any of the slot's loads is a share of a rep max, so its session keeps the reference it used. */
export const usesRm = (cfg: ExerciseCfg): boolean => [cfg.loadGoal, cfg.loadStart].some(v => positive(obj(v).pct) != null) || obj(cfg.loadStep).of === 'rm'

/**
 * The load a slot opens at (`loadStart`), a share of a rep max on what can be loaded, and the line
 * that says so. Null without one, or while there is no 1RM: the plan's own `weight` stands then.
 */
export function startLoad(S: State, cfg: ExerciseCfg, step: number, owned: number[] | null): { weight: number; why: Why } | null {
  const start = obj(cfg.loadStart)
  const pct = positive(start.pct)
  if (!pct || modeOf(cfg) !== 'reps' || isPyramid(cfg)) return null
  const rm = xrmOf(S, cfg, start.rm)
  if (!rm) return null
  const weight = loadAt(rm, pct, step, owned)
  return { weight, why: ['{0}% of your {1}RM: {2} {3}.', pct, repsOf(start.rm) || 1, weight, S.unit || 'kg'] }
}

/**
 * What a raise from `weight` adds before rounding (`loadStep`): a share of that weight, of the
 * slot's target (`goal`) or of a rep max. Null for the plain step, and while there is nothing to
 * take the share of.
 */
export function stepShare(S: State, cfg: ExerciseCfg, weight: number, goal: number | null): number | null {
  const step = obj(cfg.loadStep)
  const pct = positive(step.pct)
  const of = !pct ? null : step.of === 'goal' ? goal : step.of === 'rm' ? xrmOf(S, cfg, step.rm) : weight
  return of ? of * pct! / 100 : null
}

/**
 * The slot's target load (`loadGoal`): a weight as typed, or a share of a rep max on what can be
 * loaded. Null without one, or while there is no 1RM to take the share of.
 */
export function goalLoad(S: State, cfg: ExerciseCfg, step: number, owned: number[] | null): number | null {
  const goal = obj(cfg.loadGoal)
  const pct = positive(goal.pct)
  if (pct) {
    const rm = xrmOf(S, cfg, goal.rm)
    return rm ? loadAt(rm, pct, step, owned) : null
  }
  const w = tmIn(goal.w, goal.u, S.unit || 'kg')
  return w != null && owned?.length ? ownedFloor(owned, w) : w
}

const shareOf = (value: unknown, max = 200): LoadShare | null => {
  const pct = positive(obj(value).pct)
  return pct ? { pct: Math.min(max, Math.round(pct * 100) / 100), rm: repsOf(obj(value).rm) || 1 } : null
}

/**
 * The slot's percentage loads as they may be stored, shared or shown: the well-formed ones only,
 * weights in `unit`. Lifts done in reps have them, but for pyramids; an assistance machine, which
 * has no rep max, a target weight and a step that is a share of the load or the target.
 */
export function cleanLoads(cfg: ExerciseCfg, unit: 'kg' | 'lb'): Loads {
  if (modeOf(cfg) !== 'reps' || isPyramid(cfg)) return {}
  const rm = !isAssisted(cfg)
  const out: Loads = {}
  const goal = obj(cfg.loadGoal), step = obj(cfg.loadStep), ref = obj(cfg.loadRef)
  const w = tmIn(goal.w, goal.u, unit)
  const goalShare = shareOf(goal)
  if (goalShare ? rm : w) out.loadGoal = goalShare || { w: w!, u: unit }
  const start = rm && shareOf(cfg.loadStart)
  if (start) out.loadStart = start
  const by = shareOf(step, 100)
  if (by && step.of === 'rm') { if (rm) out.loadStep = { pct: by.pct, of: 'rm', rm: by.rm } }
  else if (by) out.loadStep = { pct: by.pct, of: step.of === 'goal' ? 'goal' : 'load' }
  const refW = tmIn(ref.w, ref.u, unit), reps = repsOf(ref.reps)
  if (rm && refW && reps) out.loadRef = { w: refW, reps, u: unit, d: /^\d{4}-\d\d-\d\d$/.test(String(ref.d)) ? String(ref.d) : '' }
  return out
}

/**
 * Which percentage loads a slot can use under `policy`: what the exercise sheet offers. The
 * training-max rules have their own percentages, a rule that never adds weight has no use for a
 * target or a step, and undulating days take their weights from the estimated max.
 */
export function loadsOffered(cfg: ExerciseCfg, policy: string): { start: boolean; goal: boolean; step: boolean } {
  const loaded = modeOf(cfg) === 'reps' && !isPyramid(cfg) && !isTmPolicy(policy) && (!isBw(cfg) || cfg.weight! > 0 || !!cfg.loadStart)
  const adds = loaded && policy !== 'off' && policy !== 'ladder'
  return { start: loaded && !isAssisted(cfg), goal: adds, step: adds && policy !== 'undulating' }
}

/** The percentage loads the exercise sheet writes: the offered ones, the typed set only when a share is taken of it. */
export function loadsToSave(cfg: ExerciseCfg, policy: string, unit: 'kg' | 'lb'): Loads {
  const { loadGoal, loadStart, loadStep, loadRef } = cleanLoads(cfg, unit)
  const on = loadsOffered(cfg, policy)
  const out: Loads = { ...(on.goal && loadGoal ? { loadGoal } : {}), ...(on.start && loadStart ? { loadStart } : {}), ...(on.step && loadStep ? { loadStep } : {}) }
  return loadRef && usesRm(out as ExerciseCfg) ? { ...out, loadRef } : out
}
