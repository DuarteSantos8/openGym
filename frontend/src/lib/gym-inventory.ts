// Equipment per gym (#808): the plates, dumbbells, bars and machine stacks of each equipment profile.
//
// An equipment profile ("Home", "Big gym", Settings → Equipment) has always said which kinds of kit
// a place has. Since 1.4.4 it also keeps that place's inventories, in the same shapes the settings
// had before (lib/plates.js, lib/dumbbells.js, lib/bar.js), as fields of the profile entry:
//
//   equipProfiles: [{ id, name, equipment, accV, plates, dumbbells, barDefaults, stackWeights, _ts, _f }]
//
// The top-level S.plates, S.dumbbells, S.barDefaults and S.stackWeights stay where they were and
// hold the ACTIVE gym's inventory: a working copy, mirrored both ways. That is the chosen path, for
// three reasons:
//   - every reader (set-row plate lines, rowLoad, dumbbell steps, warm-up ramps, progression and
//     %1RM rounding, drops, the watch's steps, the Coach's "owns no dumbbells") already reads them
//     from S and keeps doing so, so switching the gym switches all of it without touching them;
//   - an older app (1.4.3 and before) reads and edits those same fields and keeps working on the
//     gym that is active, while the other gyms' copies sit in profile fields it never touches
//     (its merge keeps an entry's unknown fields, and so does the server's, api/sync-stamps.js);
//   - the sync needs no new rule: the profile fields merge field by field like any other entry
//     field (sync-merge.js mergeEntry), the top-level ones as they always did.
//
// `S.invGym` names the profile the top-level copy belongs to. When it differs from
// `activeEquipId` (an older app switched the profile, which knows nothing of inventories), the
// copy is first given back to that profile and then the active one's is loaded. syncGymInventory
// runs on every change (useStore update) and settles the two copies:
//   - a profile without a field gets the top-level one (the migration: on update every existing
//     profile starts with exactly what you had, so nothing changes for anyone);
//   - a top-level field changed by this change goes into the active profile;
//   - otherwise (a sync brought a difference) the side edited last wins, per unit or per exercise
//     where the field carries its own `_ts`, for the bars by their edit stamps; a tie keeps the
//     top-level copy, which is what an older app edits.
// With no profile at all nothing here does anything: the top-level fields are the inventory.
import { t } from './i18n-core.ts'
import { dropGrid } from './plates.ts'
import { exConverted } from './ex-unit.js'
import { modeOf } from './history.ts'
import { isWarmupRow } from './workout-model.ts'
import { isAssisted } from './exercises.ts'
import { MARKED, marked, known, foreign, editedAt, bare, sameContent, under, seeded, adopted, gone, barsOf, gymBarsAt, gymBarsSaid } from './gym-marker.ts'
import type { Bag, Gym, GymDoc, GymSlot, MarkedEntry, SidedSet } from '../types/sync.ts'
import type { State } from '../types/model.ts'

export const INV_KEYS: string[] = ['plates', 'dumbbells', 'barDefaults', 'stackWeights']
// The fields whose entries carry their own `_ts` (per unit, per exercise).
const STAMPED = new Set<string>(MARKED)

const isMap = (v: unknown): v is Bag => !!v && typeof v === 'object' && !Array.isArray(v)
const list: { <T>(v: T[] | null | undefined): T[]; (v: unknown): unknown[] } = (v: unknown) => (Array.isArray(v) ? v : [])
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)))
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const norm = (v: unknown): Bag => (isMap(v) ? v : {})
// Two lists with the same entries, in whatever order: a merge lists the keys its own way
// (mergeStampedMap), and a list rewritten for its order alone would be a change to sync, every time.
const alike = (a: Bag, b: Bag): boolean => { const ka = Object.keys(a); return ka.length === Object.keys(b).length && ka.every(k => k in b && same(a[k], b[k])) }
const stampOf = (v: unknown): number => (isMap(v) ? Number(v._ts) || 0 : 0)

