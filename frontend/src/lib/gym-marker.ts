// What a gym's list entry says about itself (#1723).
//
// The plates of a unit, the dumbbells or kettlebells of a unit and a machine's stack are entries with a stamp
// (`_ts`), and the newer stamp wins a sync (sync-merge.js mergeStampedMap). Loading a gym stamps
// its entries with the time of the switch (gym-inventory.js load), so a list that was only loaded
// looked like one edited then, and beat an edit another device had made to that gym in between.
// And the working copy is one list for whichever gym is in use, so two devices at different gyms
// put each other's entries into it.
//
// So an entry written by this app also says when its content was last edited, and at which gym:
//
//   { unit, weights, _ts, _l: [stamp, editedAt, gymId] }
//
// `_l` counts only while its first number is the entry's own `_ts`. Whatever stamps the entry
// again without knowing the marker (an older app's edit or switch, a restore, the server) leaves
// the two apart, and the entry is read as edited at `_ts`, as it always was. Two entries of the
// same gym that both carry a marker in force are compared by when they were edited; every other
// pair by `_ts`, the rule from before the marker.
import type { Bag, BarsTime, GymDoc, GymSlot, MarkedEntry, Gym } from '../types/sync.ts'

const isMap = (v: unknown): v is Bag => !!v && typeof v === 'object' && !Array.isArray(v)
const list: { <T>(v: T[] | null | undefined): T[]; (v: unknown): unknown[] } = (v: unknown) => (Array.isArray(v) ? v : [])
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)))
const stampOf = (v: unknown): number => (isMap(v) ? Number(v._ts) || 0 : 0)

/** The gym lists whose entries carry their own stamp. */
export const MARKED: string[] = ['plates', 'dumbbells', 'kettlebells', 'stackWeights']

/** Whether the entry's marker is in force. */
export const marked = (e: unknown): e is MarkedEntry => isMap(e) && e._ts != null && Array.isArray(e._l) && e._l.length === 3 && e._l[0] === e._ts
/** Whether the entry says it is gym `gym`'s. */
export const known = (e: unknown, gym: unknown): e is MarkedEntry => gym != null && marked(e) && e._l[2] === gym
/** Whether the entry says it is another gym's. */
export const foreign = (e: unknown, gym: unknown): e is MarkedEntry => marked(e) && e._l[2] != null && e._l[2] !== gym
/** When the entry's content was last edited: what the marker says, else its stamp. */
export const editedAt = (e: unknown): number => (marked(e) ? Number(e._l[1]) || 0 : stampOf(e))
/** The entry without its stamp and marker. */
export const bare = (e: unknown): Bag => { if (!isMap(e)) return e as Bag; const { _ts, _l, ...rest } = e; return rest }
export const sameContent = (a: unknown, b: unknown): boolean => JSON.stringify(bare(a)) === JSON.stringify(bare(b))
/** The entry as gym `gym`'s under stamp `at`, still saying when its content was edited. */
export const under = (e: unknown, at: number, gym: unknown): MarkedEntry => ({ ...clone(bare(e)), _ts: at, _l: [at, editedAt(e), gym] })

/**
 * Another gym's entry in the working copy of a gym that has none under that key: it stays as an
 * emptied one, the form the app itself writes for "none listed" (lib/dumbbells.js, lib/kettlebells.ts,
 * lib/plates.js),
 * never edited here. Taking the key out would let an older copy of it come back with the next
 * sync, since nothing records it gone.
 */
export const gone = (k: string, key: string, e: unknown, gym: unknown): MarkedEntry => ({ ...emptied(k, key), _ts: stampOf(e), _l: [stampOf(e), 0, gym] })
const emptied = (k: string, key: string): Bag => (k !== 'dumbbells' && k !== 'kettlebells' ? {} : key === 'none' ? { on: false } : k === 'kettlebells' ? { bells: [] } : { weights: [] })

/** The entry as the gym it has always been at takes it over: its own, edited when its stamp says. */
export const adopted = (e: unknown, gym: unknown): unknown => (isMap(e) ? { ...clone(bare(e)), _ts: stampOf(e), _l: [stampOf(e), stampOf(e), gym] } : clone(e))
/**
 * The entry as a gym starts with it: the lists in use when it had none. One that says where it is
 * from was never edited at this gym. One that says nothing is from before gyms had lists of their
 * own, when an edit was an edit of every gym: it keeps its time.
 */
