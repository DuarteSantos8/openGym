import { describe, expect, it } from 'vitest'
import { bestWeightFor, bestWeights, pinnedNoteFor } from '../history.ts'

describe('history lookups on a ragged history', () => {
  it('bestWeightFor skips a workout without entries and an empty entry', () => {
    const S = { workouts: [{ d: '2026-01-01' }, { d: '2026-01-02', entries: [null, { id: '0025', sets: [{ w: 60, r: 5, done: true }] }] }] }
    expect(bestWeightFor(S, '0025')).toBe(60)
  })
  it('bestWeights says for every exercise at once what bestWeightFor says for each', () => {
    const set = (w, extra) => ({ w, r: 5, done: true, ...extra })
    const S = { workouts: [
      { d: '2026-01-01' },
      { d: '2026-01-02', entries: [null, { id: '0025', sets: [set(60), set(80), set(90, { done: false })] }, { id: '0017', sets: [set(30)] }] },
      { d: '2026-01-03', entries: [{ id: '0025', sets: [set(75)] }, { id: '0017', sets: [set(20)] }, { id: '0662', sets: [set(0)] }, { sets: [set(5)] }] },
    ] }
    const best = bestWeights(S)
    for (const id of ['0025', '0017', '0662', '9999']) expect(best.get(id) || 0, id).toBe(bestWeightFor(S, id))
    // Less help is better on an assisted machine.
    expect(best.get('0017')).toBe(20)
    expect(bestWeights({}).size).toBe(0)
  })
  it('pinnedNoteFor finds a pin in a later matching slot of the latest workout', () => {
    const S = { workouts: [
      { d: '2026-01-01', entries: [{ id: '0025', note: 'Old pin', notePin: true }] },
      { d: '2026-01-02', entries: [{ id: '0025' }, { id: '0025', note: ' Grip wide ', notePin: true }] },
    ] }
    expect(pinnedNoteFor(S, '0025')).toEqual({ note: 'Grip wide', d: '2026-01-02' })
  })

  it('pinnedNoteFor does not look past an unpinned workout with duplicate slots', () => {
    const S = { workouts: [
      { d: '2026-01-01', entries: [{ id: '0025', note: 'Old pin', notePin: true }] },
      { d: '2026-01-02', entries: [{ id: '0025' }, { id: '0025', note: 'Session only' }] },
    ] }
    expect(pinnedNoteFor(S, '0025')).toBeNull()
  })

  it('pinnedNoteFor skips an empty entry', () => {
    const S = { workouts: [{ d: '2026-01-02', entries: [null, { id: '0025', note: 'Grip wide', notePin: true, sets: [] }] }] }
    expect(pinnedNoteFor(S, '0025')).toEqual({ note: 'Grip wide', d: '2026-01-02' })
  })
})
