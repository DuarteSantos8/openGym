// "Update <routine>" on the finish summary (#1705, the most asked idea of 1.4.7). A workout started
// from a routine drifts from it: the pulldown station was taken so it became pull-ups, the curls
// were dropped, a fourth set went on the bench, the rows came first. Each of those used to last
// that session only, and making them stick meant redoing them in the routine editor by hand.
//
// This file reads a finished session against the routines it was built from and lists what
// differs, then writes the parts the lifter keeps into the routine. Nothing here runs on its own:
// the summary offers it, every part can be unticked, and closing the summary changes nothing.
//
// What counts as a change of the plan, and what does not:
// - Exercises added, removed (taken out of the session; one left with no set ticked is a workout
//   finished early, not a plan), swapped (an in-place swap keeps the slot's `swapFrom`) and the
//   order the kept ones were done in.
// - The plan's sets, reps (the range, a hold's seconds, a carry's metres) as the exercise's
//   settings sheet changed them in the session (`entry.planned`, session-start.js).
// - Sets added or taken away on the card: the work rows the session ended with against the ones
//   its prescription opened with, put on top of the plan. A deload week's fewer sets or triple
//   progression's extra one are the prescription's and never count.
// - Reps and weight typed into the rows only where the routine's numbers are fixed: progression
//   off for the slot (or a deload/rehab routine) and the session built from the plan, not from the
//   last session. A weight counts only when it was typed in (`weightOrigin`, #209), so a load the
//   rack rounded is not an edit, and every done work set has to agree on it. Where progression
//   decides the numbers, today's are its prescription and the lifter's performance, never a new
//   plan: writing them in would read as an edited plan next time (#275) and restart the climb.
// - The rest you picked for the exercise, or for one of its sets (#2057). Often only today's (a busy
//   gym, a short lunch), so the summary leaves it unticked. A rest the progression set (shorter
//   rests) is its own, not a pick.
//
// Pure: it reads plain data and takes what needs the store (an added exercise's setup, a swap's
// slot) as functions, so the diff can be tested without a store or React.
import { modeOf, isPerSide, setsFromRows, cleanupSg, restPauseWhole } from './history.ts'
import { plannedOf } from './progression.ts'
import { dayPlanOf, ownSlotIndexes } from './day-entry.ts'
import { isPyramid } from './pyramid.js'
import { hasCompletedWork, isSideSet, isWarmupRow } from './workout-model.ts'
import { ownExerciseRest, ownSetRest } from './supersetFlow.js'
import { uid } from './format.ts'
import type { Entry, Routine, RoutineSlot, SetRow } from '../types/model.ts'

/** A plan's numbers that a change of reps writes: the reps and range, a hold's seconds, a carry's metres. */
export interface RepsPlan { reps?: number; repsMin?: number; sec?: number; secMin?: number; m?: number }

interface Base { key: string }
export interface AddChange extends Base { kind: 'add'; id: string; pos: number; cfg: RoutineSlot; /** Added with Add exercise (#592), which "New in this workout" offers on its own. */ flagged: boolean }
export interface RemoveChange extends Base { kind: 'remove'; at: number; id: string }
export interface SwapChange extends Base { kind: 'swap'; at: number; from: string; to: string }
export interface OrderChange extends Base { kind: 'order' }
export interface SetsChange extends Base { kind: 'sets'; at: number; id: string; from: number; to: number }
export interface RepsChange extends Base { kind: 'reps'; at: number; id: string; from: RepsPlan; to: RepsPlan }
export interface WeightChange extends Base { kind: 'weight'; at: number; id: string; from: number; to: number }
/** Seconds, 0 for "No timer", null for the default rest. */
export interface RestChange extends Base { kind: 'rest'; at: number; id: string; from: number | null; to: number | null }
export type RoutineChange = AddChange | RemoveChange | SwapChange | OrderChange | SetsChange | RepsChange | WeightChange | RestChange

export interface RoutineOffer {
  routineId: string
  name: string
  /** The routine's exercises as they were read; an update applies only to exactly these. */
  base: string
  /** Where each slot of the routine was done in the session (its index there), or null. */
  slotPos: (number | null)[]
  changes: RoutineChange[]
}

