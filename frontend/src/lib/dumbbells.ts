// Dumbbells and kettlebells: what a logged weight means (issue #474).
//
// A dumbbell bench press logged at 20 kg can mean one 20 kg bell in each hand or two 10s. The
// app never asked, and everything that reads weights took the number at face value: volume is
// weight × reps, the 1RM is estimated from it, records and progression compare it as it stands.
// So the default, 'as', is exactly that and nothing more: "as entered", counted once, the way
// every set logged before this file existed was counted. Nothing in history is reinterpreted.
//
// An exercise can say what it means instead:
//   'each'  — the weight of one bell. Volume counts both (× 2), unless the exercise is done one
//             arm at a time (per side, or "one arm" / "single arm" in its name): then one bell
//             is all there is, and it counts once.
//   'total' — both bells together. Counted once, as today; the label says so.
// The choice lives on the routine's exercise (cfg.dbLoad, routine-specific) or as the exercise's
// own default (S.dbLoad[exId] = { mode, _ts }, stamped like S.loadKind so a sync keeps the last
// choice). A session stamps the meaning it was logged with on the entry's target, so changing
// the setting later applies from then on and never rewrites what a past set meant.
//
// Records, the 1RM and progression compare like with like: a session logged as 'total' read by
// an exercise that is now 'each' is halved first (and the other way round). Sets logged as
// entered are never converted — nothing says which they meant — so they compare as they always
// did.
//
// The dumbbell inventory (issue #376) is here too: the weights you own, per unit like the plate
// inventory (S.dumbbells[unit] = { weights, _ts }). With one, a dumbbell exercise's progression,
// deloads, warm-ups, drops and stepper land on bells you have instead of on the increment's grid;
// without one nothing changes.
//
// A machine's own weight stack (issue #688) works the same way, per exercise: the weights a
// LifeFitness fly really has (5, 11.3, 18.1 …), as S.stackWeights[exId] = { unit, weights, _ts }.
// It wins over the rack on that one exercise, since it is what that machine really has.
//
// Only lib/exercises.js, the plates you own (plate-stock.ts) and a plain list (one-bell.ts) are imported, so history.js, progression.js and plates.js can all use
// this file without a cycle.

import { exerciseOf as exOf, isBodyweightEq, isAssisted } from './exercises.ts'
import { ONE_BELL } from './one-bell.ts'
import { canLoad, inventoryFor, loadKindOf, ownsPlates, plateShare } from './plate-stock.ts'
import type { Entry, Millis, SetRow, State, WeightUnit, Workout } from '../types/model.ts'
import type { ExerciseCfg } from '../types/training.ts'
import type { DbLoad, ExOrId } from '../types/library.ts'

type DbState = Partial<State> | null | undefined

const unitOf = (S: DbState): WeightUnit => (S?.unit === 'lb' ? 'lb' : 'kg')
const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const tidy = (w: number) => Math.round(w * 1000) / 1000

/** Equipment you hold one of in each hand. */
export const BELL_EQ: Set<string | undefined> = new Set(['dumbbell', 'kettlebell'])
/** Whether the meaning of the weight is worth asking about for this exercise (object or id). */
export const isBellEx = (exOrId: ExOrId): boolean => BELL_EQ.has(exOf(exOrId)?.eq)

/** A stored meaning ('as' | 'each' | 'total'), or null when there is none. S.dbLoad holds `{ mode, _ts }`. */
export function dbLoadOf(value: unknown): DbLoad | null {
  const m = isMap(value) ? value.mode : value
  return m === 'each' || m === 'total' || m === 'as' ? m : null
}

/**
 * What a weight means for this exercise right now: the routine's own choice (cfg.dbLoad), else
 * the exercise's default (S.dbLoad), else 'as' (as entered, today's behaviour).
 */
export function dbLoadFor(S: DbState, cfgOrId: string | ExerciseCfg | null | undefined): DbLoad {
  const cfg = typeof cfgOrId === 'string' ? { id: cfgOrId } : (cfgOrId || {})
  return dbLoadOf(cfg.dbLoad) || dbLoadOf(S?.dbLoad?.[cfg.id!]) || 'as'
}

