/* api/sync-stamps.js is a hand copy of the stamping rules here (sync-merge.js), for the server's
   PUT /api/data. The two must agree; and what the server stamps for a writer that does not stamp
   its own changes (an older app, an API planner) must hold in this side's merge. */
import { describe, expect, it } from 'vitest'
import * as S from '../../../api/sync-stamps.js'
import { highestStamp, mergeDeletions, mergeEdits, mergeOptionalEntries, mergeStates, stampChange, stampEntry, stampEdits, stampRestore, stampOptionalCollections, visibleOptionalEntries, STAMPED_MAPS } from './sync-merge.js'
import { normalizeEntry } from './nutrition/entry.js'

const clone = v => JSON.parse(JSON.stringify(v))
it('optional stamping preserves malformed retained elements during unrelated edits on both sides', () => {
  const raw = [null, false, 17, [], { opaque: true }]
  const prev = { nutritionEntries: [...raw, { id: 'food', label: 'Before', _ts: 10, _f: { label: 10 } }] }
  const next = clone(prev); next.nutritionEntries.at(-1).label = 'After'
  const client = clone(next), server = clone(next)
  stampOptionalCollections(prev, client, 20); S.stampOptionalCollections(prev, server, 20)
  expect(client.nutritionEntries.slice(0, raw.length)).toEqual(raw)
  expect(server.nutritionEntries).toEqual(client.nutritionEntries)
  expect(visibleOptionalEntries(client, 'nutritionEntries').map(e => e.id)).toEqual(['food'])
  expect(client.nutritionEntries.at(-1)._f).toEqual({ label: 20 })
  const unchanged = clone(prev), serverUnchanged = clone(prev)
  stampOptionalCollections(prev, unchanged, 30); S.stampOptionalCollections(prev, serverUnchanged, 30)
  expect(unchanged).toEqual(prev); expect(serverUnchanged).toEqual(prev)
  for (const stamp of [stampOptionalCollections, S.stampOptionalCollections]) {
    const legacy = { workouts: [], _ts: 7 }, before = JSON.stringify(legacy)
    stamp(clone(legacy), legacy, 20)
    expect(JSON.stringify(legacy)).toBe(before)
  }
})
it('a row new to the copy keeps its own field clocks only when asked, none later than the change, on both sides', () => {
  const row = { id: 'meal', label: 'Oats', energyKcal: 300, note: 'x', _f: { label: 1, energyKcal: 1, note: 99 } }
  for (const stamp of [stampOptionalCollections, S.stampOptionalCollections]) {
    const own = stamp({ nutritionEntries: [] }, { nutritionEntries: [clone(row)] }, 20, { ownClocks: true })
    // `note` claims a clock after the change itself: it is the change's.
    expect(own.nutritionEntries[0]).toMatchObject({ _ts: 20, _f: { label: 1, energyKcal: 1, note: 20 } })
    // Without it (a replace, an unstamped writer) every first value is the change's, as before.
    const plain = stamp({ nutritionEntries: [] }, { nutritionEntries: [clone(row)] }, 20)
    expect(plain.nutritionEntries[0]._f).toEqual({ label: 20, energyKcal: 20, note: 20 })
    // A row the copy held already is an edit, clocks or not.
    const held = { nutritionEntries: [{ id: 'meal', label: 'Oats', energyKcal: 300, note: 'x', _ts: 10, _f: { label: 10, energyKcal: 10, note: 10 } }] }
    const edit = stamp(held, { nutritionEntries: [{ ...clone(row), energyKcal: 450 }] }, 20, { ownClocks: true })
    expect(edit.nutritionEntries[0]._f).toEqual({ label: 10, energyKcal: 20, note: 10 })
  }
})
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 } }

describe('api/sync-stamps.js matches sync-merge.js', () => {
  it('on random records and entries', () => {
    for (let seed = 1; seed < 300; seed++) {
      const R = rng(seed)
      const n = () => Math.floor(R() * 1000) * (R() < 0.3 ? -1 : 1)
      const recs = () => ({ workouts: { a: n(), b: n() }, favEx: { x: n() }, bodyweight: R() < 0.5 ? { '2026-10-01': n() } : undefined })
      const a = recs(), b = recs()
      expect(S.mergeDeletions(a, b)).toEqual(mergeDeletions(a, b))
      const ea = { restSec: n(), 'week.1': n() }, eb = { restSec: n(), queue: n() }
      expect(S.mergeEdits(ea, eb)).toEqual(mergeEdits(ea, eb))
      const doc = { _ts: n(), edited: ea, deleted: a, routines: [{ id: 'r', _ts: n(), _f: { name: n() } }], plates: { kg: { _ts: n() } } }
      expect(S.highestStamp(doc)).toBe(highestStamp(doc))
      const old = { id: 'r', name: 'A', ex: [1], _f: { ex: 5 }, ...(R() < 0.5 ? { _u: { ex: [1, 5, 5] } } : {}) }
      const x = { id: 'r', name: R() < 0.5 ? 'A' : 'B', ex: [1, R() < 0.5 ? 2 : 1], ...(R() < 0.3 ? { _u: { name: [0, 4], ex: [1, 5, 5] } } : {}) }
      expect(S.stampEntry(clone(old), clone(x), 99)).toEqual(stampEntry(clone(old), clone(x), 99))
    }
  })
})

describe('a removal and an add-back with the same stamp', () => {
  // QA round 2 (2026-10-06): two phones lifted their clocks from one highest stamp, so one's Undo
  // (-H-2) and the other's removal (+H-2) tied, and the first argument won: the device (local
  // first) and the server (stored first) kept opposite records.
  const H = 1_800_000_000_000
  it('merges the same in either order, on both sides: the add-back wins', () => {
    const a = { routines: { R: -(H + 2) } }, b = { routines: { R: H + 2 } }
    for (const f of [mergeDeletions, S.mergeDeletions]) {
      expect(f(a, b)).toEqual({ routines: { R: -(H + 2) } })
      expect(f(b, a)).toEqual({ routines: { R: -(H + 2) } })
    }
  })
  it('the routine put back with Undo is kept whichever phone merges first', () => {
    const R = { id: 'R', name: 'Push', ex: [], _ts: H - 10 }
    const base = { _ts: H, unit: 'kg', workouts: [], routines: [R], week: { 1: ['R'] } }
    const A = { ...clone(base), routines: [{ ...R, _ts: H + 2 }], deleted: { routines: { R: -(H + 2) } } }
    const B = { ...clone(base), routines: [], week: {}, deleted: { routines: { R: H + 2 } } }
    const ab = mergeStates(A, B), ba = mergeStates(B, A)
    expect(ab.deleted).toEqual(ba.deleted)
    expect(ab.routines.map(r => r.id)).toEqual(['R'])
    expect(ba.routines.map(r => r.id)).toEqual(['R'])
  })
})

