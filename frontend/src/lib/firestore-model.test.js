import { describe, it, expect } from 'vitest'
import { splitState, joinDocs, splitHashes, docIdFor, keyForDocId } from './firestore-model.js'
import { mergeStates } from './sync-merge.js'

const S = {
  unit: 'kg', week: { 1: 'r1' }, dayPlan: {}, exWeights: { 'fx-x': { w: 32.5 } },
  workouts: [{ id: 'w1', d: '2026-10-26', entries: [] }, { d: '2026-10-20', start: '18:00', entries: [] }],
  routines: [{ id: 'r1', name: 'Day 1' }],
  customEx: [{ id: 'fx-x', name: 'Press' }],
  bodyweight: [{ d: '2026-10-27', w: 151 }],
  measurements: [{ d: '2026-10-27', waist: 100 }],
  active: { id: 'live' },
}

describe('firestore-model', () => {
  it('splits lists into per-item docs and keeps the rest in meta', () => {
    const { meta, lists } = splitState(S)
    expect(meta.unit).toBe('kg')
    expect(meta.exWeights).toEqual({ 'fx-x': { w: 32.5 } })
    expect(meta.workouts).toBeUndefined()
    expect(meta.active).toBeUndefined() // the running workout never syncs
    expect([...lists.workouts.keys()].sort()).toEqual(['2026-10-20|18:00', 'w1'])
    expect([...lists.exercises.keys()]).toEqual(['fx-x'])
    expect([...lists.bodyweight.keys()]).toEqual(['2026-10-27'])
    expect([...lists.measurements.keys()]).toEqual(['2026-10-27'])
  })

  it('round-trips through joinDocs', () => {
    const back = joinDocs(splitState(S))
    expect(back.workouts).toHaveLength(2)
    expect(back.routines).toEqual(S.routines)
    expect(back.bodyweight).toEqual(S.bodyweight)
    expect(back.unit).toBe('kg')
    expect(back.active).toBeUndefined()
  })

  it('doc ids are Firestore-safe and reversible', () => {
    for (const k of ['2026-10-20|18:00', 'fx-x', 'a/b', 'w 1']) {
      const id = docIdFor(k)
      expect(id).not.toContain('/')
      expect(keyForDocId(id)).toBe(k)
    }
  })

  it('hashes move only for the entry that changed', () => {
    const a = splitHashes(splitState(S))
    const S2 = { ...S, workouts: [{ ...S.workouts[0], note: 'x' }, S.workouts[1]] }
    const b = splitHashes(splitState(S2))
    expect(b.lists.workouts.get('w1')).not.toBe(a.lists.workouts.get('w1'))
    expect(b.lists.workouts.get('2026-10-20|18:00')).toBe(a.lists.workouts.get('2026-10-20|18:00'))
    expect(b.meta).toBe(a.meta)
  })

  it('drops undefined leaves (Firestore refuses them)', () => {
    const { meta, lists } = splitState({ unit: 'kg', workouts: [{ id: 'w', note: undefined }] })
    expect(JSON.stringify(meta)).not.toContain('undefined')
    expect(lists.workouts.get('w')).toEqual({ id: 'w' })
  })
})

// Two workouts with no id and the same day+start used to share the fallback key
// `${d}|${start}` and collapse into a single Firestore doc: 2 workouts in, 1 doc
// out. The first keeps the plain key; repeats take an occurrence suffix. Keys
// for id-carrying workouts are untouched.
const noId = (note) => ({ d: '2026-10-20', start: '18:00', entries: [], ...(note ? { note } : {}) })