/**
 * S.dbLoad with the exercise's default set to `mode`. Going back to "as entered" is a stamped
 * null rather than a deleted key, so it wins a sync against the other device's older choice.
 */
export const withDbLoad = (map: unknown, exId: string, mode: unknown, now: Millis = Date.now()): Record<string, unknown> =>
  ({ ...(isMap(map) ? map : {}), [exId]: { mode: mode === 'each' || mode === 'total' ? mode : null, _ts: now } })

// One arm at a time means one bell, whatever the setting says. "Alternating" curls still hold
// two, so only the words that say a single arm or hand count.
const ONE_ARM = /\b(one|single)[- ]?(arm|hand|handed)\b/i
// A goblet lift holds one bell at the chest in both hands, per side or not.
const GOBLET = /\bgoblet\b/i

// Per side means one bell for an arm (a concentration curl), not for a leg: a lunge, a split
// squat or a step-up done one leg at a time still has a bell in each hand (#1657).
const LEG_BP: Set<string | null | undefined> = new Set(['upper legs', 'lower legs'])

/** Whether this exercise uses a single bell: an arm logged per side, named one-arm, or goblet. */
export const isOneArm = (cfg: ExerciseCfg | null | undefined): boolean => {
  const ex = exOf(cfg?.id)
  const n = ex?.n || ''
  return (!!cfg?.side && !LEG_BP.has(ex?.bp)) || ONE_ARM.test(n) || GOBLET.test(n)
}
/** Whether this is a goblet lift: one bell held at the chest in both hands. */
export const isGoblet = (cfg: ExerciseCfg | null | undefined): boolean => GOBLET.test(exOf(cfg?.id)?.n || '')
/** How many bells are lifted at once: 1 for one-arm work or an exercise done with one bell (#2097), else 2. */
export const bellsIn = (cfg: ExerciseCfg | null | undefined): 1 | 2 => (isOneArm(cfg) || ONE_BELL.has(String(cfg?.id)) ? 1 : 2)

/**
 * A freestyle entry's target with the meaning it is logged in stamped on it, as buildPlannedEntry
 * stamps a planned one: `cfg` as it is when the exercise is "as entered".
 */
export function withMeaning<C extends ExerciseCfg | null | undefined>(S: DbState, cfg: C, id: string | undefined = cfg?.id): C | (C & { dbLoad: DbLoad }) {
  const m = dbLoadFor(S, { ...(cfg || {}), id })
  return m === 'as' ? { ...cfg } : { ...cfg, dbLoad: m }
}

/** The meaning a logged entry was saved with: its target's stamp, 'as' when it has none. */
export const entryDbLoad = (entry: Entry | null | undefined): DbLoad => dbLoadOf(entry?.target?.dbLoad) || 'as'
/**
 * Says afterwards what an entry's weights meant (a saved workout being corrected): only the stamp
 * on its target changes, every number stays as typed. "As entered" is no stamp, as a session
 * writes it. Mutates the entry and returns the way back, for an Undo.
 */
export function setEntryDbLoad(entry: Entry, mode: DbLoad): (e: Entry) => void {
  const put = (e: Entry, value: unknown) => {
    const { dbLoad: _was, ...rest } = (e.target || {}) as Record<string, unknown>
    const next = value == null ? rest : { ...rest, dbLoad: value }
    // An imported entry without a target goes back to having none.
    e.target = (Object.keys(next).length ? next : null) as Entry['target']
  }
  const was = entry.target?.dbLoad
  put(entry, mode === 'as' ? null : mode)
  return e => put(e, was)
}
const cfgOfEntry = (entry: Entry | null | undefined): ExerciseCfg => ({ ...(entry?.target || {}), id: entry?.id })

/** What one logged kilo of this entry is worth in volume: 2 for "each" on two bells, else 1. */
export const volumeFactor = (entry: Entry | null | undefined): number =>
  (entryDbLoad(entry) === 'each' ? bellsIn(cfgOfEntry(entry)) : 1)

/**
 * The factor that turns a weight meant as `from` into the same load meant as `to`. Only the two
 * explicit meanings convert; "as entered" is taken at face value both ways, and a one-arm
 * exercise has one bell, so each and total are the same number there.
 */
