// @vitest-environment happy-dom
/* A gym switch is not an edit of the gym's lists (#1723). Switching stamps the working copy with
   the time of the switch (lib/gym-inventory.js load), and on a device that had not synced yet that
   stamp carried an older copy of the list over the edit another device made at that gym. An entry
   now says when its content was edited and at which gym (lib/gym-marker.js), and where two entries
   both say so, that decides. */
import { describe, expect, it } from 'vitest'
import { DEF } from '../store/useStore.js'
import { syncGymInventory, switchGym, copyInventory } from './gym-inventory.ts'
import { marked, known, foreign, editedAt, bare, under, seeded, adopted, mergeGymLists, markRestored, markPutBack, barsOf, gymBarsSaid, gymBarsAt } from './gym-marker.ts'
import { mergeStates, stampChange, stampRestore, stampReplace, highestStamp, keepReset } from './sync-merge.ts'

const clone = o => JSON.parse(JSON.stringify(o))
const gym = (S, id) => S.equipProfiles.find(p => p.id === id)
// One change the way the store makes it (useStore update): mutate, settle the gyms, stamp.
const change = (prev, fn, wall) => { const S = clone(prev), now = Math.max(wall, highestStamp(prev) + 1); fn(S); syncGymInventory(S, prev, now); S._ts = stampChange(prev, S, now); return S }
// A change by an app from before the marker (1.4.4 to 1.4.6): the same, and the entries it stamps
// carry no marker in force.
const oldChange = (prev, fn, now) => { const S = change(prev, fn, now); for (const k of ['plates', 'dumbbells', 'kettlebells', 'stackWeights']) for (const e of Object.values(S[k] || {})) delete e._l; for (const p of S.equipProfiles) for (const k of ['plates', 'dumbbells', 'kettlebells', 'stackWeights']) for (const e of Object.values(p[k] || {})) delete e._l; return S }
// A change that has nothing to do with the gyms.
const idle = (S, now) => change(S, s => { s.restSec = (s.restSec || 60) + 1 }, now)
const sync = (mine, theirs) => Object.assign(clone(DEF), mergeStates(mine, theirs))

// Each list with its own stamp: how a screen writes one entry of it at `ts`, and how to read it back.
const KINDS = {
  dumbbells: {
    set: (S, v, ts, key = 'kg') => { S.dumbbells = { ...S.dumbbells, [key]: { weights: v, _ts: ts } } },
    get: (inv, key = 'kg') => inv.dumbbells?.[key]?.weights,
    other: 'lb', home: [5, 10, 15, 20], big: [10, 20, 30], more: [10, 20, 30, 40], side: [15, 25],
  },
  // Kettlebells (lib/kettlebells.ts): a count per size, per unit, the same stamped shape.
  kettlebells: {
    set: (S, v, ts, key = 'kg') => { S.kettlebells = { ...S.kettlebells, [key]: { bells: v, _ts: ts } } },
    get: (inv, key = 'kg') => inv.kettlebells?.[key]?.bells,
    other: 'lb',
    home: [{ w: 12, n: 1 }, { w: 16, n: 2 }],
    big: [{ w: 16, n: 2 }, { w: 24, n: 2 }],
    more: [{ w: 16, n: 2 }, { w: 24, n: 2 }, { w: 32, n: 1 }],
    side: [{ w: 35, n: 2 }],
  },
  plates: {
    set: (S, v, ts, key = 'kg') => { S.plates = { ...S.plates, [key]: { ...v, _ts: ts } } },
    get: (inv, key = 'kg') => { const e = inv.plates?.[key]; if (!e) return undefined; const { _ts, _l, ...counts } = e; return counts },
    other: 'lb', home: { 20: 2, 10: 2 }, big: { 20: 4, 10: 2 }, more: { 25: 2, 20: 4, 10: 2 }, side: { 45: 2 },
  },
  stackWeights: {
    set: (S, v, ts, key = 'm1') => { S.stackWeights = { ...S.stackWeights, [key]: { unit: 'kg', weights: v, _ts: ts } } },
    get: (inv, key = 'm1') => inv.stackWeights?.[key]?.weights,
    other: 'm2', home: [5, 10], big: [10, 20, 30], more: [10, 20, 30, 40], side: [7, 14],
  },
}
const entry = (inv, kind, key) => inv[kind]?.[key ?? (kind === 'stackWeights' ? 'm1' : 'kg')]

// Both devices agree: Home gym is active, Big gym holds its own list (edited there at 2001).
function agreed(K) {
  const start = { ...clone(DEF), unit: 'kg', _ts: 100, equipProfiles: [
    { id: 'home', name: 'Home gym', equipment: ['dumbbell'], accV: 2, _ts: 10 },
    { id: 'big', name: 'Big gym', equipment: ['dumbbell'], accV: 2, _ts: 11 },
  ], activeEquipId: 'home' }
  K.set(start, K.home, 51)
  let S = syncGymInventory(start, null, 1000)
  S._ts = stampChange(null, S, 1000)
  S = change(S, s => { switchGym(s, 'big', 2000) }, 2000)
  S = change(S, s => { K.set(s, K.big, 2001) }, 2001)
  return change(S, s => { switchGym(s, 'home', 2100) }, 2100)
}

