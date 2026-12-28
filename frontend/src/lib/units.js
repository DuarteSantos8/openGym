// Converting a profile between kg and lb. Until now the unit switch only relabelled the numbers
// (60 kg became "60 lb", issue #22); this walks every stored weight once. Rounded to what a gym
// can load: lb to the nearest 0.5, kg to the nearest 0.25 — enough that a value converted there
// and back lands where it started for any plate-loadable number.
import { dayEditUnit } from './day-edit.ts'
import { isSideSet, syncSideAggregate } from './workout-model.ts'
import { workoutVolume } from './history.ts'
import { EXIDX } from './exercises.ts'
import { defaultBarWeight, barTypeWeight } from './bar.ts'

const LB_PER_KG = 2.2046226218

export function convertWeight(value, from, to) {
  if (from === to || value == null || value === '' || !Number.isFinite(Number(value))) return value
  const v = Number(value)
  if (to === 'lb') return Math.round(v * LB_PER_KG * 2) / 2
  return Math.round(v / LB_PER_KG * 4) / 4
}

// The same for a whole profile's switch, where the way back matters more than the grid: 35 lb came
// back from 16 kg as 35.5 lb, in the history too. A weight the 0.25 kg grid does not bring home is
// kept to the tenth instead (15.9 kg), which does for every half pound.
export function convertHeld(value, from, to) {
  const v = convertWeight(value, from, to)
  if (from !== 'lb' || to !== 'kg' || !Number.isFinite(Number(value)) || value == null || value === '') return v
  if (convertWeight(v, 'kg', 'lb') === Number(value)) return v
  const fine = Math.round(Number(value) / LB_PER_KG * 10) / 10
  return convertWeight(fine, 'kg', 'lb') === Number(value) ? fine : v
}

// An exercise with a weight unit of its own (#657, lib/ex-unit.js) is shown and typed in that unit
// while its weights are still stored in the profile's. Those convert exactly, not to a plate grid:
// 45 lb on a kg profile is stored as 20.4117 kg and reads back as 45 lb. Four places in storage,
// three on screen (EXACT_VIEW): a number typed in the other unit then comes back exactly as typed.
export const LB_KG = 0.45359237
export const EXACT_STORE = 4
export const EXACT_VIEW = 3
export function convertExact(value, from, to, places = EXACT_STORE) {
  if (from === to || value == null || value === '' || !Number.isFinite(Number(value))) return value
  const v = Number(value)
  const p = 10 ** places
  return Math.round((to === 'lb' ? v / LB_KG : v * LB_KG) * p) / p
}
// The usual load steps of each unit, pair by pair: a 2.5 kg step is a 5 lb one, not 5.51 lb. A step
// off this list converts exactly. Both columns are distinct, so the pairing works both ways.
// The fine ones too (a 0.1 kg microplate step is a 0.25 lb one): a plate grid turned 0.1 kg into 0 lb.
const STEP_PAIRS = [[0.1, 0.25], [0.25, 0.5], [0.5, 1], [1, 2], [1.25, 2.5], [2.5, 5], [5, 10], [10, 20]]
/** An increment in the other unit: its usual counterpart (STEP_PAIRS), else converted exactly. */
export function convertStep(value, from, to, places = EXACT_STORE) {
  if (from === to || !(Number(value) > 0)) return value
  const v = Number(value)
  const pair = STEP_PAIRS.find(p => Math.abs(p[from === 'kg' ? 0 : 1] - v) < 1e-6)
  return pair ? pair[to === 'kg' ? 0 : 1] : convertExact(v, from, to, places)
}
/** The unit an exercise is pinned to (S.exUnit[id] = { unit, _ts }), or null for the profile's. */
export function exUnitPin(S, exId) {
  const v = S?.exUnit?.[exId]
  const u = v && typeof v === 'object' ? v.unit : v
  return u === 'kg' || u === 'lb' ? u : null
}

// Body weight is not loaded on a bar: the weigh-in sheet steps and stores it at 0.1, so plate
// rounding would move most weigh-ins on a kg → lb → kg round trip (78.6 → 173.5 → 78.75; QA C15).
// A tenth in either unit is fine enough that kg → lb → kg comes home for every 0.1-kg value.
export function convertBodyWeight(value, from, to) {
  if (from === to || value == null || value === '' || !Number.isFinite(Number(value))) return value
  const v = Number(value)
  return Math.round((to === 'lb' ? v * LB_PER_KG : v / LB_PER_KG) * 10) / 10
}