/** The equipment profiles, each one a gym. */
export const gymsOf = (S: GymDoc | null | undefined): Gym[] => list(S?.equipProfiles).filter(p => p && p.id != null)
/** The gym whose inventory is in use: the active equipment profile, filter on or off. */
export const activeGym = (S: GymDoc | null | undefined): Gym | null => gymsOf(S).find(p => p.id === S?.activeEquipId) || null
/** Whether a start asks which gym first (S.askGym, off by default): only with two gyms or more to pick from. */
export const asksGym = (S: GymDoc | null | undefined): boolean => S?.askGym === true && gymsOf(S).length > 1
export const gymLabel = (p: GymSlot): string => (p && String(p.name || '').trim()) || t('My gym')

// What the top-level field holds, ready to compare (absent bars = the built-in ones = {}).
const topOf = (S: GymDoc, k: string): Bag => norm(S[k])
function setTop(S: GymDoc, k: string, v: Bag): void {
  // "Your bars" absent means the built-in bars (lib/bar.js); an empty map is written as absent.
  if (k === 'barDefaults' && !Object.keys(v).length) { delete S.barDefaults; return }
  S[k] = v
}

// The same inventory as edited `now`: every entry that carries a stamp gets this one. Loading a
// gym is a choice made now, and a stale stamp would let the other gym's copy win a sync with it.
function restamp(k: string, v: Bag, now: number): Bag {
  if (!STAMPED.has(k)) return clone(v)
  const out: Bag = {}
  for (const [key, e] of Object.entries(v)) out[key] = isMap(e) && '_ts' in e ? { ...clone(bare(e)), _ts: now } : clone(e)
  return out
}

// The lists a gym starts with when it has none: the ones in use (the migration on update, a gym an
// older app made). At the gym they are in use at, they are its lists, edited when their stamps
// say. At any other they are a start nobody edited there. Either way the entries say so (#1723):
// a gym's first lists are not an edit of it, and must not outvote one made on another device.
function seed(k: string, v: Bag, gym: unknown, mine: boolean): Bag {
  if (!STAMPED.has(k)) return clone(v)
  const out: Bag = {}
  for (const [key, e] of Object.entries(v)) out[key] = mine ? adopted(e, gym) : seeded(e, gym)
  return out
}

// Gym `gym`'s inventory as loaded `now` (#1723): the entries take the time of the switch, as they
// always did, and say when their content was really edited and whose they are
// (lib/gym-marker.js), so that a list only loaded does not pass for one edited now.
function loaded(k: string, v: Bag, now: number, gym: unknown): Bag {
  if (!STAMPED.has(k)) return clone(v)
  const out: Bag = {}
  // An entry that never had a stamp (one from before stamps, which a gym's first lists write as 0)
  // gets none from a switch either, as before: it stays the oldest there is.
  for (const [key, e] of Object.entries(v)) out[key] = isMap(e) && '_ts' in e && stampOf(e) > 0 ? under(e, now, gym) : clone(e)
  return out
}

// What this change did to the working copy, said on the entries: one it stamped is edited now, at
// the gym the copy is of; one a switch loaded in it keeps its edit time and gym under the change's
// stamp (stampChange gives every re-stamped entry that same time).
function mark(S: GymDoc, prev: GymDoc, now: number, gym: unknown): void {
  for (const k of STAMPED) {
    const top = S[k]
    if (!isMap(top)) continue
    const was = norm(prev[k])
    let next = null
    for (const [key, e] of Object.entries(top)) {
      if (!isMap(e) || e._ts == null || stampOf(e) === stampOf(was[key])) continue
      const m = marked(e) ? under(e, now, e._l[2]) : { ...clone(bare(e)), _ts: now, _l: [now, now, gym] }
      if (!same(m, e)) (next ||= { ...top })[key] = m
    }
    if (next) S[k] = next
  }
}