describe('what the server stamps holds in the merge', () => {
  const T = 1_800_000_000_000
  const change = (prev, wall, mut) => { const n = clone(prev); mut(n); n._ts = stampChange(prev, n, wall); return n }
  const doc0 = () => ({ _ts: T, restSec: 90, queue: { label: 'US W1' }, edited: { queue: T },
    routines: [{ id: 'r1', name: 'A', ex: [], _ts: T }, { id: 'r2', name: 'B', ex: [], _ts: T }],
    workouts: [{ id: 'w1', d: '2026-10-01', start: T - 2e6, end: T - 1e6 }], favEx: [] })

  it('a planner\'s new week and removed routine survive a phone that reconnects with an older change', () => {
    const cur = doc0()
    const phone = change(cur, T + 60e3, S2 => { S2.workouts.push({ id: 'w2', d: '2026-10-06', start: T, end: T + 60e3 }) })   // offline
    const planned = clone(cur)
    planned.queue = { label: 'US W2' }
    planned.routines = planned.routines.filter(r => r.id !== 'r2')
    planned._ts = T + 30e3
    S.stampPut(cur, planned, { overRead: true, now: T + 30e3 })
    // the phone's later push gets the 409 and merges (phone's _ts is newer)
    const m = mergeStates(phone, planned)
    expect(m.queue).toEqual({ label: 'US W2' })
    expect(m.routines.map(r => r.id)).toEqual(['r1'])
    expect(m.workouts.map(w => w.id).sort()).toEqual(['w1', 'w2'])
  })

  it('an older app\'s offline delete and setting hold against an older change from an updated device', () => {
    const cur = doc0()
    const rc = change(cur, T + 5000, S2 => { S2.restSec = 60 })        // updated device, offline, not pushed yet
    const old = clone(cur); delete old.edited
    old.restSec = 180; old.workouts = []; old._ts = T + 9000              // v1.3.9, later
    S.stampPut(cur, old, { overRead: true, now: T + 9000 })
    const m = mergeStates(rc, old)
    expect(m.restSec).toBe(180)
    expect(m.workouts).toEqual([])
  })

  it('an older app\'s push keeps the removals on record, and an entry it brings back stays', () => {
    const cur = change(doc0(), T + 1000, S2 => { S2.workouts = [] })    // the RC deleted w1
    const old = clone(doc0()); delete old.edited                       // v1.3.9 offline, union brings w1 back
    old.favEx = []; old._ts = T + 2000
    S.stampPut(cur, old, { overRead: true, now: T + 2000 })
    expect(Object.keys(old.deleted.workouts)).toEqual(['w1'])
    expect(old.deleted.workouts.w1).toBeLessThan(0)   // kept, as added back: never flips back and forth
    const rcAgain = change(cur, T + 1500, S2 => { S2.restSec = 70 })
    expect(mergeStates(rcAgain, old).workouts.map(w => w.id)).toEqual(['w1'])
    expect(mergeStates(old, rcAgain).workouts.map(w => w.id)).toEqual(['w1'])
  })

  // RC review 2026-10-07: v1.3.9's exercise sheet saved a routine without the pyramid it does not
  // know, and the updated phone took that on its next merge.
  it('an older app\'s routine save keeps the pyramid on the updated phone too', () => {
    const cur = doc0()
    cur.routines[0].ex = [{ id: 'sq', sets: 4, reps: 12, weight: 40, pyramid: [12, 10, 8, 'max'] }]
    const rc = change(cur, T + 5000, S2 => { S2.restSec = 75 })   // the updated phone, not pushed yet
    const old = clone(cur); delete old.edited
    old.routines[0].ex = [{ id: 'sq', sets: 4, reps: 12, weight: 45 }]; old._ts = T + 9000
    S.stampPut(cur, old, { overRead: true, now: T + 9000 })
    for (const m of [mergeStates(rc, old), mergeStates(old, rc)]) {
      expect(m.routines[0].ex).toEqual([{ id: 'sq', sets: 4, reps: 12, weight: 45, pyramid: [12, 10, 8, 'max'] }])
      expect(m.restSec).toBe(75)
    }
  })

  // RC review 2026-10-07: an older app back from offline set the rest timer back on every device.
  it('an older app\'s older copy after a dead spot does not undo a setting the updated phone changed since', () => {
    const cur = change(doc0(), T + 1000, S2 => { S2.restSec = 60 })     // the updated phone, pushed
    const old = clone(doc0()); old.restSec = 90; old._ts = T + 9000         // v1.3.9 merged its older copy
    old.workouts.push({ id: 'w9', d: '2026-10-07', start: T + 8000, end: T + 9000 })
    S.stampPut(cur, old, { overRead: true, now: T + 9000 })
    expect(old.restSec).toBe(60)
    const later = change(cur, T + 2000, S2 => { S2.queue = { label: 'US W3' } })   // the phone, offline meanwhile
    for (const m of [mergeStates(later, old), mergeStates(old, later)]) {
      expect(m.restSec).toBe(60)
      expect(m.workouts.map(w => w.id).sort()).toEqual(['w1', 'w9'])
    }
  })
})

describe('your own goals for a month or a year (periodGoals, R3)', () => {
  it('are a stamped map per goal on both sides, never one setting stamped whole', () => {
    expect(S.STAMPED_MAPS).toContain('periodGoals')
    expect(S.highestStamp({ periodGoals: { g: { _ts: 77 } } })).toBe(highestStamp({ periodGoals: { g: { _ts: 77 } } }))
    const prev = { _ts: 1, periodGoals: { g: { period: 'month', metric: 'workouts', target: 16, _ts: 1 } } }
    const next = clone(prev); next.periodGoals.g.target = 20
    expect(stampEdits(prev, next, 5).edited?.periodGoals).toBeUndefined()
  })
  it('an older app that does not know them keeps them through its push, and through the merge', () => {
    const T = 1_800_000_000_000
    const cur = { _ts: T, unit: 'kg', workouts: [], restSec: 90, periodGoals: { g: { period: 'year', metric: 'volume', target: 500000, _ts: T } } }
    const old = clone(cur); delete old.periodGoals; old.restSec = 120; old._ts = T + 9000
    S.stampPut(cur, old, { overRead: true, now: T + 9000 })
    expect(old.periodGoals).toEqual(cur.periodGoals)
    for (const m of [mergeStates(cur, old), mergeStates(old, cur)]) expect(m.periodGoals).toEqual(cur.periodGoals)
  })
})

describe('an exercise left out of statistics (exStatsOff, R10)', () => {
  it('is a stamped map per exercise on both sides, never one setting stamped whole', () => {
    expect(S.STAMPED_MAPS).toContain('exStatsOff')
    expect(S.highestStamp({ exStatsOff: { a: { off: true, _ts: 77 } } })).toBe(highestStamp({ exStatsOff: { a: { off: true, _ts: 77 } } }))
    const prev = { _ts: 1, exStatsOff: { a: { off: true, _ts: 1 } } }
    const next = clone(prev); next.exStatsOff.a.off = false
    expect(stampEdits(prev, next, 5).edited?.exStatsOff).toBeUndefined()
  })
  it('an older app that does not know it keeps it through its push, and through the merge', () => {
    const T = 1_800_000_000_000
    const cur = { _ts: T, unit: 'kg', workouts: [], restSec: 90, exStatsOff: { '0032': { off: true, _ts: T } } }
    const old = clone(cur); delete old.exStatsOff; old.restSec = 120; old._ts = T + 9000
    S.stampPut(cur, old, { overRead: true, now: T + 9000 })
    expect(old.exStatsOff).toEqual(cur.exStatsOff)
    for (const m of [mergeStates(cur, old), mergeStates(old, cur)]) expect(m.exStatsOff).toEqual(cur.exStatsOff)
  })
  it('a clear made later wins on both sides', () => {
    const T = 1_800_000_000_000
    const on = { _ts: T, unit: 'kg', workouts: [], exStatsOff: { '0032': { off: true, _ts: T } } }
    const off = { _ts: T + 5, unit: 'kg', workouts: [], exStatsOff: { '0032': { off: false, _ts: T + 5 } } }
    for (const m of [mergeStates(on, off), mergeStates(off, on)]) expect(m.exStatsOff['0032']).toEqual({ off: false, _ts: T + 5 })
  })
})

