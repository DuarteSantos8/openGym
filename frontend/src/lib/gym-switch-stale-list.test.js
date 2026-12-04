// @vitest-environment happy-dom
/* A gym switch is not an edit of the gym's lists (#1723). Switching stamps the top-level copy with
   the time of the switch, so it wins a sync with the list of the gym another device is still at
   (lib/gym-inventory.js restamp). On a device that had not synced yet, that stamp used to carry an
   older copy of the list over the edit another device made at that gym. */
import { describe, expect, it } from 'vitest'
import { DEF } from '../store/useStore.js'
import { syncGymInventory, settleGyms, switchGym } from './gym-inventory.js'
import { mergeStates, stampChange, stampRestore } from './sync-merge.js'

const clone = o => JSON.parse(JSON.stringify(o))
const gym = (S, id) => S.equipProfiles.find(p => p.id === id)
// One change the way the store makes it (useStore update): mutate, settle the gyms, stamp.
const change = (prev, fn, now) => { const S = clone(prev); fn(S); syncGymInventory(S, prev, now); S._ts = stampChange(prev, S, now); return S }
// A change by an app from before 1.4.4, which knows the top-level lists only.
const oldChange = (prev, fn, now) => { const S = clone(prev); fn(S); S._ts = stampChange(prev, S, now); return S }
// A conflict the way the store resolves it (useStore mergeInto): merge, then settle the gyms.
const sync = (mine, theirs) => settleGyms(mergeStates(mine, theirs))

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

  it('a switch leaves the gym’s own copy and its edit stamp alone', () => {
    const base = agreed(K)
    const A = change(base, s => { switchGym(s, 'big', 4000) }, 4000)
    expect(gym(A, 'big')[kind]).toEqual(gym(base, 'big')[kind])
    expect(gym(A, 'big')._f).toEqual(gym(base, 'big')._f)
    expect(gym(A, 'home')[kind]).toEqual(gym(base, 'home')[kind])
    expect(gym(A, 'home')._f).toEqual(gym(base, 'home')._f)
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
    // The first change here after the update: the gym gets its lists, `invGym` its stamp.
    const mine = change(start, s => { s.restSec = 75 }, 5000)
    expect(mine.edited.invGym).toBe(5000)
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

describe('a restored backup', () => {
  // The restore stamps the bars and `invGym` with one time, as a switch that changed the bars does.
  it('keeps its bars over an older edit of them on another device', () => {
    const K = KINDS.barDefaults
    const base = change(agreed(K), s => { switchGym(s, 'big', 2500) }, 2500)
    const other = change(base, s => { K.set(s, K.more) }, 3001)
    const R = clone(base)
    stampRestore(R, [base], 5000)
    R._ts = 5000
    expect(R.edited.barDefaults).toBe(R.edited.invGym)
    for (const merged of [sync(R, other), sync(other, R)]) {
      expect(K.get(merged)).toEqual(K.big)
      expect(K.get(gym(merged, 'big'))).toEqual(K.big)
    }
    // An edit of the bars made after the restore wins as before.
    const later = change(sync(R, other), s => { K.set(s, K.other) }, 6000)
    expect(K.get(gym(sync(later, R), 'big'))).toEqual(K.other)
  })

  // A restore stamps every setting, `invGym` among them, and loads no list.
  it('does not turn an edit made before it into a list that was only loaded', () => {
    const K = KINDS.dumbbells
    const base = change(agreed(K), s => { switchGym(s, 'big', 2500) }, 2500)
    // Two devices at Big gym edit different units; the gym's own lists merge as one field.
    const A = change(base, s => { K.set(s, K.more, 3001) }, 3001)
    const B = change(base, s => { s.dumbbells = { ...s.dumbbells, lb: { weights: [25, 45, 60], _ts: 3100 } } }, 3100)
    const R = clone(base)
    stampRestore(R, [base], 5000)
    R._ts = 5000
    expect(K.get(sync(A, B))).toEqual(K.more)
    const all = sync(sync(A, B), R)
    expect(K.get(all)).toEqual(K.more)
    expect(all.dumbbells.lb.weights).toEqual([25, 45, 60])
  })
})

describe('a copy written by 1.4.4 to 1.4.6', () => {
  // Those apps stamped the gym's own copy on a switch too, so both copies carry the switch's time.
  it('is left as it is: the same lists under the same stamps settle to nothing', () => {
    const K = KINDS.dumbbells
    const A = change(agreed(K), s => { switchGym(s, 'big', 4000) }, 4000)
    const old = clone(A)
    gym(old, 'big').dumbbells = clone(old.dumbbells)
    const copy = clone(old)
    syncGymInventory(old, null, 5000)
    expect(old).toEqual(copy)
    expect(settleGyms(old)).toEqual(copy)
  })
})
