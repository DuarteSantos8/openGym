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
// copy is first settled with that profile and then the active one's is loaded. syncGymInventory
// runs on every change (useStore update) and settles the two copies:
//   - a profile without a field gets the top-level one (the migration: on update every existing
//     profile starts with exactly what you had, so nothing changes for anyone);
//   - a top-level field changed by this change goes into the active profile;
//   - otherwise (a sync brought a difference) the side edited last wins, per unit or per exercise
//     where the field carries its own `_ts`, for the bars by their edit stamps; a tie keeps the
//     top-level copy, which is what an older app edits. The exception is a top-level list that was
//     only loaded by a switch, below.
// After a merge of two devices' copies the store settles them at once (settleGyms), so the list on
// screen and the one pushed are the active gym's.
// With no profile at all nothing here does anything: the top-level fields are the inventory.
//
// Two stamps that look alike (#1723). Switching gyms stamps the lists with the time of the switch
// (restamp), so that they win a sync with the list of the gym another device is still at. That
// stamp says "this gym was chosen now", not "this list was edited now". So:
//   - the gym's own copy gets the same stamps, entry by entry, so the two copies stay identical (an
//     app from 1.4.4 to 1.4.6 takes any difference between them for an edit), but the profile entry
//     is not stamped as edited (`_f`) by that: the store takes such a stamp back after stamping the
//     change (keepGymStamps). An older edit of the gym on another device then still wins the
//     profile field;
//   - a top-level entry that carries exactly the stamp of the switch (`edited.invGym`, written by the
//     same change) is a list as it was loaded. Where it differs from the gym's own copy after a
//     sync, the gym's own is the one to keep: another device edited it, and this one only switched,
//     on a copy from before that edit. Any other stamp is an edit and follows the rule above;
//   - the bars carry no stamp of their own, so a switch gives the setting's (`edited.barDefaults`)
//     the time of the switch, whether the two gyms' bars differ or not.
// Only a switch may leave that stamp on a list. The first change after the update from 1.4.3 names
// the gym (`invGym`) too, and so does the first profile, but they load nothing: that naming gets no
// stamp at all (keepGymStamps), so a list edited in the same change is an edit, and a device that
// updates late does not outvote a switch made meanwhile. A restored backup stamps every setting at
// once, and gives the gym the restored lists under that stamp (restoreGym), so there the two
// copies agree.
// What a settle after a merge writes into the gym's own copy is an edit of it and stamped as one
// (settleGyms): unstamped, another device's older copy of the field could tie with it and win.
//
// What this does not reach:
//   - an older app (1.4.4 to 1.4.6) stamps the gym's own copy as edited on a switch, so a switch
//     made there before it pulled still carries its older list over another device's edit;
//   - the gym's own lists merge as one field per inventory (sync-merge.js mergeEntry), so a switch
//     followed by an edit of another unit or another machine there still wins the whole inventory;
//   - a list edited at one gym on a device that has not seen another device's switch still lands
//     in the gym switched to: nothing says which gym a top-level entry was edited at.
import { t } from './i18n-core.js'
import { dropGrid } from './plates.js'
import { exConverted } from './ex-unit.js'
import { modeOf } from './history.js'

export const INV_KEYS = ['plates', 'dumbbells', 'barDefaults', 'stackWeights']
// The fields whose entries carry their own `_ts` (per unit, per exercise).
const STAMPED = new Set(['plates', 'dumbbells', 'stackWeights'])

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const list = v => (Array.isArray(v) ? v : [])
const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const norm = v => (isMap(v) ? v : {})
const stampOf = v => (isMap(v) ? Number(v._ts) || 0 : 0)
// An entry without its stamp: what the list says, whenever that was said or loaded.
const bare = e => (isMap(e) && '_ts' in e ? { ...e, _ts: 0 } : e)
const sameEntry = (a, b) => same(bare(a), bare(b))
// Whether two copies of inventory `k` hold the same lists, stamps and key order aside.
function alike(k, a, b) {
  if (!STAMPED.has(k)) return same(a, b)
  const ka = Object.keys(a)
  return ka.length === Object.keys(b).length && ka.every(key => key in b && sameEntry(a[key], b[key]))
}
// The stamp of the switch that loaded the top-level copy: only this file sets `invGym`, and the
// change that does so with a switch stamps the lists it loads with the same time (stampChange).
// See "Two stamps that look alike" above for what else sets it and why no list carries that stamp.
const loadStamp = S => Number(S?.edited?.invGym) || 0
// When the top-level inventory `k` was last edited, by its own stamps.
const editedAt = (S, k) => (STAMPED.has(k) ? Math.max(0, ...Object.values(topOf(S, k)).map(stampOf)) : Number(S?.edited?.[k]) || 0)
// Field `k` of profile `p` stamped as edited at `now`, the way sync-merge.js stampEntry does it.
function stampField(p, k, now) {
  p._f = { ...(isMap(p._f) ? p._f : {}), [k]: now }
  if (isMap(p._u)) { const { [k]: _undone, ...rest } = p._u; if (Object.keys(rest).length) p._u = rest; else delete p._u }
  p._ts = Math.max(Number(p._ts) || 0, now)
}

