import { describe, expect, it } from 'vitest'
import { bestWeightFor, pinnedNoteFor } from '../history.ts'

describe('history lookups on a ragged history', () => {
  it('bestWeightFor skips a workout without entries and an empty entry', () => {
    const S = { workouts: [{ d: '2026-01-01' }, { d: '2026-01-02', entries: [null, { id: '0025', sets: [{ w: 60, r: 5, done: true }] }] }] }
    expect(bestWeightFor(S, '0025')).toBe(60)
  })
  it('pinnedNoteFor skips an empty entry', () => {
    const S = { workouts: [{ d: '2026-01-02', entries: [null, { id: '0025', note: 'Grip wide', notePin: true, sets: [] }] }] }
    expect(pinnedNoteFor(S, '0025')).toEqual({ note: 'Grip wide', d: '2026-01-02' })
  })
})