export const seeded = (e: unknown, gym: unknown): unknown => (isMap(e) ? { ...clone(bare(e)), _ts: stampOf(e), _l: [stampOf(e), marked(e) ? 0 : stampOf(e), gym] } : clone(e))

// ---- "Your bars" (barDefaults) is one value with one stamp, not a map of stamped entries: the
// working copy's is `edited.barDefaults`, a gym's is its `_f.barDefaults`. Its marker sits beside
// it and says the same two things: `S.barsAt = [stamp, editedAt, gymId]` for the working copy,
// `gym.barsAt = [stamp, editedAt]` for a gym. As with an entry it counts only while its stamp is
// the value's own, so an app that knows nothing of it leaves a value read by its stamp, as before.
const barStamp = (S: GymDoc | null | undefined): number => Number(S?.edited?.barDefaults) || 0
const gymBarStamp = (p: GymSlot): number => Number(p?._f?.barDefaults) || 0
const topMark = (S: GymDoc | null | undefined): unknown[] | null => (Array.isArray(S?.barsAt) && S.barsAt.length === 3 && S.barsAt[0] === barStamp(S) ? S.barsAt : null)
/** When the working copy's bars were edited, and the gym they are of (undefined: it does not say). */
export const barsOf = (S: GymDoc | null | undefined): BarsTime => { const m = topMark(S); return m ? { at: Number(m[1]) || 0, gym: m[2] } : { at: barStamp(S), gym: undefined } }
/** Whether a gym says when its own bars were edited: its stamp alone may be a first fill or a load. */
export const gymBarsSaid = (p: GymSlot): p is Gym & { barsAt: unknown[] } => Array.isArray(p?.barsAt) && p.barsAt.length === 2 && p.barsAt[0] === gymBarStamp(p)
/** When a gym's own bars were edited (its stamp, where it does not say). */
export const gymBarsAt = (p: GymSlot): number => (gymBarsSaid(p) ? Number(p.barsAt[1]) || 0 : gymBarStamp(p))
const sameBars = (a: unknown, b: unknown): boolean => JSON.stringify(isMap(a) ? a : {}) === JSON.stringify(isMap(b) ? b : {})
const setBars = (S: GymDoc, v: unknown): void => { if (isMap(v) && Object.keys(v).length) S.barDefaults = clone(v); else delete S.barDefaults }

/**
 * The bars' share of mergeGymLists. A gym's bars are one field, so the copy with the newer stamp
 * won whole: where both sides say when theirs were edited and the other was edited later, it goes
 * back. Then the working copy of the gym in use: bars of another gym, or ones loaded stale, give
 * way to the gym's own.
 */