export interface OfferContext {
  /** Settings → Planned sessions start from: Your last session (session-start.js startsFromLast). */
  fromLast?: boolean
  /** The profile's rest (S.restSec): picking it by hand for an exercise on the default is no change. */
  restSec?: number
  /** How an exercise added in the session is set up as a slot (session-routines.js, as Save as routine copies it). */
  addedSlot?: (entry: Entry, routine: Routine) => RoutineSlot | null
  /**
   * The edit of a routine for the session's day (day-edit.ts dayEditOf). A session started from one
   * is read against that day's exercises, so only what changed in the workout itself is offered:
   * what the day changed was for that day.
   */
  dayEdit?: (routineId: string) => { ex: RoutineSlot[]; at: number } | null
}

const MAX_SETS = 20
// Below this a weight is the same: a lb exercise on a kg profile comes back from its own unit as
// 45.359237 for 100 lb, and must not read as an edit of 45.36.
const SAME_W = 0.05

const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)
const pos = (v: unknown): number | undefined => (num(v) > 0 ? num(v) : undefined)
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null)
const sameW = (a: unknown, b: unknown): boolean => Math.abs(num(a) - num(b)) < SAME_W
const done = (e: Entry | null | undefined): boolean => Array.isArray(e?.sets) && e.sets.some(hasCompletedWork)

/** The routine's exercises as one string: an offer applies only while the routine still reads so. */
export const routineBase = (routine: Routine | null | undefined): string => JSON.stringify(Array.isArray(routine?.ex) ? routine.ex : [])

/** The exercise a session entry stands for in its routine: the one it was swapped in for, first. */
const slotIdOf = (e: Entry): string => {
  const from = Array.isArray(e.swapFrom) ? e.swapFrom : []
  return from.length ? String(from[0]) : e.id
}

const repsPlanOf = (p: Record<string, unknown> | null | undefined, mode: string): RepsPlan => {
  const out: RepsPlan = {}
  if (mode === 'reps') {
    const reps = pos(p?.reps), repsMin = pos(p?.repsMin)
    if (reps != null) out.reps = reps
    if (repsMin != null) out.repsMin = repsMin
  }
  const sec = pos(p?.sec), m = pos(p?.m)
  if (mode === 'time' && sec != null) out.sec = sec
  if (mode === 'time' && pos(p?.secMin) != null) out.secMin = pos(p?.secMin)!
  if (mode === 'distance' && m != null) out.m = m
  return out
}
const sameReps = (a: RepsPlan, b: RepsPlan): boolean => a.reps === b.reps && a.repsMin === b.repsMin && a.sec === b.sec && a.secMin === b.secMin && a.m === b.m

const manual = (row: SetRow): boolean => row.weightOrigin != null || (isSideSet(row) && (row.sides?.L?.weightOrigin != null || row.sides?.R?.weightOrigin != null))

/**
 * The changes of one slot's numbers: its sets, its reps (or seconds, or metres) and, where the
 * routine fixes it, its weight. `slot` is the routine's, `e` the session entry that did its work.
 */