describe('splitState workout doc keys', () => {
  it('a lone id-less workout keeps the plain fallback key', () => {
    const { lists } = splitState({ workouts: [noId()] })
    expect([...lists.workouts.keys()]).toEqual(['2026-10-20|18:00'])
  })

  it('two id-less workouts with the same day+start stay two docs', () => {
    const { lists } = splitState({ workouts: [noId('first'), noId('second')] })
    expect([...lists.workouts.keys()]).toEqual(['2026-10-20|18:00', '2026-10-20|18:00#2'])
    expect(lists.workouts.get('2026-10-20|18:00').note).toBe('first')
    expect(lists.workouts.get('2026-10-20|18:00#2').note).toBe('second')
    const back = joinDocs(splitState({ workouts: [noId('first'), noId('second')] }))
    expect(back.workouts).toHaveLength(2)
    expect(back.workouts.map(w => w.note).sort()).toEqual(['first', 'second'])
  })

  it('even fully identical id-less workouts stay separate docs', () => {
    const { lists } = splitState({ workouts: [noId(), noId(), noId()] })
    expect([...lists.workouts.keys()]).toEqual(['2026-10-20|18:00', '2026-10-20|18:00#2', '2026-10-20|18:00#3'])
  })

  it('id-carrying workouts keep their exact keys, duplicates included', () => {
    const { lists } = splitState({ workouts: [{ id: 'w1', note: 'a' }, { id: 'w1', note: 'b' }] })
    expect([...lists.workouts.keys()]).toEqual(['w1'])
    expect(lists.workouts.get('w1').note).toBe('b') // overwrite by id, as before
  })

  it('an id-less workout next to an id-carrying one on the same day is unaffected', () => {
    const { lists } = splitState({ workouts: [{ id: 'w9', d: '2026-10-20', start: '18:00', entries: [] }, noId()] })
    expect([...lists.workouts.keys()].sort()).toEqual(['2026-10-20|18:00', 'w9'])
  })

  it('a real id equal to a taken fallback key moves the id-less workout aside, nothing is lost', () => {
    const suffixed = splitState({ workouts: [noId(), noId(), { id: '2026-10-20|18:00#2', note: 'crafted' }] })
    expect(suffixed.lists.workouts.size).toBe(3)
    expect(suffixed.lists.workouts.get('2026-10-20|18:00#2').note).toBe('crafted')
    const plain = splitState({ workouts: [noId('first'), { id: '2026-10-20|18:00', note: 'crafted' }] })
    expect(plain.lists.workouts.size).toBe(2)
    expect(plain.lists.workouts.get('2026-10-20|18:00').note).toBe('crafted')
    expect([...plain.lists.workouts.values()].map(w => w.note).sort()).toEqual(['crafted', 'first'])
  })
})


describe('duplicate workout identity across reconstruction and merge', () => {
  it('the suffixed duplicate comes back with a stable identity the merge keeps', () => {
    const local = { workouts: [noId('first'), noId('second')] }
    const joined = joinDocs(splitState(local))
    expect(joined.workouts).toHaveLength(2)
    const [plain, dup] = joined.workouts
    expect(plain.id).toBeUndefined() // the lone-key workout is untouched
    expect(dup.id).toBe('fb-dup:2026-10-20|18:00#2')
    // The merge that used to dedupe the twins into one (and delete the suffixed
    // doc on the next push) now keeps both, from either side.
    expect(mergeStates(joined, local).workouts).toHaveLength(2)
    expect(mergeStates(local, joined).workouts).toHaveLength(2)
  })

  it('splitting the reconstructed profile lands on the same docs, id stripped', () => {
    const joined = joinDocs(splitState({ workouts: [noId('first'), noId('second'), noId('third')] }))
    const { lists } = splitState(joined)
    expect([...lists.workouts.keys()].sort()).toEqual(
      ['2026-10-20|18:00', '2026-10-20|18:00#2', '2026-10-20|18:00#3'])
    for (const v of lists.workouts.values()) expect(v.id).toBeUndefined()
    // And a second round-trip is a fixed point.
    expect(joinDocs(splitState(joined)).workouts.map(w => w.id))
      .toEqual(joined.workouts.map(w => w.id))
  })

  it('a lone legacy id-less workout gains no identity', () => {
    const back = joinDocs(splitState({ workouts: [noId()] }))
    expect(back.workouts[0].id).toBeUndefined()
  })
})