describe.each(Object.keys(KINDS))('a gym switch on a device that has not synced: %s', kind => {
  const K = KINDS[kind]
  const top = (S, key) => K.get(S, key), at = (S, id, key) => K.get(gym(S, id), key)
  // Device B goes to Big gym, edits the list at 3001 and syncs: the server has it.
  const edited = base => {
    let B = change(base, s => { switchGym(s, 'big', 3000) }, 3000)
    return change(B, s => { K.set(s, K.more, 3001) }, 3001)
  }

  it('keeps the list the other device edited at that gym, in the working copy and in the gym', () => {
    const base = agreed(K), server = edited(base)
    // Device A has not pulled; it switches to Big gym later and syncs.
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    expect(top(A)).toEqual(K.big)
    const merged = sync(A, server)
    expect(top(merged)).toEqual(K.more)
    expect(at(merged, 'big')).toEqual(K.more)
    expect(at(merged, 'home')).toEqual(K.home)
  })

  it('whichever of the two the merge calls the newer copy', () => {
    const base = agreed(K), server = edited(base)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    for (const merged of [sync(A, server), sync(server, A)]) {
      expect(top(merged)).toEqual(K.more)
      expect(at(merged, 'big')).toEqual(K.more)
    }
  })

  it('still does after changes that have nothing to do with the gym, and after the other device pulls', () => {
    const base = agreed(K), server = edited(base)
    let A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    A = idle(A, 4100)
    let merged = idle(sync(A, server), 4200)
    merged = idle(merged, 4300)
    expect(top(merged)).toEqual(K.more)
    expect(at(merged, 'big')).toEqual(K.more)
    // B, with nothing of its own to send, takes that copy and makes a change of its own.
    const B = idle(clone(merged), 4400)
    expect(top(B)).toEqual(K.more)
    expect(at(B, 'big')).toEqual(K.more)
  })

  it('a round trip away and back is not an edit either: an entry edited before it and one edited elsewhere after it both stay', () => {
    const base = agreed(K)
    // A edits Home gym's list, goes to Big gym and comes back, syncing as it goes.
    let A = change(base, s => { K.set(s, K.more, 5000) }, 5000)
    A = change(A, s => { switchGym(s, 'big', 6000) }, 6000)
    A = change(A, s => { switchGym(s, 'home', 7000) }, 7000)
    // C, at Home gym all along and offline, edits another entry of that list.
    const C = change(base, s => { K.set(s, K.side, 8000, K.other) }, 8000)
    for (const merged of [idle(sync(C, A), 9000), idle(sync(A, C), 9000)]) {
      expect(top(merged)).toEqual(K.more)
      expect(at(merged, 'home')).toEqual(K.more)
      expect(top(merged, K.other)).toEqual(K.side)
      expect(at(merged, 'home', K.other)).toEqual(K.side)
    }
  })

  it('the newer edit wins when both devices edited the gym, the stale switch being the later stamp', () => {
    const base = agreed(K), server = edited(base)
    // A edited Big gym's list earlier (2500, before B's 3001), then left; it comes back unsynced.
    let A = change(base, s => { switchGym(s, 'big', 2400) }, 2400)
    A = change(A, s => { K.set(s, K.side, 2500) }, 2500)
    A = change(A, s => { switchGym(s, 'home', 2600) }, 2600)
    A = change(A, s => { switchGym(s, 'big', 4000) }, 4000)
    const merged = idle(sync(A, server), 4100)
    expect(top(merged)).toEqual(K.more)
    expect(at(merged, 'big')).toEqual(K.more)
  })

  it('a device at another gym does not put its list into this gym', () => {
    const base = agreed(K)
    // A stays at Home gym and edits there; B is at Big gym. B's switch is the later one, so the
    // merged copy is at Big gym, with A's entry of Home gym in the working copy by its stamp.
    const A = change(base, s => { K.set(s, K.more, 3500) }, 3500)
    const B = change(base, s => { switchGym(s, 'big', 3000) }, 3000)
    const B2 = idle(B, 3600)
    const merged = idle(sync(B2, A), 3700)
    expect(merged.activeEquipId).toBe('big')
    expect(top(merged)).toEqual(K.big)
    expect(at(merged, 'big')).toEqual(K.big)
    expect(at(merged, 'home')).toEqual(K.more)
  })

  it('loading stamps the entry with the switch and keeps its edit time and gym', () => {
    const base = agreed(K)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    const e = entry(A, kind)
    expect(e._ts).toBe(4000)
    expect(known(e, 'big')).toBe(true)
    expect(editedAt(e)).toBe(2001)
    expect(entry(gym(A, 'big'), kind)).toEqual(e)
    // An edit says now, at the gym in use.
    const E = change(A, s => { K.set(s, K.more, 4500) }, 4500)
    expect(entry(E, kind)._l).toEqual([4500, 4500, 'big'])
    expect(entry(gym(E, 'big'), kind)).toEqual(entry(E, kind))
  })

  it('an entry stamped by an app that knows no marker is read by its stamp, as before', () => {
    const base = agreed(K)
    // An older app edits Big gym's list at 3001; its entry carries no marker in force.
    let B = change(base, s => { switchGym(s, 'big', 3000) }, 3000)
    B = oldChange(B, s => { K.set(s, K.more, 3001) }, 3001)
    expect(marked(entry(B, kind))).toBe(false)
    // This device edits the same entry later: the later stamp wins, as it always did.
    let A = change(base, s => { switchGym(s, 'big', 3500) }, 3500)
    A = change(A, s => { K.set(s, K.side, 3600) }, 3600)
    const merged = idle(sync(A, B), 3700)
    expect(top(merged)).toEqual(K.side)
    expect(at(merged, 'big')).toEqual(K.side)
  })

  it('settling twice changes nothing, and a list is not rewritten for the order of its keys', () => {
    const base = agreed(K), server = edited(base)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    const merged = idle(sync(A, server), 4100)
    const again = clone(merged)
    syncGymInventory(again, null, 4200)
    expect(again).toEqual(merged)
    // The same entries in another order (a merge lists the keys its own way).
    const turned = clone(merged)
    const zz = under({ _ts: 1 }, 1, 'big')
    turned[kind] = Object.fromEntries(Object.entries({ ...turned[kind], zz }).reverse())
    gym(turned, 'big')[kind] = { ...gym(turned, 'big')[kind], zz }
    const copy = clone(turned)
    syncGymInventory(turned, null, 4300)
    expect(JSON.stringify(turned)).toBe(JSON.stringify(copy))
  })

  // Entries as they come out of a sync, written by hand: which gym they say they are from, when
  // they were edited, and their stamp.
  const lab = (e, stamp, edited, gid) => { e._l = [stamp, edited, gid]; return e }
  const putTop = (S, v, ts, edited, gid, key) => { K.set(S, v, ts, key); lab(S[kind][key ?? (kind === 'stackWeights' ? 'm1' : 'kg')], ts, edited, gid); return S }
  const putGym = (S, id, v, ts, edited, gid, key) => { K.set(gym(S, id), v, ts, key); lab(gym(S, id)[kind][key ?? (kind === 'stackWeights' ? 'm1' : 'kg')], ts, edited, gid); return S }
  const other = K.other
  // Device A switched to Big gym at 4000 without having pulled: Big gym's list, loaded stale.
  const atBig = () => change(agreed(K), s => { switchGym(s, 'big', 4000) }, 4000)
  // Emptied: this gym's, never edited here, and with nothing listed (not the other gym's list relabelled).
  const emptied = e => known(e, 'big') && editedAt(e) === 0 && JSON.stringify(bare(e)) === JSON.stringify(kind === 'dumbbells' ? { weights: [] } : kind === 'kettlebells' ? { bells: [] } : {})

  it('an entry a device at another gym synced in gives way to this gym’s own, whatever settles it', () => {
    const S = putTop(clone(atBig()), K.more, 5000, 4900, 'home')
    const after = idle(S, 6000)
    expect(top(after)).toEqual(K.big)
    expect(at(after, 'big')).toEqual(K.big)
  })

  it('an entry from another gym that this gym has no list for stays as an emptied one, never edited here', () => {
    const S = putTop(clone(atBig()), K.side, 5000, 4900, 'home', other)
    const after = idle(S, 6000)
    expect(entry(after, kind, other)).toBeDefined()
    expect(emptied(entry(after, kind, other))).toBe(true)
    expect(emptied(entry(gym(after, 'big'), kind, other))).toBe(true)
    // The list the other gym had is not this gym's, and this gym's own is as it was.
    expect(top(after)).toEqual(K.big)
    expect(at(after, 'big')).toEqual(K.big)
  })

  it('a merge does not leave another gym’s entry in the working copy: this gym’s own list shows', () => {
    const base = agreed(K)
    const A = change(base, s => { K.set(s, K.more, 3500) }, 3500)
    const B = idle(change(base, s => { switchGym(s, 'big', 3000) }, 3000), 3600)
    for (const merged of [sync(B, A), sync(A, B)]) {
      expect(merged.activeEquipId).toBe('big')
      expect(top(merged)).toEqual(K.big)
      expect(at(merged, 'big')).toEqual(K.big)
    }
  })

  it('a merge keeps another gym’s entry out of the working copy, as an emptied one where this gym has no list', () => {
    const base = agreed(K)
    const A = change(base, s => { K.set(s, K.side, 3500, other) }, 3500)
    const B = idle(change(base, s => { switchGym(s, 'big', 3000) }, 3000), 3600)
    for (const merged of [sync(B, A), sync(A, B)]) {
      expect(merged.activeEquipId).toBe('big')
      expect(emptied(entry(merged, kind, other))).toBe(true)
      expect(top(merged)).toEqual(K.big)
    }
  })

  it('a list loaded stale gives way to the gym’s newer one, and keeps saying when it was edited and where', () => {
    const S = putGym(clone(atBig()), 'big', K.more, 3001, 3001, 'big')
    expect(top(S)).toEqual(K.big)
    const after = idle(S, 6000)
    expect(top(after)).toEqual(K.more)
    expect(at(after, 'big')).toEqual(K.more)
    // What moved into the working copy is still the gym's, edited when it was, under the new stamp.
    const e = entry(after, kind)
    expect(known(e, 'big')).toBe(true)
    expect(editedAt(e)).toBe(3001)
    expect(entry(gym(after, 'big'), kind)).toEqual(e)
  })

  it('two copies that say the same edit time are told apart by their stamps, not moved', () => {
    const S = putGym(clone(atBig()), 'big', K.more, 5000, 2001, 'big')
    expect(editedAt(entry(S, kind))).toBe(2001)
    const after = idle(S, 6000)
    expect(top(after)).toEqual(K.more)
    expect(at(after, 'big')).toEqual(K.more)
  })

  it('an entry settling took from the gym’s list into an empty working copy is read as loaded, not edited now', () => {
    const base = agreed(K)
    // A sync left an entry from an app without the marker in Home gym's list only (stamp 3000).
    const S = clone(base)
    K.set(gym(S, 'home'), K.side, 3000, other)
    const after = idle(S, 6000)
    const e = entry(after, kind, other)
    expect(K.get(after, other)).toEqual(K.side)
    expect(known(e, 'home')).toBe(true)
    expect(editedAt(e)).toBe(3000)
  })

  it('a working copy that only lacks the marker is no reason to rewrite the gym’s list', () => {
    const S = clone(atBig())
    delete entry(S, kind)._l
    const before = clone(gym(S, 'big'))
    const after = idle(S, 6000)
    expect(gym(after, 'big')[kind]).toEqual(before[kind])
    expect(gym(after, 'big')._f?.[kind]).toBe(before._f?.[kind])
  })

  it('a switch away puts a list loaded stale back as the gym’s newer one, not the stale copy', () => {
    const S = putGym(clone(atBig()), 'big', K.more, 3001, 3001, 'big')
    const left = change(S, s => { switchGym(s, 'home', 5000) }, 5000)
    expect(at(left, 'big')).toEqual(K.more)
    expect(top(left)).toEqual(K.home)
  })

  it('a switch away does not give another gym’s entry to the gym being left', () => {
    let S = putTop(clone(atBig()), K.more, 5000, 4900, 'home')
    putTop(S, K.side, 5000, 4900, 'home', other)
    const left = change(S, s => { switchGym(s, 'home', 5100) }, 5100)
    expect(at(left, 'big')).toEqual(K.big)
    expect(entry(gym(left, 'big'), kind, other)).toBeUndefined()
  })

  it('a list is not rewritten for the order of its keys when another entry does need settling', () => {
    const base = agreed(K)
    const S = clone(base)
    // The working copy lists lb before kg, both newer than Home gym's own entries.
    delete S[kind]
    K.set(S, K.more, 6000, other)
    K.set(S, K.big, 6001)
    for (const e of Object.values(S[kind])) delete e._l
    const order = Object.keys(S[kind])
    const after = idle(S, 7000)
    expect(Object.keys(after[kind])).toEqual(order)
    expect(at(after, 'home')).toEqual(K.big)
    expect(at(after, 'home', other)).toEqual(K.more)
  })
})

describe('the marker of a gym list entry', () => {
  it('counts only while its stamp is the entry’s own', () => {
    const e = under({ weights: [5], _ts: 10 }, 20, 'home')
    expect(e).toEqual({ weights: [5], _ts: 20, _l: [20, 10, 'home'] })
    expect(marked(e)).toBe(true)
    expect(known(e, 'home')).toBe(true)
    expect(known(e, 'big')).toBe(false)
    expect(foreign(e, 'big')).toBe(true)
    expect(foreign(e, 'home')).toBe(false)
    expect(editedAt(e)).toBe(10)
    // Stamped again by something that knows no marker: read as edited at the stamp.
    const old = { ...e, _ts: 30 }
    expect(marked(old)).toBe(false)
    expect(known(old, 'home')).toBe(false)
    expect(foreign(old, 'big')).toBe(false)
    expect(editedAt(old)).toBe(30)
    expect(editedAt({ weights: [5], _ts: 7 })).toBe(7)
    expect(editedAt(undefined)).toBe(0)
  })

  it('loaded again keeps the first edit time', () => {
    const e = under(under({ weights: [5], _ts: 10 }, 20, 'home'), 30, 'home')
    expect(e._l).toEqual([30, 10, 'home'])
  })
})

