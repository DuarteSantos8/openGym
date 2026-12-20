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
// It wins over the rack on that one exercise, since it is what that machine really has. Several
// exercises can share one named stack instead (a cable tower, N22): see stackEntryOf below.
//
// Only lib/exercises.js is imported, so history.js, progression.js and plates.js can all use
// this file without a cycle.

import { exerciseOf as exOf, isBodyweightEq, isAssisted } from './exercises.js'

const unitOf = S => (S?.unit === 'lb' ? 'lb' : 'kg')
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const tidy = w => Math.round(w * 1000) / 1000

/** Equipment you hold one of in each hand. */
export const BELL_EQ = new Set(['dumbbell', 'kettlebell'])
/** Whether the meaning of the weight is worth asking about for this exercise (object or id). */
export const isBellEx = exOrId => BELL_EQ.has(exOf(exOrId)?.eq)

/** A stored meaning ('as' | 'each' | 'total'), or null when there is none. S.dbLoad holds `{ mode, _ts }`. */
export function dbLoadOf(value) {
  const m = isMap(value) ? value.mode : value
  return m === 'each' || m === 'total' || m === 'as' ? m : null
}

/**
 * What a weight means for this exercise right now: the routine's own choice (cfg.dbLoad), else
 * the exercise's default (S.dbLoad), else 'as' (as entered, today's behaviour).
 */
export function dbLoadFor(S, cfgOrId) {
  const cfg = typeof cfgOrId === 'string' ? { id: cfgOrId } : (cfgOrId || {})
  return dbLoadOf(cfg.dbLoad) || dbLoadOf(S?.dbLoad?.[cfg.id]) || 'as'
}

/**
 * S.dbLoad with the exercise's default set to `mode`. Going back to "as entered" is a stamped
 * null rather than a deleted key, so it wins a sync against the other device's older choice.
 */
export const withDbLoad = (map, exId, mode, now = Date.now()) =>
  ({ ...(isMap(map) ? map : {}), [exId]: { mode: mode === 'each' || mode === 'total' ? mode : null, _ts: now } })

// One arm at a time means one bell, whatever the setting says. "Alternating" curls still hold
// two, so only the words that say a single arm or hand count.
const ONE_ARM = /\b(one|single)[- ]?(arm|hand|handed)\b/i

/** Whether this exercise uses a single bell: logged per side, or named one-arm. */
export const isOneArm = cfg => !!cfg?.side || ONE_ARM.test(exOf(cfg?.id)?.n || '')
/** How many bells are lifted at once: 1 for one-arm work, else 2. */
export const bellsIn = cfg => (isOneArm(cfg) ? 1 : 2)

/**
 * A freestyle entry's target with the meaning it is logged in stamped on it, as buildPlannedEntry
 * stamps a planned one: `cfg` as it is when the exercise is "as entered".
 */
export function withMeaning(S, cfg, id = cfg?.id) {
  const m = dbLoadFor(S, { ...(cfg || {}), id })
  return m === 'as' ? { ...cfg } : { ...cfg, dbLoad: m }
}

/** The meaning a logged entry was saved with: its target's stamp, 'as' when it has none. */
export const entryDbLoad = entry => dbLoadOf(entry?.target?.dbLoad) || 'as'
const cfgOfEntry = entry => ({ ...(entry?.target || {}), id: entry?.id })

/** What one logged kilo of this entry is worth in volume: 2 for "each" on two bells, else 1. */
export const volumeFactor = entry =>
  (entryDbLoad(entry) === 'each' ? bellsIn(cfgOfEntry(entry)) : 1)

/**
 * The factor that turns a weight meant as `from` into the same load meant as `to`. Only the two
 * explicit meanings convert; "as entered" is taken at face value both ways, and a one-arm
 * exercise has one bell, so each and total are the same number there.
 */
export function meaningFactor(from, to, cfg) {
  if (from === to || from === 'as' || to === 'as' || !from || !to) return 1
  const n = bellsIn(cfg)
  if (n === 1) return 1
  return from === 'each' ? n : 1 / n
}