/** The equipment profiles, each one a gym. */
export const gymsOf = S => list(S?.equipProfiles).filter(p => p && p.id != null)
/** The gym whose inventory is in use: the active equipment profile, filter on or off. */
export const activeGym = S => gymsOf(S).find(p => p.id === S?.activeEquipId) || null
export const gymLabel = p => (p && String(p.name || '').trim()) || t('My gym')

// What the top-level field holds, ready to compare (absent bars = the built-in ones = {}).
const topOf = (S, k) => norm(S[k])
function setTop(S, k, v) {
  // "Your bars" absent means the built-in bars (lib/bar.js); an empty map is written as absent.
  if (k === 'barDefaults' && !Object.keys(v).length) { delete S.barDefaults; return }
  S[k] = v
}

// The same inventory stamped `now`, for the top-level copy: every entry that carries a stamp gets
// this one. Loading a gym is a choice made now, and a stale stamp would let the other gym's copy
// win a sync with it.
function restamp(k, v, now) {
  if (!STAMPED.has(k)) return clone(v)
  const out = {}
  for (const [key, e] of Object.entries(v)) out[key] = isMap(e) && '_ts' in e ? { ...clone(e), _ts: now } : clone(e)
  return out
}

// Key by key, the two copies brought into one, which both then hold. An entry only one side has
// stays, and one both hold alike keeps the top-level stamp. Of one both have and hold differently, the gym's own stays when the top-level one was only
// loaded (it carries the stamp of the switch, `loaded`), else the one edited last; a tie keeps the
// top-level one.
function settleByKey(top, own, loaded) {
  const out = clone(top)
  for (const k of Object.keys(own)) {
    if (!(k in top)) { out[k] = clone(own[k]); continue }
    if (sameEntry(top[k], own[k])) continue
    const ts = stampOf(top[k]), ps = stampOf(own[k])
    if (ps > ts) out[k] = clone(own[k])
    // Loaded, not edited: the gym's list, still under the stamp of the switch that chose the gym.
    else if (loaded > 0 && ts === loaded) out[k] = isMap(own[k]) ? { ...clone(own[k]), _ts: ts } : clone(own[k])
  }
  return out
}

// Settles the top-level copy with profile `p` (mutates both): afterwards they are identical, stamps
// included. `prev` is the state before this change.
function settle(S, p, prev) {
  const loaded = loadStamp(S)
  for (const k of INV_KEYS) {
    const top = topOf(S, k), own = norm(p[k])
    if (same(top, own)) continue
    // A list this change edited: the gym takes the copy.
    if (prev && !same(norm(prev[k]), top)) { p[k] = clone(top); continue }
    if (STAMPED.has(k)) {
      const m = settleByKey(top, own, loaded)
      p[k] = m
      if (!same(m, top)) setTop(S, k, clone(m))
      continue
    }
    // The bars carry no stamp of their own: the setting's (`edited`) against the profile field's.
    // A switch stamped the setting with its own time: loaded, not edited.
    const ts = Number(S.edited?.[k]) || 0, ps = Number(p._f?.[k]) || 0
    if (ps > ts || (loaded > 0 && ts === loaded)) setTop(S, k, clone(own))
    else p[k] = clone(top)
  }
}