describe('a gym’s lists at a merge', () => {
  const K = KINDS.stackWeights
  const two = () => {
    const base = agreed(K)
    return change(base, s => { K.set(s, K.side, 2200, 'm2') }, 2200)
  }

  it('an entry the list that came through never had goes in when it was edited since', () => {
    const base = two()
    // One tab edits m1 at 5060; another, forked before, added m3 at 5050.
    const A = change(base, s => { K.set(s, K.more, 5060) }, 5060)
    const T = change(base, s => { K.set(s, [1, 2], 5050, 'm3') }, 5050)
    const merged = idle(sync(A, T), 5100)
    expect(K.get(gym(merged, 'home'), 'm3')).toEqual([1, 2])
    expect(K.get(gym(merged, 'home'), 'm1')).toEqual(K.more)
    expect(K.get(merged, 'm3')).toEqual([1, 2])
  })

  it('an entry the surviving list never had goes in before any change settles it, if it was edited after the list’s oldest entry', () => {
    const base = two()
    // One tab edits m1 at 5060; another, forked before, added m3 at 5050. m2 still dates from 2200.
    const A = change(base, s => { K.set(s, K.more, 5060) }, 5060)
    const T = change(base, s => { K.set(s, [1, 2], 5050, 'm3') }, 5050)
    for (const merged of [sync(A, T), sync(T, A)]) {
      expect(K.get(gym(merged, 'home'), 'm3')).toEqual([1, 2])
      expect(K.get(gym(merged, 'home'), 'm1')).toEqual(K.more)
      expect(K.get(gym(merged, 'home'), 'm2')).toEqual(K.side)
    }
  })

  it('an app without the marker that wrote the gym’s list later has it kept as it wrote it', () => {
    const base = two()
    // Another device edits m1 and m2 at 5500. An older app then removes m2 at 5600, and its list of
    // the gym, with no marker, is the later write of that list.
    const N = change(change(base, s => { K.set(s, K.more, 5500) }, 5500), s => { K.set(s, K.big, 5500, 'm2') }, 5500)
    const O = oldChange(base, s => { const { m2, ...rest } = s.stackWeights; s.stackWeights = rest }, 5600)
    for (const merged of [sync(N, O), sync(O, N)]) {
      expect(K.get(gym(merged, 'home'), 'm1')).toEqual(K.home)
      expect(K.get(gym(merged, 'home'), 'm2')).toBeUndefined()
    }
  })

  it('an entry a copy from another gym dropped stays out', () => {
    const base = two()
    // B has an older edit of m2 (3000) that A never saw; A then copies Big gym's stacks over Home's (4000).
    const B = change(base, s => { K.set(s, [9, 18], 3000, 'm2') }, 3000)
    const A = change(base, s => { copyInventory(s, 'big', 'stackWeights', { now: 4000 }) }, 4000)
    expect(K.get(A, 'm2')).toBeUndefined()
    const merged = sync(A, B)
    expect(K.get(gym(merged, 'home'), 'm2')).toBeUndefined()
    expect(K.get(gym(merged, 'home'), 'm1')).toEqual(K.big)
  })

  it('a merge with a preferred side (sign-in, a restore) is left as it was', () => {
    const base = two()
    const server = change(change(base, s => { switchGym(s, 'big', 3000) }, 3000), s => { K.set(s, K.more, 3001) }, 3001)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    const merged = mergeStates(A, server, { prefer: 'a' })
    expect(K.get(merged)).toEqual(K.big)
    expect(K.get(gym(merged, 'big'))).toEqual(K.big)
  })

  it('without gyms, or with a copy that has none, nothing is done', () => {
    const out = { stackWeights: { m1: { weights: [1], _ts: 5 } } }
    expect(mergeGymLists(clone(out), {}, {})).toEqual(out)
    const base = two()
    const merged = mergeStates(base, { ...clone(DEF), _ts: 50 })
    expect(K.get(gym(merged, 'home'))).toEqual(K.home)
  })
})

describe('giving the working copy back at a switch', () => {
  const K = KINDS.dumbbells

  it('does not hand a list loaded stale back over the gym’s newer one', () => {
    const base = agreed(K)
    const server = change(change(base, s => { switchGym(s, 'big', 3000) }, 3000), s => { K.set(s, K.more, 3001) }, 3001)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    // A syncs and leaves Big gym at once, before any change settled the two copies.
    const merged = sync(server, A)
    const left = change(merged, s => { switchGym(s, 'home', 4100) }, 4100)
    expect(K.get(gym(left, 'big'))).toEqual(K.more)
    expect(K.get(left)).toEqual(K.home)
  })

  it('takes an edit made in the same change as the switch', () => {
    const base = agreed(K)
    const A = change(base, s => { K.set(s, K.side, 4000); switchGym(s, 'big', 4000) }, 4000)
    expect(K.get(gym(A, 'home'))).toEqual(K.side)
    expect(K.get(A)).toEqual(K.big)
  })
})

describe('a gym’s first lists are not an edit of it', () => {
  const K = KINDS.dumbbells
  // Two gyms from before 1.4.4: no lists of their own yet, Home gym in use.
  const fresh = () => {
    const S = { ...clone(DEF), unit: 'kg', _ts: 100, equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: ['dumbbell'], accV: 2, _ts: 10 },
      { id: 'big', name: 'Big gym', equipment: ['dumbbell'], accV: 2, _ts: 11 },
    ], activeEquipId: 'home' }
    K.set(S, K.home, 51)
    S._ts = stampChange(null, S, 500)
    return S
  }

  it('says so on the entries: the gym in use takes its lists over, the other starts with them', () => {
    const S = idle(fresh(), 1000)
    const at = fresh().dumbbells.kg._ts
    expect(S.dumbbells.kg).toEqual({ weights: K.home, _ts: at, _l: [at, at, 'home'] })
    expect(gym(S, 'home').dumbbells.kg).toEqual(S.dumbbells.kg)
    // From before gyms had lists of their own, an edit was an edit of every gym: it keeps its time.
    expect(gym(S, 'big').dumbbells.kg).toEqual({ weights: K.home, _ts: at, _l: [at, at, 'big'] })
    // One loaded at another gym was never edited at this one.
    expect(seeded(under({ weights: [1], _ts: 7 }, 9, 'home'), 'big')).toEqual({ weights: [1], _ts: 9, _l: [9, 0, 'big'] })
    expect(adopted({ weights: [1], _ts: 7 }, 'home')).toEqual({ weights: [1], _ts: 7, _l: [7, 7, 'home'] })
  })

  it('a device that updates later does not put them over an edit made at either gym', () => {
    const base = fresh()
    // A updates first, edits Home gym's list, then Big gym's.
    let A = change(base, s => { K.set(s, K.more, 2000) }, 2000)
    A = change(A, s => { switchGym(s, 'big', 2100) }, 2100)
    A = change(A, s => { K.set(s, K.big, 2200) }, 2200)
    // C makes its first change after the update later still, having seen none of that.
    const C = idle(base, 3000)
    for (const merged of [sync(C, A), sync(A, C)]) {
      expect(K.get(gym(merged, 'home'))).toEqual(K.more)
      expect(K.get(gym(merged, 'big'))).toEqual(K.big)
    }
  })

  it('the first switch of a profile from before gyms had lists of their own marks the lists of the gym it leaves', () => {
    const A = change(fresh(), s => { switchGym(s, 'big', 2100) }, 2100)
    const home = gym(A, 'home').dumbbells.kg
    expect(known(home, 'home')).toBe(true)
    expect(editedAt(home)).toBe(fresh().dumbbells.kg._ts)
    expect(gym(A, 'home').dumbbells.kg.weights).toEqual(K.home)
  })

  it('a device that updates later does not put the old bars over an edit of them made before it updated', () => {
    const base = fresh()
    base.barDefaults = { barbell: 20 }
    base.edited = { ...(base.edited || {}), barDefaults: 400 }
    // A updates first and sets its bars; C makes its first change after the update later, having seen none of it.
    const A = change(base, s => { s.barDefaults = { barbell: 15 } }, 2000)
    const C = idle(base, 3000)
    for (const merged of [sync(C, A), sync(A, C)]) expect(gym(merged, 'home').barDefaults).toEqual({ barbell: 15 })
  })

  it('nor when its first change after the update is a switch to the gym whose bars were edited', () => {
    const base = fresh()
    base.barDefaults = { barbell: 20 }
    base.edited = { ...(base.edited || {}), barDefaults: 400 }
    // A updates, goes to Big gym and sets the bars there.
    let A = change(base, s => { switchGym(s, 'big', 2000) }, 2000)
    A = change(A, s => { s.barDefaults = { barbell: 15 } }, 2100)
    // B's first change after the update is its own switch to Big gym, later.
    const B = change(base, s => { switchGym(s, 'big', 3000) }, 3000)
    for (const merged of [sync(B, A), sync(A, B)]) expect(gym(merged, 'big').barDefaults).toEqual({ barbell: 15 })
  })

  it('nor when there were no bars set at all: a gym’s first bars, the built-in ones, still say nobody edited them', () => {
    const base = fresh()
    const A = change(base, s => { s.barDefaults = { barbell: 15 } }, 2000)
    const C = idle(base, 3000)
    expect(gym(C, 'home').barDefaults).toEqual({})
    expect(gymBarsSaid(gym(C, 'home'))).toBe(true)
    expect(gymBarsAt(gym(C, 'home'))).toBe(0)
    for (const merged of [sync(C, A), sync(A, C)]) expect(gym(merged, 'home').barDefaults).toEqual({ barbell: 15 })
  })

  it('a gym an older app added starts with the bars in use, which nobody edited there', () => {
    // Home gym's bars are set after the update, so they say they are Home gym's.
    const S = change(idle(fresh(), 1000), s => { s.barDefaults = { barbell: 15 } }, 2000)
    // A sync brings a gym an older app made: no lists or bars of its own yet.
    const synced = { ...clone(S), equipProfiles: [...clone(S.equipProfiles), { id: 'side', name: 'Side gym', equipment: ['dumbbell'], accV: 2, _ts: 2500 }] }
    const next = idle(synced, 3000)
    expect(gym(next, 'side').barDefaults).toEqual({ barbell: 15 })
    expect(gymBarsSaid(gym(next, 'side'))).toBe(true)
    expect(gymBarsAt(gym(next, 'side'))).toBe(0)
    expect(gymBarsAt(gym(next, 'home'))).toBe(2000)
  })

  it('an entry that never had a stamp gets none from a switch', () => {
    const base = fresh()
    delete base.dumbbells.kg._ts
    let S = idle(base, 1000)
    S = change(S, s => { switchGym(s, 'big', 2000) }, 2000)
    expect(S.dumbbells.kg._ts).toBe(0)
    expect(gym(S, 'big').dumbbells.kg._ts).toBe(0)
  })
})