describe('routine order', () => {
  it('the user-set sequence survives split and join, whatever the doc order', () => {
    const S = { routines: [{ id: 'b', name: 'B' }, { id: 'a', name: 'A' }, { id: 'c', name: 'C' }] }
    const split = splitState(S)
    expect(split.meta._fbRoutineOrder).toEqual(['b', 'a', 'c'])
    // Firestore returns docs in id order, not the user's order.
    const byId = new Map([...split.lists.routines.entries()].sort(([x], [y]) => x.localeCompare(y)))
    const back = joinDocs({ meta: split.meta, lists: { ...split.lists, routines: byId } })
    expect(back.routines.map(r => r.id)).toEqual(['b', 'a', 'c'])
    expect(back._fbRoutineOrder).toBeUndefined()
  })

  it('reordering moves the meta hash, so the push carries it', () => {
    const a = splitHashes(splitState({ routines: [{ id: 'a' }, { id: 'b' }] }))
    const b = splitHashes(splitState({ routines: [{ id: 'b' }, { id: 'a' }] }))
    expect(b.meta).not.toBe(a.meta)
  })

  it('a cloud copy from before the order field joins in doc order, unharmed', () => {
    const back = joinDocs({ meta: {}, lists: { routines: new Map([['a', { id: 'a' }], ['b', { id: 'b' }]]) } })
    expect(back.routines.map(r => r.id)).toEqual(['a', 'b'])
  })
})

describe('the device-local owner field', () => {
  it('never reaches the cloud copy and never joins back in', () => {
    const owned = { ...S, _fbOwner: 'u1' }
    const split = splitState(owned)
    expect(split.meta._fbOwner).toBeUndefined()
    // Stamping the owner does not move the meta hash: no spurious push.
    expect(splitHashes(split).meta).toBe(splitHashes(splitState(S)).meta)
    const back = joinDocs({ meta: { unit: 'kg', _fbOwner: 'u1' }, lists: {} })
    expect(back._fbOwner).toBeUndefined()
    expect(back.unit).toBe('kg')
  })
})

describe('the fresh-placeholder flag', () => {
  it('never reaches the cloud copy and never joins back in', () => {
    const split = splitState({ ...S, _fbFreshBase: true })
    expect(split.meta._fbFreshBase).toBeUndefined()
    expect(splitHashes(split).meta).toBe(splitHashes(splitState(S)).meta)
    expect(joinDocs({ meta: { unit: 'kg', _fbFreshBase: true }, lists: {} })._fbFreshBase).toBeUndefined()
  })
})

describe('duplicate identity past the ninth copy', () => {
  it('twelve id-less twins round-trip with every identity intact, #10 included', () => {
    const local = { workouts: Array.from({ length: 12 }, (_, i) => noId(`copy-${i + 1}`)) }
    const split = splitState(local)
    expect(split.lists.workouts.size).toBe(12)
    expect(split.lists.workouts.has('2026-10-20|18:00#10')).toBe(true)
    const joined = joinDocs(split)
    expect(joined.workouts).toHaveLength(12)
    // Every suffixed copy comes back with its synthetic identity, #10-#12
    // included: without it the merge deduped that copy against its first
    // twin and the next push deleted its doc from the cloud.
    const ids = joined.workouts.map(w => w.id).filter(Boolean).sort()
    expect(ids).toEqual(Array.from({ length: 11 }, (_, i) => `fb-dup:2026-10-20|18:00#${i + 2}`).sort())
    expect(mergeStates(joined, local).workouts).toHaveLength(12)
    expect(mergeStates(local, joined).workouts).toHaveLength(12)
    // Split lands back on the same twelve docs, and a second round-trip is
    // a fixed point.
    const again = splitState(joined)
    expect([...again.lists.workouts.keys()].sort()).toEqual([...split.lists.workouts.keys()].sort())
    expect(joinDocs(again).workouts.map(w => w.id)).toEqual(joined.workouts.map(w => w.id))
    expect(joined.workouts.map(w => w.note).sort()).toEqual(local.workouts.map(w => w.note).sort())
  })
})

describe('firestore-model fb-dup prefix collision', () => {
  it('a real workout id starting with fb-dup: keeps its identity and doc key', () => {
    const state = { workouts: [{ id: 'fb-dup:imported-1', d: '2026-10-20', start: '18:00', entries: [] }] }
    const split = splitState(state)
    expect([...split.lists.workouts.keys()]).toEqual(['fb-dup:imported-1'])
    expect(split.lists.workouts.get('fb-dup:imported-1').id).toBe('fb-dup:imported-1')
    const back = joinDocs(split)
    expect(back.workouts).toHaveLength(1)
    expect(back.workouts[0].id).toBe('fb-dup:imported-1')
    // And the second round-trip is a fixed point.
    expect([...splitState(back).lists.workouts.keys()]).toEqual(['fb-dup:imported-1'])
  })
})
