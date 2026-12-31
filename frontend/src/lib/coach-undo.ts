// Undo for a change the Coach made to the plan (#2262, found by @alfredayeye).
//
// The snapshot holds a full copy of the plan from before the change. Putting that copy back took
// every routine and weekday made since with it, on the synced devices too. So the snapshot also
// says what the plan looked like right after the change (`after`, sealSnapshot), and Undo goes part
// by part: a routine, a weekday, the rotation, a programme. A part the Coach changed and nobody
// touched since goes back; a part changed again since stays, and is named; everything else is not
// looked at. With nothing left that can go back, nothing changes at all.
//
// `after` is optional: an app before it reads the snapshot as it always did, and a snapshot from
// such an app is judged by the edit stamps of the sync instead (legacyAfter). When those cannot
// show that the plan is still the Coach's, Undo refuses.
import { deleteRoutine } from './routines.ts'
import { putBackInLoop } from './rotation.js'
import { dayPick, dayPicks, setDayPick } from './day-pick.ts'
import { todayISO } from './format.ts'
import type { ISODate, Routine, State } from '../types/model.ts'

type Bag = Record<string, unknown>
type Week = Record<string, string | string[]>
/** What the change left behind, only for the parts it touched. A null is a part it removed. */
export interface SnapshotAfter {
  routines: Record<string, string | null>
  week: Record<string, string[] | null>
  unit?: string
  rotation?: string
  programme?: string
}
export interface PlanSnapshot {
  at: number
  proposalId?: string | null
  routines: Routine[]
  week: Week
  after?: SnapshotAfter
  dayPlanRestore?: Record<ISODate, string>
  dayPlanIdsRestore?: Record<ISODate, string[]>
  rotationRestore?: { rotation: unknown; queue: unknown }
  /** The loop a removed routine was in (1.4.9 on): which one, its order then, and the running pass. */
  loopRestore?: { id: string; sequence: string[]; since?: number }
  programmeRestore?: { id: string; prev: unknown }
  [key: string]: unknown
}
/** A part that was changed again since and stays: a routine or programme by name, a weekday, the rotation. */
export type KeptPart = { kind: 'routine' | 'programme'; id: string; name: string } | { kind: 'day'; day: number } | { kind: 'rotation' }
/** `dates`: from today on, the dates given by hand to a routine that goes (left out when there are none). */
export interface UndoPlan { ok: boolean; at: number; kept: KeptPart[]; dates?: ISODate[] }
interface Work extends UndoPlan { back: string[]; gone: string[]; days: string[]; rotation: boolean; programme: boolean }

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o)) as T
const isMap = (v: unknown): v is Bag => !!v && typeof v === 'object' && !Array.isArray(v)

// The sync's own marks are no part of a plan, and a merge may write the same keys in another order.
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain)
  if (!isMap(v)) return v
  return Object.fromEntries(Object.keys(v).filter(k => !k.startsWith('_') && v[k] !== undefined).sort().map(k => [k, plain(v[k])]))
}
/** A short fingerprint of everything in a routine (planHash leaves out warm-ups, notes, rests). */
export function contentHash(v: unknown): string {
  const s = JSON.stringify(plain(v)) ?? ''
  let a = 0x811c9dc5, b = 0x01000193
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ ((c << 3) | i & 7), 0x85ebca6b) >>> 0
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}

const unitOf = (S: State) => (S.unit === 'lb' ? 'lb' : 'kg')
const dayOf = (week: unknown, d: string): string[] => (isMap(week) ? ([] as string[]).concat((week[d] ?? []) as string | string[]) : [])
const sameDay = (a: string[], b: string[]) => a.join('+') === b.join('+')
// Where the pass stands moves with every workout; the loop itself is what someone sets.
const rotationHash = (S: State) => { const { at: _at, ...loop } = (S.rotation || {}) as Bag; return contentHash(S.rotation ? loop : null) }
const programmeOf = (S: State, id: string): unknown => (isMap(S.programmes) ? S.programmes[id] : undefined)
const DAYS = ['0', '1', '2', '3', '4', '5', '6']