const scaleRow = (row, f) => {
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
export function entryAs(entry, to) {
  const from = entryDbLoad(entry)
  const f = meaningFactor(from, to, cfgOfEntry(entry))
  if (f === 1) return entry
  const target = { ...(entry.target || {}), dbLoad: to }
  if (Number(target.backoffStep) > 0) target.backoffStep = tidy(target.backoffStep * f)
  if (Number(target.backoffFloor) > 0) target.backoffFloor = tidy(target.backoffFloor * f)
  if (Array.isArray(target.backoffWeights)) target.backoffWeights = target.backoffWeights.map(w => tidy((Number(w) || 0) * f))
  // A wave's training max (progression.js wavePrescription) is a load like the rest. Its `base`
  // is the number typed on the routine, which a meaning switch leaves as typed, so it stays.
  if (target.waveAt && Number(target.waveAt.tm) > 0) target.waveAt = { ...target.waveAt, tm: tidy(target.waveAt.tm * f), ...(Number(target.waveAt.load) > 0 ? { load: tidy(target.waveAt.load * f) } : {}) }
  const out = { ...entry, target, sets: (entry.sets || []).map(s => scaleRow(s, f)) }
  if (Number(entry.topW) > 0) out.topW = tidy(entry.topW * f)
  return out
}

/** A workout with every entry of `exId` read as `to` (entryAs); the workout itself when nothing changes. */
export function workoutAs(w, exId, to) {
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
export function historyAs(S, exId, to) {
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
export function currentDbLoad(S, exId) {
  const own = dbLoadOf(S?.dbLoad?.[exId])
  if (own) return own
  const ws = Array.isArray(S?.workouts) ? S.workouts : []
  for (let i = ws.length - 1; i >= 0; i--) {
    const list = Array.isArray(ws[i]?.entries) ? ws[i].entries : []
    for (let j = list.length - 1; j >= 0; j--) if (list[j]?.id === exId && list[j]?.target?.dbLoad) return entryDbLoad(list[j])
  }
  return 'as'
}

// ---- dumbbell inventory (issue #376) ---------------------------------------------------------

/** The quick lists the inventory editor offers, per unit: 2–50 kg in 2s, 5–100 lb in 5s. */
export const DB_PRESETS = { kg: { from: 2, to: 50, step: 2 }, lb: { from: 5, to: 100, step: 5 } }
export const presetWeights = unit => {
  const p = DB_PRESETS[unit === 'lb' ? 'lb' : 'kg']
  const out = []
  for (let w = p.from; w <= p.to + 1e-9; w += p.step) out.push(tidy(w))
  return out
}
/** Sorted, de-duplicated, positive weights out of anything list-shaped. */
export const cleanWeights = list => [...new Set((Array.isArray(list) ? list : [])
  .map(Number).filter(w => Number.isFinite(w) && w > 0 && w < 10000).map(tidy))].sort((a, b) => a - b)

/** The dumbbells this profile owns for its unit, lightest first; [] when it has not said. */
export const dumbbellsOf = S => cleanWeights(S?.dumbbells?.[unitOf(S)]?.weights)
/** Whether this profile has listed its dumbbells for its unit. */
export const ownsDumbbells = S => dumbbellsOf(S).length > 0

/**
 * S.dumbbells with the profile's unit set to `weights`, stamped. An empty list is "no inventory"
 * again, kept as a stamped entry (like the standard plate set) so it wins a sync too. Kept per
 * unit and never converted: a 20 lb bell is not a 9.07 kg one.
 */
export const withDumbbells = (S, weights, now = Date.now()) =>
  ({ ...(isMap(S?.dumbbells) ? S.dumbbells : {}), [unitOf(S)]: { weights: cleanWeights(weights), _ts: now } })

// "I own no dumbbells" (Discord, deamondo): an empty list means any weight, so owning none is a
// switch of its own. It sits in the same stamped map under `none` ({ on, _ts }), not under a unit,
// since no bells is no bells in kg and lb alike; the map's per-key merge keeps the last flip.
// lib/equipment.js then keeps dumbbell lifts out like missing equipment, and the Coach's library
// (api/domain/library.js) reads the same key.
/** Whether this profile said it owns no dumbbells at all. */
export const ownsNoDumbbells = S => S?.dumbbells?.none?.on === true
/** S.dumbbells with the "none" switch set, stamped. Off is kept as a stamped false, so it wins a sync. */
export const withNoDumbbells = (S, on, now = Date.now()) =>
  ({ ...(isMap(S?.dumbbells) ? S.dumbbells : {}), none: { on: !!on, _ts: now } })

/**
 * The loads this exercise can be done at with the bells you own, lightest first, in the unit and
 * meaning the sets are logged in; null when the inventory does not apply and the increment's grid
 * stays in charge. Only dumbbell exercises with a load of their own: an added-weight (bodyweight)
 * entry or a kettlebell keeps its grid. An exercise logged as both bells together on two bells
 * moves in pairs (2 × each weight); every other meaning moves one bell at a time.
 */
export function ownedWeightsFor(S, cfg) {
  const bw = cfg?.bodyweight != null ? !!cfg.bodyweight : isBodyweightEq(cfg?.id)
  if (bw) return null
  // An assistance machine's stack is help, not load, and its progression runs the other way.
  const stack = isAssisted({ ...(cfg || {}) }) ? [] : stackOf(S, cfg?.id)
  if (stack.length) return stack
  const ex = exOf(cfg?.id)
  if (ex?.eq !== 'dumbbell') return null
  const ws = dumbbellsOf(S)
  if (!ws.length) return null
  return dbLoadFor(S, cfg) === 'total' && bellsIn(cfg) === 2 ? ws.map(w => tidy(w * 2)) : ws
}

/** Which list ownedWeightsFor answers from: 'stack', 'dumbbells', or null for the increment. */
export function ownedKindFor(S, cfg) {
  if (!ownedWeightsFor(S, cfg)) return null
  return stackOf(S, cfg?.id).length ? 'stack' : 'dumbbells'
}

// ---- a machine's own weight stack (issue #688) -------------------------------------------------

/** Equipment with a pin-selected stack of its own. Your own exercises can have one too. */
export const STACK_EQ = new Set(['leverage machine', 'cable', 'sled machine'])
/** Whether the exercise (object or id) gets the stack editor: a machine or cable, not assistance. */
export function canHaveStack(exOrId) {
  const ex = typeof exOrId === 'string' ? exOf(exOrId) : exOrId
  if (!ex || isAssisted(ex)) return false
  return STACK_EQ.has(ex.eq) || ex.custom === true
}

/**
 * The stack an exercise steps through, as stored: `{ unit, weights }` (weights cleaned, in `unit`)
 * or null. Follows a link to a named stack (N22, below) while that stack is there and has
 * weights; otherwise the exercise's own list. Every reader goes through here (stackOf, and from
 * it ownedWeightsFor, so rounding, steps, progression, warm-ups, drops and the steppers).
 */
export function stackEntryOf(S, exId) {
  const e = isMap(S?.stackWeights) && Object.hasOwn(S.stackWeights, exId) ? S.stackWeights[exId] : null
  if (!isMap(e)) return null
  const named = e.stackId != null ? liveStack(S, e.stackId) : null
  const src = named && cleanWeights(named.weights).length ? named : e
  const ws = cleanWeights(src.weights)
  return ws.length ? { unit: src.unit === 'lb' ? 'lb' : 'kg', weights: ws } : null
}

// A list kept in `from`, read in `to`: converted to the tenth, never reinterpreted.
const inUnit = (ws, from, to) => (from === to ? ws : cleanWeights(ws.map(w => Math.round((to === 'lb' ? w / LB_KG : w * LB_KG) * 10) / 10)))

/**
 * The weights this exercise's machine has, lightest first, in the profile's unit; [] when none
 * are listed. Kept in the unit they were typed in, so a stack entered in kg and read by a profile
 * now in lb is converted (to the tenth), not reinterpreted: the plates on the machine stay put.
 * An exercise linked to a named stack reads that stack's weights (stackEntryOf).
 */
export function stackOf(S, exId) {
  const e = stackEntryOf(S, exId)
  return e ? inUnit(e.weights, e.unit, unitOf(S)) : []
}
const LB_KG = 0.45359237

/**
 * S.stackWeights with this exercise's list set to `weights` in the profile's unit, stamped. An
 * empty list is "no stack" again, kept as a stamped entry so the clear wins a sync too. The entry
 * is replaced whole, so an edit of the exercise's own list also ends a link to a named stack.
 */
export function withStack(S, exId, weights, now = Date.now()) {
  const ws = cleanWeights(weights)
  return { ...(isMap(S?.stackWeights) ? S.stackWeights : {}), [exId]: ws.length ? { unit: unitOf(S), weights: ws, _ts: now } : { _ts: now } }
}

// ---- one named stack for several exercises (N22, upstream #671) --------------------------------
//
// A cable tower has one stack and a dozen exercises on it. Instead of typing it into each one, a
// gym can name it once: S.stacks = { [id]: { name, unit, weights, _ts } }, a stamped map like
// S.stackWeights (lib/sync-merge.js STAMPED_MAPS, mirrored in api/sync-stamps.js), and kept per
// gym like the other inventories (lib/gym-inventory.js INV_KEYS). A removed stack is a stamped
// tombstone, { gone: true, _ts }, so the removal wins a sync against the older copy.
//
// An exercise uses it through its own entry in S.stackWeights: `stackId` beside (not instead of)
// its own `unit` and `weights`. So a link is per exercise and per gym, and syncs with that entry.
// The ruling on which wins: while the link is set and the named stack exists with weights, the
// named stack does; the exercise's own list stays underneath, untouched, and is what it reads
// again once the link is removed or the named stack is deleted or emptied. Editing the own list
// (withStack) replaces the entry and so ends the link: the last thing chosen for that exercise
// is what it uses. An older app ignores `stackId` and keeps reading the exercise's own list.

/** The longest name a named stack keeps. */
export const STACK_NAME_MAX = 40
const okStackId = id => typeof id === 'string' && /^[\w.-]{1,40}$/.test(id) && !(id in Object.prototype)
const cleanStackName = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, STACK_NAME_MAX) : '')
const stacksMap = S => (isMap(S?.stacks) ? S.stacks : {})

// The stored named stack `id`, or null when there is none (never was, removed, or junk).
function liveStack(S, id) {
  const m = stacksMap(S)
  if (!okStackId(id) || !Object.hasOwn(m, id)) return null
  const e = m[id]
  return isMap(e) && !e.gone && (typeof e.name === 'string' || Array.isArray(e.weights)) ? e : null
}

/** Named stack `id` as the app shows it: `{ id, name, unit, weights }`, weights in the profile's unit; null when gone. */
export function namedStackOf(S, id) {
  const e = liveStack(S, id)
  if (!e) return null
  const unit = e.unit === 'lb' ? 'lb' : 'kg'
  return { id, name: cleanStackName(e.name), unit, weights: inUnit(cleanWeights(e.weights), unit, unitOf(S)) }
}

/** Every named stack of this gym, by name. */
export const namedStacksOf = S => Object.keys(stacksMap(S)).map(id => namedStackOf(S, id)).filter(Boolean)
  .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))