// Key by key, the entry edited last; a tie keeps the top-level one.
function newerByKey(top: Bag, prof: Bag): Bag {
  const out = { ...clone(prof), ...clone(top) }
  // On a tie the gym's own entry stays where the two say the same: a working copy that only lacks
  // the marker is no reason to rewrite the gym's list, which would count as an edit of it.
  for (const k of Object.keys(prof)) {
    if (k in top && (stampOf(prof[k]) > stampOf(top[k]) || (stampOf(prof[k]) === stampOf(top[k]) && marked(prof[k]) && !marked(top[k]) && sameContent(prof[k], top[k])))) out[k] = clone(prof[k])
  }
  return out
}

// Entry by entry, where the markers say more than the stamps (#1723) and this change left the
// entry alone. An entry of the working copy that says it is another gym's (a device at that gym
// synced it in) gives way to this gym's own, or goes where this gym has none. Where both say they
// are this gym's, the one edited last stays, whatever a switch stamped the other since. `rest` is
// what the rule from before the marker makes of the two (the newer stamp, or the working copy after
// an edit) and stays for every other entry.
function settleMarked(k: string, top: Bag, own: Bag, was: Bag | null, now: number, gym: unknown, rest: { top: Bag; own: Bag }): { top: Bag; own: Bag } {
  for (const key of new Set([...Object.keys(top), ...Object.keys(own)])) {
    const te = top[key], oe = own[key]
    if (!(key in top) || (was && !same(was[key], te))) continue
    // Both copies end up the same entry, under the stamp the working copy had (or this change's).
    const both = (e: unknown) => { rest.top[key] = under(e, stampOf(te) >= stampOf(oe) ? stampOf(te) : now, gym); rest.own[key] = clone(rest.top[key]) }
    if (foreign(te, gym)) {
      if (key in own) both(oe)
      else { rest.top[key] = gone(k, key, te, gym); rest.own[key] = clone(rest.top[key]) }
    } else if (known(te, gym) && known(oe, gym) && editedAt(te) !== editedAt(oe)) {
      both(editedAt(oe) > editedAt(te) ? oe : te)
    }
  }
  return rest
}

// What settling moved into the working copy takes this change's stamp (stampChange re-stamps
// whatever differs from before), and an entry with a marker keeps it under that stamp, in the gym's
// copy too, so the two stay one entry.
function level(S: GymDoc, p: Gym | null, prev: GymDoc, now: number): void {
  for (const k of STAMPED) {
    const top = S[k]
    if (!isMap(top)) continue
    const was = norm(prev[k])
    let nt = null, no = null
    for (const [key, e] of Object.entries(top)) {
      if (!isMap(e) || stampOf(e) === now || stampOf(e) === stampOf(was[key])) continue
      // An entry without a marker that settling took from the gym's list is loaded from it.
      const mine = !marked(e) && stampOf(e) > 0 && !!p && isMap(p[k]) && same(p[k][key], e)
      if (!marked(e) && !mine) continue
      const m = under(e, now, mine ? p.id : (e as MarkedEntry)._l[2])
      ;(nt ||= { ...top })[key] = m
      if (p && isMap(p[k]) && sameContent(p[k][key], m)) (no ||= { ...p[k] })[key] = clone(m)
    }
    if (nt) S[k] = nt
    if (no) p![k] = no
  }
}