function numberChanges(slot: RoutineSlot, e: Entry, at: number, routine: Routine, ctx: OfferContext): RoutineChange[] {
  const target = obj(e.target) || {}
  const mode = modeOf({ ...slot, ...target, id: e.id })
  // Cardio is minutes at a speed, a circuit runs on its rounds, a pyramid plans every set of its
  // own, and a coach's rows for the day (#972) were never the routine's: none of them is a slot
  // the session's rows can be read back into.
  if (mode === 'cardio' || slot.sgCircuit || isPyramid(slot) || e.sessionTarget) return []
  const out: RoutineChange[] = []
  const plan = plannedOf(slot)
  const planSets = plan.sets ?? 1
  const planned = obj(dayPlanOf(e))
  const work = (e.sets || []).filter(r => !isWarmupRow(r))
  const doneWork = work.filter(hasCompletedWork)

  // Sets: the plan the session ended with (the settings sheet may have changed it), and the rows
  // added or taken away on the card on top of what the prescription opened with.
  // A whole rest-pause is one row whatever its set count (#1252, build-sets.ts shapeRows), so its
  // rows say nothing about the plan's sets: switched to rest-pause in the workout, "3 → 1 sets" was
  // offered, and keeping it wrote one set without the rest-pause (QA 1.4.7). On the last set only
  // (1.4.8) the rows are the sets, as for any lift. A count changed in the settings sheet still counts.
  const oneSet = restPauseWhole(obj(target.intensifier) as { type?: string; on?: string } | null)
  const basePlan = pos(planned?.sets) ?? planSets
  const opened = pos(target.sets) ?? basePlan
  const now = oneSet ? opened : setsFromRows({ ...target, id: e.id }, work.length)
  const sets = Math.min(MAX_SETS, Math.max(1, basePlan + (now - opened)))
  if (sets !== planSets) out.push({ key: `sets:${at}`, kind: 'sets', at, id: slot.id, from: planSets, to: sets })

  // The routine fixes the numbers: no prescription moved them, and the rows opened at the plan. One
  // that repeats its last workout (session-start.js repeatsLast) opened at last time's instead.
  const prog = obj(e.plan)
  const fixed = prog?.kind === 'off' && (!(ctx.fromLast || routine.startFromLast === true) || routine.excludeFromProgression === true)

  const from = repsPlanOf(plan as Record<string, unknown>, mode)
  let to: RepsPlan | null = null
  if (planned) {
    const sheet = repsPlanOf(planned, mode)
    // An entry stamped before a plan field existed (a carry's metres, 1.4.5) is not a change for lacking it.
    if (Object.keys(sheet).length && !sameReps(sheet, from)) to = sheet
  }
  // Reps typed into the rows of a fixed plan: every done work set at one new count. A range, a
  // per-side total and rest-pause bursts have no single number the rows can say.
  const restPause = ['restpause', 'cluster'].includes(String(obj(slot.intensifier)?.type || ''))
  if (!to && fixed && mode === 'reps' && !from.repsMin && !isPerSide({ ...slot, ...target }) && !restPause && doneWork.length && !doneWork.some(isSideSet)) {
    const reps = new Set(doneWork.map(r => num(r.r)))
    const r = [...reps][0]!
    if (reps.size === 1 && r > 0 && r !== from.reps) to = { reps: r }
  }
  if (to) out.push({ key: `reps:${at}`, kind: 'reps', at, id: slot.id, from, to })

  // Weight, only where the routine fixes it. A dumbbell weight read per bell or as a total (dbLoad)
  // is in another meaning than the slot's, so the rows of such a session say nothing about it.
  if (fixed && mode === 'reps' && !target.dbLoad) {
    const was = num(slot.weight)
    let w: number | null = null
    if (planned?.weight != null && !sameW(planned.weight, was)) w = num(planned.weight)
    else if (doneWork.length && !doneWork.some(isSideSet) && work.some(manual)) {
      const loads = doneWork.map(r => num(r.w))
      if (loads.every(x => sameW(x, loads[0])) && !sameW(loads[0], was)) w = loads[0]!
    }
    if (w != null && w >= 0) out.push({ key: `weight:${at}`, kind: 'weight', at, id: slot.id, from: was, to: w })
  }

  // The rest: the exercise's own as its menu or settings changed it, else the one its sets were
  // given in theirs, when they agree on it.
  const restWas = ownExerciseRest(slot), restNow = ownExerciseRest(target)
  const effective = (v: number | null): number => v ?? num(ctx.restSec)
  let rest = restNow !== null && restNow === pos(prog?.rest) ? restWas : restNow
  if (rest === restWas) {
    const picked = new Set(work.map(ownSetRest).filter((v): v is number => v !== null))
    if (picked.size === 1) rest = [...picked][0]!
  }
  if (rest !== restWas && effective(rest) !== effective(restWas)) out.push({ key: `rest:${at}`, kind: 'rest', at, id: slot.id, from: restWas, to: rest })
  return out
}

/**
 * What a finishing session would change in each routine it was started from, read before the
 * session is gone (finishing clears `active`). One offer per routine with something to change.
 *
 * Only the routines the session was started from: leftovers of another day ride in with their own
 * routine's id (lib/leftovers.js) but that routine was not today's plan, and the slots it had to
 * leave out are not removals. A routine of a combined day with no set done today is not offered
 * either, and neither is a change that would leave a routine empty.
 */