// The gym's lists become the top-level copy, both stamped `now`. The stamp is always later than
// any the top-level copy carried: an entry loaded under the very stamp it replaces would keep it,
// and miss the time the change gives the switch (stampChange).
function load(S, p, now) {
  let at = Number(now) || 0
  for (const k of STAMPED) for (const e of Object.values(topOf(S, k))) at = Math.max(at, stampOf(e) + 1)
  for (const k of INV_KEYS) {
    const v = restamp(k, norm(p[k]), at)
    p[k] = v
    setTop(S, k, clone(v))
  }
}

// States already settled, so the next change can skip the work when it touched none of this.
const settled = new WeakSet()

/**
 * Keeps the top-level inventories and the gyms' copies in step (see the top of this file), and
 * records on a running session which gym it is done at. Mutates `S`, a draft whose untouched fields
 * may still be `prev`'s own objects: it never writes into those, it replaces them. Returns S.
 */
export function syncGymInventory(S, prev = null, now = Date.now()) {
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
    for (const p of real) for (const k of INV_KEYS) if (!(k in p)) p[k] = clone(topOf(base, k))
    const A = real.find(p => p.id === S.activeEquipId) || null
    const owner = S.invGym != null ? real.find(p => p.id === S.invGym) || null : null
    if (A && S.invGym != null && S.invGym !== A.id) {
      // A list edited in this very change was edited on the copy of the gym it still belonged to.
      if (owner) settle(S, owner, prev)
      load(S, A, now)
      S.invGym = A.id
    } else if (A) {
      if (S.invGym !== A.id) S.invGym = A.id
      settle(S, A, prev)
    } else if (owner) {
      settle(S, owner, prev)
    }
    if (!same(gyms, before)) S.equipProfiles = gyms
  }
  tagSession(S)
  settled.add(S)
  return S
}

/**
 * After the change is stamped (sync-merge.js stampChange, which follows syncGymInventory): the
 * stamps a switch must not leave, taken back, and the ones it must leave, set.
 *   - The gym the top-level copy belongs to holds the same lists under the same stamps (the change
 *     may have lifted the top-level ones to its own time).
 *   - A gym's list that says what it said before the change was not edited by it, whatever its
 *     entries' stamps: the profile field keeps the edit stamp (`_f`) it had. A list the migration
 *     gave the gym, a copy of what every gym starts with, is as old as its last edit says: stamped
 *     as edited now, the lists of a device that updates late would replace every gym's that was
 *     edited since.
 *   - A switch stamps the bars with its own time, like the lists it loaded.
 *   - The gym named for the first time (the update from 1.4.3, the first profile) was not chosen
 *     by a switch: `invGym` keeps the stamp it had, none as a rule.
 * Mutates and returns `S`; `prev` is the state before the change.
 */
export function keepGymStamps(S, prev) {
  if (!S || typeof S !== 'object' || !gymsOf(S).length) return S
  if (prev && S.equipProfiles === prev.equipProfiles && S.invGym === prev.invGym && INV_KEYS.every(k => S[k] === prev[k])) return S
  const gyms = clone(list(S.equipProfiles))
  const owner = S.invGym != null ? gyms.find(p => p && p.id === S.invGym) : null
  if (owner) for (const k of STAMPED) {
    const top = topOf(S, k)
    if (k in owner && !same(top, owner[k]) && alike(k, top, norm(owner[k]))) owner[k] = clone(top)
  }
  const was = new Map(list(prev?.equipProfiles).filter(p => p && p.id != null).map(p => [p.id, p]))
  for (const p of gyms) {
    const q = p && was.get(p.id)
    if (!q) continue
    for (const k of INV_KEYS) {
      // What the gym held before: its own list, or (the migration) the lists every gym starts with.
      if (!(k in p) || (k in q && !STAMPED.has(k)) || !alike(k, norm(p[k]), k in q ? norm(q[k]) : topOf(prev, k))) continue
      const had = isMap(q._f) ? q._f[k] : undefined
      // A field the gym lost to a replaced backup keeps that stamp when it is the later one.
      const at = k in q ? had : Math.max(Number(had) || 0, editedAt(prev, k)) || undefined
      if ((isMap(p._f) ? p._f[k] : undefined) === at) continue
      const f = { ...(isMap(p._f) ? p._f : {}) }
      if (at == null) delete f[k]; else f[k] = at
      if (Object.keys(f).length) p._f = f; else delete p._f
    }
  }
  if (!same(gyms, S.equipProfiles)) S.equipProfiles = gyms
  const at = Number(S.edited?.invGym) || 0
  if (!prev || S.invGym == null || S.invGym === prev.invGym || !at) return S
  if (prev.invGym != null) {
    if (S.edited.barDefaults !== at) S.edited = { ...S.edited, barDefaults: at }
    return S
  }
  const { invGym: _named, ...edited } = S.edited
  const had = Number(prev.edited?.invGym) || 0
  S.edited = had ? { ...edited, invGym: had } : edited
  return S
}