// A bars marker written in this change has to say the stamp the store then gives the bars
// (sync-merge.js stampChange): `now` where the value changed, else the stamp it had. A switch
// writes the marker by the clock, which can run behind the stamps this copy already carries, so
// what it wrote is put right here whatever it says.
function levelBars(S: GymDoc, gyms: Gym[], prev: GymDoc | null, now: number): void {
  if (!prev || typeof prev !== 'object') return
  if (Array.isArray(S.barsAt) && !same(S.barsAt, prev.barsAt ?? null)) {
    const at = same(norm(S.barDefaults), norm(prev.barDefaults)) ? Number(S.edited?.barDefaults) || 0 : now
    if (S.barsAt[0] !== at) S.barsAt = [at, S.barsAt[1], S.barsAt[2]]
  }
  const was = new Map(gymsOf(prev).map(p => [p.id, p]))
  for (const p of gyms) {
    const q = was.get(p.id)
    if (!q || !Array.isArray(p.barsAt) || same(p.barsAt, q.barsAt ?? null)) continue
    const kept = same(norm(p.barDefaults), norm(q.barDefaults)) && 'barDefaults' in p === 'barDefaults' in q
    const at = kept ? Number(p._f?.barDefaults) || 0 : now
    if (p.barsAt[0] !== at) p.barsAt = [at, p.barsAt[1]]
  }
}

// When a gym's first bars were edited: the working copy's time where it says nothing of a gym
// (from before gyms had bars of their own, an edit was an edit of every gym), never where it is
// another gym's.
const firstBars = (S: GymDoc): number => { const t = barsOf(S); return t.gym === undefined ? t.at : 0 }

function settle(S: GymDoc, p: Gym, prev: GymDoc | null, now: number): void {
  for (const k of INV_KEYS) {
    const top = topOf(S, k), own = norm(p[k])
    if (alike(top, own)) continue
    const was = prev ? norm(prev[k]) : null
    const edited = !!was && !alike(was, top)
    if (STAMPED.has(k)) {
      const all = edited ? clone(top) : newerByKey(top, own)
      const m = settleMarked(k, top, own, edited ? was : null, now, p.id, { top: clone(all), own: clone(all) })
      if (!alike(m.own, own)) p[k] = m.own
      if (!alike(m.top, top)) setTop(S, k, m.top)
      continue
    }
    // "Your bars": one value. Edited in this change, it is this gym's, edited now.
    if (edited) { p[k] = clone(top); p.barsAt = [now, now]; S.barsAt = [now, now, p.id]; continue }
    // Otherwise a sync left the two apart. Bars that say they are another gym's, or this gym's but
    // edited before its own (a switch loaded them stale), give way; with nothing said the newer
    // stamp decides, as it always did.
    const t = barsOf(S), at = gymBarsAt(p)
    const ts = Number(S.edited?.[k]) || 0, ps = Number(p._f?.[k]) || 0
    const mine = t.gym === undefined ? ps > ts : t.gym !== p.id || (gymBarsSaid(p) && at !== t.at ? at > t.at : ps > ts)
    if (mine) { setTop(S, k, clone(own)); S.barsAt = [now, at, p.id] }
    else { p[k] = clone(top); p.barsAt = [now, t.at] }
  }
}

function load(S: GymDoc, p: Gym, now: number): void {
  for (const k of INV_KEYS) {
    const v = loaded(k, norm(p[k]), now, p.id)
    p[k] = v
    setTop(S, k, clone(v))
  }
  // The bars are loaded too: they keep the time the gym's were edited.
  S.barsAt = [now, gymBarsAt(p), p.id]
}

// States already settled, so the next change can skip the work when it touched none of this.
const settled = new WeakSet<object>()

/**
 * Keeps the top-level inventories and the gyms' copies in step (see the top of this file), and
 * records on a running session which gym it is done at. Mutates `S`, a draft whose untouched fields
 * may still be `prev`'s own objects: it never writes into those, it replaces them. Returns S.
 */