describe.each(Object.keys(KINDS))('an entry added at a gym while this device held its list stale: %s', kind => {
  const K = KINDS[kind]
  it('comes into the working copy with the merge, so the next edit of another entry keeps it', () => {
    const base = agreed(K)
    // B adds an entry at Big gym and goes back home. A, which has not pulled, goes to Big gym.
    let B = change(base, s => { switchGym(s, 'big', 3000) }, 3000)
    B = change(B, s => { K.set(s, K.side, 3001, K.other) }, 3001)
    B = change(B, s => { switchGym(s, 'home', 3100) }, 3100)
    const A = change(base, s => { switchGym(s, 'big', 3200) }, 3200)
    for (const merged of [sync(A, B), sync(B, A)]) {
      expect(merged.invGym).toBe('big')
      expect(K.get(gym(merged, 'big'), K.other)).toEqual(K.side)
      expect(K.get(merged, K.other)).toEqual(K.side)
      const after = change(merged, s => { K.set(s, K.more, 4000) }, 4000)
      expect(K.get(gym(after, 'big'))).toEqual(K.more)
      expect(K.get(gym(after, 'big'), K.other)).toEqual(K.side)
      expect(K.get(after, K.other)).toEqual(K.side)
    }
  })
})

describe('a restore that replaces', () => {
  const K = KINDS.stackWeights
  // importBackup's replace path (useStore): the backup, stamped as chosen now.
  const restore = (cur, backup, wall) => {
    const now = Math.max(wall, highestStamp(cur) + 1, highestStamp(backup) + 1)
    const next = Object.assign(clone(DEF), clone(backup))
    stampRestore(next, [cur], now)
    stampReplace(next, [cur], now)
    next._ts = now
    return keepReset(cur, next)
  }

  it('keeps its list at the gym over an edit made before it on another device, and loses to one made after', () => {
    const base = agreed(K)
    const backup = clone(base)
    // B edits Big gym's stack after the backup was taken; everyone has it.
    let B = change(base, s => { switchGym(s, 'big', 3000) }, 3000)
    B = change(B, s => { K.set(s, K.more, 3001) }, 3001)
    // A restores the backup, then meets B's copy, which still holds the edit.
    const R = restore(clone(B), backup, 5000)
    expect(K.get(gym(R, 'big'))).toEqual(K.big)
    for (const merged of [sync(R, B), sync(B, R)]) expect(K.get(gym(merged, 'big'))).toEqual(K.big)
    // An edit made after the restore wins.
    const later = change(B, s => { K.set(s, K.side, 6000) }, 6000)
    for (const merged of [sync(R, later), sync(later, R)]) expect(K.get(gym(merged, 'big'))).toEqual(K.side)
  })

  it('keeps a gym’s bars it put back over ones another device then loads stale', () => {
    const bars = w => ({ kg: { barbell: w } })
    const start = { ...clone(DEF), unit: 'kg', _ts: 100, barDefaults: bars(15), equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: ['barbell'], accV: 2, _ts: 10 },
      { id: 'big', name: 'Big gym', equipment: ['barbell'], accV: 2, _ts: 11 },
    ], activeEquipId: 'home' }
    let S = syncGymInventory(start, null, 1000)
    S._ts = stampChange(null, S, 1000)
    S = change(S, s => { switchGym(s, 'big', 1500) }, 1500)
    S = change(S, s => { s.barDefaults = bars(20) }, 1501)
    const backup = change(S, s => { switchGym(s, 'home', 1600) }, 1600)
    // Big gym's bars are edited after the backup (25), and everyone has that.
    let U = change(backup, s => { switchGym(s, 'big', 2500) }, 2500)
    U = change(U, s => { s.barDefaults = bars(25) }, 2501)
    U = change(U, s => { switchGym(s, 'home', 2600) }, 2600)
    const R = restore(clone(U), backup, 5000)
    expect(gym(R, 'big').barDefaults).toEqual(bars(20))
    expect(gymBarsSaid(gym(R, 'big'))).toBe(true)
    expect(gymBarsAt(gym(R, 'big'))).toBe(R._ts)
    // The other device goes to Big gym before it has the restore: its 25 is loaded, not edited.
    const stale = change(U, s => { switchGym(s, 'big', 6000) }, 6000)
    for (const merged of [sync(R, stale), sync(stale, R)]) {
      const after = idle(merged, 7000)
      expect(gym(after, 'big').barDefaults).toEqual(bars(20))
      if (after.invGym === 'big') expect(after.barDefaults).toEqual(bars(20))
    }
    // Bars edited after the restore win.
    let later = change(U, s => { switchGym(s, 'big', 6000) }, 6000)
    later = change(later, s => { s.barDefaults = bars(30) }, 6001)
    for (const merged of [sync(R, later), sync(later, R)]) expect(gym(idle(merged, 7000), 'big').barDefaults).toEqual(bars(30))
  })

  it('a backup from before gyms had their own bars puts its bars back at every gym', () => {
    const bars = w => ({ kg: { barbell: w } })
    const start = { ...clone(DEF), unit: 'kg', _ts: 100, barDefaults: bars(15), equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: ['barbell'], accV: 2, _ts: 10 },
      { id: 'big', name: 'Big gym', equipment: ['barbell'], accV: 2, _ts: 11 },
    ], activeEquipId: 'home' }
    const backup = clone(start)
    let S = syncGymInventory(start, null, 1000)
    S._ts = stampChange(null, S, 1000)
    // Big gym's bars are edited (25) after the backup; B still holds that when A restores.
    let B = change(S, s => { switchGym(s, 'big', 2500) }, 2500)
    B = change(B, s => { s.barDefaults = bars(25) }, 2501)
    B = change(B, s => { switchGym(s, 'home', 2600) }, 2600)
    const R = idle(restore(clone(B), backup, 5000), 5100)
    expect(gym(R, 'big').barDefaults).toEqual(bars(15))
    for (const merged of [sync(R, B), sync(B, R)]) {
      const after = idle(merged, 5200)
      expect(gym(after, 'big').barDefaults).toEqual(bars(15))
      expect(gym(after, 'home').barDefaults).toEqual(bars(15))
    }
  })

  it('a backup from before gyms had their own lists puts its one list back at every gym', () => {
    const base = agreed(K)
    // Taken before 1.4.4: the gyms hold no lists, there is only the one working copy.
    const backup = clone(base)
    delete backup.invGym
    backup.equipProfiles = backup.equipProfiles.map(p => { const q = { ...p }; for (const k of ['plates', 'dumbbells', 'kettlebells', 'stackWeights', 'barDefaults']) delete q[k]; return q })
    // B has been to Big gym and holds its list as loaded there; it has not seen the restore.
    const B = change(base, s => { switchGym(s, 'big', 3000) }, 3000)
    // A restores the backup, makes a change, then meets B.
    const R = idle(restore(clone(base), backup, 5000), 5100)
    expect(K.get(gym(R, 'big'))).toEqual(K.home)
    for (const merged of [sync(R, B), sync(B, R)]) {
      expect(K.get(gym(merged, 'big'))).toEqual(K.home)
      expect(K.get(gym(merged, 'home'))).toEqual(K.home)
    }
  })

  it('after a backup is merged in while this device stood at another gym, what it brought is the gym in use’s', () => {
    const base = agreed(K)
    // This device went to Big gym and added a stack for m2 there; the backup was taken at Home gym.
    let cur = change(base, s => { switchGym(s, 'big', 3000) }, 3000)
    cur = change(cur, s => { K.set(s, K.side, 3100, 'm2') }, 3100)
    const backup = clone(base)
    // importBackup's "Merge them in" with the backup preferred, then stampRestore.
    const now = 5000
    const merged = keepReset(cur, Object.assign(clone(DEF), mergeStates(backup, cur, { prefer: 'a' })))
    stampRestore(merged, [cur, backup], now)
    merged._ts = now
    expect(merged.activeEquipId).toBe('home')
    expect(known(merged.stackWeights.m2, 'home')).toBe(true)
    // The next change leaves what was merged in where it is.
    expect(K.get(idle(merged, 6000), 'm2')).toEqual(K.side)
  })

  it('marks what it stamped, and nothing else', () => {
    const S = { invGym: 'home', stackWeights: { m1: { weights: [1], _ts: 50 }, m2: { weights: [2], _ts: 9 } }, equipProfiles: [
      { id: 'home', stackWeights: { m1: { weights: [1], _ts: 7 } }, plates: { kg: { 20: 1, _ts: 7 } }, _f: { stackWeights: 50, plates: 8 } },
    ] }
    markRestored(S, 50)
    expect(S.stackWeights.m1).toEqual({ weights: [1], _ts: 50, _l: [50, 50, 'home'] })
    expect(S.stackWeights.m2).toEqual({ weights: [2], _ts: 9 })
    expect(S.equipProfiles[0].stackWeights.m1).toEqual({ weights: [1], _ts: 50, _l: [50, 50, 'home'] })
    expect(S.equipProfiles[0].plates.kg).toEqual({ 20: 1, _ts: 7 })
  })
})