export function meaningFactor(from: string | null | undefined, to: string | null | undefined, cfg: ExerciseCfg | null | undefined): number {
  if (from === to || from === 'as' || to === 'as' || !from || !to) return 1
  const n = bellsIn(cfg)
  if (n === 1) return 1
  return from === 'each' ? n : 1 / n
}

const scaleRow = <R extends SetRow | null | undefined>(row: R, f: number): R => {
  if (!isMap(row)) return row
  const out = { ...row }
  if (Number.isFinite(Number(row.w)) && row.w != null) out.w = tidy(Number(row.w) * f)
  if (Array.isArray(row.drops)) out.drops = row.drops.map(d => (isMap(d) ? { ...d, w: tidy((Number(d.w) || 0) * f) } : d))
  if (isMap(row.sides)) out.sides = Object.fromEntries(Object.entries(row.sides).map(([k, s]) => [k, scaleRow(s, f)]))
  return out
}

/**
 * The entry with its weights read as `to`: a scaled copy when the meanings differ (see
 * meaningFactor), the entry itself otherwise. For comparing, never for storing.
 */
export function entryAs(entry: Entry, to: string): Entry {
  const from = entryDbLoad(entry)
  const f = meaningFactor(from, to, cfgOfEntry(entry))
  if (f === 1) return entry
  // The weights the session was held to go along (#2312): a back-off or training-max set reads as
  // lighter than planned otherwise, and the training max carries on in the old meaning.
  const target: Record<string, unknown> = { ...(entry.target || {}), dbLoad: to }
  for (const k of ['tm', 'backoffStep']) if (Number(target[k]) > 0) target[k] = tidy(Number(target[k]) * f)
  if (Array.isArray(target.rowWeights)) target.rowWeights = target.rowWeights.map(w => tidy((Number(w) || 0) * f))
  const out: Entry = { ...entry, target, sets: (entry.sets || []).map(s => scaleRow(s, f)) }
  if (Number(entry.topW) > 0) out.topW = tidy((entry.topW as number) * f)
  return out
}

/**
 * How a past `entry` may have been meant beside one logged as `to`, its weights in today's terms.
 * One reading as a rule (entryAs). Two when exactly one of the two sessions was logged "as entered"
 * on a lift with two bells: 30 as entered can be 30 in each hand or two 15s, and nothing says
 * which. A comparison counts only where both readings agree (Discord: 30 as entered, then 15 each,
 * is no step down).
 */
export function entryReadings(entry: Entry, to: string): Entry[] {
  const from = entryDbLoad(entry)
  if ((from === 'as') === (to === 'as') || !isBellEx(entry?.id) || bellsIn(cfgOfEntry(entry)) === 1) return [entryAs(entry, to)]
  const other = (m: string): DbLoad => (m === 'each' ? 'total' : 'each')
  return [entry, to === 'as' ? entryAs(entry, other(from)) : entryAs({ ...entry, target: { ...(entry.target || {}), dbLoad: other(to) } }, to)]
}

/** A workout with every entry of `exId` read as `to` (entryAs); the workout itself when nothing changes. */
export function workoutAs<W extends Workout | null | undefined>(w: W, exId: string, to: string | null | undefined): W {
  if (!to || to === 'as' || !Array.isArray(w?.entries)) return w
  let changed = false
  const entries = w.entries.map(e => {
    if (e?.id !== exId) return e
    const next = entryAs(e, to)
    if (next !== e) changed = true
    return next
  })
  return changed ? { ...w, entries } : w
}

/**
 * The state with one exercise's history read as `to`, for the readers that compare it: records,
 * the 1RM, the progression that builds today's rows. The state itself when nothing converts,
 * which is always the case for an exercise that never chose a meaning.
 */
export function historyAs<T extends Pick<State, 'workouts'> | null | undefined>(S: T, exId: string, to: string | null | undefined): T {
  if (!S || !to || to === 'as' || !Array.isArray(S.workouts)) return S
  let changed = false
  const workouts = S.workouts.map(w => {
    const next = workoutAs(w, exId, to)
    if (next !== w) changed = true
    return next
  })
  return changed ? { ...S, workouts } : S
}