function mergeGymBars(out: GymDoc & { equipProfiles: Gym[] }, a: GymDoc | null | undefined, b: GymDoc | null | undefined): void {
  const sides = [a, b].map(S => new Map<unknown, Gym>(list(S?.equipProfiles).filter(p => p && p.id != null).map(p => [p.id, p])))
  // The marker goes with the bars it is of. The two are separate fields, each merged by its own
  // stamp, and a marker written again over bars that stayed as they were (levelBars) has the
  // later one: the merge then puts one copy's bars under the other's marker. That marker either
  // no longer counts, and the bars say nothing of when or where they were edited, or (two copies
  // with different bars under one stamp) it counts and says it of the wrong bars. So where the
  // marker that came through is not one of a copy that holds these very bars, it is that copy's.
  const same = (x: unknown, y: unknown): boolean => JSON.stringify(x ?? null) === JSON.stringify(y ?? null)
  const marker = (has: { barsAt?: unknown }[], mine: unknown): unknown => (!has.length || has.some(o => same(o.barsAt, mine)) ? mine : has[0]!.barsAt)
  out.equipProfiles = out.equipProfiles.map(p => {
    if (!p || p.id == null) return p
    const has = sides.map(side => side.get(p.id)).filter(o => o && gymBarStamp(o) === gymBarStamp(p) && sameBars(o.barDefaults, p.barDefaults))
    const m = marker(has as Gym[], p.barsAt)
    if (same(m, p.barsAt)) return p
    const { barsAt, ...q } = p
    return m === undefined ? q : { ...q, barsAt: clone(m) }
  })
  const m = marker([a, b].filter(S => S && barStamp(S) === barStamp(out) && sameBars(S.barDefaults, out.barDefaults)) as GymDoc[], out.barsAt)
  if (!same(m, out.barsAt)) { if (m === undefined) delete out.barsAt; else out.barsAt = clone(m) }
  out.equipProfiles = out.equipProfiles.map(p => {
    if (!p || p.id == null || !gymBarsSaid(p)) return p
    let q = p
    for (const side of sides) {
      const o = side.get(p.id)
      if (!o || !gymBarsSaid(o) || !('barDefaults' in o)) continue
      // The same bars edited later still count as edited then: left at the earlier time, an edit
      // made in between would go back over them at the next merge, or not, by the order of merging.
      if (gymBarsAt(o) > gymBarsAt(q)) q = { ...q, barDefaults: clone(o.barDefaults), barsAt: [gymBarStamp(p), gymBarsAt(o)] }
    }
    return q
  })
  // `top` below is only set where `g` is a gym.
  const g = (out.invGym != null && out.equipProfiles.find(p => p && p.id === out.invGym)) as Gym
  const top = g && 'barDefaults' in g ? barsOf(out) : null
  if (top && top.gym !== undefined && !sameBars(out.barDefaults, g.barDefaults) && (top.gym !== g.id || (gymBarsSaid(g) && gymBarsAt(g) > top.at))) {
    setBars(out, g.barDefaults)
    out.barsAt = [barStamp(out), gymBarsAt(g), g.id]
  }
}

/**
 * After a restore (sync-merge.js stampRestore): the working copy is the list of the gym in use,
 * whatever gym its entries were loaded at. A backup merged in while this device stood at another
 * gym joins the two working copies, and what the user is then shown is that gym's list, as it was
 * before the entries said where they were from. Mutates `S`.
 */
export function ownTop(S: GymDoc): GymDoc {
  const g = S?.invGym != null ? S.invGym : S?.activeEquipId
  if (g != null) for (const k of MARKED) {
    if (!isMap(S[k])) continue
    for (const [key, e] of Object.entries(S[k])) if (foreign(e, g)) S[k][key] = { ...e, _l: [e._l[0], e._l[1], g] }
  }
  return S
}

/**
 * After a restore that replaces (sync-merge.js stampReplace, which stamps what differs with `now`):
 * a gym's list the restore put back is edited now, entry by entry, and so are the entries of the
 * working copy it stamped. An edit made before the restore then stays out, one made after it wins.
 * Mutates `S`.
 */
export function markRestored(S: GymDoc, now: number): GymDoc {
  // A backup from before gyms had lists of their own: its one list is every gym's, put back now.
  // Left to the next change it would be a gym's first lists, which give way to any older entry.
  const gyms = list(S?.equipProfiles).filter(p => p && p.id != null)
  const at = S?.invGym != null ? S.invGym : S?.activeEquipId
  for (const k of MARKED) {
    const bareGyms = gyms.filter(p => !(k in p))
    if (!bareGyms.length || !isMap(S[k])) continue
    const put = (gym: unknown) => Object.fromEntries(Object.entries(S[k] as Bag).map(([key, e]) => [key, isMap(e) && e._ts != null ? { ...bare(e), _ts: now, _l: [now, now, gym] } : clone(e)]))
    for (const p of bareGyms) { p[k] = put(p.id); p._f = { ...(isMap(p._f) ? p._f : {}), [k]: now } }
    if (at != null) S[k] = put(at)
  }
  for (const p of list(S?.equipProfiles)) {
    if (!p || p.id == null) continue
    for (const k of MARKED) {
      if (!isMap(p[k]) || Number(p._f?.[k]) !== now) continue
      p[k] = Object.fromEntries(Object.entries(p[k]).map(([key, e]) => [key, isMap(e) && e._ts != null ? { ...bare(e), _ts: now, _l: [now, now, p.id] } : e]))
    }
  }
  const g = S?.invGym != null ? S.invGym : S?.activeEquipId
  if (g != null) for (const k of MARKED) {
    if (!isMap(S[k])) continue
    for (const [key, e] of Object.entries(S[k])) if (isMap(e) && stampOf(e) === now && !marked(e)) S[k][key] = { ...bare(e), _ts: now, _l: [now, now, g] }
  }
  // The bars the restore put back are edited now too. Their marker came with the backup and says
  // the stamp they had there, so it no longer counted, and bars a device then loaded stale went
  // back over them.
  // A backup from before gyms had bars of their own: its bars are every gym's, as its lists are.
  for (const p of gyms) {
    if ('barDefaults' in p) continue
    p.barDefaults = isMap(S.barDefaults) ? clone(S.barDefaults) : {}
    p._f = { ...(isMap(p._f) ? p._f : {}), barDefaults: now }
  }
  for (const p of gyms) {
    if (gymBarStamp(p) !== now || gymBarsSaid(p)) continue
    p.barsAt = [now, now]
    p._f = { ...p._f, barsAt: now }
  }
  if (g != null && barStamp(S) === now && !topMark(S)) {
    S.barsAt = [now, now, g]
    if (isMap(S.edited)) S.edited = { ...S.edited, barsAt: now }
  }
  return S
}