export function syncGymInventory<S extends GymDoc | null | undefined>(S: S, prev: GymDoc | null = null, now: number = Date.now()): S {
  if (!S || typeof S !== 'object') return S
  const quiet = prev && settled.has(prev) && S.equipProfiles === prev.equipProfiles && S.activeEquipId === prev.activeEquipId &&
    S.invGym === prev.invGym && INV_KEYS.every(k => S[k] === prev[k])
  if (!quiet && gymsOf(S).length) {
    const before = S.equipProfiles
    const gyms = clone(list(before))
    const real = gyms.filter(p => p && p.id != null)
    // The migration copies the lists as they were before this change: one made in it (the first
    // edit after the update) is the active gym's alone, and settle hands it over below.
    const base = prev && typeof prev === 'object' ? prev : S
    const inUse = S.invGym != null ? S.invGym : S.activeEquipId
    for (const p of real) for (const k of INV_KEYS) {
      if (k in p) continue
      p[k] = seed(k, topOf(base, k), p.id, p.id === inUse)
      // Its first bars are the ones every gym had, edited when they say (as for the lists, seeded).
      if (k === 'barDefaults') p.barsAt = [now, firstBars(base)]
      // The working copy says the same of the entries it shares with the gym it is of.
      if (p.id === inUse && STAMPED.has(k) && isMap(S[k])) {
        const top = { ...S[k] }
        for (const [key, e] of Object.entries(top)) if (isMap(e) && !marked(e) && same(e, norm(base[k])[key])) top[key] = adopted(e, p.id)
        S[k] = top
      }
    }
    const A = real.find(p => p.id === S.activeEquipId) || null
    const owner = S.invGym != null ? real.find(p => p.id === S.invGym) || null : null
    if (prev && typeof prev === 'object') mark(S, prev, now, S.invGym != null ? S.invGym : S.activeEquipId)
    if (A && S.invGym != null && S.invGym !== A.id) {
      if (owner) settle(S, owner, null, now)
      load(S, A, now)
      S.invGym = A.id
    } else if (A) {
      if (S.invGym !== A.id) S.invGym = A.id
      settle(S, A, prev, now)
    } else if (owner) {
      settle(S, owner, prev, now)
    }
    if (prev && typeof prev === 'object') level(S, real.find(p => p.id === S.invGym) || null, prev, now)
    levelBars(S, real, prev, now)
    if (!same(gyms, before)) S.equipProfiles = gyms
  }
  tagSession(S)
  settled.add(S)
  return S
}

// A live session remembers the gym it is done at (`active.gym`), and so does the workout it is
// saved as (lib/finish-workout.js): its plate lines read that gym's plates when it is edited later.
// A past workout logged after the fact, or one being edited, keeps what it had.
function tagSession(S: GymDoc): void {
  const a = S.active
  if (!isMap(a) || a.editingWorkoutId || a.backfill || 'gym' in a) return
  const g = activeGym(S)
  if (!g) return
  S.active = { ...a, gym: { id: g.id, name: gymLabel(g) } }
}

/**
 * Makes gym `id` the active one: the current copy goes back to the gym it came from, the new gym's
 * comes in. Mutates S (inside an update). False when there is no such gym or it is active already.
 */
export function switchGym(S: GymDoc, id: unknown, now: number = Date.now()): boolean {
  const gyms = clone(list(S.equipProfiles))
  const to = gyms.find(p => p && p.id === id)
  if (!to) return false
  const fromId = S.invGym != null ? S.invGym : S.activeEquipId
  if (fromId === id && S.activeEquipId === id) return false
  const from = gyms.find(p => p && p.id === fromId)
  if (from) for (const k of INV_KEYS) {
    const top = topOf(S, k), own = norm(from[k])
    if (same(top, own)) continue
    if (k === 'barDefaults') {
      // Bars of another gym, or loaded stale, do not go back (as for the lists below).
      const t = barsOf(S)
      if (k in from && t.gym !== undefined && (t.gym !== from.id || (gymBarsSaid(from) && gymBarsAt(from) > t.at))) continue
      from[k] = clone(top)
      from.barsAt = [now, t.at]
      continue
    }
    // The copy goes back as it is, but for what a sync left in it and no change has settled since
    // (settleMarked): another gym's entry, or one loaded stale.
    const back = clone(top)
    if (STAMPED.has(k)) for (const key of Object.keys(top)) {
      if (foreign(top[key], from.id)) { if (key in own) back[key] = clone(own[key]); else delete back[key] }
      else if (known(top[key], from.id) && known(own[key], from.id) && editedAt(own[key]) > editedAt(top[key])) back[key] = clone(own[key])
    }
    // Its first lists (a profile from before gyms had their own) are its own, edited when they say.
    if (!same(back, own)) from[k] = k in from ? back : seed(k, back, from.id, true)
  }
  for (const k of INV_KEYS) {
    if (k in to) continue
    to[k] = seed(k, topOf(S, k), to.id, false)
    if (k === 'barDefaults') to.barsAt = [now, firstBars(S)]
  }
  load(S, to, now)
  S.equipProfiles = gyms
  S.activeEquipId = id
  S.invGym = id
  if (isMap(S.active) && !S.active.editingWorkoutId && !S.active.backfill) S.active = { ...S.active, gym: { id: to.id, name: gymLabel(to) } }
  return true
}