describe('shoes and kit (gear, R13)', () => {
  it('are a stamped map per piece on both sides, never one setting stamped whole', () => {
    expect(S.STAMPED_MAPS).toContain('gear')
    expect(S.STAMPED_MAPS).toEqual(STAMPED_MAPS)
    expect(S.highestStamp({ gear: { g: { name: 'Pegasus', kind: 'shoes', _ts: 77 } } })).toBe(highestStamp({ gear: { g: { name: 'Pegasus', kind: 'shoes', _ts: 77 } } }))
    const prev = { _ts: 1, gear: { g: { name: 'Pegasus', kind: 'shoes', _ts: 1 } } }
    const next = clone(prev); next.gear.g.retired = true
    expect(stampEdits(prev, next, 5).edited?.gear).toBeUndefined()
  })
  it('an older app that does not know them keeps them through its push, and through the merge', () => {
    const T = 1_800_000_000_000
    const cur = { _ts: T, unit: 'kg', workouts: [], restSec: 90, gear: { g: { name: 'Pegasus', kind: 'shoes', lifeKm: 700, _ts: T } } }
    const old = clone(cur); delete old.gear; old.restSec = 120; old._ts = T + 9000
    S.stampPut(cur, old, { overRead: true, now: T + 9000 })
    expect(old.gear).toEqual(cur.gear)
    for (const m of [mergeStates(cur, old), mergeStates(old, cur)]) expect(m.gear).toEqual(cur.gear)
  })
  it('a removal made later wins on both sides', () => {
    const T = 1_800_000_000_000
    const kept = { _ts: T, unit: 'kg', workouts: [], gear: { g: { name: 'Pegasus', kind: 'shoes', _ts: T } } }
    const gone = { _ts: T + 5, unit: 'kg', workouts: [], gear: { g: { _ts: T + 5 } } }
    for (const m of [mergeStates(kept, gone), mergeStates(gone, kept)]) expect(m.gear.g).toEqual({ _ts: T + 5 })
  })
})

describe('the write ids are no setting', () => {
  it('neither a change nor a restored backup stamps them', () => {
    const prev = { _ts: 1, _wid: 'a', _wids: ['x'], restSec: 90 }
    const next = { ...clone(prev), _wid: 'b', _wids: ['x', 'a'] }
    expect(stampEdits(prev, next, 5).edited).toBeUndefined()
    expect(Object.keys(stampRestore({ _wid: 'b', _wids: ['a'], restSec: 60 }, [], 9).edited)).not.toContain('_wid')
  })
})


describe('the replacement-lineage rules match on both sides', () => {
  // The server's copy of the rules (api/sync-stamps.js) is a hand copy of the app's
  // (lib/replacement-lineage.js): the same training compared the same way, the same lineage
  // merged, the same conflict records, the same suppression planned.
  it('sees the same workout as the same training', async () => {
    const C = await import('./replacement-lineage.js')
    const w = over => ({ id: 'w', d: '2026-03-03', start: 1, end: 2, name: 'Bench', media: [{ hash: 'h1' }, { hash: 'h2' }],
      entries: [{ id: '0028', sets: [{ w: 100, r: 5, done: true }] }], ...over })
    for (let seed = 1; seed <= 40; seed++) {
      const a = w({ id: `a${seed}`, _ts: seed * 10, vol: 500 })
      const b = w({ id: `b${seed}`, _ts: seed * 20, entries: [{ id: '0028', sets: [{ w: 80, r: 3, done: true }] }] })
      expect(S.canonicalWorkout(a)).toEqual(C.canonicalWorkout(a))
      expect(S.canonicalWorkout(b)).toEqual(C.canonicalWorkout(b))
      expect(S.mediaHashesOf(a)).toEqual(C.mediaHashesOf(a))
      expect(S.workoutKeyOf(a)).toBe(C.workoutKeyOf(a))
      expect(S.materiallyDifferent(a, b)).toBe(C.materiallyDifferent(a, b))
      expect(S.materiallyDifferent(a, w({ id: 'c', _ts: seed * 30 }))).toBe(C.materiallyDifferent(a, w({ id: 'c', _ts: seed * 30 })))
    }
    // A per-side set carries its own intensifiers on the side (issue #60): the drops of a drop
    // set and the bursts of a rest-pause set are what was trained, and the two copies of the
    // rules have to read them the same way.
    const sides = (drop) => ({ id: 's', d: '2026-03-03', start: 1, end: 2, entries: [{ id: '0028', sets: [{
      w: 100, r: 10, done: true, type: 'dropset',
      sides: { L: { w: 100, r: 5, done: true, type: 'dropset', drops: [{ w: drop, r: 5 }] }, R: { w: 100, r: 5, done: true } },
    }] }] })
    expect(S.canonicalWorkout(sides(80))).toEqual(C.canonicalWorkout(sides(80)))
    expect(S.mediaHashesOf(sides(80))).toEqual(C.mediaHashesOf(sides(80)))
    expect(S.materiallyDifferent(sides(80), sides(60))).toBe(true)
    expect(S.materiallyDifferent(sides(80), sides(80))).toBe(false)
    expect(S.materiallyDifferent(sides(80), sides(60))).toBe(C.materiallyDifferent(sides(80), sides(60)))
    // What was trained, not only what was typed: the block of an exercise (lib/workout-model.js
    // isRecoveryBlockEntry), the meaning of a dumbbell weight (lib/dumbbells.js entryDbLoad) and
    // the result of a run on the clock (lib/circuit.js runResult) are part of the training, and
    // the two copies of the rules have to read them the same way.
    const training = (over) => ({
      id: 't', d: '2026-03-03', start: 1, end: 2,
      entries: [{ id: '0028', sets: [{ w: 20, r: 8, done: true }] }],
      circuits: [{ mode: 'amrap', ids: ['0028'], rounds: 3, extra: 2, roundTimes: [300, 300, 290], sec: 890 }],
      ...over,
    })
    const mobility = training({ entries: [{ id: '0028', block: 'mobility', sets: [{ w: 20, r: 8, done: true }] }] })
    const cooldown = training({ entries: [{ id: '0028', target: { id: '0028', block: 'cooldown' }, sets: [{ w: 20, r: 8, done: true }] }] })
    const each = training({ entries: [{ id: '0028', target: { id: '0028', dbLoad: 'each' }, sets: [{ w: 20, r: 8, done: true }] }] })
    const total = training({ entries: [{ id: '0028', target: { id: '0028', dbLoad: 'total' }, sets: [{ w: 20, r: 8, done: true }] }] })
    const more = training({ circuits: [{ mode: 'amrap', ids: ['0028'], rounds: 3, extra: 8, roundTimes: [300, 300, 290], sec: 890 }] })
    for (const [x, y] of [[mobility, training({})], [cooldown, training({})], [each, total], [training({}), more], [mobility, each]]) {
      expect(S.canonicalWorkout(x)).toEqual(C.canonicalWorkout(x))
      expect(S.canonicalWorkout(y)).toEqual(C.canonicalWorkout(y))
      expect(S.materiallyDifferent(x, y)).toBe(true)
      expect(S.materiallyDifferent(x, y)).toBe(C.materiallyDifferent(x, y))
    }
    expect(S.materiallyDifferent(mobility, mobility)).toBe(false)
    expect(S.materiallyDifferent(each, each)).toBe(false)
  })

  it('brings the versions a conflict record holds into the unit of the document, like the client', async () => {
    // The stored records of a push hold whole workouts, and a workout is in the profile's unit:
    // the server brings the stored ones into the unit of the document it stores, the way the
    // client brings a whole copy over (frontend/src/lib/sync-merge.js inUnitOf).
    const U = await import('./units.js')
    const kg = { A: { target: 'A', at: 1, winner: 'B', kept: null, resolvedAt: null,
      versions: [{ key: 'B', at: 1, workout: { id: 'B', bw: 82.4, vol: 700, entries: [{
        id: '0025', topW: 80, target: { id: '0025', weight: 80, inc: 2.5, backoffStep: 5, tm: 100 },
        sets: [{ w: 80, r: 5, done: true, type: 'dropset', drops: [{ w: 60, r: 5 }] }],
      }] } }] } }
    const client = U.convertStateUnit({ unit: 'kg', replaceConflicts: kg }, 'lb').replaceConflicts
    const server = S.convertConflictUnits(kg, 'kg', 'lb')
    // The cached volume is the one thing the server cannot sum again (it has no exercise
    // catalogue); the client recomputes it from the converted sets. Every other number is the
    // same on both sides.
    const withoutVol = m => JSON.parse(JSON.stringify(m, (k, v) => (k === 'vol' ? undefined : v)))
    expect(withoutVol(server)).toEqual(withoutVol(client))
    // The stored copy is left as it was.
    expect(kg.A.versions[0].workout.entries[0].sets[0].w).toBe(80)
    // An exercise pinned to its own unit (frontend/src/lib/ex-unit.js) converts exactly, not on
    // the plate grid, and the two copies of the rules have to read the pin the same way.
    const pinned = { '0025': { unit: 'lb', _ts: 1 } }
    const clientPinned = U.convertStateUnit({ unit: 'kg', exUnit: pinned, replaceConflicts: kg }, 'lb').replaceConflicts
    const serverPinned = S.convertConflictUnits(kg, 'kg', 'lb', pinned)
    expect(withoutVol(serverPinned)).toEqual(withoutVol(clientPinned))
    expect(serverPinned.A.versions[0].workout.entries[0].sets[0].w).toBe(176.37)
    // A summary has no sets to add up again, so both sides carry its converted volume.
    const summary = { A: { ...kg.A, versions: [{ key: 'B', at: 1, workout: { id: 'B', d: '2026-03-03', entries: [], volumeOnly: true, vol: 1000 } }] } }
    expect(S.convertConflictUnits(summary, 'kg', 'lb')).toEqual(U.convertStateUnit({ unit: 'kg', replaceConflicts: summary }, 'lb').replaceConflicts)
  })

  it('merges the lineage and the conflict records the same way', async () => {
    const C = await import('./replacement-lineage.js')
    for (let seed = 1; seed <= 60; seed++) {
      const at = seed * 1000
      const a = { B: { replaces: 'A', at } }
      const b = { C: { replaces: 'A', at: at + 1 } }
      expect(S.mergeReplaceLineage(a, b)).toEqual(C.mergeReplaceLineage(a, b))
      expect(S.mergeReplaceLineage(b, a)).toEqual(C.mergeReplaceLineage(b, a))
      const ca = { A: { target: 'A', at, winner: 'B', kept: null, resolvedAt: null, versions: [{ key: 'B', at, workout: { id: 'B' } }] } }
      const cb = { A: { target: 'A', at: at + 1, winner: 'C', kept: 'C', resolvedAt: at + 1, versions: [{ key: 'C', at: at + 1, workout: { id: 'C' } }] } }
      expect(S.mergeReplaceConflicts(ca, cb)).toEqual(C.mergeReplaceConflicts(ca, cb))
      expect(S.mergeReplaceConflicts(cb, ca)).toEqual(C.mergeReplaceConflicts(cb, ca))
    }
  })

  it('plans the same suppression, and measures the same room', async () => {
    const C = await import('./replacement-lineage.js')
    const workouts = [
      { id: 'A', d: '2026-03-03', start: 1, end: 2, entries: [{ id: '0028', sets: [{ w: 100, r: 5, done: true }] }] },
      { id: 'B', d: '2026-03-03', start: 1, end: 2, entries: [{ id: '0028', sets: [{ w: 80, r: 3, done: true }] }] },
      { id: 'C', d: '2026-03-03', start: 1, end: 2, entries: [{ id: '0028', sets: [{ w: 60, r: 2, done: true }] }] },
    ]
    const lineage = { B: { replaces: 'A', at: 10 }, C: { replaces: 'A', at: 20 } }
    expect(S.lineagePlan(workouts, lineage, {})).toEqual(C.lineagePlan(workouts, lineage, {}))
    const chained = { ...lineage, D: { replaces: 'B', at: 30 } }
    expect(S.lineagePlan(workouts, chained, {})).toEqual(C.lineagePlan(workouts, chained, {}))
    // The removals the merge recorded: a workout the person deleted is not put back out of the
    // conflict record, on both sides.
    const deleted = { C: 999 }
    const withoutC = workouts.filter(w => w.id !== 'C')
    const rec = { A: { target: 'A', at: 10, winner: 'C', kept: null, resolvedAt: null, versions: [{ key: 'C', at: 20, workout: workouts[2] }] } }
    expect(S.lineagePlan(withoutC, lineage, rec, deleted)).toEqual(C.lineagePlan(withoutC, lineage, rec, deleted))
    expect(S.lineagePlan(withoutC, lineage, rec, deleted).workouts.map(w => w.id)).not.toContain('C')
    expect(S.lineagePlan(withoutC, lineage, rec).workouts.map(w => w.id)).toContain('C')
    expect(S.conflictUsage({})).toEqual(C.conflictUsage({}))
    expect(S.conflictUsage({ A: { target: 'A', at: 1, winner: 'B', kept: null, resolvedAt: null, versions: [] } }))
      .toEqual(C.conflictUsage({ A: { target: 'A', at: 1, winner: 'B', kept: null, resolvedAt: null, versions: [] } }))
  })
})