/**
 * After a merge of two copies (useStore mergeInto): the top-level lists settled with the active
 * gym's own, so what the screens read and what is pushed is that gym's. A list the gym's own copy
 * takes from the top-level one is stamped as edited at `now` there, a time after every stamp in
 * `S`. Only when the top-level copy is the active gym's already: a gym that has yet to be loaded
 * (an older app switched the profile) is left to the next change, which stamps the load. Mutates
 * and returns `S`.
 */
export function settleGyms(S, now = Date.now()) {
  if (!S || typeof S !== 'object' || S.invGym == null || S.invGym !== S.activeEquipId) return S
  const gyms = clone(list(S.equipProfiles))
  const A = gyms.find(p => p && p.id === S.invGym)
  if (!A || INV_KEYS.some(k => !(k in A))) return S
  const was = clone(A)
  settle(S, A, null)
  for (const k of INV_KEYS) if (!alike(k, norm(was[k]), norm(A[k]))) stampField(A, k, now)
  if (!same(gyms, S.equipProfiles)) S.equipProfiles = gyms
  return S
}

/**
 * A restored backup's settings are the latest choice on every device, stamped `now`
 * (sync-merge.js stampRestore): the gym in use and the bars among them. Like a switch to that gym,
 * the restore stamps its lists with that time, and the gym's own copy takes the restored lists as
 * an edit of the same time. So a list another device loaded at another gym before the restore does
 * not come in under the restored gym, and an older edit of the gym on another device does not take
 * the restore back. A backup from before 1.4.4 names no gym and is left to the first change.
 * Mutates and returns `S`.
 */
export function restoreGym(S, now) {
  if (!S || typeof S !== 'object' || S.invGym == null) return S
  const gyms = clone(list(S.equipProfiles))
  const p = gyms.find(g => g && g.id === S.invGym)
  if (!p) return S
  for (const k of INV_KEYS) {
    const top = restamp(k, topOf(S, k), now)
    setTop(S, k, top)
    p[k] = clone(top)
    stampField(p, k, now)
  }
  S.equipProfiles = gyms
  return S
}

// A live session remembers the gym it is done at (`active.gym`), and so does the workout it is
// saved as (lib/finish-workout.js): its plate lines read that gym's plates when it is edited later.
// A past workout logged after the fact, or one being edited, keeps what it had.
function tagSession(S) {
  const a = S.active
  if (!isMap(a) || a.editingWorkoutId || a.backfill || 'gym' in a) return
  const g = activeGym(S)
  if (!g) return
  S.active = { ...a, gym: { id: g.id, name: gymLabel(g) } }
}

/**
 * Makes gym `id` the active one: the current copy is settled with the gym it came from, the new
 * gym's comes in. Mutates S (inside an update). False when there is no such gym or it is active
 * already. A list edited in the same update goes in first only if the edit is stamped (plates,
 * dumbbells, stacks): edit the bars in an update of their own. And one edited after the switch in
 * the same update carries the stamp of the switch, so it counts as loaded: edit in the next.
 */