/**
 * The meaning an exercise's history is read in when no session is asking: the exercise's own
 * default, else the meaning it was last logged with, else 'as'.
 */
export function currentDbLoad(S: DbState, exId: string): DbLoad {
  const own = dbLoadOf(S?.dbLoad?.[exId])
  if (own) return own
  const ws = Array.isArray(S?.workouts) ? S.workouts : []
  for (let i = ws.length - 1; i >= 0; i--) {
    const list = Array.isArray(ws[i]?.entries) ? ws[i]!.entries : []
    for (let j = list.length - 1; j >= 0; j--) if (list[j]?.id === exId && list[j]?.target?.dbLoad) return entryDbLoad(list[j])
  }
  return 'as'
}

/** currentDbLoad for every exercise at once, in one walk; one that is not in it reads 'as'. */
export function currentDbLoads(S: DbState): Map<string, DbLoad> {
  const out = new Map<string, DbLoad>()
  for (const [id, value] of Object.entries(isMap(S?.dbLoad) ? S.dbLoad : {})) { const own = dbLoadOf(value); if (own) out.set(id, own) }
  const ws = Array.isArray(S?.workouts) ? S.workouts : []
  for (let i = ws.length - 1; i >= 0; i--) {
    const list = Array.isArray(ws[i]?.entries) ? ws[i]!.entries : []
    for (let j = list.length - 1; j >= 0; j--) { const e = list[j]; if (e?.target?.dbLoad && !out.has(e.id)) out.set(e.id, entryDbLoad(e)) }
  }
  return out
}

// ---- dumbbell inventory (issue #376) ---------------------------------------------------------

/** The quick lists the inventory editor offers, per unit: 2–50 kg in 2s, 5–100 lb in 5s. */
export const DB_PRESETS: Record<WeightUnit, { from: number; to: number; step: number }> = { kg: { from: 2, to: 50, step: 2 }, lb: { from: 5, to: 100, step: 5 } }
export const presetWeights = (unit: string | undefined): number[] => {
  const p = DB_PRESETS[unit === 'lb' ? 'lb' : 'kg']
  const out: number[] = []
  for (let w = p.from; w <= p.to + 1e-9; w += p.step) out.push(tidy(w))
  return out
}
/** Sorted, de-duplicated, positive weights out of anything list-shaped. */
export const cleanWeights = (list: unknown): number[] => [...new Set((Array.isArray(list) ? list : [])
  .map(Number).filter(w => Number.isFinite(w) && w > 0 && w < 10000).map(tidy))].sort((a, b) => a - b)

/** The dumbbells this profile owns for its unit, lightest first; [] when it has not said. */
export const dumbbellsOf = (S: DbState): number[] => cleanWeights(S?.dumbbells?.[unitOf(S)]?.weights)
/** Whether this profile has listed its dumbbells for its unit. */
export const ownsDumbbells = (S: DbState): boolean => dumbbellsOf(S).length > 0

/**
 * S.dumbbells with the profile's unit set to `weights`, stamped. An empty list is "no inventory"
 * again, kept as a stamped entry (like the standard plate set) so it wins a sync too. Kept per
 * unit and never converted: a 20 lb bell is not a 9.07 kg one.
 */
export const withDumbbells = (S: DbState, weights: unknown, now: Millis = Date.now()): Record<string, unknown> =>
  ({ ...(isMap(S?.dumbbells) ? S.dumbbells : {}), [unitOf(S)]: { weights: cleanWeights(weights), _ts: now } })

// "I own no dumbbells" (Discord, deamondo): an empty list means any weight, so owning none is a
// switch of its own. It sits in the same stamped map under `none` ({ on, _ts }), not under a unit,
// since no bells is no bells in kg and lb alike; the map's per-key merge keeps the last flip.
// lib/equipment.js then keeps dumbbell lifts out like missing equipment, and the Coach's library
// (api/coach/core/library.js) reads the same key.
/** Whether this profile said it owns no dumbbells at all. */
export const ownsNoDumbbells = (S: DbState): boolean => S?.dumbbells?.none?.on === true
/** S.dumbbells with the "none" switch set, stamped. Off is kept as a stamped false, so it wins a sync. */
export const withNoDumbbells = (S: DbState, on: unknown, now: Millis = Date.now()): Record<string, unknown> =>
  ({ ...(isMap(S?.dumbbells) ? S.dumbbells : {}), none: { on: !!on, _ts: now } })