/**
 * After a backup was merged in ("Merge them in", store importBackup): the merge keeps the backup's
 * equipment with the stamps it was saved under, older than any edit made since, so the next merge
 * with a copy that holds such an edit took it back out. What the backup put back is edited now:
 * an entry of a gym's list, or a gym's bars, that is the backup's own and that one of `others`
 * (this device's copy and the server's, as they were) held differently or not at all, and the same
 * of the working copy, which goes with the list of the gym in use. What the backup left as it was
 * keeps its time, and so does what it never held: a gym from after the backup comes through the
 * merge from the live copies, and stamping it now would put this device's copy over an edit
 * another device has since pushed. Mutates `S`.
 */
export function markPutBack(S: GymDoc, others: (GymDoc | null | undefined)[], now: number, backup: GymDoc | null | undefined): GymDoc {
  const was = list(others).filter(Boolean) as GymDoc[]
  const put = (e: Bag, gym: unknown) => ({ ...clone(bare(e)), _ts: now, _l: [now, now, gym] })
  // Held differently or not at all: a copy without the list holds no entry of it.
  const differs = (m: unknown, key: string, e: unknown) => !isMap(m) || !sameContent(m[key], e)
  for (const p of list(S?.equipProfiles)) {
    if (!p || p.id == null) continue
    const from = list(backup?.equipProfiles).find(q => q && q.id === p.id)
    const old = was.map(o => list(o.equipProfiles).find(q => q && q.id === p.id)).filter(Boolean) as Gym[]
    if (!from || !old.length) continue
    const f = { ...(isMap(p._f) ? p._f : {}) }
    let moved = false
    for (const k of MARKED) {
      if (!isMap(p[k]) || !isMap(from[k])) continue
      for (const [key, e] of Object.entries(p[k])) {
        if (!isMap(e) || !(key in from[k]) || !sameContent(from[k][key], e) || !old.some(q => differs(q[k], key, e))) continue
        p[k][key] = put(e, p.id); f[k] = now; moved = true
      }
    }
    if ('barDefaults' in p && 'barDefaults' in from && sameBars(from.barDefaults, p.barDefaults) && old.some(q => 'barDefaults' in q && !sameBars(q.barDefaults, p.barDefaults))) { f.barDefaults = f.barsAt = now; p.barsAt = [now, now]; moved = true }
    if (moved) { p._f = f; p._ts = Math.max(Number(p._ts) || 0, now) }
  }
  const g = S?.invGym != null ? S.invGym : S?.activeEquipId
  const own = g != null && list(S.equipProfiles).find(p => p && p.id === g)
  if (g != null) for (const k of MARKED) {
    if (!isMap(S[k])) continue
    for (const [key, e] of Object.entries(S[k])) {
      if (!isMap(e)) continue
      const mine = own && isMap(own[k]) ? own[k][key] : undefined
      if (isMap(mine) && mine._ts != null && sameContent(mine, e)) { if (stampOf(mine) === now) S[k][key] = clone(mine) }
      else if (isMap(backup?.[k]) && key in backup[k] && sameContent(backup[k][key], e) && was.some(o => differs(o[k], key, e))) S[k][key] = put(e, g)
    }
  }
  return S
}