/**
 * Copies one inventory (`kind`, one of INV_KEYS) of gym `fromId` into the active one, for "Copy
 * from Home gym". With `exId`, only that exercise's machine stack. Mutates S; false when there is
 * nothing to copy.
 */
export function copyInventory(S: GymDoc, fromId: unknown, kind: string, { exId = null, now = Date.now() }: { exId?: string | null; now?: number } = {}): boolean {
  const from = gymsOf(S).find(p => p.id === fromId)
  if (!from || !INV_KEYS.includes(kind)) return false
  if (exId != null) {
    const e = norm(from.stackWeights)[exId]
    const next = { ...topOf(S, 'stackWeights') }
    next[exId] = isMap(e) ? { ...clone(bare(e)), _ts: now } : { _ts: now }
    S.stackWeights = next
    return true
  }
  setTop(S, kind, restamp(kind, norm(from[kind]), now))
  return true
}

/**
 * S as gym `gymId` has it: its inventories in place of the active one's. For reading only (the
 * editor of a saved workout loads plates from the gym it was done at). S itself when that is the
 * active gym, or the gym is gone.
 */
export function gymView(S: GymDoc | null | undefined, gymId: unknown): GymDoc | null | undefined {
  if (gymId == null || gymId === S?.activeEquipId) return S
  const g = gymsOf(S).find(p => p.id === gymId)
  if (!g) return S
  const out: GymDoc = { ...S }
  for (const k of INV_KEYS) if (k in g) out[k] = g[k]
  return out
}

/** Whether gym `id` holds a machine stack for exercise `exId` (for the stack editor's "Copy from"). */
export const gymHasStack = (S: GymDoc | null | undefined, id: unknown, exId: string): boolean => {
  const e = norm(gymsOf(S).find(p => p.id === id)?.stackWeights)[exId]
  return isMap(e) && Array.isArray(e.weights) && e.weights.length > 0
}

const tidy = (w: number): number => Math.round(w * 1000) / 1000
/**
 * After a switch mid-workout: every set not done yet moved onto what the new gym has, the heaviest
 * load at or under the planned one that its plates, dumbbells or the machine's stack make (the
 * drop-set grid, lib/plates.js dropGrid). Exercises that the inventory does not touch, sets already
 * done and exercises kept in a unit of their own stay as they are. Mutates S.active (a draft's);
 * returns how many sets moved.
 */