// Every weight in a set, a target or an entry, walked through `c`. The kg ↔ lb switch below
// passes the plate-grid rounding; a per-exercise unit (lib/ex-unit.js) passes an exact one, and
// hands `c` the same field of `prev` (the copy the value was made from) so a number that was not
// touched can be kept as it was stored. `cInc` is the converter for an increment, which a
// per-exercise unit snaps to the other unit's usual step rather than converting to the gram.
export const mapSetWeights = (set, c, prev) => {
  if (!set || typeof set !== 'object') return set
  const p = prev && typeof prev === 'object' ? prev : null
  const out = { ...set }
  if (isSideSet(set)) return syncSideAggregate({ ...set, sides: {
    L: mapSetWeights(set.sides.L, c, p?.sides?.L), R: mapSetWeights(set.sides.R, c, p?.sides?.R),
  } })
  if (out.w != null) out.w = c(out.w, p?.w)
  if (Array.isArray(out.drops)) out.drops = out.drops.map((d, i) => ({ ...d, w: c(d.w, p?.drops?.[i]?.w) }))
  return out
}
// `units` ({ from, to }), when the caller knows them, also carries a training max's unit (`tmU`,
// lib/training-max.ts) along, and first puts right a TM an older app left in the old unit: it
// converted every weight it knew and not the TM, whose `tmU` still names the unit it was in.
export const mapTargetWeights = (cfg, c, prev, cInc = c, units = null) => {
  if (!cfg || typeof cfg !== 'object') return cfg
  const p = prev && typeof prev === 'object' ? prev : {}
  const out = { ...cfg }
  if (Number(out.tm) > 0) {
    const stale = !!units && (out.tmU === 'kg' || out.tmU === 'lb') && out.tmU !== units.from
    const tmInc = stale && out.tmInc > 0 ? convertStep(out.tmInc, out.tmU, units.from) : out.tmInc
    out.tm = c(stale ? convertWeight(out.tm, out.tmU, units.from) : out.tm, stale ? undefined : p.tm)
    if (tmInc > 0) out.tmInc = cInc(tmInc, stale ? undefined : p.tmInc)
    if (units && (out.tmU === 'kg' || out.tmU === 'lb')) out.tmU = units.to
  } else if (out.tmInc > 0) out.tmInc = cInc(out.tmInc, p.tmInc)
  // The weight each row of a training-max or % back-off session was planned at.
  if (Array.isArray(out.rowWeights)) out.rowWeights = out.rowWeights.map((w, i) => (w > 0 ? c(w, p.rowWeights?.[i]) : w))
  if (out.weight != null) out.weight = c(out.weight, p.weight)
  // A per-exercise increment is a load too — 2.5 kg is 5 lb, not 2.5 lb.
  if (out.inc > 0 && (out.mode == null || out.mode === 'reps')) out.inc = cInc(out.inc, p.inc)
  // The step a session's back-off sets were built with is that same increment.
  if (out.backoffStep > 0) out.backoffStep = cInc(out.backoffStep, p.backoffStep)
  if (Array.isArray(out.warmup)) out.warmup = out.warmup.map((w, i) => (w && w.weight != null ? { ...w, weight: c(w.weight, p.warmup?.[i]?.weight) } : w))
  // A pyramid's own weight per set; 0 ("no plan for this set") stays 0.
  if (Array.isArray(out.pyramidWeight)) out.pyramidWeight = out.pyramidWeight.map((w, i) => (w > 0 ? c(w, p.pyramidWeight?.[i]) : w))
  return out
}
export const mapEntryWeights = (e, c, prev, cInc = c, units = null) => {
  if (!e || typeof e !== 'object') return e
  const p = prev && typeof prev === 'object' ? prev : {}
  return {
    ...e,
    ...(e.topW != null ? { topW: c(e.topW, p.topW) } : {}),
    ...(e.target ? { target: mapTargetWeights(e.target, c, p.target, cInc, units) } : {}),
    // The plan the entry was built from (lib/session-start.js) carries the routine's weight too.
    ...(e.planned ? { planned: mapTargetWeights(e.planned, c, p.planned, cInc, units) } : {}),
    // And the day's own, when the routine was edited for that date only (lib/day-entry.ts).
    ...(e.dayEdit?.plan ? { dayEdit: { ...e.dayEdit, plan: mapTargetWeights(e.dayEdit.plan, c, p.dayEdit?.plan, cInc, units) } } : {}),
    ...(Array.isArray(e.sets) ? { sets: e.sets.map((s, i) => mapSetWeights(s, c, p.sets?.[i])) } : {}),
  }
}
// A bar is a stamped object, not a number: the 45 lb bar IS the 20 kg bar (44.1 lb), so an
// override that equals the old unit's default for that bar type drops out and the new unit's
// default takes over — 45 lb → 20 kg, not 20.5, which with a kg plate set would leave every row
// "1 kg short". An explicit 0 ("no bar", lib/bar.js) stays 0. A custom bar converts like any
// other weight (a 33 lb women's bar → 15 kg), and drops out too if it lands on the new default.
// Your own bars (S.barDefaults, kept per unit) count as the new unit's default: an override that
// lands on the bar you set for the type there drops out, and a standard bar stays a standard bar
// (20 kg → 45 lb) even when your lb default for the type is something else.
const convBarWeights = (bw, from, to, own, convOf = () => v => convertWeight(v, from, to)) => {
  const out = {}
  for (const [id, v] of Object.entries(bw || {})) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) continue
    if (v === 0) { out[id] = 0; continue }
    const eq = EXIDX[id]?.eq
    const c = eq && v === defaultBarWeight(eq, from) ? defaultBarWeight(eq, to) : convOf(id)(v)
    if (eq && c === barTypeWeight({ unit: to, barDefaults: own }, eq)) continue
    out[id] = c
  }
  return out
}

