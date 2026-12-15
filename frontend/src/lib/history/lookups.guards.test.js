import { describe, expect, it } from 'vitest'
import { bestWeightFor, pinnedNoteFor, exNoteFor } from '../history.ts'

describe('history lookups on a ragged history', () => {
  it('bestWeightFor skips a workout without entries and an empty entry', () => {
    const S = { workouts: [{ d: '2026-01-01' }, { d: '2026-01-02', entries: [null, { id: '0025', sets: [{ w: 60, r: 5, done: true }] }] }] }
    expect(bestWeightFor(S, '0025')).toBe(60)
  })
  it('pinnedNoteFor skips an empty entry', () => {
    const S = { workouts: [{ d: '2026-01-02', entries: [null, { id: '0025', note: 'Grip wide', notePin: true, sets: [] }] }] }
    expect(pinnedNoteFor(S, '0025')).toEqual({ note: 'Grip wide', d: '2026-01-02' })
  })
  it('pinnedNoteFor and exNoteFor read a note only when it is text, and skip a workout that is not one', () => {
    // A document edited outside the app can carry a number or an object where a note goes, a
    // workout that is not one, or entries that are not a list.
    const S = {
      workouts: [{ d: '2026-01-01', entries: [{ id: '0025', note: 'Grip wide', notePin: true, sets: [] }] }, null, { d: '2026-01-03', entries: { bad: true } }, { d: '2026-01-02', entries: [{ id: '0025', note: 42, notePin: true, sets: [] }] }],
      exNotes: { '0025': { text: 'seat 4' } },
    }
    expect(pinnedNoteFor(S, '0025')).toEqual({ note: 'Grip wide', d: '2026-01-01' })
    expect(exNoteFor(S, '0025')).toBeNull()
  })
})
