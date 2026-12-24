import { describe, expect, it } from 'vitest'
import { swapActiveExercise } from './active-exercise-swap.js'
import { buildCompletedWorkout } from './finish-workout.ts'
import { pinnedNoteFor } from './history/lookups.ts'

const entry = (id, { sg, done = false, target, sets } = {}) => ({
  id,
  ...(sg ? { sg } : {}),
  target: target || { mode: 'reps', sets: 1, reps: 5, weight: 40 },
  sets: sets || [{ w: 40, r: 5, done }]
})

const replacement = () => entry('incline', {
  target: { mode: 'reps', sets: 2, reps: 8, weight: 32.5, note: 'Keep elbows tucked.', intensifier: { type: 'dropset', count: 1, pct: 20 } },
  sets: [{ w: 32.5, r: 8, done: false }, { w: 32.5, r: 8, done: false }]
})

describe('safe active exercise swap', () => {
  it('replaces only the selected duplicate occurrence and preserves its group and replacement metadata', () => {
    const first = entry('bench', { sg: 'pair' })
    const selected = entry('bench', { sg: 'pair' })
    selected.occurrenceId = 'bench#2'
    selected.provenance = { routineIndex: 4 }
    const unrelated = entry('row')
    const active = { cur: 1, entries: [first, selected, unrelated] }
    const next = replacement()

    expect(swapActiveExercise(active, 1, next)).toEqual({ inserted: false, index: 1 })
    expect(active.entries.map(value => value.id)).toEqual(['bench', 'incline', 'row'])
    expect(active.entries[0]).toBe(first)
    expect(active.entries[2]).toBe(unrelated)
    expect(active.entries[1]).toEqual({
      ...next,
      occurrenceId: 'bench#2',
      provenance: { routineIndex: 4 },
      sg: 'pair',
      swapFrom: ['bench']
    })
    expect(active.cur).toBe(1)
  })

  it('fails closed before a logged standalone occurrence is explicitly confirmed', () => {
    const logged = entry('bench', { sets: [{ w: 42.5, r: 7, done: true, rir: 1 }] })
    const active = { cur: 0, entries: [logged, entry('row')] }

    expect(swapActiveExercise(active, 0, replacement())).toEqual({ needsConfirmation: true, grouped: false, index: 0 })
    expect(active.entries).toEqual([logged, active.entries[1]])
    expect(active.cur).toBe(0)
  })

  it('preserves a confirmed logged occurrence and inserts the replacement after it', () => {
    const logged = entry('bench', { sets: [{ w: 42.5, r: 7, done: true, rir: 1 }] })
    const unrelated = entry('row')
    const active = { cur: 0, entries: [logged, unrelated] }

    expect(swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true })).toEqual({ inserted: true, index: 1 })
    expect(active.entries[0]).toBe(logged)
    expect(active.entries[0].sets[0]).toEqual({ w: 42.5, r: 7, done: true, rir: 1 })
    expect(active.entries[1].id).toBe('incline')
    expect(active.entries[2]).toBe(unrelated)
    expect(active.cur).toBe(1)
  })

  it('requires an explicit grouped disposition before changing a logged group member', () => {
    const active = { cur: 0, entries: [entry('bench', { sg: 'pair', done: true }), entry('row', { sg: 'pair' }), entry('curl')] }
    const before = [...active.entries]

    expect(swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true }))
      .toEqual({ needsConfirmation: true, grouped: true, index: 0 })
    expect(active.entries).toEqual(before)
  })

  it.each([
    ['keep', ['bench', 'incline', 'row', 'curl'], ['pair', 'pair', 'pair', undefined], 1],
    ['detach', ['bench', 'row', 'incline', 'curl'], ['pair', 'pair', undefined, undefined], 2]
  ])('%s confirmation preserves logged group data and unrelated entries', (groupDisposition, ids, groups, cursor) => {
    const logged = entry('bench', { sg: 'pair', sets: [{ w: 45, r: 6, done: true }] })
    const partner = entry('row', { sg: 'pair' })
    const unrelated = entry('curl')
    const active = { cur: 0, entries: [logged, partner, unrelated] }

    expect(swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true, groupDisposition }))
      .toEqual({ inserted: true, index: cursor })
    expect(active.entries.map(value => value.id)).toEqual(ids)
    expect(active.entries.map(value => value.sg)).toEqual(groups)
    expect(active.entries[0]).toBe(logged)
    expect(active.entries.includes(partner)).toBe(true)
    expect(active.entries.at(-1)).toBe(unrelated)
    expect(active.cur).toBe(cursor)
  })

  it('treats a half-finished unilateral set (L done, R open) as logged work', () => {
    const halfDone = entry('lunge', {
      target: { mode: 'reps', sets: 2, reps: 16, weight: 20, side: true },
      sets: [{
        w: 20, r: 16, done: false,
        sides: { L: { w: 20, r: 8, done: true }, R: { w: 20, r: 8, done: false } },
      }],
    })
    const active = { cur: 0, entries: [halfDone, entry('row')] }

    expect(swapActiveExercise(active, 0, replacement())).toEqual({ needsConfirmation: true, grouped: false, index: 0 })
    expect(active.entries[0]).toBe(halfDone)

    expect(swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true })).toEqual({ inserted: true, index: 1 })
    expect(active.entries[0]).toBe(halfDone)
    expect(active.entries[0].sets[0].sides.L.done).toBe(true)
    expect(active.entries[1].id).toBe('incline')
    expect(active.cur).toBe(1)
  })

  it('remembers what the slot was, across a chain of swaps', () => {
    const active = { cur: 0, entries: [entry('bench')] }
    swapActiveExercise(active, 0, entry('incline'))
    expect(active.entries[0].swapFrom).toEqual(['bench'])
    swapActiveExercise(active, 0, entry('fly'))
    expect(active.entries[0].swapFrom).toEqual(['bench', 'incline'])
  })

  it('does not mark the inserted replacement as replacing a logged original, which stays in the workout', () => {
    const active = { cur: 0, entries: [entry('bench', { sets: [{ w: 40, r: 5, done: true }] })] }
    swapActiveExercise(active, 0, entry('incline'), { loggedConfirmed: true })
    expect(active.entries.map(e => e.id)).toEqual(['bench', 'incline'])
    expect(active.entries[1].swapFrom).toBeUndefined()
  })

  it('keeps the note of an unlogged slot but not its pin, which was written for the original exercise', () => {
    const active = {
      id: 'w1', d: '2026-08-25', start: 1, cur: 0,
      entries: [{ ...entry('0025'), note: 'Use a narrower grip on the barbell', notePin: true }],
    }

    expect(swapActiveExercise(active, 0, entry('0289'))).toEqual({ inserted: false, index: 0 })
    expect(active.entries[0].note).toBe('Use a narrower grip on the barbell')
    expect('notePin' in active.entries[0]).toBe(false)

    active.entries[0].sets[0].done = true
    const S = { workouts: [buildCompletedWorkout(active)] }
    expect(S.workouts[0].entries[0].id).toBe('0289')
    expect(pinnedNoteFor(S, '0289')).toBeNull()
  })

  it('leaves the pin on a logged original when the replacement is inserted beside it', () => {
    const active = {
      id: 'w1', d: '2026-08-25', start: 1, cur: 0,
      entries: [{ ...entry('0025', { done: true }), note: 'Use a narrower grip on the barbell', notePin: true }],
    }

    swapActiveExercise(active, 0, entry('0289'), { loggedConfirmed: true })
    active.entries[1].sets[0].done = true
    const S = { workouts: [buildCompletedWorkout(active)] }
    expect(pinnedNoteFor(S, '0025')).toEqual({ note: 'Use a narrower grip on the barbell', d: '2026-08-25' })
    expect(pinnedNoteFor(S, '0289')).toBeNull()
  })
})