// How each exercise's weights and its step go from one unit to the other.
const convertersFor = (S, from, to) => {
  const grid = v => convertHeld(v, from, to)
  // A pinned exercise (#657) converts exactly, so its own unit still reads the numbers it showed:
  // a 35 kg dumbbell on a profile switched to lb is 77.1618, not 77 (which reads 34.9 kg). One
  // pinned to the unit the profile is switching to lands back on that unit's own numbers.
  const convOf = id => {
    const pin = exUnitPin(S, id)
    return pin ? v => convertExact(v, from, to, pin === to ? EXACT_VIEW : EXACT_STORE) : grid
  }
  // A step is not a load on the bar: its usual counterpart, else exact to the hundredth. The plate
  // grid made a 0.1 kg step 0 lb (and so the default again) and a 2.5 kg one 5.5 lb.
  const incOf = id => (exUnitPin(S, id) ? v => convertStep(v, from, to) : v => convertStep(v, from, to, 2))
  return { convOf, incOf }
}

// A slot's planned backups can carry a plan of their own (`subCfg`, lib/routine-backups.js), each
// for its own exercise, so each converts the way that exercise does.
const withBackupPlans = (cfg, { convOf, incOf }, units) => (cfg?.subCfg && typeof cfg.subCfg === 'object' && !Array.isArray(cfg.subCfg)
  ? { ...cfg, subCfg: Object.fromEntries(Object.entries(cfg.subCfg).map(([id, c]) => [id, mapTargetWeights(c, convOf(id), null, incOf(id), units)])) }
  : cfg)

/** Routine slots (`ex`) from one unit to the other; the same list when there is nothing to do. */
export function convertSlots(S, ex, from, to) {
  if (from === to) return ex
  const conv = convertersFor(S, from, to), units = { from, to }
  return ex.map(cfg => withBackupPlans(mapTargetWeights(cfg, conv.convOf(cfg?.id), null, conv.incOf(cfg?.id), units), conv, units))
}

// The dates edited on their own (lib/day-edit.ts) hold routine slots too, and say which unit they
// are in: one an older app left behind at its own switch is still in the unit before that.
// `convert` false: the switch kept the numbers, so only the unit's name changes.
const switchDayEdits = (S, to, convert) => {
  if (!S.dayEdits || typeof S.dayEdits !== 'object') return S.dayEdits
  const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
  const from = S.unit === 'lb' ? 'lb' : 'kg'
  const one = e => {
    if (!isMap(e) || !Array.isArray(e.ex)) return e
    const is = dayEditUnit(S, e)
    // The numbers as the profile reads them now, then to the new unit (or left as they are).
    const ex = convert ? convertSlots(S, e.ex, is, to) : convertSlots(S, e.ex, is, from)
    return { ...e, ex, unit: to }
  }
  return Object.fromEntries(Object.entries(S.dayEdits).map(([iso, day]) => [iso, isMap(day) ? Object.fromEntries(Object.entries(day).map(([rid, e]) => [rid, one(e)])) : day]))
}