// importBackup's "Merge them in" (useStore): the backup preferred over the server's copy (with this
// device's unsent changes merged into that first, when it has any), then stamped as a restore.
const mergeIn = (cur, server, backup, wall, local = false) => {
  const now = Math.max(wall, highestStamp(cur) + 1, highestStamp(server) + 1, highestStamp(backup) + 1)
  const others = local ? mergeStates(clone(cur), clone(server)) : clone(server)
  const merged = keepReset(others, keepReset(cur, Object.assign(clone(DEF), mergeStates(clone(backup), others, { prefer: 'a' }))))
  stampRestore(merged, [cur, server, backup], now)
  markPutBack(merged, [cur, server], now, backup)
  merged._ts = now
  return merged
}

describe.each(Object.keys(KINDS))('a backup merged in: %s', kind => {
  const K = KINDS[kind]
  const top = S => K.get(S), at = (S, id) => K.get(gym(S, id))
  // At Big gym: the backup is taken, then the list is edited (3001) and synced.
  const setup = () => {
    const backup = change(agreed(K), s => { switchGym(s, 'big', 3000) }, 3000)
    return { backup, server: change(backup, s => { K.set(s, K.more, 3001) }, 3001) }
  }

  it('keeps the list it put back when another device, which still holds the edit, synced first', () => {
    const { backup, server } = setup()
    const R = mergeIn(clone(server), server, backup, 5000)
    expect(top(R)).toEqual(K.big)
    expect(at(R, 'big')).toEqual(K.big)
    // The other device changed something else meanwhile and pushed first: this one merges.
    const B = idle(server, 5100)
    for (const merged of [sync(R, B), sync(B, R)]) {
      expect(top(merged)).toEqual(K.big)
      expect(at(merged, 'big')).toEqual(K.big)
      expect(top(idle(merged, 5200))).toEqual(K.big)
    }
    // An edit made after the restore still wins.
    const later = change(server, s => { K.set(s, K.side, 6000) }, 6000)
    for (const merged of [sync(R, later), sync(later, R)]) {
      expect(top(merged)).toEqual(K.side)
      expect(at(merged, 'big')).toEqual(K.side)
    }
  })

  it('with this device’s unsent changes merged in too', () => {
    const { backup, server } = setup()
    const cur = idle(server, 4000)
    const R = mergeIn(cur, server, backup, 5000, true)
    const B = idle(server, 5100)
    for (const merged of [sync(R, B), sync(B, R)]) expect(at(merged, 'big')).toEqual(K.big)
  })

  it('what the backup left as it was keeps its time, and the working copy goes with the gym’s list', () => {
    const { backup, server } = setup()
    const R = mergeIn(clone(server), server, backup, 5000)
    expect(gym(R, 'home')[kind]).toEqual(gym(server, 'home')[kind])
    expect(gym(R, 'home')._f[kind]).toBe(gym(server, 'home')._f[kind])
    expect(entry(R, kind)).toEqual(entry(gym(R, 'big'), kind))
    expect(gym(R, 'big')._f[kind]).toBe(R._ts)
    expect(gym(R, 'big')._ts).toBe(R._ts)
    expect(known(entry(R, kind), 'big')).toBe(true)
    expect(editedAt(entry(R, kind))).toBe(entry(R, kind)._ts)
    // A backup that holds what is there already puts nothing back.
    const same = mergeIn(clone(server), server, clone(server), 5000)
    expect(gym(same, 'big')[kind]).toEqual(gym(server, 'big')[kind])
    expect(entry(same, kind)).toEqual(entry(server, kind))
  })

  it('a backup from before gyms had their own lists puts its one list back at the gym in use', () => {
    const { backup, server } = setup()
    const old = clone(backup)
    delete old.invGym
    old.equipProfiles = old.equipProfiles.map(p => { const q = { ...p }; for (const k of ['plates', 'dumbbells', 'kettlebells', 'stackWeights', 'barDefaults']) delete q[k]; return q })
    const R = mergeIn(clone(server), server, old, 5000)
    expect(top(R)).toEqual(K.big)
    expect(known(entry(R, kind), 'big')).toBe(true)
    expect(editedAt(entry(R, kind))).toBe(R._ts)
    const B = idle(server, 5100)
    for (const merged of [sync(R, B), sync(B, R)]) {
      expect(top(idle(merged, 5200))).toEqual(K.big)
      expect(at(idle(merged, 5200), 'big')).toEqual(K.big)
    }
    // Where that one list is what the working copy held already, nothing was put back.
    const kept = clone(server)
    delete kept.invGym
    kept.equipProfiles = kept.equipProfiles.map(p => { const q = { ...p }; for (const k of ['plates', 'dumbbells', 'kettlebells', 'stackWeights', 'barDefaults']) delete q[k]; return q })
    for (const e of Object.values(kept[kind])) delete e._l
    expect(entry(mergeIn(clone(server), server, kept, 5000), kind)._ts).toBe(entry(server, kind)._ts)
  })

  it('an entry only the backup holds is put back too', () => {
    const { backup, server } = setup()
    const withOther = change(backup, s => { K.set(s, K.side, 2900, K.other) }, 2900)
    const R = mergeIn(clone(server), server, withOther, 5000)
    expect(editedAt(entry(gym(R, 'big'), kind, K.other))).toBe(R._ts)
  })

  it('a gym the backup never held keeps its time, so an edit another device pushed since still wins', () => {
    const server = change(agreed(K), s => { switchGym(s, 'big', 3000) }, 3000)
    // The backup is from before Big gym. This device holds an unsent edit of Big's list (3001),
    // another device edited it later (3500) and pushed after the import had read the server.
    const backup = clone(agreed(K))
    backup.equipProfiles = backup.equipProfiles.filter(p => p.id === 'home')
    const cur = change(server, s => { K.set(s, K.more, 3001) }, 3001)
    const other = change(server, s => { K.set(s, K.side, 3500) }, 3500)
    const R = mergeIn(cur, server, backup, 4000, true)
    expect(gym(R, 'big')[kind]).toEqual(gym(cur, 'big')[kind])
    expect(gym(R, 'big')._f[kind]).toBe(gym(cur, 'big')._f[kind])
    for (const merged of [sync(R, other), sync(other, R)]) expect(at(merged, 'big')).toEqual(K.side)
  })

  it('an entry the backup holds without a stamp is put back too', () => {
    const { backup, server } = setup()
    const old = clone(backup)
    for (const m of [old[kind], gym(old, 'big')[kind]]) for (const e of Object.values(m)) { delete e._ts; delete e._l }
    const R = mergeIn(clone(server), server, old, 5000)
    expect(editedAt(entry(gym(R, 'big'), kind))).toBe(R._ts)
    const B = idle(server, 5100)
    for (const merged of [sync(R, B), sync(B, R)]) expect(at(idle(merged, 5200), 'big')).toEqual(K.big)
  })

  it('a gym that had no such list yet takes the backup’s as put back', () => {
    const backup = agreed(K)
    const server = clone(backup)
    delete gym(server, 'big')[kind]
    delete gym(server, 'big')._f[kind]
    const R = mergeIn(clone(server), server, backup, 5000)
    expect(at(R, 'big')).toEqual(K.big)
    expect(editedAt(entry(gym(R, 'big'), kind))).toBe(R._ts)
    expect(gym(R, 'big')._f[kind]).toBe(R._ts)
  })
})

