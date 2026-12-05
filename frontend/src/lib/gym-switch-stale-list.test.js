// @vitest-environment happy-dom
/* A gym switch is not an edit of the gym's lists (#1723). Switching stamps the top-level copy with
   the time of the switch, so it wins a sync with the list of the gym another device is still at
   (lib/gym-inventory.js restamp). On a device that had not synced yet, that stamp used to carry an
   older copy of the list over the edit another device made at that gym. */
import { describe, expect, it } from 'vitest'
import { DEF } from '../store/useStore.js'
import { syncGymInventory, settleGyms, keepGymStamps, switchGym, restoreGym } from './gym-inventory.js'
import { mergeStates, stampChange, stampRestore, stampReplace, highestStamp } from './sync-merge.js'

const clone = o => JSON.parse(JSON.stringify(o))
const gym = (S, id) => S.equipProfiles.find(p => p.id === id)
// One change the way the store makes it (useStore update): mutate, settle the gyms, stamp.
const change = (prev, fn, now) => { const S = clone(prev); fn(S); syncGymInventory(S, prev, now); S._ts = stampChange(prev, S, now); keepGymStamps(S, prev); return S }
// A change by an app from before 1.4.4, which knows the top-level lists only.
const oldChange = (prev, fn, now) => { const S = clone(prev); fn(S); S._ts = stampChange(prev, S, now); return S }
// A conflict the way the store resolves it (useStore mergeInto): merge, then settle the gyms.
const sync = (mine, theirs) => { const m = mergeStates(mine, theirs); return settleGyms(m, highestStamp(m) + 1) }

// Each inventory: how a screen writes one list of it at `ts`, and how to read that list back.
const KINDS = {
  dumbbells: {
    set: (S, v, ts) => { S.dumbbells = { ...S.dumbbells, kg: { weights: v, _ts: ts } } },
    get: inv => inv.dumbbells?.kg?.weights,
    home: [5, 10, 15, 20], big: [10, 20, 30], more: [10, 20, 30, 40], other: [10, 20, 30, 50],
  },
  plates: {
    set: (S, v, ts) => { S.plates = { ...S.plates, kg: { ...v, _ts: ts } } },
    get: inv => { const { _ts, ...counts } = inv.plates?.kg || {}; return counts },
    home: { 20: 2, 10: 2 }, big: { 20: 4, 10: 2 }, more: { 25: 2, 20: 4, 10: 2 }, other: { 20: 6 },
  },
  stackWeights: {
    set: (S, v, ts) => { S.stackWeights = { ...S.stackWeights, m1: { unit: 'kg', weights: v, _ts: ts } } },
    get: inv => inv.stackWeights?.m1?.weights,
    home: [5, 10], big: [10, 20, 30], more: [10, 20, 30, 40], other: [7, 14],
  },
  // The bars carry no stamp of their own: the setting's edit stamp stands in for it.
  barDefaults: {
    set: (S, v) => { S.barDefaults = { kg: { barbell: v } } },
    get: inv => inv.barDefaults?.kg?.barbell,
    home: 15, big: 17.5, more: 10, other: 12,
  },
}

