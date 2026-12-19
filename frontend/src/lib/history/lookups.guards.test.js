import { describe, expect, it } from 'vitest'
import { bestWeightFor, bestWeightsByExercise, pinnedNoteFor } from '../history.ts'

describe('history lookups on a ragged history', () => {
  it('bestWeightFor skips a workout without entries and an empty entry', () => {
    const S = { workouts: [{ d: '2026-01-01' }, { d: '2026-01-02', entries: [null, { id: '0025', sets: [{ w: 60, r: 5, done: true }] }] }] }
    expect(bestWeightFor(S, '0025')).toBe(60)
  })
  it('bestWeightsByExercise matches bestWeightFor across ragged workouts and multiple exercises', () => {
    const S = {
      workouts: [
        { d: '2026-01-01' },
        { d: '2026-01-02', entries: [null, { id: '0025', sets: [{ w: 60, r: 5, done: true }, { w: 80, r: 3, done: true }] }, { id: '0036', sets: [{ w: 40, r: 8, done: true }] }] },
        { d: '2026-01-03', entries: [{ id: '0025', sets: [{ w: 75, r: 5, done: true }] }, { id: '0036', sets: [{ w: 50, r: 6, done: true }] }, { id: '0043', sets: [{ w: 0, r: 10, done: true }] }] },
      ],
    }
    const map = bestWeightsByExercise(S)
    for (const id of ['0025', '0036', '0043', '9999']) {
      expect(map[id] || 0).toBe(bestWeightFor(S, id))
    }
  })
  it('pinnedNoteFor skips an empty entry', () => {
    const S = { workouts: [{ d: '2026-01-02', entries: [null, { id: '0025', note: 'Grip wide', notePin: true, sets: [] }] }] }
    expect(pinnedNoteFor(S, '0025')).toEqual({ note: 'Grip wide', d: '2026-01-02' })
  })
})