export function switchGym(S, id, now = Date.now()) {
  const gyms = clone(list(S.equipProfiles))
  const to = gyms.find(p => p && p.id === id)
  if (!to) return false
  const fromId = S.invGym != null ? S.invGym : S.activeEquipId
  if (fromId === id && S.activeEquipId === id) return false
  // The lists are this gym's already (an older app moved the profile away from it): nothing comes
  // in, so nothing is stamped as loaded.
  if (fromId === id) {
    S.activeEquipId = id
    if (isMap(S.active) && !S.active.editingWorkoutId && !S.active.backfill) S.active = { ...S.active, gym: { id: to.id, name: gymLabel(to) } }
    return true
  }
  const from = gyms.find(p => p && p.id === fromId)
  for (const k of INV_KEYS) if (!(k in to)) to[k] = clone(topOf(S, k))
  // What a sync left unsettled is settled first: a list that was only loaded must not go back
  // over the newer one its gym got from another device.
  if (from) { for (const k of INV_KEYS) if (!(k in from)) from[k] = clone(topOf(S, k)); settle(S, from, null) }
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
export function copyInventory(S, fromId, kind, { exId = null, now = Date.now() } = {}) {
  const from = gymsOf(S).find(p => p.id === fromId)
  if (!from || !INV_KEYS.includes(kind)) return false
  if (exId != null) {
    const e = norm(from.stackWeights)[exId]
    const next = { ...topOf(S, 'stackWeights') }
    next[exId] = isMap(e) ? { ...clone(e), _ts: now } : { _ts: now }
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
export function gymView(S, gymId) {
  if (gymId == null || gymId === S?.activeEquipId) return S
  const g = gymsOf(S).find(p => p.id === gymId)
  if (!g) return S
  const out = { ...S }
  for (const k of INV_KEYS) if (k in g) out[k] = g[k]
  return out
}

/** Whether gym `id` holds a machine stack for exercise `exId` (for the stack editor's "Copy from"). */
export const gymHasStack = (S, id, exId) => {
  const e = norm(gymsOf(S).find(p => p.id === id)?.stackWeights)[exId]
  return isMap(e) && Array.isArray(e.weights) && e.weights.length > 0
}

const tidy = w => Math.round(w * 1000) / 1000
/**
 * After a switch mid-workout: every set not done yet moved onto what the new gym has, the heaviest
 * load at or under the planned one that its plates, dumbbells or the machine's stack make (the
 * drop-set grid, lib/plates.js dropGrid). Exercises that the inventory does not touch, sets already
 * done and exercises kept in a unit of their own stay as they are. Mutates S.active (a draft's);
 * returns how many sets moved.
 */
export function reRoundOpenSets(S) {
  const a = S?.active
  if (!isMap(a) || !Array.isArray(a.entries)) return 0
  let moved = 0
  const entries = a.entries.map(e => {
    if (!e || !Array.isArray(e.sets)) return e
    const cfg = { ...(e.target || {}), id: e.id }
    if (modeOf(cfg) !== 'reps' || exConverted(S, e.id)) return e
    const grid = dropGrid(S, cfg)
    if (typeof grid !== 'function') return e
    const snap = w => {
      const v = Number(w)
      if (!(v > 0)) return w
      const n = tidy(Number(grid(v)))
      return Number.isFinite(n) && n > 0 ? n : w
    }
    let touched = false
    const sets = e.sets.map(s => {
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
  if (moved) S.active = { ...a, entries }
  return moved
}

/** The gym a saved workout was done at, by name, or null (one from before 1.4.4, or no gyms). */
export const workoutGymName = w => (isMap(w?.gym) && String(w.gym.name || '').trim()) || null

/**
 * Where History says a saved workout was done (thanks @lodepav, whose #1097 had the idea):
 * only with two gyms or more, since with one the line would say nothing. A gym renamed since goes
 * by its name now; one deleted since by the name the workout kept. Null otherwise.
 */
export function workoutGymLabel(S, w) {
  const gyms = gymsOf(S)
  if (gyms.length < 2 || !isMap(w?.gym) || w.gym.id == null) return null
  const now = gyms.find(g => g.id === w.gym.id)
  return now ? gymLabel(now) : workoutGymName(w)
}

/**
 * The state the workout screen loads plates from: a saved workout being edited reads the gym it was
 * done at, so its plate lines say what was on the bar there; a live session reads the active gym.
 */
export const sessionGymView = S => (S?.active?.editingWorkoutId && isMap(S.active.gym) ? gymView(S, S.active.gym.id) : S)