// Both devices agree: Home gym is active, Big gym holds its own lists (edited there at 2001).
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
  const top = S => K.get(S), at = (S, id) => K.get(gym(S, id))
  // Device B goes to Big gym, edits the list at 3001 and syncs: the server has it.
  const edited = base => change(change(base, s => { switchGym(s, 'big', 3000) }, 3000), s => { K.set(s, K.more, 3001) }, 3001)

  it('keeps another device’s newer list, whichever of the two syncs second', () => {
    const base = agreed(K)
    const B = edited(base)
    // Device A has not seen that. It switches to Big gym later (no edit), then syncs.
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    for (const merged of [sync(A, B), sync(B, A)]) {
      expect(top(merged)).toEqual(K.more)
      expect(at(merged, 'big')).toEqual(K.more)
      expect(at(merged, 'home')).toEqual(K.home)
    }
  })

  it('a switch is not an edit of either gym: the lists say the same, the edit stamps stay', () => {
    const base = agreed(K)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    expect(at(A, 'big')).toEqual(at(base, 'big'))
    expect(gym(A, 'big')._f).toEqual(gym(base, 'big')._f)
    expect(gym(A, 'home')[kind]).toEqual(gym(base, 'home')[kind])
    expect(gym(A, 'home')._f).toEqual(gym(base, 'home')._f)
  })

  // An app from 1.4.4 to 1.4.6 takes any difference between the two copies for an edit.
  it('after a switch, an edit and a merge the two copies are identical, stamps included', () => {
    const base = agreed(K)
    const B = edited(base)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    const E = change(A, s => { K.set(s, K.other, 4500) }, 4500)
    // A clock that runs behind: the change lifts the edit's stamp past every one the copy holds.
    const late = change(A, s => { K.set(s, K.other, 1) }, 1)
    for (const S of [A, E, late, sync(A, B), sync(B, A), sync(E, B)]) {
      expect(gym(S, 'big')[kind] || {}).toEqual(S[kind] || {})
      expect(JSON.stringify(gym(S, 'big')[kind] || {})).toBe(JSON.stringify(S[kind] || {}))
    }
    // The switch stamped the lists it loaded, and the bars, with its own time.
    if (kind === 'barDefaults') expect(A.edited.barDefaults).toBe(A.edited.invGym)
    else expect(Object.values(A[kind]).every(e => e._ts === A.edited.invGym)).toBe(true)
  })

  it('a switch at the very time the list here was last stamped is still told from an edit', () => {
    const base = agreed(K)
    const B = edited(base)
    // This device goes to Big gym and back, then to Big gym again within the same millisecond:
    // the lists it loads would carry the stamp the top-level copy has already.
    let A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    A = change(A, s => { switchGym(s, 'home', 4100) }, 4100)
    A = change(A, s => { switchGym(s, 'big', 4100) }, 4100)
    if (kind !== 'barDefaults') expect(Object.values(A[kind])[0]._ts).toBe(A.edited.invGym)
    for (const merged of [sync(A, B), sync(B, A)]) {
      expect(top(merged)).toEqual(K.more)
      expect(at(merged, 'big')).toEqual(K.more)
    }
  })

  it('an edit made after the switch still wins over the other device’s older one', () => {
    const base = agreed(K)
    const B = edited(base)
    let A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    A = change(A, s => { K.set(s, K.other, 4001) }, 4001)
    for (const merged of [sync(A, B), sync(B, A)]) {
      expect(top(merged)).toEqual(K.other)
      expect(at(merged, 'big')).toEqual(K.other)
    }
  })

  it('the other device’s edit wins when it came after the switch here', () => {
    const base = agreed(K)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    // B was at Big gym since 3000 and edits at 5000, without having seen A's switch.
    const B = change(change(base, s => { switchGym(s, 'big', 3000) }, 3000), s => { K.set(s, K.more, 5000) }, 5000)
    for (const merged of [sync(A, B), sync(B, A)]) {
      expect(top(merged)).toEqual(K.more)
      expect(at(merged, 'big')).toEqual(K.more)
    }
  })

  it('the switch still wins over the list of the gym another device is at', () => {
    const base = agreed(K)
    // Device C stays at Home gym and edits its list there, before A's switch and unseen by it.
    const C = change(base, s => { K.set(s, K.other, 3500) }, 3500)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    for (const merged of [sync(A, C), sync(C, A)]) {
      expect(merged.activeEquipId).toBe('big')
      expect(top(merged)).toEqual(K.big)
      expect(at(merged, 'big')).toEqual(K.big)
      expect(at(merged, 'home')).toEqual(K.other)
    }
  })

  it('switching away right after the merge does not hand the older list back to the gym', () => {
    const base = agreed(K)
    const B = edited(base)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    // The merged copy as it stands before anything settled it.
    let S = mergeStates(A, B)
    S = change(S, s => { switchGym(s, 'home', 6000) }, 6000)
    expect(top(S)).toEqual(K.home)
    expect(at(S, 'big')).toEqual(K.more)
    S = change(S, s => { switchGym(s, 'big', 7000) }, 7000)
    expect(top(S)).toEqual(K.more)
  })

  it('every device ends on the same lists', () => {
    const base = agreed(K)
    const B = edited(base)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    // A third device with a change of its own that touches no gym.
    const C = change(base, s => { s.restSec = 75 }, 3200)
    const ab = sync(A, B)
    const viaA = sync(C, ab), viaB = sync(sync(C, B), A)
    for (const S of [viaA, viaB]) {
      expect(top(S)).toEqual(K.more)
      expect(at(S, 'big')).toEqual(K.more)
      expect(at(S, 'home')).toEqual(K.home)
    }
    expect(viaA[kind]).toEqual(viaB[kind])
    expect(viaA.equipProfiles.map(p => p[kind])).toEqual(viaB.equipProfiles.map(p => p[kind]))
  })

  it('an older app’s edit after the switch still reaches the active gym', () => {
    const base = agreed(K)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    // 1.4.3 knows the top-level list only: it edits that and stamps the edit, nothing else.
    const old = oldChange(A, s => { K.set(s, K.other, 8000) }, 8000)
    syncGymInventory(old, null, 8001)
    expect(at(old, 'big')).toEqual(K.other)
    expect(at(old, 'home')).toEqual(K.home)
  })

  // The stamp that says when the gym was chosen (`edited.invGym`) also moves without a switch.
  // A list edited before that, on a device that had not seen it, is an edit all the same.
  it('an edit made before another device created the first gym is kept', () => {
    const start = { ...clone(DEF), unit: 'kg', _ts: 100 }
    K.set(start, K.home, 51)
    start._ts = stampChange(null, start, 1000)
    const B = change(start, s => { K.set(s, K.other, 3001) }, 3001)
    const A = change(start, s => { s.equipProfiles = [{ id: 'home', name: 'Home gym', equipment: ['dumbbell'], accV: 2 }]; s.activeEquipId = 'home' }, 4000)
    for (const merged of [sync(A, B), sync(B, A)]) {
      expect(top(merged)).toEqual(K.other)
      expect(at(merged, 'home')).toEqual(K.other)
    }
  })

  // The bars are left out: their only stamp on the gym is the migration's own, which is later.
  it.runIf(kind !== 'barDefaults')('an older app’s edit made before this device’s first change after the update is kept', () => {
    const start = { ...clone(DEF), unit: 'kg', _ts: 100, equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: ['dumbbell'], accV: 2, _ts: 10 },
    ], activeEquipId: 'home' }
    K.set(start, K.home, 51)
    start._ts = stampChange(null, start, 1000)
    const old = oldChange(start, s => { K.set(s, K.other, 4000) }, 4000)
    // The first change here after the update: the gym gets its lists and is named, unstamped.
    const mine = change(start, s => { s.restSec = 75 }, 5000)
    expect(mine.invGym).toBe('home')
    expect(mine.edited.invGym).toBeUndefined()
    for (const merged of [sync(mine, old), sync(old, mine)]) {
      expect(top(merged)).toEqual(K.other)
      expect(at(merged, 'home')).toEqual(K.other)
    }
  })

  it('an older app’s edit, then its switch of the profile: the edit goes to the gym it was made at', () => {
    let old = oldChange(agreed(K), s => { K.set(s, K.other, 3001) }, 3001)
    old = oldChange(old, s => { s.activeEquipId = 'big' }, 3500)
    const S = change(old, s => { s.restSec = 75 }, 6000)
    expect(S.invGym).toBe('big')
    expect(at(S, 'home')).toEqual(K.other)
    expect(top(S)).toEqual(K.big)
  })

  it('a gym an older app switched to is loaded by the next change, not by the merge', () => {
    const base = agreed(K)
    const B = edited(base)
    const old = oldChange(base, s => { s.activeEquipId = 'big' }, 5000)
    const merged = mergeStates(change(base, s => { s.restSec = 91 }, 5500), old)
    const copy = clone(merged)
    expect(settleGyms(merged)).toEqual(copy)
    // The change that loads it stamps the load, so B's edit of that gym still wins afterwards.
    const N = change(merged, s => { s.restSec = 92 }, 6000)
    expect(N.invGym).toBe('big')
    expect(N.edited.invGym).toBe(6000)
    for (const S of [sync(B, N), sync(N, B)]) {
      expect(top(S)).toEqual(K.more)
      expect(at(S, 'big')).toEqual(K.more)
    }
  })
})