export function reRoundOpenSets(S: GymDoc | null | undefined): number {
  const a = S?.active
  if (!isMap(a) || !Array.isArray(a.entries)) return 0
  let moved = 0
  const entries = a.entries.map(e => {
    if (!e || !Array.isArray(e.sets)) return e
    const cfg = { ...(e.target || {}), id: e.id }
    if (modeOf(cfg) !== 'reps' || exConverted(S, e.id)) return e
    const grid = dropGrid(S as Partial<State>, cfg)
    if (typeof grid !== 'function') return e
    const snap = <T>(w: T): T | number => {
      const v = Number(w)
      if (!(v > 0)) return w
      const n = tidy(Number(grid(v)))
      return Number.isFinite(n) && n > 0 ? n : w
    }
    let touched = false
    const sets = e.sets.map((s: SidedSet) => {
      if (!isMap(s)) return s
      if (s.sides && isMap(s.sides.L) && isMap(s.sides.R)) {
        if (s.sides.L.done || s.sides.R.done || s.done) return s
        const L = snap(s.sides.L.w), R = snap(s.sides.R.w), w = snap(s.w)
        if (L === s.sides.L.w && R === s.sides.R.w && w === s.w) return s
        touched = true; moved++
        return { ...s, w, sides: { ...s.sides, L: { ...s.sides.L, w: L }, R: { ...s.sides.R, w: R } } }
      }
      if (s.done === true) return s
      const w = snap(s.w)
      if (w === s.w) return s
      touched = true; moved++
      return { ...s, w }
    })
    return touched ? { ...e, sets } : e
  })
  if (moved) S!.active = { ...a, entries }
  return moved
}

/**
 * A start's work rows (`rows` of exercise `cfg`, in S's unit) on what the gym's plates make, the way
 * a switch puts them there (reRoundOpenSets), so the same routine opens at the same weight however
 * you came to this gym. Only with two gyms or more, where a start says "Weights, plates and
 * dumbbells follow the gym you pick": with one, a weight your plates miss by a little stays, and the
 * row says what is short, so nothing changes in how it climbs. Never up: under the bar it stays as
 * planned. Null when there is nothing to do, else what puts a weight there.
 */
export function plateFloorFor(S: GymDoc | null | undefined, cfg: { id?: string }): ((w: number) => number) | null {
  if (gymsOf(S).length < 2 || modeOf(cfg) !== 'reps' || isAssisted(cfg)) return null
  const grid = dropGrid(S as Partial<State>, cfg)
  if (typeof grid !== 'function') return null
  return w => {
    const v = Number(w), n = v > 0 ? tidy(Number(grid(v))) : 0
    return n > 0 && n < v ? n : w
  }
}
export function rowsOnPlates<T>(rows: T, floor: ((w: number) => number) | null): T {
  if (!floor || !Array.isArray(rows)) return rows
  return rows.map((s: SidedSet) => {
    if (!isMap(s) || s.done || isWarmupRow(s)) return s
    const w = floor(Number(s.w))
    const out: SidedSet = s.w == null ? { ...s } : { ...s, w }
    if (s.sides && isMap(s.sides.L) && isMap(s.sides.R)) out.sides = { ...s.sides, L: { ...s.sides.L, w: floor(Number(s.sides.L.w)) }, R: { ...s.sides.R, w: floor(Number(s.sides.R.w)) } }
    return out
  }) as T
}

/** The gym a saved workout was done at, by name, or null (one from before 1.4.4, or no gyms). */
export const workoutGymName = (w: { gym?: unknown } | null | undefined): string | null => (isMap(w?.gym) && String(w.gym.name || '').trim()) || null

/**
 * Where History says a saved workout was done (thanks @lodepav, whose #1097 had the idea):
 * only with two gyms or more, since with one the line would say nothing. A gym renamed since goes
 * by its name now; one deleted since by the name the workout kept. Null otherwise.
 */
export function workoutGymLabel(S: GymDoc | null | undefined, w: { gym?: unknown } | null | undefined): string | null {
  const gyms = gymsOf(S)
  if (gyms.length < 2 || !isMap(w?.gym) || w.gym.id == null) return null
  const now = gyms.find(g => g.id === (w.gym as Bag).id)
  return now ? gymLabel(now) : workoutGymName(w)
}

/**
 * The state the workout screen loads plates from: a saved workout being edited reads the gym it was
 * done at, so its plate lines say what was on the bar there; a live session reads the active gym.
 */
export const sessionGymView = (S: GymDoc | null | undefined): GymDoc | null | undefined => (S?.active?.editingWorkoutId && isMap(S.active.gym) ? gymView(S, S.active.gym.id) : S)