/**
 * The listed weights you can have two of at once (#2304). An exercise set up to load
 * plates on its dumbbells (Plate loading, the handle as its base weight) builds both from the plates
 * you counted: a weight those make once but not twice is one for a row, not for a press. A weight
 * they cannot make at all is a fixed dumbbell and stays. With nothing left the whole list stays: no
 * list at all would put the lift on the plain increment, at weights not even one dumbbell can be.
 */
function pairableOf(S: DbState, exId: string, ws: number[]): number[] {
  const kind = loadKindOf(S?.loadKind?.[exId])
  if ((kind !== 'pairs' && kind !== 'single') || !ownsPlates(S)) return ws
  const base = Math.max(0, Number(S?.barWeights?.[exId]) || 0)
  const all = inventoryFor(S), half = plateShare(kind, all)
  const pairs = ws.filter(w => canLoad(kind, w, base, half) || !canLoad(kind, w, base, all))
  return pairs.length ? pairs : ws
}

/** Whether some of the listed dumbbells are left out because there are plates for only one of them. */
export const pairsRunOut = (S: DbState, cfg: ExerciseCfg | null | undefined): boolean =>
  ownedKindFor(S, cfg) === 'dumbbells' && ownedWeightsFor(S, cfg)!.length < dumbbellsOf(S).length

/**
 * The loads this exercise can be done at with the bells you own, lightest first, in the unit and
 * meaning the sets are logged in; null when the inventory does not apply and the increment's grid
 * stays in charge. Only dumbbell exercises with a load of their own: an added-weight (bodyweight)
 * entry or a kettlebell keeps its grid. An exercise logged as both bells together on two bells
 * moves in pairs (2 × each weight); every other meaning moves one bell at a time.
 */
export function ownedWeightsFor(S: DbState, cfg: ExerciseCfg | null | undefined): number[] | null {
  const bw = cfg?.bodyweight != null ? !!cfg.bodyweight : isBodyweightEq(cfg?.id)
  if (bw) return null
  // An assistance machine's stack is help, not load, and its progression runs the other way.
  const stack = isAssisted({ ...(cfg || {}) }) ? [] : stackOf(S, cfg?.id)
  if (stack.length) return stack
  const ex = exOf(cfg?.id)
  if (ex?.eq !== 'dumbbell') return null
  const two = bellsIn(cfg) === 2
  const ws = two ? pairableOf(S, ex.id, dumbbellsOf(S)) : dumbbellsOf(S)
  if (!ws.length) return null
  return dbLoadFor(S, cfg) === 'total' && two ? ws.map(w => tidy(w * 2)) : ws
}

/** Which list ownedWeightsFor answers from: 'stack', 'dumbbells', or null for the increment. */
export function ownedKindFor(S: DbState, cfg: ExerciseCfg | null | undefined): 'stack' | 'dumbbells' | null {
  if (!ownedWeightsFor(S, cfg)) return null
  return stackOf(S, cfg?.id).length ? 'stack' : 'dumbbells'
}

// ---- a machine's own weight stack (issue #688) -------------------------------------------------

/** Equipment with a pin-selected stack of its own. Your own exercises can have one too. */
export const STACK_EQ: Set<string | undefined> = new Set(['leverage machine', 'cable', 'sled machine'])
/** Whether the exercise (object or id) gets the stack editor: a machine or cable, not assistance. */
export function canHaveStack(exOrId: ExOrId): boolean {
  const ex = typeof exOrId === 'string' ? exOf(exOrId) : exOrId
  if (!ex || isAssisted(ex)) return false
  return STACK_EQ.has(ex.eq) || ex.custom === true
}