describe('optional collection helper parity', () => {
  it('uses identical field merge, deletion, stamping and projection rules on both sides', async () => {
    const C = await import('./sync-merge.js')
    expect(S.OPTIONAL_COLLECTIONS).toEqual(C.OPTIONAL_COLLECTIONS)
    for (const key of C.OPTIONAL_COLLECTIONS) for (let seed = 1; seed <= 100; seed++) {
      const R = rng(seed), time = () => Math.floor(R() * 4) + 1
      const entry = () => ({ id: 'a', schemaVersion: 1, value: Math.floor(R() * 4), _ts: time(), _f: { value: time(), schemaVersion: 1 } })
      const a = { [key]: [entry()], deleted: { [key]: { a: R() < 0.5 ? 3 : -3 } } }
      const b = { [key]: [entry(), { id: 'b', value: seed, _ts: 1 }], deleted: { [key]: { a: R() < 0.5 ? 4 : -4 } } }
      expect(S.mergeOptionalEntries(a[key], b[key])).toEqual(C.mergeOptionalEntries(a[key], b[key]))
      expect(S.mergeOptionalCollections(a, b, {})).toEqual(C.mergeOptionalCollections(a, b, {}))
      expect(S.visibleOptionalEntries(a, key)).toEqual(C.visibleOptionalEntries(a, key))
      expect(S.stampOptionalCollections(a, clone(b), 20)).toEqual(C.stampOptionalCollections(a, clone(b), 20))
      expect(S.highestStamp(a)).toBe(C.highestStamp(a))
      expect(S.mergeDeletions(a.deleted, b.deleted)).toEqual(C.mergeDeletions(a.deleted, b.deleted))
    }
  })
})