/**
 * After two copies merged into `out` (sync-merge.js mergeStates): a gym's list is one field of its
 * profile and came whole from the copy that wrote the field last, which a switch does too, and the
 * first change after the update (it gives every gym the lists in use). Entry by entry, where both
 * copies hold one that says it is this gym's, the one edited last stays. Then the working copy of the gym in use: an entry that says it is another gym's gives
 * way to this gym's (or goes, where this gym has none), and one loaded stale to the gym's newer
 * one. Mutates `out`.
 */
export function mergeGymLists(out: GymDoc, a: GymDoc | null | undefined, b: GymDoc | null | undefined): GymDoc {
  const gyms = list(out?.equipProfiles)
  if (!gyms.length) return out
  const by = (S: GymDoc | null | undefined) => new Map<unknown, Gym>(list(S?.equipProfiles).filter(p => p && p.id != null).map(p => [p.id, p]))
  const A = by(a), B = by(b)
  out.equipProfiles = gyms.map(p => {
    const x = p && p.id != null && A.get(p.id), y = x && B.get(p.id)
    if (!y) return p
    let q = p
    for (const k of MARKED) {
      if (!isMap(p[k])) continue
      let m: Bag | null = null
      // An entry the list that came through does not hold at all: was it dropped (a copy from
      // another gym and a restore replace the whole list), or did that copy never see it? A list
      // replaced whole is as old as the replacement in every entry, so an entry edited at this gym
      // after the oldest of them was not dropped by it, and goes in. That reading needs the list to
      // account for the field's own time: where the field was written later than any entry says
      // (an app without the marker restored it, or gave the gym its first lists), nothing goes in,
      // as before.
      const all = Object.values(p[k]).filter(e => isMap(e) && e._ts != null)
      const field = Number(p._f?.[k]) || 0
      const told = all.length && (all.every(e => known(e, p.id)) || Math.max(...all.map(stampOf)) >= field)
      const last = told ? Math.min(...all.map(editedAt)) : Math.max(field, ...all.map(editedAt))
      for (const side of [x, y] as Gym[]) {
        if (!isMap(side[k])) continue
        for (const [key, e] of Object.entries(side[k])) {
          if (!known(e, p.id)) continue
          const list = m || p[k]
          if (key in list ? known(list[key], p.id) && editedAt(e) > editedAt(list[key]) : !(key in p[k]) && editedAt(e) > last) (m ||= { ...p[k] })[key] = clone(e)
        }
      }
      if (m) q = { ...q, [k]: m }
    }
    return q
  })
  const g = out.invGym != null && out.equipProfiles.find(p => p && p.id === out.invGym)
  if (g) for (const k of MARKED) {
    if (!isMap(out[k]) || !isMap(g[k])) continue
    let m: Bag | null = null
    for (const [key, top] of Object.entries(out[k])) {
      const own = g[k][key]
      if (foreign(top, g.id)) {
        m ||= { ...out[k] }
        if (key in g[k]) m[key] = under(own, Math.max(stampOf(own), stampOf(top)), g.id)
        else m[key] = gone(k, key, top, g.id)
      } else if (known(top, g.id) && known(own, g.id) && editedAt(own) > editedAt(top)) {
        (m ||= { ...out[k] })[key] = under(own, Math.max(stampOf(own), stampOf(top)), g.id)
      }
    }
    // An entry of this gym the working copy does not hold at all (the merge above put it back,
    // or this copy loaded the list before the entry was added) comes in. Left out, the next edit
    // of another entry would write the working copy over the gym's list and take it out again.
    for (const [key, own] of Object.entries(g[k])) if (!(key in out[k]) && known(own, g.id)) (m ||= { ...out[k] })[key] = clone(own)
    if (m) out[k] = m
  }
  mergeGymBars(out as GymDoc & { equipProfiles: Gym[] }, a, b)
  return out
}