describe('a backup merged in: the bars', () => {
  const bars = w => ({ kg: { barbell: w } })
  it('keeps a gym’s bars it put back when another device, which still holds the edit, synced first', () => {
    const start = { ...clone(DEF), unit: 'kg', _ts: 100, barDefaults: bars(15), equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: ['barbell'], accV: 2, _ts: 10 },
      { id: 'big', name: 'Big gym', equipment: ['barbell'], accV: 2, _ts: 11 },
    ], activeEquipId: 'home' }
    let S = syncGymInventory(start, null, 1000)
    S._ts = stampChange(null, S, 1000)
    S = change(S, s => { switchGym(s, 'big', 2000) }, 2000)
    const backup = change(S, s => { s.barDefaults = bars(20) }, 2001)
    const server = change(backup, s => { s.barDefaults = bars(25) }, 3001)
    const R = mergeIn(clone(server), server, backup, 5000)
    expect(gym(R, 'big').barDefaults).toEqual(bars(20))
    expect(gymBarsAt(gym(R, 'big'))).toBe(R._ts)
    expect(gym(R, 'home')._f?.barDefaults).toBe(gym(server, 'home')._f?.barDefaults)
    const B = idle(server, 5100)
    for (const merged of [sync(R, B), sync(B, R)]) {
      expect(gym(merged, 'big').barDefaults).toEqual(bars(20))
      expect(idle(merged, 5200).barDefaults).toEqual(bars(20))
    }
    const later = change(server, s => { s.barDefaults = bars(30) }, 6000)
    for (const merged of [sync(R, later), sync(later, R)]) expect(gym(merged, 'big').barDefaults).toEqual(bars(30))
  })
})