describe('nutrition amount groups merge atomically on client and API', () => {
  const food = fields => ({
    id: '22d16a0e-fdb7-4956-b785-a1ffe219b60c', schemaVersion: 1,
    createdAt: '2026-02-01T03:30:00.000Z', createdBy: 'file-import', source: 'OpenNutriTracker',
    externalId: 'beans', day: '2026-02-01', timeZone: 'UTC', meal: 'lunch', label: 'Beans',
    ...fields,
  })
  const grams = (at = 10, serving = true) => food({
    amountG: 50, ...(serving ? { serving: { label: 'bowl', count: 1, size: 50, unit: 'g' } } : {}),
    _ts: at, _f: { amountG: at, ...(serving ? { serving: at } : {}) },
  })
  const millilitres = (at = 20, serving = false) => food({
    amountMl: 250, ...(serving ? { serving: { label: 'glass', count: 1, size: 250, unit: 'mL' } } : {}),
    _ts: at, _f: { amountMl: at, ...(serving ? { serving: at } : {}) },
  })
  const bothOrders = (a, b, check) => {
    const ab = mergeOptionalEntries([a], [b]), ba = mergeOptionalEntries([b], [a])
    expect(ab).toEqual(ba)
    expect(S.mergeOptionalEntries([a], [b])).toEqual(ab)
    expect(S.mergeOptionalEntries([b], [a])).toEqual(ab)
    check(ab[0])
    return ab[0]
  }
  it('chooses the newest complete dimension in either argument order and keeps field evidence', () => {
    const merged = bothOrders(grams(10), millilitres(20), row => {
      expect(row).toMatchObject({ amountMl: 250, _f: { amountG: 10, amountMl: 20, serving: 10 } })
      expect(row).not.toHaveProperty('amountG')
      expect(row).not.toHaveProperty('serving')
      expect(normalizeEntry(row).supported).toBe(true)
    })
    expect(mergeOptionalEntries([merged], [millilitres(20)])).toEqual([merged])
    expect(S.mergeOptionalEntries([merged], [millilitres(20)])).toEqual([merged])
  })
  it('reverses the winner with the timestamps, including atomic serving removal', () => {
    bothOrders(grams(30, false), millilitres(20, true), row => {
      expect(row).toMatchObject({ amountG: 50 })
      expect(row).not.toHaveProperty('amountMl')
      expect(row).not.toHaveProperty('serving')
      expect(normalizeEntry(row).supported).toBe(true)
    })
  })
  it('breaks equal group timestamps deterministically and converges with a third copy', () => {
    const a = grams(10), b = millilitres(10), third = food({ amountG: 75, fatG: 3, _ts: 15, _f: { amountG: 15, fatG: 15 } })
    const first = bothOrders(a, b, row => expect(normalizeEntry(row).supported).toBe(true))
    const left = mergeOptionalEntries([first], [third])
    const right = mergeOptionalEntries([third], mergeOptionalEntries([b], [a]))
    const reverse = mergeOptionalEntries([third], [first])
    expect(left).toEqual(right)
    expect(left).toEqual(reverse)
    expect(S.mergeOptionalEntries([first], [third])).toEqual(left)
    expect(left[0].amountG).toBe(75)
    expect(left[0].fatG).toBe(3)
    expect(left[0]).not.toHaveProperty('amountMl')
    expect(normalizeEntry(left[0]).supported).toBe(true)
  })
  it('settles a cleared portion the same way whichever device syncs first', () => {
    const cleared = food({ serving: { label: 'bowl', count: 1, size: 50, unit: 'g' }, _ts: 30, _f: { amountG: 30, serving: 30 } })
    const copies = [grams(10), millilitres(20, true), cleared]
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]
    for (const merge of [mergeOptionalEntries, S.mergeOptionalEntries]) {
      const results = orders.flatMap(([x, y, z]) => [
        merge(merge([copies[x]], [copies[y]]), [copies[z]]),
        merge([copies[x]], merge([copies[y]], [copies[z]])),
      ])
      for (const r of results) expect(r).toEqual(results[0])
      expect(results[0][0]).not.toHaveProperty('amountG')
      expect(results[0][0]).not.toHaveProperty('amountMl')
    }
  })
  it('keeps a malformed portion whole while it is newest, and lets a newer portion replace it whole', () => {
    const malformed = at => food({ amountG: 50, amountMl: 250, _ts: at, _f: { amountG: at, amountMl: at } })
    for (const merge of [mergeOptionalEntries, S.mergeOptionalEntries]) {
      const newest = merge([malformed(30)], [grams(20)])[0]
      expect(newest.amountG).toBe(50)
      expect(newest.amountMl).toBe(250)
      expect(newest).not.toHaveProperty('serving')
      const older = merge([malformed(10)], [grams(20)])[0]
      expect(older).toMatchObject({ amountG: 50, serving: { label: 'bowl', count: 1, size: 50, unit: 'g' } })
      expect(older).not.toHaveProperty('amountMl')
    }
  })
  it('gives one result for coherent, malformed, finely rounded and legacy copies in every sync order', () => {
    const copies = [
      food({ amountG: 50, _ts: 10, _f: { amountG: 10 } }),
      food({ amountMl: 250, _ts: 20, _f: { amountMl: 20 } }),
      food({ amountG: 50, amountMl: 250, _ts: 5, _f: { amountG: 5, amountMl: 5 } }),
      // servingAmount rounds the count first, so 1.0004 x 50 is a readable 50 g (normalizeEntry agrees).
      food({ amountG: 50, serving: { label: 'bowl', count: 1.0004, size: 50, unit: 'g' }, _ts: 15, _f: { amountG: 15, serving: 15 } }),
      // A copy from before schemaVersion settles as a portion too.
      (({ schemaVersion, ...legacy }) => legacy)(food({ amountG: 80, _ts: 18, _f: { amountG: 18 } })),
      // Version 0 is legacy input too.
      food({ schemaVersion: 0, amountMl: 90, serving: { label: 'cup', count: 1, size: 90, unit: 'mL' }, _ts: 8, _f: { amountMl: 8, serving: 8 } }),
    ]
    expect(normalizeEntry(copies[3]).supported).toBe(true)
    const orders = [[0, 1, 2, 3, 4, 5], [4, 5, 2, 0, 1, 3], [3, 2, 4, 1, 0, 5], [5, 1, 3, 0, 4, 2], [2, 3, 0, 5, 1, 4]]
    for (const merge of [mergeOptionalEntries, S.mergeOptionalEntries]) {
      const results = orders.flatMap(o => {
        const rows = o.map(i => [copies[i]])
        return [rows.reduce((acc, r) => merge(acc, r)), rows.reduceRight((acc, r) => merge(r, acc))]
      })
      for (const r of results) expect(r).toEqual(results[0])
      expect(results[0][0].amountMl).toBe(250)
      expect(results[0][0]).not.toHaveProperty('amountG')
    }
  })

  it('merges explicit legacy nulls like cleared amounts, preserving the winning representation', () => {
    const base = { nutritionEntries: [food({ amountG: 50 })] }
    stampOptionalCollections({}, base, 1)
    for (const middle of [{ amountG: null, amountMl: 100 }, { amountG: null }]) {
      const copies = [{ amountMl: null }, middle, { amountG: 75 }].map((values, i) => {
        const next = clone(base)
        delete next.nutritionEntries[0].amountG
        Object.assign(next.nutritionEntries[0], values)
        expect(normalizeEntry(next.nutritionEntries[0]).supported).toBe(true)
        stampOptionalCollections(base, next, i + 2)
        return next.nutritionEntries
      })
      for (const merge of [mergeOptionalEntries, S.mergeOptionalEntries]) {
        const [a, b, c] = copies
        const reference = merge(merge(a, b), c)
        for (const [x, y, z] of [[a,b,c],[a,c,b],[b,a,c],[b,c,a],[c,a,b],[c,b,a]]) {
          expect(merge(x, merge(y, z))).toEqual(reference)
          expect(merge(merge(x, y), z)).toEqual(reference)
          expect(merge(reference, x)).toEqual(reference)
        }
        expect(reference[0].amountG).toBe(75)
        expect(reference[0]).not.toHaveProperty('amountMl')
        expect(normalizeEntry(reference[0]).supported).toBe(true)
      }
    }
  })

  it('preserves the newest opaque future portion across mixed-schema merge orders and replay', () => {
    const legacyG = { id: 'r', amountG: 100, _ts: 10, note: 'retain me' }
    const legacyMl = { id: 'r', schemaVersion: 0, amountMl: 200, _ts: 20 }
    const future = { id: 'r', schemaVersion: 2, _ts: 30, nextAmount: 'opaque' }
    const futureEdit = { ...future, amountMl: 'future representation', _ts: 40 }
    // A later future edit clears the amount with an explicit stamp; replaying futureEdit must not bring it back.
    const futureClear = { id: 'r', schemaVersion: 2, nextAmount: 'opaque', _ts: 50, _f: { schemaVersion: 30, nextAmount: 30, amountMl: 50 } }
    for (const merge of [mergeOptionalEntries, S.mergeOptionalEntries]) {
      for (const copies of [[legacyG, legacyMl, future], [legacyMl, future, futureEdit], [legacyMl, futureEdit, futureClear]]) {
        const [a, b, c] = copies.map(row => [row])
        const reference = merge(merge(a, b), c)
        for (const [x, y, z] of [[a,b,c],[a,c,b],[b,a,c],[b,c,a],[c,a,b],[c,b,a]]) {
          expect(merge(x, merge(y, z))).toEqual(reference)
          expect(merge(merge(x, y), z)).toEqual(reference)
          expect(merge(reference, x)).toEqual(reference)
        }
        expect(reference[0]).toMatchObject({ schemaVersion: 2, nextAmount: 'opaque' })
        expect(reference[0]).not.toHaveProperty('amountG')
        if (copies.includes(futureClear)) expect(reference[0]).not.toHaveProperty('amountMl')
        else if (copies.includes(futureEdit)) expect(reference[0].amountMl).toBe(futureEdit.amountMl)
        else {
          expect(reference[0]).not.toHaveProperty('amountMl')
          expect(reference[0].note).toBe('retain me')
        }
      }
    }
  })

  it('lets a newer supported portion, such as a restored backup, replace a future portion whole', () => {
    const server = { nutritionEntries: [food({ schemaVersion: 2, amountMl: 'future representation', _ts: 30, _f: { schemaVersion: 30, amountMl: 30 } })] }
    const backup = { nutritionEntries: [food({ amountG: 50, serving: { label: 'bowl', count: 1, size: 50, unit: 'g' } })] }
    stampRestore(backup, [server], 60)
    for (const merge of [mergeOptionalEntries, S.mergeOptionalEntries]) {
      const restored = merge(server.nutritionEntries, backup.nutritionEntries)
      expect(merge(backup.nutritionEntries, server.nutritionEntries)).toEqual(restored)
      expect(restored[0]).toMatchObject({ schemaVersion: 1, amountG: 50 })
      expect(restored[0]).not.toHaveProperty('amountMl')
      expect(normalizeEntry(restored[0]).supported).toBe(true)
      // Replaying the older future copy afterwards keeps the restore.
      expect(merge(restored, server.nutritionEntries)).toEqual(restored)
    }
  })

  it('converges after independent edits to a common amount, serving and dimension', () => {
    const base = { nutritionEntries: [food({ amountG: 50, customField: 'kept' })] }
    stampOptionalCollections({}, base, 1)
    const edit = (fields, time) => {
      const copy = clone(base)
      delete copy.nutritionEntries[0].amountG
      Object.assign(copy.nutritionEntries[0], fields)
      stampOptionalCollections(base, copy, time)
      return copy.nutritionEntries
    }
    const portion = { label: 'bowl', count: 1, size: 50, unit: 'g' }
    const a = edit({ amountG: 50, serving: portion }, 3)
    const b = edit({ amountG: 75 }, 2)
    const c = edit({ amountMl: 100 }, 4)
    for (const merge of [mergeOptionalEntries, S.mergeOptionalEntries]) {
      expect(merge(a, b, 'importedActivities')[0]).toMatchObject({ amountG: 75, serving: portion })
      expect(merge([{ ...a[0], schemaVersion: 2 }], [{ ...b[0], schemaVersion: 2 }])[0])
        .toMatchObject({ amountG: 75, serving: portion })
      expect(merge(a, b)[0]).toMatchObject({ amountG: 50, serving: portion })
      let reference
      for (const [x, y, z] of [[a,b,c],[a,c,b],[b,a,c],[b,c,a],[c,a,b],[c,b,a]]) {
        const result = merge(merge(x, y), z)
        expect(result).toEqual(merge(x, merge(y, z)))
        expect(merge(merge(merge(result, z), x), y)).toEqual(result)
        expect(result[0]).toMatchObject({ amountMl: 100, customField: 'kept' })
        expect(normalizeEntry(result[0]).supported).toBe(true)
        reference ??= result
        expect(result).toEqual(reference)
      }
    }
  })
})