// A restore the way the store makes it (useStore importBackup): "Merge them in" stamps the backup's
// settings, "Replace" also what it sets differently from the copies it knew.
const restore = (S, others, now, replace = false) => {
  const R = clone(S)
  stampRestore(R, others, now)
  if (replace) stampReplace(R, others.filter(Boolean), now)
  restoreGym(R, now)
  R._ts = now
  return R
}

describe.each(Object.keys(KINDS))('a restored backup: %s', kind => {
  const K = KINDS[kind]
  const top = S => K.get(S), at = (S, id) => K.get(gym(S, id))
  const routines = [{ id: 'r1', name: 'Push', ex: [] }, { id: 'r2', name: 'Pull', ex: [] }]
  const atBig = () => change({ ...agreed(K), routines }, s => { switchGym(s, 'big', 2500) }, 2500)

  // The restore stamps every setting with one time, the gym in use among them, as a switch does.
  it.each([['merged in', false], ['replacing', true]])('%s, keeps its list at the gym over an older edit on another device', (_how, replace) => {
    const base = atBig()
    const other = change(base, s => { K.set(s, K.more, 3001) }, 3001)
    const R = restore(base, [base], 5000, replace)
    expect(JSON.stringify(gym(R, 'big')[kind] || {})).toBe(JSON.stringify(R[kind] || {}))
    expect(gym(R, 'big')._f[kind]).toBe(5000)
    for (const merged of [sync(R, other), sync(other, R)]) {
      expect(top(merged)).toEqual(K.big)
      expect(at(merged, 'big')).toEqual(K.big)
      expect(at(merged, 'home')).toEqual(K.home)
    }
    // An edit made after the restore wins as before.
    const later = change(sync(R, other), s => { K.set(s, K.other, 6000) }, 6000)
    for (const merged of [sync(later, R), sync(R, later)]) expect(at(merged, 'big')).toEqual(K.other)
  })

  it('still does after changes that have nothing to do with the gym', () => {
    const base = atBig()
    const other = change(base, s => { K.set(s, K.more, 3001) }, 3001)
    let R = restore(base, [base], 5000)
    // The routines put in another order, a setting changed: neither is an edit of the lists.
    R = change(R, s => { s.routines = [s.routines[1], s.routines[0]] }, 5100)
    R = change(R, s => { s.restSec = 75 }, 5200)
    expect(R.edited.routineOrder).toBe(5100)
    for (const merged of [sync(R, other), sync(other, R)]) {
      expect(top(merged)).toEqual(K.big)
      expect(at(merged, 'big')).toEqual(K.big)
    }
  })

  // "Replace" compares the backup's lists with the ones on screen, which belong to another gym here.
  it.each([['at once', false], ['after the routines were put in another order', true]])('a backup taken at another gym, replacing: its list stays, %s', (_when, reorder) => {
    const atHome = { ...agreed(K), routines }
    const backup = clone(atHome)
    const cur = change(atHome, s => { switchGym(s, 'big', 2600) }, 2600)
    const other = change(atHome, s => { K.set(s, K.other, 3001) }, 3001)
    let R = restore(backup, [cur, null], 5000, true)
    if (reorder) R = change(R, s => { s.routines = [s.routines[1], s.routines[0]] }, 5500)
    for (const merged of [sync(R, other), sync(other, R)]) {
      const S = change(merged, s => { s.restSec = 77 }, 7000)
      expect(S.activeEquipId).toBe('home')
      expect(top(S)).toEqual(K.home)
      expect(at(S, 'home')).toEqual(K.home)
      expect(at(S, 'big')).toEqual(K.big)
    }
  })

  // The restore chooses the gym now. Another device's switch before it, not yet seen, is older.
  it('the lists another device loaded at another gym before the restore do not come in under its gym', () => {
    const atHome = agreed(K)
    const other = change(atHome, s => { switchGym(s, 'big', 3000) }, 3000)
    const R = restore(atHome, [atHome], 5000)
    for (const merged of [sync(R, other), sync(other, R)]) {
      const S = change(merged, s => { s.restSec = 77 }, 7000)
      expect(S.activeEquipId).toBe('home')
      expect(top(S)).toEqual(K.home)
      expect(at(S, 'home')).toEqual(K.home)
      expect(at(S, 'big')).toEqual(K.big)
    }
  })
})