/**
 * The weights this exercise's machine has, lightest first, in the profile's unit; [] when none
 * are listed. Kept in the unit they were typed in, so a stack entered in kg and read by a profile
 * now in lb is converted (to the tenth), not reinterpreted: the plates on the machine stay put.
 */
export function stackOf(S: DbState, exId: string | undefined): number[] {
  const e = isMap(S?.stackWeights) ? S.stackWeights[exId!] : null
  if (!isMap(e)) return []
  const ws = cleanWeights(e.weights)
  const from = e.unit === 'lb' ? 'lb' : 'kg', to = unitOf(S)
  if (from === to) return ws
  return cleanWeights(ws.map(w => Math.round((to === 'lb' ? w / LB_KG : w * LB_KG) * 10) / 10))
}
const LB_KG = 0.45359237

/**
 * S.stackWeights with this exercise's list set to `weights` in the profile's unit, stamped. An
 * empty list is "no stack" again, kept as a stamped entry so the clear wins a sync too.
 */
export function withStack(S: DbState, exId: string, weights: unknown, now: Millis = Date.now()): NonNullable<State['stackWeights']> {
  const ws = cleanWeights(weights)
  return { ...(isMap(S?.stackWeights) ? S.stackWeights : {}), [exId]: ws.length ? { unit: unitOf(S), weights: ws, _ts: now } : { _ts: now } }
}

/** An even stack for the quick fill: `count` weights from `first` (or `step` when 0) up by `step`. */
export function stackFromStep(first: unknown, step: unknown, count: unknown): number[] {
  const a = Number(first) || 0, d = Number(step) || 0, n = Math.min(100, Math.max(0, Math.floor(Number(count) || 0)))
  if (!(d > 0)) return []
  const out: number[] = []
  for (let i = 0; i < n; i++) out.push(tidy((a > 0 ? a : d) + d * i))
  return cleanWeights(out)
}

/**
 * How many weights an even run from `first` (or `step` when 0) by `step` takes to reach `top` (#1163):
 * reading a stack's lightest plate, its heaviest and the gap is easier than counting its plates.
 * 0 when the numbers cannot make a run; a top that falls between two plates stops below it.
 */
export function stackCountTo(first: unknown, step: unknown, top: unknown): number {
  const a = Number(first) || 0, d = Number(step) || 0, z = Number(top) || 0
  const start = a > 0 ? a : d
  if (!(d > 0) || !(z >= start)) return 0
  return Math.min(100, Math.floor((z - start) / d + 1e-6) + 1)
}

/**
 * Several weights typed or pasted at once (#926): one per line, or separated by commas, semicolons
 * or spaces ("5, 11.3, 18.1" or a column copied from a sheet). `decimalComma` is whether this
 * language writes 2,5 for two and a half; then a comma between two digits is that decimal comma
 * and only a comma with a space after it, a line break, a semicolon or a space separates. Units
 * typed along ("20 kg") are ignored. Returns the clean list: sorted, no duplicates, nothing <= 0.
 */
export function parseWeightList(text: unknown, decimalComma: boolean = false): number[] {
  let s = String(text || '').replace(/(kg|lbs?)\b/gi, ' ').replace(/[،，、；]/g, ' ')
  s = decimalComma ? s.replace(/,(?=\s|$)/g, ' ') : s.replace(/,/g, ' ')
  return cleanWeights(s.split(/[\s;]+/).filter(Boolean).map(tok => {
    const n = tok.replace(',', '.')
    return /^\d*\.?\d+$/.test(n) ? Number(n) : NaN
  }))
}