describe('replacement lineage settles newer archived edits', () => {
  const workout = (weight, at) => ({
    id: 'B', d: '2026-12-12', start: 100, end: 200, _ts: at, vol: weight * 5,
    entries: [{ id: '0028', sets: [{ w: weight, r: 5, done: true }] }],
  })
  const lineage = { B: { replaces: 'A', at: 300 } }

  it('uses the newer snapshot for a live winner without losing either edit', async () => {
    const C = await import('./replacement-lineage.js')
    const live = workout(100, 300)
    const archived = workout(120, 400)
    const records = { A: { target: 'A', at: 400, winner: 'B', kept: 'B', resolvedAt: 350,
      versions: [{ key: 'B', at: 400, workout: archived }] } }
    for (const engine of [C, S]) {
      const plan = engine.lineagePlan([live], lineage, records)
      expect(plan.workouts).toEqual([archived])
      expect(plan.conflicts.A.versions.map(v => v.workout)).toEqual([live, archived])
      const newerLive = workout(130, 450)
      expect(engine.lineagePlan([newerLive], lineage, records).workouts).toEqual([newerLive])
    }
    expect(C.lineagePlan([live], lineage, records)).toEqual(S.lineagePlan([live], lineage, records))
  })
})

describe('replacement lineage preserves the effective set mode', () => {
  const workout = (id, row, target) => ({
    id, d: '2026-12-12', start: 100, end: 200, _ts: id === 'B' ? 300 : 400,
    entries: [{ id: '0028', target, sets: [{ w: 100, r: 5, done: true, ...row }] }],
  })
  const claims = { B: { replaces: 'A', at: 300 }, C: { replaces: 'A', at: 400 } }
  it('keeps both equal-numbered versions when their effective modes differ', async () => {
    const C = await import('./replacement-lineage.js')
    const reps = workout('B', { mode: 'reps', sec: 30 }, { mode: 'time' })
    const time = workout('C', { sec: 30 }, { unit: 'seconds' })
    for (const engine of [C, S]) {
      expect(engine.materiallyDifferent(reps, time)).toBe(true)
      expect(engine.lineagePlan([reps, time], claims, {}).conflicts.A.versions.map(v => v.workout)).toEqual([reps, time])
      expect(engine.materiallyDifferent(time, workout('C', { mode: 'time', sec: 30 }))).toBe(false)
    }
    expect(C.canonicalWorkout(reps)).toEqual(S.canonicalWorkout(reps))
    expect(C.canonicalWorkout(time)).toEqual(S.canonicalWorkout(time))
  })
})

describe('replacement lineage preserves recorded misses', () => {
  const workout = (id, set, target) => ({
    id, d: '2026-12-12', start: 100, end: 200, _ts: id === 'B' ? 300 : 400,
    entries: [{ id: '0028', target, sets: [set] }],
  })
  const load = { w: 100, done: true }
  const split = left => ({ w: 100, r: 5, done: true, sides: { L: left, R: { ...load, r: 5 } } })
  const claims = { B: { replaces: 'A', at: 300 }, C: { replaces: 'A', at: 400 } }
  it.each([
    ['full set', load, { ...load, r: 0 }],
    ['completed side', split(load), split({ ...load, r: 0 })],
  ])('distinguishes an omitted count from a miss for a %s', async (_name, missing, missed) => {
    const C = await import('./replacement-lineage.js')
    const first = workout('B', missing)
    const second = workout('C', missed)
    for (const engine of [C, S]) {
      expect(engine.materiallyDifferent(first, second)).toBe(true)
      const result = engine.lineagePlan([first, second], claims, {})
      expect(result.conflicts.A.versions.map(v => v.workout)).toEqual([first, second])
    }
    expect(C.canonicalWorkout(first)).toEqual(S.canonicalWorkout(first))
    expect(C.canonicalWorkout(second)).toEqual(S.canonicalWorkout(second))
  })

  it('does not record a miss on a side when makeWarmupAt moves its parent into warm-up', async () => {
    const C = await import('./replacement-lineage.js')
    const { makeWarmupAt } = await import('./history.js')
    const warmup = makeWarmupAt([split({ ...load, r: 0 })], 0)[0]
    const first = workout('B', { ...warmup, sides: { ...warmup.sides, L: load } })
    const second = workout('C', warmup)
    expect(second.entries[0].sets[0]).toMatchObject({ phase: 'warmup', sides: { L: { r: 0, done: true } } })
    for (const engine of [C, S]) {
      expect(engine.materiallyDifferent(first, second)).toBe(false)
      expect(engine.lineagePlan([first, second], claims, {}).conflicts).toBeNull()
    }
  })

  it.each([
    ['unticked row', { ...load, done: false }],
    ['warm-up', { ...load, warmup: true }],
    ['explicit phase', { ...load, phase: ' WARM_UP ' }],
    ['timed target', load, { unit: 'seconds' }],
    ['cardio by result', { ...load, min: 0 }],
    ['distance target', split(load), { mode: 'distance' }],
  ])('does not treat a zero on a %s as a miss', async (_name, set, target) => {
    const C = await import('./replacement-lineage.js')
    const zero = set.sides ? split({ ...load, r: 0 }) : { ...set, r: 0 }
    for (const engine of [C, S]) {
      expect(engine.materiallyDifferent(workout('B', set, target), workout('C', zero, target))).toBe(false)
    }
  })
})