// "Your bars" is one value with one stamp, not a list of entries: the working copy's stamp is
// `edited.barDefaults`, a gym's is its `_f.barDefaults`. A marker beside each (`barsAt`) says when the
// bars were edited and, for the working copy, at which gym.
describe('"Your bars" on a device that has not synced', () => {
  const bars = w => ({ kg: { barbell: w } })
  const top = S => S.barDefaults, at = (S, id) => gym(S, id).barDefaults
  // Both devices agree: Home gym's bars are 15, Big gym's were set to 20 there (at 2001); Home gym is in use.
  const agreedBars = () => {
    const start = { ...clone(DEF), unit: 'kg', _ts: 100, barDefaults: bars(15), equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: ['barbell'], accV: 2, _ts: 10 },
      { id: 'big', name: 'Big gym', equipment: ['barbell'], accV: 2, _ts: 11 },
    ], activeEquipId: 'home' }
    let S = syncGymInventory(start, null, 1000)
    S._ts = stampChange(null, S, 1000)
    S = change(S, s => { switchGym(s, 'big', 2000) }, 2000)
    S = change(S, s => { s.barDefaults = bars(20) }, 2001)
    return change(S, s => { switchGym(s, 'home', 2100) }, 2100)
  }
  // Device B goes to Big gym, sets the bars to 25 at 3001 and syncs: the server has it.
  const edited = base => {
    const B = change(base, s => { switchGym(s, 'big', 3000) }, 3000)
    return change(B, s => { s.barDefaults = bars(25) }, 3001)
  }
  // Device A switched to Big gym at 4000 without having pulled: Big gym's bars, loaded stale.
  const atBig = () => change(agreedBars(), s => { switchGym(s, 'big', 4000) }, 4000)
  // Bars as they come out of a sync, written by hand: the working copy's (value, stamp, edit time, gym; the marker is stamped with it) ...
  const putTop = (S, v, ts, when, gid) => { S.barDefaults = v; S.edited = { ...S.edited, barDefaults: ts, barsAt: ts }; S.barsAt = [ts, when, gid]; return S }
  // ... and a gym's own (value, stamp, edit time; no edit time: an app that does not say).
  const putGym = (S, id, v, ts, when) => { const g = gym(S, id); g.barDefaults = v; g._f = { ...g._f, barDefaults: ts, barsAt: ts }; if (when == null) delete g.barsAt; else g.barsAt = [ts, when]; return S }

  it('keeps the bars the other device set at that gym, in the working copy and in the gym, whichever way the merge falls', () => {
    const base = agreedBars(), server = edited(base)
    const A = atBig()
    expect(top(A)).toEqual(bars(20))
    for (const merged of [sync(A, server), sync(server, A)]) {
      expect(top(merged)).toEqual(bars(25))
      expect(at(merged, 'big')).toEqual(bars(25))
      expect(at(merged, 'home')).toEqual(bars(15))
    }
  })

  it('still does after changes that have nothing to do with the gym, and after the other device pulls', () => {
    const server = edited(agreedBars())
    let merged = idle(sync(idle(atBig(), 4100), server), 4200)
    merged = idle(merged, 4300)
    expect(top(merged)).toEqual(bars(25))
    expect(at(merged, 'big')).toEqual(bars(25))
    const B = idle(clone(merged), 4400)
    expect(top(B)).toEqual(bars(25))
    expect(at(B, 'big')).toEqual(bars(25))
  })

  it('bars set after the switch win over the other device’s older edit, and bars set before it lose to a later one', () => {
    const base = agreedBars(), server = edited(base)
    // A sets them at Big gym at 4500, after the switch.
    const A = change(atBig(), s => { s.barDefaults = bars(30) }, 4500)
    for (const merged of [idle(sync(A, server), 4600), idle(sync(server, A), 4600)]) {
      expect(top(merged)).toEqual(bars(30))
      expect(at(merged, 'big')).toEqual(bars(30))
    }
    // A set them at Big gym at 2500, before B's 3001, then left and came back unsynced.
    let old = change(base, s => { switchGym(s, 'big', 2400) }, 2400)
    old = change(old, s => { s.barDefaults = bars(18) }, 2500)
    old = change(old, s => { switchGym(s, 'home', 2600) }, 2600)
    old = change(old, s => { switchGym(s, 'big', 4000) }, 4000)
    for (const merged of [idle(sync(old, server), 4100), idle(sync(server, old), 4100)]) {
      expect(top(merged)).toEqual(bars(25))
      expect(at(merged, 'big')).toEqual(bars(25))
    }
  })

  it('loading says when the bars were edited and where, and an edit says now', () => {
    const A = atBig()
    expect(barsOf(A)).toEqual({ at: 2001, gym: 'big' })
    expect(gymBarsSaid(gym(A, 'big'))).toBe(true)
    expect(gymBarsAt(gym(A, 'big'))).toBe(2001)
    const E = change(A, s => { s.barDefaults = bars(30) }, 4500)
    expect(barsOf(E)).toEqual({ at: 4500, gym: 'big' })
    expect(gymBarsAt(gym(E, 'big'))).toBe(4500)
  })

  it('bars another gym’s device synced in give way to this gym’s own', () => {
    const S = putTop(clone(atBig()), bars(25), 5000, 4900, 'home')
    const after = idle(S, 6000)
    expect(top(after)).toEqual(bars(20))
    expect(at(after, 'big')).toEqual(bars(20))
    // They are still the gym's own, edited when they were, and so stay so.
    expect(barsOf(after)).toEqual({ at: 2001, gym: 'big' })
  })

  it('a merge does not leave another gym’s bars in the working copy: this gym’s own show', () => {
    const base = agreedBars()
    // A stays at Home gym and sets the bars there; B went to Big gym and is the later switch.
    const A = change(base, s => { s.barDefaults = bars(18) }, 3500)
    const B = idle(change(base, s => { switchGym(s, 'big', 3000) }, 3000), 3600)
    for (const merged of [sync(B, A), sync(A, B)]) {
      expect(merged.activeEquipId).toBe('big')
      expect(top(merged)).toEqual(bars(20))
      expect(at(merged, 'big')).toEqual(bars(20))
      expect(at(merged, 'home')).toEqual(bars(18))
    }
  })

  it('bars loaded stale give way to the gym’s newer ones, and keep saying when they were edited', () => {
    const S = putGym(clone(atBig()), 'big', bars(25), 3001, 3001)
    expect(top(S)).toEqual(bars(20))
    const after = idle(S, 6000)
    expect(top(after)).toEqual(bars(25))
    expect(at(after, 'big')).toEqual(bars(25))
    expect(barsOf(after)).toEqual({ at: 3001, gym: 'big' })
  })

  it('a switch away does not give another gym’s bars to the gym being left', () => {
    const S = putTop(clone(atBig()), bars(25), 5000, 4900, 'home')
    const left = change(S, s => { switchGym(s, 'home', 5100) }, 5100)
    expect(at(left, 'big')).toEqual(bars(20))
    expect(top(left)).toEqual(bars(15))
  })

  it('a switch away puts bars loaded stale back as the gym’s newer ones, not the stale copy', () => {
    const S = putGym(clone(atBig()), 'big', bars(25), 3001, 3001)
    const left = change(S, s => { switchGym(s, 'home', 5000) }, 5000)
    expect(at(left, 'big')).toEqual(bars(25))
    expect(top(left)).toEqual(bars(15))
  })

  it('a switch away gives the gym the bars set at it, and says they were set then', () => {
    const E = change(atBig(), s => { s.barDefaults = bars(30) }, 4500)
    const left = change(E, s => { switchGym(s, 'home', 5000) }, 5000)
    expect(at(left, 'big')).toEqual(bars(30))
    expect(gymBarsAt(gym(left, 'big'))).toBe(4500)
  })

  it('a gym that had no bars of its own takes the working copy’s when it is left, whatever they say', () => {
    const S = putTop(clone(atBig()), bars(25), 5000, 4900, 'home')
    delete gym(S, 'big').barDefaults
    const left = change(S, s => { switchGym(s, 'home', 5100) }, 5100)
    expect(at(left, 'big')).toEqual(bars(25))
  })

  it('a gym that does not say when its bars were edited is read by its stamp, as before', () => {
    // An older app (or a first fill at an update) wrote Big gym's bars at 3500 and said nothing of
    // when they were edited: that stamp is a write, not an edit time. This device's working copy
    // is stamped later (4000, the switch), and the later stamp wins as it always did.
    const S = putGym(clone(atBig()), 'big', bars(15), 3500, null)
    expect(gymBarsSaid(gym(S, 'big'))).toBe(false)
    expect(gymBarsAt(gym(S, 'big'))).toBe(3500)
    const after = idle(S, 6000)
    expect(top(after)).toEqual(bars(20))
    expect(at(after, 'big')).toEqual(bars(20))
  })

  it('an edit by an app that knows no marker still counts as made then, and the marker left behind does not outvote it', () => {
    const server = edited(agreedBars())
    // The older app sets the bars to 30 at Big gym at 4500; it knows nothing of the markers, which stay as they were.
    const A0 = atBig()
    const A = change(A0, s => { s.barDefaults = bars(30) }, 4500)
    A.barsAt = A0.barsAt
    gym(A, 'big').barsAt = gym(A0, 'big').barsAt
    expect(barsOf(A)).toEqual({ at: 4500, gym: undefined })
    expect(gymBarsSaid(gym(A, 'big'))).toBe(false)
    for (const merged of [idle(sync(A, server), 4600), idle(sync(server, A), 4600)]) {
      expect(top(merged)).toEqual(bars(30))
      expect(at(merged, 'big')).toEqual(bars(30))
    }
  })

  it('a marker written in a change that left the bars as they were still counts afterwards', () => {
    const server = edited(agreedBars())
    // A sets Home gym's bars to 20 at 3500 (the same as Big gym's it knows of), then goes to Big gym:
    // the working copy does not change, so it keeps its stamp, and the marker has to say that one.
    let A = change(agreedBars(), s => { s.barDefaults = bars(20) }, 3500)
    A = change(A, s => { switchGym(s, 'big', 4000) }, 4000)
    expect(barsOf(A)).toEqual({ at: 2001, gym: 'big' })
    for (const merged of [idle(sync(A, server), 4100), idle(sync(server, A), 4100)]) {
      expect(top(merged)).toEqual(bars(25))
      expect(at(merged, 'big')).toEqual(bars(25))
    }
  })

  it('a merge puts back the bars a gym had edited later when the newer stamp was a copy of older ones', () => {
    const base = agreedBars()
    // Big gym's bars as one device holds them: 20, edited at 2001, written again at 3500 (a switch
    // that gave them back). The other device edited them at 3001: the later edit, the earlier stamp.
    const X = putGym(clone(base), 'big', bars(20), 3500, 2001)
    const Y = putGym(clone(base), 'big', bars(25), 3001, 3001)
    for (const merged of [sync(X, Y), sync(Y, X)]) {
      expect(at(merged, 'big')).toEqual(bars(25))
      expect(gymBarsAt(gym(merged, 'big'))).toBe(3001)
      expect(gymBarsSaid(gym(merged, 'big'))).toBe(true)
    }
  })

  it('the same bars set again later count as edited then, so an edit made in between does not come back, whatever the order of merging', () => {
    const base = agreedBars()
    // Big gym's bars: 25 since 2001 on one device (written again at 3500), 22 set on another at
    // 2500, and set back to 25 on a third at 3001. The last edit is 25, at 3001.
    const X = putGym(clone(base), 'big', bars(25), 3500, 2001)
    const Y = putGym(clone(base), 'big', bars(25), 3001, 3001)
    const Z = putGym(clone(base), 'big', bars(22), 2500, 2500)
    for (const merged of [sync(sync(X, Y), Z), sync(Z, sync(Y, X)), sync(X, sync(Y, Z)), sync(sync(X, sync(Y, Z)), Z), sync(sync(X, Z), Y), sync(Y, sync(Z, X))]) {
      expect(at(merged, 'big')).toEqual(bars(25))
      expect(gymBarsAt(gym(merged, 'big'))).toBe(3001)
    }
  })

  it('a merge leaves bars alone where one side does not say when it edited them', () => {
    const base = agreedBars()
    const X = putGym(clone(base), 'big', bars(20), 3500, null)
    const Y = putGym(clone(base), 'big', bars(25), 3001, 3001)
    for (const merged of [sync(X, Y), sync(Y, X)]) expect(at(merged, 'big')).toEqual(bars(20))
  })

  it('bars an app without the marker left in the working copy are read by their stamp: the newer of the two stamps is the gym’s or the working copy’s', () => {
    const noMarker = S => { delete S.barsAt; return S }
    // The working copy (stamped 4000) is newer than the gym's own (3500): it goes to the gym.
    const older = putGym(noMarker(clone(atBig())), 'big', bars(25), 3500, null)
    const a = idle(older, 6000)
    expect(top(a)).toEqual(bars(20))
    expect(at(a, 'big')).toEqual(bars(20))
    // The gym's own (5000) is newer: it shows.
    const newer = putGym(noMarker(clone(atBig())), 'big', bars(25), 5000, null)
    const b = idle(newer, 6000)
    expect(top(b)).toEqual(bars(25))
    expect(at(b, 'big')).toEqual(bars(25))
  })

  it('the working copy’s bars that win over an older edit of the gym say when they were edited, in the gym', () => {
    // The gym's own bars were edited at 1500, before the ones this device loaded (edited 2001).
    const S = putGym(clone(atBig()), 'big', bars(18), 1500, 1500)
    const after = idle(S, 6000)
    expect(at(after, 'big')).toEqual(bars(20))
    expect(gymBarsSaid(gym(after, 'big'))).toBe(true)
    expect(gymBarsAt(gym(after, 'big'))).toBe(2001)
  })

  it('a change to the gym’s bars behind the working copy’s back is put right, and the marker it leaves still counts', () => {
    const A = atBig()
    const B = change(A, s => { gym(s, 'big').barDefaults = bars(18) }, 5000)
    expect(at(B, 'big')).toEqual(bars(20))
    expect(gymBarsSaid(gym(B, 'big'))).toBe(true)
    expect(gymBarsAt(gym(B, 'big'))).toBe(2001)
  })

  it('a switch away gives the gym the bars set at it by an app without the marker, and the ones it knows say when', () => {
    // Without a marker (an older app's edit): the gym takes them.
    const old = clone(atBig())
    old.barDefaults = bars(30); old.edited = { ...old.edited, barDefaults: 4500 }; delete old.barsAt
    const s1 = clone(old)
    switchGym(s1, 'home', 5000)
    expect(at(s1, 'big')).toEqual(bars(30))
    // With one, edited at 4300 at this gym: the gym takes them, saying 4300.
    const S = putTop(clone(atBig()), bars(30), 4500, 4300, 'big')
    const left = change(S, s => { switchGym(s, 'home', 5000) }, 5000)
    expect(at(left, 'big')).toEqual(bars(30))
    expect(gymBarsSaid(gym(left, 'big'))).toBe(true)
    expect(gymBarsAt(gym(left, 'big'))).toBe(4300)
  })

  it('a gym that has no bars of its own takes the working copy’s when it is left, even ones another gym’s', () => {
    const S = putTop(clone(atBig()), bars(25), 5000, 4900, 'home')
    delete gym(S, 'big').barDefaults
    switchGym(S, 'home', 5100)
    expect(at(S, 'big')).toEqual(bars(25))
  })

  it('a gym that does not say when its bars were edited gives way to the working copy when left, whatever its stamp', () => {
    // As before the marker: the copy in use goes back to the gym it came from.
    const S = putGym(clone(atBig()), 'big', bars(25), 3500, null)
    const left = change(S, s => { switchGym(s, 'home', 5000) }, 5000)
    expect(at(left, 'big')).toEqual(bars(20))
  })

  it('a merge keeps the working copy’s bars where the gym’s own is newer by its stamp alone, as before', () => {
    // An older app wrote Big gym's bars at 3500, saying nothing of an edit time.
    const Y = putGym(clone(agreedBars()), 'big', bars(25), 3500, null)
    for (const merged of [sync(atBig(), Y), sync(Y, atBig())]) expect(top(merged)).toEqual(bars(20))
  })

  it('a merge leaves a gym’s bars alone when the other side does not say, even with a later stamp', () => {
    const base = agreedBars()
    const X = putGym(clone(base), 'big', bars(20), 3500, 2001)
    const Y = putGym(clone(base), 'big', bars(25), 3001, null)
    for (const merged of [sync(X, Y), sync(Y, X)]) expect(at(merged, 'big')).toEqual(bars(20))
  })

  it('after a merge that gave the working copy the gym’s bars they say when they were edited and where', () => {
    const merged = sync(atBig(), edited(agreedBars()))
    expect(top(merged)).toEqual(bars(25))
    expect(barsOf(merged)).toEqual({ at: 3001, gym: 'big' })
  })

  it('a merge leaves a gym’s bars alone where the copy that came through does not say, even when the other says it edited them after that stamp', () => {
    // Clocks apart: one device's bars say they were edited at 5000, under a stamp of 3001. An app
    // without the marker wrote the gym's bars at 3500: it is read by its stamp, and wins by it.
    const base = agreedBars()
    const X = putGym(clone(base), 'big', bars(20), 3500, null)
    const Y = putGym(clone(base), 'big', bars(25), 3001, 5000)
    for (const merged of [sync(X, Y), sync(Y, X)]) expect(at(merged, 'big')).toEqual(bars(20))
  })

  it('another gym’s bars in the working copy that match this gym’s still say they are the other gym’s, and give way when this gym’s change', () => {
    // A device at Home gym synced its bars into the working copy of this one, at Big gym: they
    // happen to be the same as Big gym's own. A merge leaves the marker as it is.
    const A = putTop(clone(atBig()), bars(20), 4500, 4400, 'home')
    const merged = sync(A, clone(A))
    expect(barsOf(merged)).toEqual({ at: 4400, gym: 'home' })
    // An app without the marker then sets Big gym's bars, under a stamp older than the working
    // copy's: read as Big gym's own the working copy would win by its stamp and undo the edit.
    const Y = putGym(clone(merged), 'big', bars(25), 4200, null)
    for (const next of [idle(sync(merged, Y), 6000), idle(sync(Y, merged), 6000)]) {
      expect(at(next, 'big')).toEqual(bars(25))
      expect(top(next)).toEqual(bars(25))
    }
  })

  it('a merge keeps the working copy’s marker with the bars it is of: another gym’s bars do not pass for unmarked ones and go to this gym', () => {
    const base = agreedBars()
    // B set Big gym's bars to 25 at 3001. C, at Home gym, then set Home gym's to 17 at 3800:
    // the server's working copy is Home gym's, and says so.
    const server = change(change(edited(base), s => { switchGym(s, 'home', 3700) }, 3700), s => { s.barDefaults = bars(17) }, 3800)
    expect(barsOf(server)).toEqual({ at: 3800, gym: 'home' })
    // A set Home gym's bars to 20 at 3500 and went to Big gym at 4000 without pulling: its working
    // copy did not change (Big gym's are 20 too), so the bars keep the stamp 3500 while the marker
    // was written at 4000. The merge takes the server's bars (3800) and, by its stamp, A's marker.
    let A = change(base, s => { s.barDefaults = bars(20) }, 3500)
    A = change(A, s => { switchGym(s, 'big', 4000) }, 4000)
    for (const merged of [sync(A, server), sync(server, A)]) {
      const after = idle(merged, 4600)
      expect(at(after, 'big')).toEqual(bars(25))
      expect(top(after)).toEqual(bars(25))
      expect(at(after, 'home')).toEqual(bars(17))
    }
  })

  it('a merge keeps a gym’s marker with the bars it is of', () => {
    const base = agreedBars()
    // One copy holds Big gym's bars edited at 3001. The other still has the ones from 2001, with a
    // marker written again later (4000) over bars that stayed as they were.
    const X = putGym(clone(base), 'big', bars(25), 3001, 3001)
    const Y = clone(base)
    gym(Y, 'big')._f = { ...gym(Y, 'big')._f, barsAt: 4000 }
    for (const merged of [sync(X, Y), sync(Y, X)]) {
      expect(at(merged, 'big')).toEqual(bars(25))
      expect(gymBarsSaid(gym(merged, 'big'))).toBe(true)
      expect(gymBarsAt(gym(merged, 'big'))).toBe(3001)
    }
  })

  it('a marker follows only the very bars it is of: other bars under the same stamp stay unmarked', () => {
    const base = agreedBars()
    // The working copy. One copy says its bars (20, stamped 3500) are Home gym's. The other has
    // different bars under the same stamp, with a marker that no longer counts, written later.
    const X = putTop(clone(base), bars(20), 3500, 2001, 'home')
    const Y = putTop(clone(base), bars(17), 3500, 3000, 'home')
    Y.barsAt = [3000, 3000, 'home']; Y.edited.barsAt = 4000
    for (const merged of [sync(X, Y), sync(Y, X)]) {
      // Whichever bars the tie leaves, X's marker goes with X's bars only.
      if (JSON.stringify(top(merged)) === JSON.stringify(bars(20))) expect(barsOf(merged)).toEqual({ at: 2001, gym: 'home' })
      else expect(barsOf(merged)).toEqual({ at: 3500, gym: undefined })
    }
    expect([sync(X, Y), sync(Y, X)].some(m => JSON.stringify(top(m)) === JSON.stringify(bars(17)))).toBe(true)
    // A gym's bars, the same way.
    const P = putGym(clone(base), 'big', bars(25), 3001, 2500)
    const Q = putGym(clone(base), 'big', bars(22), 3001, 2600)
    gym(Q, 'big').barsAt = [2600, 2600]; gym(Q, 'big')._f.barsAt = 4000
    for (const merged of [sync(P, Q), sync(Q, P)]) {
      const g = gym(merged, 'big')
      if (JSON.stringify(g.barDefaults) === JSON.stringify(bars(25))) expect([gymBarsSaid(g), gymBarsAt(g)]).toEqual([true, 2500])
      else expect([gymBarsSaid(g), gymBarsAt(g)]).toEqual([false, 3001])
    }
    expect([sync(P, Q), sync(Q, P)].some(m => JSON.stringify(at(m, 'big')) === JSON.stringify(bars(22)))).toBe(true)
  })

  it('a marker that counts but is of other bars does not stay on these: two copies with different bars under one stamp', () => {
    const base = agreedBars()
    // Both markers count by their stamp. The merge takes one copy's bars and the marker written last.
    const X = putTop(clone(base), bars(25), 3500, 3400, 'home')
    const Y = putTop(clone(base), bars(17), 3500, 3000, 'home')
    Y.edited.barsAt = 4000
    const both = [sync(X, Y), sync(Y, X)]
    for (const merged of both) expect(barsOf(merged)).toEqual({ at: JSON.stringify(top(merged)) === JSON.stringify(bars(25)) ? 3400 : 3000, gym: 'home' })
    expect(both.some(m => JSON.stringify(top(m)) === JSON.stringify(bars(25)))).toBe(true)
    // Where the copy the bars came from says nothing, neither do they.
    const Z = clone(X)
    delete Z.barsAt
    const plain = [sync(Z, Y), sync(Y, Z)]
    for (const merged of plain) expect(barsOf(merged)).toEqual(JSON.stringify(top(merged)) === JSON.stringify(bars(25)) ? { at: 3500, gym: undefined } : { at: 3000, gym: 'home' })
    expect(plain.some(m => JSON.stringify(top(m)) === JSON.stringify(bars(25)))).toBe(true)
  })

  it('a marker of the same bars under another stamp is not theirs either', () => {
    const base = agreedBars()
    // Big gym's bars are 20 in both copies: edited at 2001 in one, set again at 3001 in the other.
    // The older copy's marker was written again later (4000) and comes through the merge.
    const X = putGym(clone(base), 'big', bars(20), 3001, 3001)
    const Y = clone(base)
    gym(Y, 'big')._f = { ...gym(Y, 'big')._f, barsAt: 4000 }
    for (const merged of [sync(X, Y), sync(Y, X)]) {
      expect(gymBarsSaid(gym(merged, 'big'))).toBe(true)
      expect(gymBarsAt(gym(merged, 'big'))).toBe(3001)
    }
    // The working copy, the same way: 20 under 3500 with its marker, 20 under 3000 with a later-written one.
    const P = putTop(clone(base), bars(20), 3500, 3400, 'home')
    const Q = putTop(clone(base), bars(20), 3000, 2900, 'home')
    Q.edited.barsAt = 4000
    for (const merged of [sync(P, Q), sync(Q, P)]) expect(barsOf(merged)).toEqual({ at: 3400, gym: 'home' })
  })

  it('a marker that came through the merge and counts is left as it is', () => {
    const base = agreedBars()
    // The same bars under the same stamp, said to be of two gyms: the marker written last stays.
    const X = putTop(clone(base), bars(20), 3500, 2001, 'big')
    X.edited.barsAt = 3600
    const Y = putTop(clone(base), bars(20), 3500, 3500, 'home')
    Y.edited.barsAt = 3700
    for (const merged of [sync(X, Y), sync(Y, X)]) expect(merged.barsAt).toEqual([3500, 3500, 'home'])
  })

  it('settling twice changes nothing', () => {
    const merged = idle(sync(atBig(), edited(agreedBars())), 4100)
    const again = clone(merged)
    syncGymInventory(again, null, 4200)
    expect(again).toEqual(merged)
  })
})