const EPS = 1e-6
/** The `n`-th owned weight above `w` (the nearest one for an off-list weight); null past the heaviest. */
export function ownedUp(ws: number[] | null | undefined, w: unknown, n: number = 1): number | null {
  const above = (ws || []).filter(x => x > (Number(w) || 0) + EPS)
  if (!above.length) return null
  return above[Math.min(n, above.length) - 1]!
}
/** The nearest owned weight below `w`; null under the lightest. */
export function ownedDown(ws: number[] | null | undefined, w: unknown): number | null {
  const below = (ws || []).filter(x => x < (Number(w) || 0) - EPS)
  return below.length ? below[below.length - 1]! : null
}
/** The heaviest owned weight at or under `x`, else the lightest you have. */
export function ownedFloor(ws: number[] | null | undefined, x: number): number {
  const list = ws || []
  const under = list.filter(v => v <= x + EPS)
  return under.length ? under[under.length - 1]! : (list[0] ?? 0)
}
/** One tap of a stepper over owned weights: the neighbour in that direction, or where it is at either end. */
export function stepOwned(ws: number[] | null | undefined, v: unknown, dir: number): number {
  const next = dir > 0 ? ownedUp(ws, v) : ownedDown(ws, v)
  return next ?? (Number(v) || 0)
}
/**
 * A deload over owned weights: the owned weight nearest `w × factor` that is lighter than `w`,
 * the heavier of two equally near. With nothing lighter it holds `w`.
 */
export function ownedDeload(ws: number[] | null | undefined, w: number, factor: number): number {
  const below = (ws || []).filter(x => x < w - EPS)
  if (!below.length) return w
  const ideal = w * factor
  return below.reduce((best, x) => (Math.abs(x - ideal) < Math.abs(best - ideal) - EPS || (Math.abs(x - ideal) <= Math.abs(best - ideal) + EPS && x > best) ? x : best), below[0]!)
}
/**
 * The owned weights either side of an ideal load, for the Epley deload (progression.js
 * selectDeloadCandidate): the nearest at or under it and the nearest at or over it, never above
 * `max` (or at it, when `strict`).
 */
export function ownedAround(ideal: number, ws: number[] | null | undefined, max: number, strict?: boolean): number[] {
  if (!(ideal > 0) || !(max > 0)) return []
  const ok = (ws || []).filter(x => x > 0 && x <= max + 1e-9 && (!strict || x < max - 1e-9))
  const low = ok.filter(x => x <= ideal + EPS).pop()
  const high = ok.find(x => x >= ideal - EPS)
  return [...new Set([low, high].filter(x => x != null))].sort((a, b) => a - b)
}

/**
 * A freshly built exercise's open work rows put on what the gym holds: each weight the heaviest
 * owned load at or under it, the rule a gym switch mid-workout uses (gym-inventory.js
 * reRoundOpenSets). Without it a start seeded from the confirmed working weight or last time
 * could open at 30 kg total on a rack of 14s and 16s, and only a gym switch fixed it (Discord).
 * `owned` is ownedWeightsFor's list; null leaves the rows as they are. Warm-ups, done rows and
 * rows without a load stay untouched; a per-side row moves both sides. So does a weight in `keep`,
 * the routine's own (#2197).
 */
export function rowsOnOwned(rows: SetRow[] | null | undefined, owned: number[] | null | undefined, keep: number[] = []): SetRow[] | null | undefined {
  if (!Array.isArray(owned) || !owned.length || !Array.isArray(rows)) return rows
  const snap = (w: number | null | undefined) => (Number(w) > 0 && !keep.includes(Number(w)) ? ownedFloor(owned, Number(w)) : w)
  const warm = (s: SetRow) => s?.phase === 'warmup' || (s?.phase == null && s?.warmup === true)
  return rows.map(s => {
    if (!s || typeof s !== 'object' || s.done || warm(s)) return s
    const sides = s.sides && typeof s.sides === 'object' && s.sides.L && s.sides.R
      ? { ...s.sides, L: { ...s.sides.L, w: snap(s.sides.L.w) }, R: { ...s.sides.R, w: snap(s.sides.R.w) } }
      : null
    return { ...s, w: snap(s.w), ...(sides ? { sides } : {}) }
  })
}

/** Whether rowsOnOwned moved a load: the card says so, a weight never changes without a word (#2197). */
export function movedOnOwned(was: SetRow[] | null | undefined, now: SetRow[] | null | undefined): boolean {
  const loads = (rows: SetRow[] | null | undefined) => JSON.stringify((rows || []).map(s => [Number(s?.w) || 0, Number(s?.sides?.L?.w) || 0, Number(s?.sides?.R?.w) || 0]))
  return loads(was) !== loads(now)
}