export function routineOffers(active: { entries?: Entry[]; routineIds?: string[] | null; routineId?: string | null; start?: number } | null | undefined, routines: Routine[] | null | undefined, ctx: OfferContext = {}): RoutineOffer[] {
  const out: RoutineOffer[] = []
  for (const routine of Array.isArray(routines) ? routines : []) {
    if (!routine || !Array.isArray(routine.ex)) continue
    const from = (Array.isArray(active?.entries) ? active.entries : []).find(e => e?.rid === routine.id && obj(e.dayEdit)?.at != null)
    if (!from) { out.push(...offersAgainst(active, [routine], ctx)); continue }
    // Built from an edit that is not there any more (reset or edited again meanwhile): nothing
    // says what the day looked like, so nothing is offered.
    const day = ctx.dayEdit?.(routine.id)
    if (!day || day.at !== obj(from.dayEdit)!.at) continue
    for (const offer of offersAgainst(active, [{ ...routine, ex: day.ex }], ctx)) {
      const saved = forSaved(offer, routine, day.ex)
      if (saved) out.push(saved)
    }
  }
  const order = ([] as unknown[]).concat(active?.routineIds ?? active?.routineId ?? [])
  return out.sort((a, b) => order.indexOf(a.routineId) - order.indexOf(b.routineId))
}

// An offer read against a day's exercises, said about the routine itself: each change on the slot
// it was made from. Left out: a change of a slot the routine does not have, of a number the day had
// changed already (it was put on top of a number for that day), and of an order that was the day's.
function forSaved(offer: RoutineOffer, routine: Routine, dayEx: RoutineSlot[]): RoutineOffer | null {
  const ownAt = ownSlotIndexes(routine.ex, dayEx)
  const sameNumber = (kind: string, own: RoutineSlot, day: RoutineSlot): boolean => {
    const a = plannedOf(own), b = plannedOf(day)
    if (kind === 'sets') return a.sets === b.sets
    if (kind === 'weight') return sameW(own.weight, day.weight)
    if (kind === 'rest') return ownExerciseRest(own) === ownExerciseRest(day)
    const mode = modeOf(own)
    return mode === modeOf(day) && sameReps(repsPlanOf(a as Record<string, unknown>, mode), repsPlanOf(b as Record<string, unknown>, mode))
  }
  const changes: RoutineChange[] = []
  for (const c of offer.changes) {
    if (c.kind === 'add') { if (!routine.ex.some(s => s?.id === c.id)) changes.push(c); continue }
    if (c.kind === 'order') {
      const at = ownAt.filter(k => k >= 0)
      if (at.every((k, i) => i === 0 || k > at[i - 1]!)) changes.push(c)
      continue
    }
    const k = ownAt[c.at] ?? -1
    if (k < 0) continue
    if (c.kind !== 'remove' && c.kind !== 'swap' && !sameNumber(c.kind, routine.ex[k]!, dayEx[c.at]!)) continue
    changes.push({ ...c, at: k, key: `${c.kind}:${k}` })
  }
  const slotPos = routine.ex.map((_, k) => { const j = ownAt.indexOf(k); return j < 0 ? null : offer.slotPos[j] ?? null })
  // The order means something only between two slots both lists have.
  const held = slotPos.filter((p): p is number => p != null)
  const kept = changes.filter(c => c.kind !== 'order' || held.some((p, i) => i > 0 && p < held[i - 1]!))
  if (!kept.length) return null
  if (kept.filter(c => c.kind === 'remove').length === routine.ex.length && !kept.some(c => c.kind === 'add')) return null
  return { ...offer, base: routineBase(routine), slotPos, changes: kept }
}