describe('the marker of a gym’s bars', () => {
  const g = (stamp, said) => ({ id: 'big', barDefaults: { kg: { barbell: 20 } }, _f: { barDefaults: stamp }, ...(said ? { barsAt: said } : {}) })
  it('counts only while its stamp is the bars’ own', () => {
    expect(gymBarsSaid(g(20, [20, 10]))).toBe(true)
    expect(gymBarsAt(g(20, [20, 10]))).toBe(10)
    // Stamped again by something that knows no marker: read as edited at the stamp.
    expect(gymBarsSaid(g(30, [20, 10]))).toBe(false)
    expect(gymBarsAt(g(30, [20, 10]))).toBe(30)
    expect(gymBarsSaid(g(30))).toBe(false)
    expect(gymBarsAt(g(30))).toBe(30)
    expect(gymBarsAt(undefined)).toBe(0)
    // A marker of the working copy's shape is not a gym's.
    expect(gymBarsSaid(g(20, [20, 10, 'big']))).toBe(false)
  })
  it('of the working copy says when and where, only while its stamp is the bars’ own', () => {
    const S = (stamp, mark) => ({ barDefaults: { kg: { barbell: 20 } }, edited: { barDefaults: stamp }, ...(mark ? { barsAt: mark } : {}) })
    expect(barsOf(S(20, [20, 10, 'big']))).toEqual({ at: 10, gym: 'big' })
    expect(barsOf(S(30, [20, 10, 'big']))).toEqual({ at: 30, gym: undefined })
    expect(barsOf(S(30))).toEqual({ at: 30, gym: undefined })
    expect(barsOf(S(20, [20, 10]))).toEqual({ at: 20, gym: undefined })
    expect(barsOf({})).toEqual({ at: 0, gym: undefined })
  })
})