describe('a restored backup', () => {
  it('with the built-in bars takes a gym’s own bars back to them', () => {
    const K = KINDS.barDefaults
    const base = change(change(agreed(K), s => { switchGym(s, 'big', 2500) }, 2500), s => { delete s.barDefaults }, 2600)
    const other = change(base, s => { K.set(s, K.more) }, 3001)
    const R = restore(base, [base], 5000)
    for (const merged of [sync(R, other), sync(other, R)]) {
      expect('barDefaults' in merged).toBe(false)
      expect(gym(merged, 'big').barDefaults).toEqual({})
    }
  })

  it('from before 1.4.4, or without gyms, is left as it is', () => {
    const S = { ...clone(DEF), unit: 'kg', _ts: 100, barDefaults: { kg: { barbell: 15 } } }
    const copy = clone(S)
    expect(restoreGym(S, 5000)).toEqual(copy)
    const old = { ...clone(copy), equipProfiles: [{ id: 'home', name: 'Home gym', equipment: [], accV: 2, _ts: 10 }], activeEquipId: 'home' }
    const oldCopy = clone(old)
    expect(restoreGym(old, 5000)).toEqual(oldCopy)
  })
})

// Found by an independent review of the first fix, each one a list lost that 1.4.6 kept.
describe('what tells a list that was loaded from one that was edited', () => {
  const K = KINDS.dumbbells
  const lists = S => ({ kg: S.dumbbells?.kg?.weights, lb: S.dumbbells?.lb?.weights })
  const lb = (S, v, ts) => { S.dumbbells = { ...S.dumbbells, lb: { weights: v, _ts: ts } } }
  // A conflict resolved by the store: the merged copy is this device's, with its time.
  const merge = (mine, theirs, now) => { const m = sync(mine, theirs); m._ts = Math.max(now, Number(m._ts) || 0); return m }
  const atBig = () => change(agreed(K), s => { switchGym(s, 'big', 2500) }, 2500)

  it('a list the gym takes from the top-level copy at a merge is stamped as its edit', () => {
    const base = atBig()
    // B adds an lb list at Big gym and pushes first, then stays offline.
    const B1 = change(base, s => { lb(s, [25, 45], 3100) }, 3100)
    // A edited the kg list before that without having seen it: its push gets the conflict.
    let A = change(base, s => { K.set(s, K.more, 3001) }, 3001)
    A = merge(A, B1, 3200)
    expect(lists(gym(A, 'big'))).toEqual({ kg: K.more, lb: [25, 45] })
    expect(gym(A, 'big')._f.dumbbells).toBeGreaterThan(3100)
    // A goes to Home gym and back: the kg list now carries a switch's stamp, not the edit's.
    A = change(A, s => { switchGym(s, 'home', 4000) }, 4000)
    A = change(A, s => { switchGym(s, 'big', 4100) }, 4100)
    // B, still on the copy it pushed, changes something else and syncs; A pulls the result.
    const B = merge(change(B1, s => { s.restSec = 75 }, 5000), A, 5100)
    expect(lists(B)).toEqual({ kg: K.more, lb: [25, 45] })
    expect(lists(gym(B, 'big'))).toEqual({ kg: K.more, lb: [25, 45] })
    const end = change(B, s => { s.restSec = 76 }, 6000)
    expect(lists(end)).toEqual({ kg: K.more, lb: [25, 45] })
  })

  it('the first change after the update from 1.4.3 that is itself a list edit stays an edit', () => {
    const start = { ...clone(DEF), unit: 'kg', _ts: 100, equipProfiles: [{ id: 'home', name: 'Home gym', equipment: ['dumbbell'], accV: 2, _ts: 10 }], activeEquipId: 'home' }
    K.set(start, K.home, 51)
    start._ts = stampChange(null, start, 1000)
    // G updates first: its first change names the gym, and later it adds an lb list.
    let G = change(start, s => { s.restSec = 75 }, 2000)
    expect(G.invGym).toBe('home')
    // A, not yet synced: its first change after the update edits the kg list.
    const A = change(start, s => { K.set(s, K.other, 3000) }, 3000)
    expect(K.get(gym(A, 'home'))).toEqual(K.other)
    expect(A.invGym).toBe('home')
    expect(A.edited.invGym).toBeUndefined()
    G = change(G, s => { lb(s, [25], 3500) }, 3500)
    for (const merged of [merge(A, G, 4000), merge(G, A, 4000)]) {
      const S = change(merged, s => { s.restSec = 77 }, 5000)
      expect(lists(S)).toEqual({ kg: K.other, lb: [25] })
      expect(lists(gym(S, 'home'))).toEqual({ kg: K.other, lb: [25] })
    }
  })

  // Naming the gym is no choice of gym: a switch made meanwhile on an updated device is.
  it('a device that updates late does not take the lists back to the gym it was at', () => {
    const start = { ...clone(DEF), unit: 'kg', _ts: 100, equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: ['dumbbell'], accV: 2, _ts: 10 }, { id: 'big', name: 'Big gym', equipment: ['dumbbell'], accV: 2, _ts: 11 },
    ], activeEquipId: 'home' }
    K.set(start, K.home, 51)
    start._ts = stampChange(null, start, 1000)
    let G = change(start, s => { s.restSec = 75 }, 2000)
    G = change(G, s => { switchGym(s, 'big', 2100) }, 2100)
    G = change(G, s => { K.set(s, K.big, 2200) }, 2200)
    const late = change(start, s => { s.restSec = 80 }, 5000)
    for (const merged of [merge(late, G, 6000), merge(G, late, 6000)]) {
      const S = change(merged, s => { s.restSec = 77 }, 7000)
      expect(S.invGym).toBe('big')
      expect(lists(S).kg).toEqual(K.big)
      expect(lists(gym(S, 'big')).kg).toEqual(K.big)
      expect(lists(gym(S, 'home')).kg).toEqual(K.home)
    }
  })

  // Only the stamp of the switch itself says "loaded": an older one is somebody's edit.
  it('an older app’s edit of a list the switch never loaded is kept', () => {
    const base = agreed(K)
    let Y = change(base, s => { switchGym(s, 'big', 3000) }, 3000)
    Y = change(Y, s => { lb(s, [25, 45], 4000) }, 4000)
    const Z = oldChange(Y, s => { lb(s, [30], 4500) }, 4500)
    // X switches to Big gym later, on a copy from before Big gym had an lb list at all.
    const X = change(base, s => { switchGym(s, 'big', 5000) }, 5000)
    for (const merged of [sync(X, Z), sync(Z, X)]) {
      expect(merged.edited.invGym).toBe(5000)
      expect(lists(merged)).toEqual({ kg: K.big, lb: [30] })
      expect(lists(gym(merged, 'big'))).toEqual({ kg: K.big, lb: [30] })
    }
  })

  it('a list re-saved as it was is not an edit of the gym', () => {
    const base = atBig()
    const A = change(base, s => { K.set(s, K.big, 5000) }, 5000)
    expect(gym(A, 'big')._f).toEqual(gym(base, 'big')._f)
    expect(JSON.stringify(gym(A, 'big').dumbbells)).toBe(JSON.stringify(A.dumbbells))
  })

  it('another unit’s list added at the gym on another device arrives with the edit', () => {
    const base = agreed(K)
    let B = change(base, s => { switchGym(s, 'big', 3000) }, 3000)
    B = change(B, s => { K.set(s, K.more, 3001) }, 3001)
    B = change(B, s => { lb(s, [25, 45], 3002) }, 3002)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    for (const merged of [sync(A, B), sync(B, A)]) {
      expect(lists(merged)).toEqual({ kg: K.more, lb: [25, 45] })
      expect(lists(gym(merged, 'big'))).toEqual({ kg: K.more, lb: [25, 45] })
      // The list that was loaded keeps the stamp of the switch, the newest choice of gym.
      expect(merged.dumbbells.kg._ts).toBe(merged.edited.invGym)
    }
  })
})