function diff(S: State, snap: PlanSnapshot): SnapshotAfter {
  const was = new Map((snap.routines || []).map(r => [r.id, contentHash(r)]))
  const routines: SnapshotAfter['routines'] = {}
  for (const r of S.routines || []) {
    const h = contentHash(r)
    if (was.get(r.id) !== h) routines[r.id] = h
    was.delete(r.id)
  }
  for (const id of was.keys()) routines[id] = null
  const week: SnapshotAfter['week'] = {}
  for (const d of DAYS) {
    const now = dayOf(S.week, d)
    if (!sameDay(now, dayOf(snap.week, d))) week[d] = now.length ? now : null
  }
  return {
    routines, week,
    ...(snap.rotationRestore ? { rotation: rotationHash(S) } : {}),
    ...(snap.programmeRestore?.id ? { programme: contentHash(programmeOf(S, snap.programmeRestore.id)) } : {}),
  }
}

/** Notes on the snapshot what the change just made left behind. Called right after it, in the same update. */
export function sealSnapshot(S: State, snap: PlanSnapshot | null | undefined): void {
  if (snap) snap.after = { ...diff(S, snap), unit: unitOf(S) }
}

// A snapshot from an app before `after`. The store stamps everything one change touched with one
// and the same time (sync-merge.ts stampChange), and the Coach's change is stamped the moment the
// snapshot was taken. So when all that differs from the snapshot carries that one stamp, the plan
// is still as the Coach left it. Anything else, or a stamp that is missing, and nobody can tell.
const APPLY_MS = 5000
function legacyAfter(S: State, snap: PlanSnapshot): SnapshotAfter | null {
  const after = diff(S, snap)
  const edited = isMap(S.edited) ? S.edited : {}
  const deleted = isMap(S.deleted) && isMap(S.deleted.routines) ? S.deleted.routines : {}
  const stamps: unknown[] = [
    ...Object.entries(after.routines).map(([id, h]) => (h == null ? deleted[id] : (S.routines.find(r => r.id === id) as unknown as Bag)._ts)),
    ...Object.keys(after.week).map(d => edited['week.' + d]),
    ...(snap.programmeRestore?.id ? [edited['programmes.' + snap.programmeRestore.id]] : []),
  ]
  if (stamps.some(x => !(Number(x) > 0) || x !== stamps[0] || Number(x) < snap.at || Number(x) - snap.at > APPLY_MS)) return null
  // Numbers in another unit now: a copy from before the switch would come back in the wrong one.
  if (isMap(S.unitSet) && Number(S.unitSet.at) > snap.at) return null
  // The loop the Coach set holds its own routines only.
  if (snap.rotationRestore) {
    const old = new Set((snap.routines || []).map(r => r.id))
    if (!S.rotation?.sequence?.length || S.rotation.sequence.some(id => id === 'rest' || old.has(id))) return null
  }
  return after
}

function work(S: State, snap: PlanSnapshot): Work {
  const out: Work = { ok: false, at: Number(snap.at) || 0, kept: [], back: [], gone: [], days: [], rotation: false, programme: false }
  const after = snap.after || legacyAfter(S, snap)
  if (!after || (after.unit && after.unit !== unitOf(S))) return out
  const now = new Map((S.routines || []).map(r => [r.id, r]))
  const before = new Set((snap.routines || []).map(r => r.id))
  for (const [id, h] of Object.entries(after.routines)) {
    const r = now.get(id)
    if (h == null) { if (!r) out.back.push(id); continue }
    if (!r) continue                                          // deleted since: nothing left to undo
    if (contentHash(r) !== h) out.kept.push({ kind: 'routine', id, name: r.name })
    else if (before.has(id)) out.back.push(id)
    else out.gone.push(id)
  }
  for (const [d, ids] of Object.entries(after.week)) {
    if (sameDay(dayOf(S.week, d), ids || [])) out.days.push(d)
    // A day that only lost a routine deleted since was not planned anew.
    else if (sameDay(dayOf(S.week, d), (ids || []).filter(id => now.has(id)))) out.days.push(d)
    else out.kept.push({ kind: 'day', day: Number(d) })
  }
  if (snap.rotationRestore) {
    if (!after.rotation || after.rotation === rotationHash(S)) out.rotation = true
    else out.kept.push({ kind: 'rotation' })
  }
  const pid = snap.programmeRestore?.id
  if (pid) {
    const p = programmeOf(S, pid)
    // One the Coach wrote that runs by now stays too: starting it was yours.
    const runs = !snap.programmeRestore!.prev && (S.programme as Bag | null | undefined)?.id === pid
    if (p && !runs && (!after.programme || after.programme === contentHash(p))) out.programme = true
    else if (p) out.kept.push({ kind: 'programme', id: pid, name: String((p as Bag).name || '') })
  }
  // A routine the Coach added that you put on a weekday or into your loop yourself since stays with
  // it: taking it out would empty the very day or loop that is said to stay.
  const used = new Set(DAYS.filter(d => !out.days.includes(d)).flatMap(d => dayOf(S.week, d)))
  if (snap.rotationRestore && !out.rotation) for (const id of S.rotation?.sequence || []) used.add(id)
  const stay = out.gone.filter(id => used.has(id))
  out.gone = out.gone.filter(id => !used.has(id))
  out.kept.unshift(...stay.map(id => ({ kind: 'routine' as const, id, name: now.get(id)!.name })))
  out.ok = !out.kept.length || !!(out.back.length || out.gone.length || out.days.length || out.rotation || out.programme)
  return out
}