function offersAgainst(active: { entries?: Entry[]; routineIds?: string[] | null; routineId?: string | null; start?: number } | null | undefined, routines: Routine[] | null | undefined, ctx: OfferContext = {}): RoutineOffer[] {
  const entries = Array.isArray(active?.entries) ? active.entries : []
  const ids = ([] as unknown[]).concat(active?.routineIds ?? (active?.routineId ? [active.routineId] : [])).filter((x): x is string => typeof x === 'string' && !!x)
  const out: RoutineOffer[] = []
  for (const rid of [...new Set(ids)]) {
    const routine = (Array.isArray(routines) ? routines : []).find(r => r?.id === rid)
    if (!routine || !Array.isArray(routine.ex) || !routine.ex.length) continue
    // Its exercises edited after this session started (in the editor mid-workout, or on another
    // device): the session no longer reads against them, and a slot added there would be offered
    // as "Remove". No offer then; the plan the user just wrote wins.
    const exEdited = Number((routine as { _f?: Record<string, unknown> })._f?.ex) || 0
    if (typeof active?.start === 'number' && exEdited > active.start) continue
    const mine = entries.map((e, p) => ({ e, p })).filter(x => x.e && x.e.rid === rid && x.e.id != null)
    if (!mine.some(x => done(x.e))) continue
    const slotPos: (number | null)[] = routine.ex.map(() => null)
    const extra: { e: Entry; p: number }[] = []
    // The n-th entry standing for an exercise is the routine's n-th slot of it, the way
    // routineSlotIndex reads twins.
    const seen = new Map<string, number>()
    for (const x of mine) {
      if (x.e.addedInSession === true) { extra.push(x); continue }
      const id = slotIdOf(x.e)
      const n = seen.get(id) || 0
      seen.set(id, n + 1)
      let k = -1
      for (let j = 0, c = 0; j < routine.ex.length; j++) {
        if (routine.ex[j]?.id === id && c++ === n) { k = j; break }
      }
      if (k >= 0) slotPos[k] = x.p
      else extra.push(x)
    }
    const changes: RoutineChange[] = []
    const numbers: RoutineChange[] = []
    routine.ex.forEach((slot, j) => {
      const p = slotPos[j]
      if (p == null) { changes.push({ key: `remove:${j}`, kind: 'remove', at: j, id: slot.id }); return }
      const e = entries[p]!
      if (!done(e)) return
      if (e.id !== slot.id) { changes.push({ key: `swap:${j}`, kind: 'swap', at: j, from: slot.id, to: e.id }); return }
      numbers.push(...numberChanges(slot, e, j, routine, ctx))
    })
    // An exercise added with work done, once, and only one the routine does not have yet (a
    // replacement put in beside logged sets of the old one is one of these too).
    const added = new Set<string>()
    for (const x of extra) {
      if (!done(x.e) || added.has(x.e.id) || routine.ex.some(s => s?.id === x.e.id)) continue
      const cfg = ctx.addedSlot ? ctx.addedSlot(x.e, routine) : null
      if (!cfg) continue
      added.add(x.e.id)
      changes.push({ key: `add:${x.e.id}`, kind: 'add', id: x.e.id, pos: x.p, cfg, flagged: x.e.addedInSession === true })
    }
    const order = routine.ex.map((_, j) => slotPos[j]).filter((p): p is number => p != null)
    if (order.some((p, k) => k > 0 && p < order[k - 1]!)) changes.push({ key: 'order', kind: 'order' })
    changes.push(...numbers)
    // Every slot gone and nothing new: that is not a routine any more.
    const removed = changes.filter(c => c.kind === 'remove').length
    if (removed === routine.ex.length && !changes.some(c => c.kind === 'add')) continue
    if (!changes.length) continue
    out.push({ routineId: rid, name: String(routine.name || ''), base: routineBase(routine), slotPos, changes })
  }
  return out
}

/** Whether an offer says more than the exercises Add exercise put in, which "New in this workout" offers on its own (#592). */
export const offersMoreThanAdditions = (offer: RoutineOffer | null | undefined): boolean => !!offer?.changes.some(c => c.kind !== 'add' || !c.flagged)

// A superset is a run of neighbours sharing a tag. After a reorder or an addition the same tag can
// turn up in two places: the later run gets one of its own, then a member left alone loses its tag.
function tidyGroups(ex: RoutineSlot[]): RoutineSlot[] {
  const used = new Set<unknown>()
  let i = 0
  while (i < ex.length) {
    const tag = ex[i]!.sg
    if (tag == null || tag === '') { delete ex[i]!.sg; i++; continue }
    let end = i
    while (end + 1 < ex.length && ex[end + 1]!.sg === tag) end++
    if (used.has(tag)) {
      const fresh = `sg-${uid()}`
      for (let k = i; k <= end; k++) ex[k]!.sg = fresh
    } else used.add(tag)
    i = end + 1
  }
  cleanupSg(ex)
  return ex
}