/**
 * S.stacks with named stack `id` set, stamped. `patch` is `{ name?, weights? }`: weights are in
 * the profile's unit and stored in it; a rename keeps the weights in the unit they were entered in.
 */
export function withNamedStack(S, id, patch = {}, now = Date.now()) {
  const all = stacksMap(S)
  const cur = liveStack(S, id) || {}
  const next = { name: cleanStackName(patch.name !== undefined ? patch.name : cur.name) }
  if (patch.weights !== undefined) Object.assign(next, { unit: unitOf(S), weights: cleanWeights(patch.weights) })
  else Object.assign(next, { unit: cur.unit === 'lb' ? 'lb' : cur.unit === 'kg' ? 'kg' : unitOf(S), weights: cleanWeights(cur.weights) })
  return { ...all, [id]: { ...next, _ts: now } }
}

/** S.stacks with named stack `id` removed: a stamped tombstone. The exercises on it fall back to their own lists. */
export const withoutNamedStack = (S, id, now = Date.now()) => ({ ...stacksMap(S), [id]: { gone: true, _ts: now } })

/** The named stack this exercise is linked to and reads from, or null (no link, or the stack is gone). */
export function stackRefOf(S, exId) {
  const e = isMap(S?.stackWeights) && Object.hasOwn(S.stackWeights, exId) ? S.stackWeights[exId] : null
  return isMap(e) && e.stackId != null && liveStack(S, e.stackId) ? e.stackId : null
}