describe.each(Object.keys(KINDS))('an older app moved the profile: %s', kind => {
  const K = KINDS[kind]
  const top = S => K.get(S), at = (S, id) => K.get(gym(S, id))

  it('picking the gym the lists still belong to loads nothing, so another device’s edit of it stays', () => {
    const base = change(agreed(K), s => { switchGym(s, 'big', 2500) }, 2500)
    const B = change(base, s => { K.set(s, K.more, 3001) }, 3001)
    // 1.4.3 switched the profile to Home gym; here Big gym is picked again before any other change.
    const A0 = oldChange(base, s => { s.activeEquipId = 'home' }, 2700)
    const A = change(A0, s => { expect(switchGym(s, 'big', 4000)).toBe(true) }, 4000)
    expect(A.activeEquipId).toBe('big')
    expect(A.edited.invGym).toBe(base.edited.invGym)
    expect(gym(A, 'big')._f).toEqual(gym(base, 'big')._f)
    for (const merged of [sync(A, B), sync(B, A)]) {
      expect(top(merged)).toEqual(K.more)
      expect(at(merged, 'big')).toEqual(K.more)
    }
  })

  it('a list edited in the change that loads the new gym goes to the gym it was edited at', () => {
    const old = oldChange(agreed(K), s => { s.activeEquipId = 'big' }, 2700)
    // The clock here runs behind the copy's stamps: the edit is told by what changed, not by time.
    const S = change(old, s => { K.set(s, K.other, 1500) }, 1500)
    expect(S.invGym).toBe('big')
    expect(at(S, 'home')).toEqual(K.other)
    expect(top(S)).toEqual(K.big)
    expect(at(S, 'big')).toEqual(K.big)
  })

  it('a merge leaves a gym that has yet to be loaded alone, even with an edit waiting for the old one', () => {
    let old = oldChange(agreed(K), s => { K.set(s, K.other, 3001) }, 3001)
    old = oldChange(old, s => { s.activeEquipId = 'big' }, 3500)
    const copy = clone(old)
    expect(settleGyms(old, 9000)).toEqual(copy)
  })

  it('leaving a gym hands it an edit an older app made of its list', () => {
    const A = change(agreed(K), s => { switchGym(s, 'big', 4000) }, 4000)
    const old = oldChange(A, s => { K.set(s, K.other, 8000) }, 8000)
    const S = change(old, s => { switchGym(s, 'home', 9000) }, 9000)
    expect(top(S)).toEqual(K.home)
    expect(at(S, 'big')).toEqual(K.other)
  })
})