describe('replacement lineage preserves logged failure', () => {
  const workout = (id, fields = {}) => ({
    id, d: '2026-12-12', start: 100, end: 200, _ts: id === 'B' ? 300 : 400,
    entries: [{ id: '0028', sets: [{ w: 100, r: 5, done: true, ...fields }] }],
  })
  const claims = { B: { replaces: 'A', at: 300 }, C: { replaces: 'A', at: 400 } }
  it.each(['frontend', 'API'])('captures a failure-only difference in the %s', async implementation => {
    const C = await import('./replacement-lineage.js')
    const engine = implementation === 'frontend' ? C : S
    const failed = workout('B', { failure: true })
    const unmarked = workout('C')
    expect(engine.canonicalWorkout(failed).entries[0].sets[0].failure).toBe(true)
    expect(engine.materiallyDifferent(failed, unmarked)).toBe(true)
    const result = engine.lineagePlan([failed, unmarked], claims, {})
    expect(result.workouts.map(w => w.id)).toEqual(['C'])
    expect(result.conflicts.A.versions.map(v => v.workout)).toEqual(expect.arrayContaining([failed, unmarked]))
    expect(result).toEqual(C.lineagePlan([failed, unmarked], claims, {}))
    expect(engine.canonicalWorkout(failed)).toEqual(C.canonicalWorkout(failed))
  })

  it('keeps absent, false and ignored warm-up marks equivalent on both sides', async () => {
    const C = await import('./replacement-lineage.js')
    for (const engine of [C, S]) {
      expect(engine.materiallyDifferent(workout('B'), workout('C', { failure: false }))).toBe(false)
      expect(engine.materiallyDifferent(
        workout('B', { warmup: true }),
        workout('C', { warmup: true, failure: true }),
      )).toBe(false)
      expect(engine.materiallyDifferent(
        workout('B', { phase: 'warmup' }),
        workout('C', { phase: 'warmup', failure: true }),
      )).toBe(false)
    }
  })
})

describe('replacement lineage preserves authored set annotations', () => {
  const workout = (id, fields = {}, target) => ({
    id, d: '2026-12-12', start: 100, end: 200, _ts: id === 'B' ? 300 : 400,
    entries: [{ id: '0028', target, sets: [{ w: 100, r: 5, done: true, ...fields }] }],
  })
  const claims = { B: { replaces: 'A', at: 300 }, C: { replaces: 'A', at: 400 } }
  it.each([
    ['tag', workout('B', { tag: 'red' }), workout('C', { tag: 'blue' })],
    ['tempo override', workout('B', { tempo: '3-1-X-0' }), workout('C', { tempo: '1-1-1-0' })],
    ['inherited tempo', workout('B', {}, { tempo: '3-1-X-0' }), workout('C', {}, { tempo: '1-1-1-0' })],
  ])('captures a distinct %s on both sides', async (_name, first, second) => {
    const C = await import('./replacement-lineage.js')
    for (const engine of [C, S]) {
      expect(engine.materiallyDifferent(first, second)).toBe(true)
      const result = engine.lineagePlan([first, second], claims, {})
      expect(result.conflicts.A.versions.map(v => v.workout)).toEqual([first, second])
    }
    expect(C.canonicalWorkout(first)).toEqual(S.canonicalWorkout(first))
    expect(C.canonicalWorkout(second)).toEqual(S.canonicalWorkout(second))
  })

  it('ignores unknown annotations and normalizes equivalent tempos', async () => {
    const C = await import('./replacement-lineage.js')
    for (const engine of [C, S]) {
      expect(engine.materiallyDifferent(workout('B', { tag: 'invalid', tempo: '0-0-0-0' }), workout('C'))).toBe(false)
      expect(engine.materiallyDifferent(workout('B', { tempo: '3/1/x/0' }), workout('C', {}, { tempo: '3-1-X-0' }))).toBe(false)
    }
  })
})

describe('replacement lineage preserves machine settings and bands', () => {
  const workout = (id, fields) => ({
    id, d: '2026-12-12', start: 100, end: 200, _ts: id === 'B' ? 300 : 400,
    entries: [{ id: '0028', sets: [{ min: 20, speed: 5, done: true, ...fields }] }],
  })
  const claims = { B: { replaces: 'A', at: 300 }, C: { replaces: 'A', at: 400 } }
  it.each([
    ['incline', { incline: 0 }, { incline: 12 }],
    ['level', { level: 2 }, { level: 8 }],
    ['bands', { bands: ['b-red'] }, { bands: ['b-blue'] }],
    ['per-side incline', { sides: { L: { incline: 2 } } }, { sides: { L: { incline: 8 } } }],
  ])('retains distinct %s in both implementations', async (_name, first, second) => {
    const C = await import('./replacement-lineage.js')
    const a = workout('B', first), b = workout('C', second)
    for (const engine of [C, S]) {
      expect(engine.materiallyDifferent(a, b)).toBe(true)
      const result = engine.lineagePlan([a, b], claims, {})
      expect(result.workouts.map(w => w.id)).toEqual(['C'])
      expect(result.conflicts.A.versions.map(v => v.key).sort()).toEqual(['B', 'C'])
    }
    expect(C.canonicalWorkout(a)).toEqual(S.canonicalWorkout(a))
    expect(C.canonicalWorkout(b)).toEqual(S.canonicalWorkout(b))
    expect(C.lineagePlan([a, b], claims, {})).toEqual(S.lineagePlan([a, b], claims, {}))
  })
  it('does not turn flat or unordered equivalent band selections into conflicts', async () => {
    const C = await import('./replacement-lineage.js')
    for (const engine of [C, S]) {
      expect(engine.materiallyDifferent(workout('B', {}), workout('C', { incline: 0, level: 0, bands: [] }))).toBe(false)
      expect(engine.materiallyDifferent(workout('B', { bands: ['b-red', 'b-blue'] }), workout('C', { bands: ['b-blue', 'b-red', 'b-blue'] }))).toBe(false)
    }
  })

  it('retains distinct logged equipment brands and recognizes equivalent names', async () => {
    const C = await import('./replacement-lineage.js')
    const branded = (id, brand) => {
      const w = workout(id, {})
      return { ...w, gym: { id: 'gym' }, entries: [{ ...w.entries[0], brand }] }
    }
    const life = branded('B', ' Life   Fitness '), techno = branded('C', 'Technogym')
    for (const engine of [C, S]) {
      expect(engine.materiallyDifferent(life, techno)).toBe(true)
      expect(engine.materiallyDifferent(life, branded('C', 'life fitness'))).toBe(false)
      expect(engine.materiallyDifferent(branded('B', ' '), branded('C', null))).toBe(false)
      const result = engine.lineagePlan([life, techno], claims, {})
      expect(result.conflicts.A.versions.map(v => v.key).sort()).toEqual(['B', 'C'])
    }
    expect(C.canonicalWorkout(life)).toEqual(S.canonicalWorkout(life))
    expect(C.lineagePlan([life, techno], claims, {})).toEqual(S.lineagePlan([life, techno], claims, {}))
  })
})

