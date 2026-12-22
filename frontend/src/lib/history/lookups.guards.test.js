import { describe, expect, it } from 'vitest'
import { bestWeightFor, pinnedNoteFor } from '../history.ts'

describe('history lookups on a ragged history', () => {
  it('bestWeightFor skips a workout without entries and an empty entry', () => {
    const S = { workouts: [{ d: '2026-01-01' }, { d: '2026-01-02', entries: [null, { id: '0025', sets: [{ w: 60, r: 5, done: true }] }] }] }
    expect(bestWeightFor(S, '0025')).toBe(60)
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