interface Item { cfg: RoutineSlot; j: number | null; pos: number | null }

/**
 * The routine's exercises with the changes `keys` names applied, or null when there is nothing to
 * write: no key of the offer, the routine is not the one the offer was read from any more (edited
 * on another device, or deleted), or the result would be empty. `swapSlot(slot, id)` sets up a
 * swapped slot (the routine editor's Replace, or a planned backup taking over).
 *
 * Everything a slot has that is not changed stays: its rest, warm-ups, note, progression rule,
 * per side, drop-sets, superset and backups. The kept exercises follow the session's order only
 * when the order is kept; an added one goes after the exercise it was done after.
 */
export function updatedRoutineEx(routine: Routine | null | undefined, offer: RoutineOffer, keys: Iterable<string>, { swapSlot }: { swapSlot: (slot: RoutineSlot, id: string) => RoutineSlot }): RoutineSlot[] | null {
  if (!routine || !Array.isArray(routine.ex) || routine.id !== offer.routineId || routineBase(routine) !== offer.base) return null
  const want = new Set(keys)
  const picked = offer.changes.filter(c => want.has(c.key))
  if (!picked.length) return null
  const items: (Item & { gone?: boolean })[] = routine.ex.map((slot, j) => ({ cfg: structuredClone(slot), j, pos: offer.slotPos[j] ?? null }))
  for (const c of picked) {
    if (c.kind === 'remove') items[c.at]!.gone = true
    else if (c.kind === 'swap') items[c.at]!.cfg = swapSlot(items[c.at]!.cfg, c.to)
    else if (c.kind === 'sets') items[c.at]!.cfg.sets = c.to
    else if (c.kind === 'weight') items[c.at]!.cfg.weight = c.to
    else if (c.kind === 'rest') {
      const cfg = items[c.at]!.cfg
      delete cfg.restSec
      delete cfg.restOff
      if (c.to === 0) cfg.restOff = true
      else if (c.to != null) cfg.restSec = c.to
    }
    else if (c.kind === 'reps') {
      const cfg = items[c.at]!.cfg
      for (const k of ['reps', 'repsMin', 'sec', 'secMin', 'm'] as const) {
        if (c.to[k] != null) cfg[k] = c.to[k]
        // A plan with no range has no bottom to keep (plannedConfigOf).
        else if (k === 'repsMin' && c.to.reps != null) delete cfg.repsMin
        else if (k === 'secMin' && c.to.sec != null) delete cfg.secMin
      }
    }
  }
  let list: Item[] = items.filter(x => !x.gone)
  if (picked.some(c => c.kind === 'order')) {
    // In the session's order; a slot the session never had (its removal unticked) stays after the
    // exercise it followed in the routine.
    const done = list.filter(x => x.pos != null).sort((a, b) => a.pos! - b.pos!)
    for (const x of list.filter(x => x.pos == null)) {
      let at = -1
      done.forEach((y, n) => { if (y.j != null && x.j != null && y.j < x.j) at = n })
      done.splice(at + 1, 0, x)
    }
    list = done
  }
  for (const c of picked.filter((c): c is AddChange => c.kind === 'add').sort((a, b) => a.pos - b.pos)) {
    if (list.some(x => x.cfg.id === c.id)) continue
    // After the exercise done last before it.
    let at = -1, best = -1
    list.forEach((x, n) => { if (x.pos != null && x.pos < c.pos && x.pos > best) { best = x.pos; at = n } })
    list.splice(at + 1, 0, { cfg: structuredClone(c.cfg), j: null, pos: c.pos })
  }
  const ex = tidyGroups(list.map(x => x.cfg))
  return ex.length ? ex : null
}

/** updatedRoutineEx written into the routine (a store draft, so the store stamps it). Returns the changes applied, or null. */
export function applyRoutineOffer(routine: Routine | null | undefined, offer: RoutineOffer, keys: Iterable<string>, opts: { swapSlot: (slot: RoutineSlot, id: string) => RoutineSlot }): RoutineChange[] | null {
  const list = [...keys]
  const ex = updatedRoutineEx(routine, offer, list, opts)
  if (!ex || !routine) return null
  routine.ex = ex
  return offer.changes.filter(c => list.includes(c.key))
}