// nutritionFoods (lib/nutrition/foods.js): a favourite's portion settles as one group on both
// sides, exactly like a diary entry's, and a recipe's ingredient list moves as one field.
describe('saved foods merge the same on both sides', () => {
  const fav = (o = {}) => ({ id: '22222222-2222-4222-8222-000000000001', schemaVersion: 1, kind: 'favorite', label: 'Oats', createdAt: '2026-11-14T10:00:00.000Z', amountG: 50, energyKcal: 190, ...o })
  it('a favourite portion changed on two devices is never mixed', () => {
    const base = { nutritionFoods: [fav()] }
    stampOptionalCollections({}, base, 1)
    const edit = (values, at) => {
      const next = clone(base)
      for (const k of ['amountG', 'amountMl', 'serving']) delete next.nutritionFoods[0][k]
      Object.assign(next.nutritionFoods[0], values)
      stampOptionalCollections(base, next, at)
      return next.nutritionFoods
    }
    const a = edit({ amountMl: 200 }, 2)
    const b = edit({ amountG: 80, serving: { label: 'bowl', count: 2, size: 40, unit: 'g' } }, 3)
    for (const merge of [mergeOptionalEntries, S.mergeOptionalEntries]) {
      const out = merge(a, b, 'nutritionFoods')
      expect(merge(b, a, 'nutritionFoods')).toEqual(out)
      expect(out[0]).toMatchObject({ amountG: 80, serving: { count: 2 } })
      expect(out[0]).not.toHaveProperty('amountMl')
    }
    expect(mergeOptionalEntries(a, b, 'nutritionFoods')).toEqual(S.mergeOptionalEntries(a, b, 'nutritionFoods'))
  })
  it('client and server agree on stamps, deletions and visibility of saved foods', () => {
    const recipe = { id: '22222222-2222-4222-8222-000000000002', schemaVersion: 1, kind: 'recipe', label: 'Soup', servings: 2, ingredients: [{ label: 'Carrot', amountG: 300 }] }
    const prev = { nutritionFoods: [fav(), recipe] }
    stampOptionalCollections({}, prev, 5)
    const client = clone(prev), server = clone(prev)
    for (const s of [client, server]) { s.nutritionFoods[1].ingredients = [{ label: 'Carrot', amountG: 400 }]; s.nutritionFoods.splice(0, 1) }
    stampOptionalCollections(prev, client, 9)
    S.stampOptionalCollections(prev, server, 9)
    expect(server).toEqual(client)
    expect(visibleOptionalEntries(client, 'nutritionFoods').map(r => r.id)).toEqual([recipe.id])
    expect(S.visibleOptionalEntries(server, 'nutritionFoods').map(r => r.id)).toEqual([recipe.id])
    expect(client.nutritionFoods.find(r => r.id === recipe.id)._f.ingredients).toBe(9)
  })
})

describe('a recipe yield is one group on both sides', () => {
  const ID = '22222222-2222-4222-8222-000000000003'
  const carrot = (g, kcal) => ({ label: 'Carrot', amountG: g, energyKcal: kcal })
  const base = () => {
    const prev = { nutritionFoods: [{ id: ID, schemaVersion: 1, kind: 'recipe', label: 'Soup', createdAt: '2026-11-14T10:00:00.000Z', servings: 2, ingredients: [carrot(300, 120)] }] }
    stampOptionalCollections({}, prev, 1)
    return prev
  }
  const edit = (prev, patch, at) => {
    const next = clone(prev)
    const r = next.nutritionFoods[0]
    for (const [k, v] of Object.entries(patch)) if (v === undefined) delete r[k]; else r[k] = v
    stampOptionalCollections(prev, next, at)
    return next.nutritionFoods
  }
  it('servings set on one device and ingredients on another are never mixed: the newer group wins whole', () => {
    const prev = base()
    const a = edit(prev, { servings: 4 }, 2)
    const b = edit(prev, { ingredients: [carrot(600, 240)], preparedTotal: { amount: 900, unit: 'g' } }, 3)
    for (const merge of [mergeOptionalEntries, S.mergeOptionalEntries]) {
      const out = merge(a, b, 'nutritionFoods'), back = merge(b, a, 'nutritionFoods')
      expect(back).toEqual(out)
      expect(out[0]).toMatchObject({ servings: 2, ingredients: [carrot(600, 240)], preparedTotal: { amount: 900, unit: 'g' } })
    }
    expect(mergeOptionalEntries(a, b, 'nutritionFoods')).toEqual(S.mergeOptionalEntries(a, b, 'nutritionFoods'))
  })
  it('a cleared cooked total dates the group; the label still merges on its own', () => {
    const prev = edit(base(), { preparedTotal: { amount: 500, unit: 'g' } }, 2)
    const p = { nutritionFoods: prev }
    const a = edit(p, { preparedTotal: undefined }, 5)
    const b = edit(p, { servings: 3, label: 'Carrot soup' }, 4)
    for (const merge of [mergeOptionalEntries, S.mergeOptionalEntries]) {
      for (const out of [merge(a, b, 'nutritionFoods'), merge(b, a, 'nutritionFoods')]) {
        expect(out[0].servings).toBe(2)
        expect(out[0]).not.toHaveProperty('preparedTotal')
        expect(out[0].label).toBe('Carrot soup')
      }
    }
  })
  it('a recipe of a later schema and a current one: the newer group wins whole with its schema', () => {
    const prev = base()
    const future = edit(prev, { schemaVersion: 2, servings: 5, ingredients: [{ label: 'Carrot', amountG: 1, futureUnit: 'cup' }] }, 6)
    const old = edit(prev, { servings: 3 }, 4)
    for (const merge of [mergeOptionalEntries, S.mergeOptionalEntries]) {
      for (const out of [merge(future, old, 'nutritionFoods'), merge(old, future, 'nutritionFoods')]) {
        expect(out[0]).toMatchObject({ schemaVersion: 2, servings: 5, ingredients: [{ futureUnit: 'cup' }] })
      }
    }
    const later = edit(prev, { servings: 7 }, 9)
    for (const merge of [mergeOptionalEntries, S.mergeOptionalEntries]) {
      expect(merge(future, later, 'nutritionFoods')[0]).toMatchObject({ schemaVersion: 1, servings: 7, ingredients: [carrot(300, 120)] })
    }
  })
})

describe('removals of collections this version does not know are kept', () => {
  const future = { laterThings: { 'a-1': 50, 'a-2': -60 }, nutritionEntries: { e1: 10 } }
  it('both sides keep an unknown map, newest stamp wins, in either order', () => {
    const other = { laterThings: { 'a-1': 40, 'a-3': 70 } }
    for (const merge of [mergeDeletions, S.mergeDeletions]) {
      const out = merge(future, other), back = merge(other, future)
      expect(out).toEqual(back)
      expect(out.laterThings).toEqual({ 'a-1': 50, 'a-2': -60, 'a-3': 70 })
      expect(out.nutritionEntries).toEqual({ e1: 10 })
    }
  })
  it('unsafe keys and stamps that are not finite numbers are dropped, and the maps are bounded', () => {
    const bad = JSON.parse('{"__proto__": {"x": 1}, "bad key!": {"x": 1}, "laterThings": {"__proto__": 5, "ok": "7", "nan": null, "inf": 1e400, "zero": 0, "fine": 9}}')
    for (const merge of [mergeDeletions, S.mergeDeletions]) {
      const out = merge(bad, null)
      expect(Object.keys(out)).toEqual(['laterThings'])
      expect(out.laterThings).toEqual({ fine: 9 })
      const many = Object.fromEntries(Array.from({ length: S.DELETED_MAX + 10 }, (_, i) => [`k${i}`, i + 1]))
      expect(Object.keys(merge({ laterThings: many }, null).laterThings)).toHaveLength(S.DELETED_MAX)
    }
  })
  it('an unknown map never hides rows of a known collection', () => {
    const state = { nutritionEntries: [{ id: 'e1' }], deleted: { laterThings: { e1: 99 } } }
    expect(visibleOptionalEntries(state, 'nutritionEntries').map(x => x.id)).toEqual(['e1'])
    const merged = mergeStates({ ...state, _ts: 5 }, { _ts: 4, deleted: { laterThings: { e1: 100 } } })
    expect(merged.deleted.laterThings.e1).toBe(100)
    expect(visibleOptionalEntries(merged, 'nutritionEntries').map(x => x.id)).toEqual(['e1'])
  })
})