describe('the bars at a switch', () => {
  const K = KINDS.barDefaults
  // The usual case right after the update: every gym starts with the bars you had.
  it('are stamped with it though both gyms have the same, so an older edit at the other gym stays there', () => {
    const start = { ...clone(DEF), unit: 'kg', _ts: 100, barDefaults: { kg: { barbell: 20 } }, edited: { barDefaults: 60 }, equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: [], accV: 2, _ts: 10 }, { id: 'big', name: 'Big gym', equipment: [], accV: 2, _ts: 11 },
    ], activeEquipId: 'home' }
    let S = syncGymInventory(start, null, 1000)
    S._ts = stampChange(null, S, 1000)
    S = change(S, s => { s.restSec = 61 }, 1100)
    const C = change(S, s => { K.set(s, 15) }, 3500)
    const A = change(S, s => { switchGym(s, 'big', 4000) }, 4000)
    expect(A.edited.barDefaults).toBe(4000)
    expect(gym(A, 'big')._f).toEqual(gym(S, 'big')._f)
    for (const merged of [sync(A, C), sync(C, A)]) {
      const end = change(merged, s => { s.restSec = 62 }, 6000)
      expect(K.get(end)).toBe(20)
      expect(K.get(gym(end, 'big'))).toBe(20)
      expect(K.get(gym(end, 'home'))).toBe(15)
    }
  })
})