/**
 * S.stackWeights with this exercise linked to named stack `stackId` (null to unlink), stamped.
 * The exercise's own list is kept as it is, underneath the link.
 */
export function withStackRef(S, exId, stackId, now = Date.now()) {
  const all = isMap(S?.stackWeights) ? S.stackWeights : {}
  const cur = isMap(all[exId]) && Object.hasOwn(all, exId) ? all[exId] : {}
  const next = {}
  if (Array.isArray(cur.weights) && cleanWeights(cur.weights).length) Object.assign(next, { unit: cur.unit === 'lb' ? 'lb' : 'kg', weights: cleanWeights(cur.weights) })
  if (okStackId(stackId)) next.stackId = stackId
  return { ...all, [exId]: { ...next, _ts: now } }
}

/** The exercises linked to named stack `stackId` at this gym. */
export const exercisesOnStack = (S, stackId) => Object.entries(isMap(S?.stackWeights) ? S.stackWeights : {})
  .filter(([, e]) => isMap(e) && e.stackId === stackId).map(([id]) => id)

/** An even stack for the quick fill: `count` weights from `first` (or `step` when 0) up by `step`. */
export function stackFromStep(first, step, count) {
  const a = Number(first) || 0, d = Number(step) || 0, n = Math.min(100, Math.max(0, Math.floor(Number(count) || 0)))
  if (!(d > 0)) return []
  const out = []
  for (let i = 0; i < n; i++) out.push(tidy((a > 0 ? a : d) + d * i))
  return cleanWeights(out)
}

