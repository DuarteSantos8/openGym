import { describe, it, expect } from 'vitest'
import { makeWarmupAt, makeWorkAt } from './history.ts'
import { ensureSetIds, ensureWatchSet } from './watch-sync.ts'

// A set turned into a warm-up on the phone is still the same set. Its id has to survive, or a
// late tick or correction from a watch adds a second row and the set is saved twice.
describe('a warm-up move keeps the set\'s identity', () => {
  const state = () => {
    const S = { active: { id: 'w1', entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: true, at: 1000, hr: 141 }, { w: 60, r: 8, done: false }] }] } }
    ensureSetIds(S.active)
    return S
  }

  it('keeps sid, at and hr through Make it a warm-up set, and back', () => {
    const S = state()
    const sid = S.active.entries[0].sets[0].sid
    expect(sid).toBeTruthy()
    const rows = makeWarmupAt(S.active.entries[0].sets, 0)
    const warm = rows.find(r => r.warmup)
    expect(warm).toMatchObject({ sid, at: 1000, hr: 141, done: true })
    const back = makeWorkAt(rows, rows.indexOf(warm))
    expect(back.find(r => r.sid === sid)).toMatchObject({ at: 1000, hr: 141, done: true })
  })

  it('a watch correction by the old id lands on the warm-up row, not on a second row', () => {
    const S = state()
    const e = S.active.entries[0]
    const sid = e.sets[0].sid
    e.sets = makeWarmupAt(e.sets, 0)
    ensureSetIds(S.active)
    expect(ensureWatchSet(S, { exId: '0025', entryIdx: 0, setIdx: 0, sid }, null, { done: true, w: 62.5, r: 8, at: 2000 })).toBe(true)
    expect(e.sets.filter(r => r.done)).toHaveLength(1)
    expect(e.sets).toHaveLength(2)
    expect(e.sets.filter(r => r.sid === sid)).toHaveLength(1)
  })

  it('a per-side set keeps its id too', () => {
    const rows = [{ sid: 's-side', at: 5, sides: { L: { w: 10, r: 8, done: true }, R: { w: 10, r: 8, done: true } }, w: 10, r: 16, done: true }]
    expect(makeWarmupAt(rows, 0)[0]).toMatchObject({ sid: 's-side', at: 5, warmup: true })
  })

  it('keeps how its rest ended through Make it a warm-up set, and back', () => {
    const restEnd = { how: 'anchor', anchor: 118, at: 1700000050000 }
    const rows = [{ w: 60, r: 8, done: true, at: 1000, restEnd }, { w: 60, r: 8, done: false }]
    const warm = makeWarmupAt(rows, 0)
    const row = warm.find(r => r.warmup)
    // Against a literal, not the object the row started with: the conversion copies the
    // reference, so comparing with it could not catch the record changed in place.
    expect(row.restEnd).toEqual({ how: 'anchor', anchor: 118, at: 1700000050000 })
    const back = makeWorkAt(warm, warm.indexOf(row))
    expect(back.find(r => r.done).restEnd).toEqual({ how: 'anchor', anchor: 118, at: 1700000050000 })
  })

  it('a per-side set keeps how its rest ended too', () => {
    const restEnd = { how: 'fixed', at: 1700000050000 }
    const rows = [{ sid: 's-side', at: 5, restEnd, sides: { L: { w: 10, r: 8, done: true }, R: { w: 10, r: 8, done: true } }, w: 10, r: 16, done: true }]
    const warm = makeWarmupAt(rows, 0)[0]
    // The row must actually have become a warm-up, not only kept its record: the input
    // already carries restEnd, so that check alone passes on an unconverted row too.
    expect(warm.warmup).toBe(true)
    expect(warm.restEnd).toEqual({ how: 'fixed', at: 1700000050000 })
  })
})