describe('settling the two copies key by key', () => {
  const K = KINDS.dumbbells
  const atBig = () => change(agreed(K), s => { switchGym(s, 'big', 2500) }, 2500)
  const both = S => [S.dumbbells, gym(S, 'big').dumbbells]

  it('an entry only one copy has goes to the other', () => {
    const A = atBig()
    A.dumbbells = { ...A.dumbbells, lb: { weights: [25], _ts: 2600 } }
    gym(A, 'big').dumbbells = { ...gym(A, 'big').dumbbells, none: { on: true, _ts: 2700 } }
    for (const S of [syncGymInventory(clone(A), null, 9000), settleGyms(clone(A), 9000)]) {
      for (const inv of both(S)) {
        expect(inv.lb).toEqual({ weights: [25], _ts: 2600 })
        expect(inv.none).toEqual({ on: true, _ts: 2700 })
      }
    }
  })

  it('of an entry both hold differently, the one stamped last stays; the top-level one on a tie', () => {
    const newerOwn = atBig()
    gym(newerOwn, 'big').dumbbells = { kg: { weights: K.more, _ts: 9000 } }
    newerOwn.edited = { ...newerOwn.edited, invGym: 1 }
    const newerTop = atBig()
    newerTop.dumbbells = { kg: { weights: K.other, _ts: 9000 } }
    const tie = atBig()
    gym(tie, 'big').dumbbells = { kg: { weights: K.more, _ts: tie.dumbbells.kg._ts } }
    tie.edited = { ...tie.edited, invGym: 1 }
    for (const [S, want] of [[newerOwn, K.more], [newerTop, K.other], [tie, K.big]]) {
      const out = settleGyms(clone(S), 9500)
      for (const inv of both(out)) expect(inv.kg.weights).toEqual(want)
      expect(JSON.stringify(out.dumbbells)).toBe(JSON.stringify(gym(out, 'big').dumbbells))
    }
  })

  it('a gym that lacks one of its lists (not yet migrated) is left to the next change', () => {
    const S = atBig()
    delete gym(S, 'big').plates
    S.dumbbells = { kg: { weights: K.other, _ts: 9000 } }
    const copy = clone(S)
    expect(settleGyms(S, 9500)).toEqual(copy)
  })
})

describe('a copy written by 1.4.4 to 1.4.6', () => {
  // Those apps stamp both copies with the switch's time, as this one does.
  it('is left as it is: the same lists under the same stamps settle to nothing', () => {
    const K = KINDS.dumbbells
    const old = change(agreed(K), s => { switchGym(s, 'big', 4000) }, 4000)
    gym(old, 'big')._f = { ...gym(old, 'big')._f, dumbbells: 4000 }
    const copy = clone(old)
    syncGymInventory(old, null, 5000)
    expect(old).toEqual(copy)
    expect(settleGyms(old, 5000)).toEqual(copy)
  })
})