/** `S` with only the unit's name changed: the switch that keeps the numbers as they are. */
export function relabelStateUnit(S, to) {
  return { ...S, unit: to, ...(S.dayEdits ? { dayEdits: switchDayEdits(S, to, false) } : {}) }
}

/** A new state object with every weight expressed in `to`, and `unit` set to it. */
export function convertStateUnit(S, to) {
  const from = S.unit || 'kg'
  if (from === to) return S
  const conv = convertersFor(S, from, to)
  const { convOf, incOf } = conv
  const units = { from, to }
  const convEntry = e => {
    const out = mapEntryWeights(e, convOf(e?.id), null, incOf(e?.id), units)
    if (out?.target?.subCfg) out.target = withBackupPlans(out.target, conv, units)
    if (out?.planned?.subCfg) out.planned = withBackupPlans(out.planned, conv, units)
    if (out?.dayEdit?.plan?.subCfg) out.dayEdit = { ...out.dayEdit, plan: withBackupPlans(out.dayEdit.plan, conv, units) }
    return out
  }
  const bw = v => convertBodyWeight(v, from, to)
  // A session carries its body weight of the day and a cached total volume; History rows, the
  // detail header, the month calendar and the heatmap tooltips read those rather than summing
  // sets, so they must move with the sets or show kg totals under an lb label (QA C11). The
  // volume is re-added from the converted sets, so it agrees with the set list to the number.
  const convSession = s => {
    const out = { ...s, entries: (s.entries || []).map(convEntry) }
    if (out.bw != null) out.bw = bw(out.bw)
    if (Number.isFinite(out.vol)) out.vol = workoutVolume({ entries: out.entries.filter(e => Array.isArray(e?.sets)) })
    return out
  }
  const out = { ...S, unit: to }
  // A day's readings (lib/weigh-ins.js) move with it; `w` stays their daily value.
  if (Array.isArray(S.bodyweight)) out.bodyweight = S.bodyweight.map(b => ({ ...b, w: bw(b.w), ...(Array.isArray(b?.ins) ? { ins: b.ins.map(r => (r && r.w != null ? { ...r, w: bw(r.w) } : r)) } : {}) }))
  if (S.targetW != null) out.targetW = bw(S.targetW)
  // A weekly-rate corridor in the profile's unit (#759) moves with it, to the hundredth: 0.25 kg a
  // week is 0.55 lb, and a tenth would make it 0.6. One in percent of body weight holds no weight.
  if (S.rateGoal && S.rateGoal.by === 'w') {
    const r = v => Math.round((to === 'lb' ? Number(v) * LB_PER_KG : Number(v) / LB_PER_KG) * 100) / 100
    out.rateGoal = { ...S.rateGoal, lo: r(S.rateGoal.lo || 0), hi: r(S.rateGoal.hi || 0) }
  }
  if (S.exWeights) out.exWeights = Object.fromEntries(Object.entries(S.exWeights).map(([k, v]) => [k, v && typeof v === 'object' ? { ...v, w: convOf(k)(v.w) } : convOf(k)(v)]))
  if (S.barWeights) out.barWeights = convBarWeights(S.barWeights, from, to, S.barDefaults, convOf)
  // The plate inventory (S.plates) is carried over as it is, not converted: it is kept per unit
  // (lib/plates.js), because a 45 lb plate does not become a 20.4 kg one. After the switch the
  // rows load from the new unit's own list, or the standard set until you count yours, and
  // switching back finds the old list as you left it. The dumbbell list (S.dumbbells) and your
  // bars (S.barDefaults) are kept per unit the same way. The load kinds (S.loadKind) and what a
  // dumbbell weight means (S.dbLoad) hold no weight.
  if (Array.isArray(S.routines)) out.routines = S.routines.map(r => ({ ...r, ex: convertSlots(S, r.ex || [], from, to) }))
  // The exercises of a date edited on its own (lib/day-edit.ts) are routine slots too.
  if (S.dayEdits) out.dayEdits = switchDayEdits(S, to, true)
  if (Array.isArray(S.workouts)) out.workouts = S.workouts.map(convSession)
  if (S.active) out.active = convSession(S.active)
  return out
}