/** What Undo of `snap` would do now: whether it can, and what stays because it was changed since. */
export function undoPlan(S: State, snap: PlanSnapshot): UndoPlan {
  const { ok, at, kept, gone } = work(S, snap)
  const today = todayISO()
  const dates = ok ? dayPicks(S).filter(([iso, ids]) => iso >= today && ids.some(id => gone.includes(id))).map(([iso]) => iso).sort() : []
  return { ok, at, kept, ...(dates.length ? { dates } : {}) }
}

/** Takes the change behind `snap` back, in place on a store draft. Nothing is touched when it says not ok. */
export function undoChange(s: State, snap: PlanSnapshot): UndoPlan {
  const w = work(s, snap)
  if (!w.ok) return { ok: false, at: w.at, kept: w.kept }
  for (const id of w.gone) deleteRoutine(s, id)
  const old = snap.routines || []
  const returned = w.back.filter(id => !s.routines.some(r => r.id === id))
  for (const id of w.back) {
    const i = old.findIndex(r => r.id === id)
    const at = s.routines.findIndex(r => r.id === id)
    if (at >= 0) { s.routines[at] = clone(old[i]!); continue }
    // Back in after the routine it used to follow.
    let to = 0
    for (let j = i - 1; j >= 0 && !to; j--) to = s.routines.findIndex(r => r.id === old[j]!.id) + 1
    s.routines.splice(to, 0, clone(old[i]!))
  }
  const has = (id: string) => s.routines.some(r => r.id === id)
  const week = (s.week = s.week || {}) as Week
  for (const d of w.days) {
    const was = dayOf(snap.week, d), ids = was.filter(has)
    if (!ids.length) delete week[d]
    else week[d] = ids.length === was.length ? clone(snap.week[d]!) : ids
  }
  // Dates the change cleared, unless they were planned again since.
  const plan = (s.dayPlan = s.dayPlan || {}) as Record<ISODate, string>
  for (const [iso, id] of Object.entries(snap.dayPlanRestore || {})) {
    if (iso in plan || (id !== 'rest' && !has(id))) continue
    const list = snap.dayPlanIdsRestore?.[iso]
    setDayPick(s, iso, id === 'rest' ? 'rest' : list?.every(has) ? list : [id])
  }
  // A date that kept another routine gets the whole pick back, unless it was planned again since.
  for (const [iso, list] of Object.entries(snap.dayPlanIdsRestore || {})) {
    if (plan[iso] !== 'rest' && list.every(has) && sameDay(dayPick(s, iso), list.filter(id => !returned.includes(id)))) setDayPick(s, iso, list)
  }
  if (w.rotation) {
    // The pass goes back with the loop only while the Coach's still runs: after a switch to the
    // fixed week there is none, and one a planner wrote since is not the Coach's to replace.
    const ours = !!s.queue && s.queue.rotationId === s.rotation?.id
    s.rotation = clone(snap.rotationRestore!.rotation) as State['rotation']
    if (ours) s.queue = clone(snap.rotationRestore!.queue) as State['queue']
  }
  else if (returned.length && !snap.rotationRestore) putBackInLoop(s, returned, snap.loopRestore)
  // A programme the Coach wrote goes away again; one it revised gets its weeks back.
  if (w.programme) {
    const { id, prev } = snap.programmeRestore!
    const all = { ...(s.programmes as Bag) }
    if (prev) all[id] = clone(prev)
    else delete all[id]
    s.programmes = all as State['programmes']
  }
  return { ok: true, at: w.at, kept: w.kept }
}