/**
 * Several weights typed or pasted at once (#926): one per line, or separated by commas, semicolons
 * or spaces ("5, 11.3, 18.1" or a column copied from a sheet). `decimalComma` is whether this
 * language writes 2,5 for two and a half; then a comma between two digits is that decimal comma
 * and only a comma with a space after it, a line break, a semicolon or a space separates. Units
 * typed along ("20 kg") are ignored. Returns the clean list: sorted, no duplicates, nothing <= 0.
 */
export function parseWeightList(text, decimalComma = false) {
  let s = String(text || '').replace(/(kg|lbs?)\b/gi, ' ').replace(/[،，、；]/g, ' ')
  s = decimalComma ? s.replace(/,(?=\s|$)/g, ' ') : s.replace(/,/g, ' ')
  return cleanWeights(s.split(/[\s;]+/).filter(Boolean).map(tok => {
    const n = tok.replace(',', '.')
    return /^\d*\.?\d+$/.test(n) ? Number(n) : NaN
  }))
}

const EPS = 1e-6
/** The `n`-th owned weight above `w` (the nearest one for an off-list weight); null past the heaviest. */
export function ownedUp(ws, w, n = 1) {
  const above = (ws || []).filter(x => x > (Number(w) || 0) + EPS)
  if (!above.length) return null
  return above[Math.min(n, above.length) - 1]
}
/** The nearest owned weight below `w`; null under the lightest. */
export function ownedDown(ws, w) {
  const below = (ws || []).filter(x => x < (Number(w) || 0) - EPS)
  return below.length ? below[below.length - 1] : null
}
/** The heaviest owned weight at or under `x`, else the lightest you have. */
export function ownedFloor(ws, x) {
  const list = ws || []
  const under = list.filter(v => v <= x + EPS)
  return under.length ? under[under.length - 1] : (list[0] ?? 0)
}
/** One tap of a stepper over owned weights: the neighbour in that direction, or where it is at either end. */
export function stepOwned(ws, v, dir) {
  const next = dir > 0 ? ownedUp(ws, v) : ownedDown(ws, v)
  return next ?? (Number(v) || 0)
}
/**
 * A deload over owned weights: the owned weight nearest `w × factor` that is lighter than `w`,
 * the heavier of two equally near. With nothing lighter it holds `w`.
 */
export function ownedDeload(ws, w, factor) {
  const below = (ws || []).filter(x => x < w - EPS)
  if (!below.length) return w
  const ideal = w * factor
  return below.reduce((best, x) => (Math.abs(x - ideal) < Math.abs(best - ideal) - EPS || (Math.abs(x - ideal) <= Math.abs(best - ideal) + EPS && x > best) ? x : best), below[0])
}
/**
 * The owned weights either side of an ideal load, for the Epley deload (progression.js
 * selectDeloadCandidate): the nearest at or under it and the nearest at or over it, never above
 * `max` (or at it, when `strict`).
 */
export function ownedAround(ideal, ws, max, strict) {
  if (!(ideal > 0) || !(max > 0)) return []
  const ok = (ws || []).filter(x => x > 0 && x <= max + 1e-9 && (!strict || x < max - 1e-9))
  const low = ok.filter(x => x <= ideal + EPS).pop()
  const high = ok.find(x => x >= ideal - EPS)
  return [...new Set([low, high].filter(x => x != null))].sort((a, b) => a - b)
}
