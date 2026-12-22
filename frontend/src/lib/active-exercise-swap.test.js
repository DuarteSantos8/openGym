import { describe, expect, it } from 'vitest'
import { swapActiveExercise } from './active-exercise-swap.js'
import { buildCompletedWorkout } from './finish-workout.ts'
import { pinnedNoteFor } from './history.ts'
import { collectNotes } from './journal.js'
import { mergeStates, stampChange } from './sync-merge.ts'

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

  // #2093: a pin is a reminder about its own exercise.
  describe('a pinned note', () => {
    const pinned = () => ({ cur: 0, entries: [{ ...entry('bench'), note: ' narrower grip ', notePin: true }] })
    it('stays with the exercise that was swapped away', () => {
      const active = pinned()
      swapActiveExercise(active, 0, replacement())
      expect(active.entries[0]).toMatchObject({ id: 'incline', swapPins: [{ id: 'bench', note: 'narrower grip' }] })
      expect('note' in active.entries[0]).toBe(false)
      expect('notePin' in active.entries[0]).toBe(false)
    })
    it('comes back when the exercise does, and survives a second swap', () => {
      const active = pinned()
      swapActiveExercise(active, 0, replacement())
      swapActiveExercise(active, 0, entry('dip'))
      expect(active.entries[0].swapPins).toEqual([{ id: 'bench', note: 'narrower grip' }])
      swapActiveExercise(active, 0, entry('bench'))
      expect(active.entries[0]).toMatchObject({ id: 'bench', note: 'narrower grip', notePin: true })
      expect('swapPins' in active.entries[0]).toBe(false)
    })
    it('a note that is not pinned is about the session and stays in its slot', () => {
      const active = { cur: 0, entries: [{ ...entry('bench'), note: 'shoulder twinged' }] }
      swapActiveExercise(active, 0, replacement())
      expect(active.entries[0].note).toBe('shoulder twinged')
      expect('swapPins' in active.entries[0]).toBe(false)
    })
    it('swapped back, a note typed in between is kept under the pin', () => {
      const active = pinned()
      swapActiveExercise(active, 0, replacement())
      active.entries[0].note = 'left shoulder clicked'
      swapActiveExercise(active, 0, entry('bench'))
      expect(active.entries[0]).toMatchObject({ note: 'narrower grip\nleft shoulder clicked', notePin: true })
    })
    it('is saved with the workout, comes up for its exercise next time and syncs', () => {
      const active = { id: 'w', d: '2026-12-20', start: 1000, ...pinned() }
      swapActiveExercise(active, 0, replacement())
      active.entries[0].sets[0].done = true
      const w = buildCompletedWorkout(active, { end: 2000 })
      expect(w.entries[0]).toMatchObject({ id: 'incline', swapPins: [{ id: 'bench', note: 'narrower grip' }] })
      expect(pinnedNoteFor({ workouts: [w] }, 'bench')).toEqual({ note: 'narrower grip', d: '2026-12-20' })
      expect(pinnedNoteFor({ workouts: [w] }, 'incline')).toBeNull()
      expect(collectNotes({ workouts: [w] })).toEqual([expect.objectContaining({ exId: 'bench', text: 'narrower grip', pinned: true })])
      // Two devices, one merge: the other changed something else of the same workout.
      const base = { unit: 'kg', _ts: 1000, workouts: [{ ...w, _ts: 900 }], routines: [], customEx: [], bodyweight: [], measurements: [] }
      const other = structuredClone(base)
      other.workouts[0].name = 'Push'
      other._ts = stampChange(base, other, 2000)
      for (const [a, b] of [[base, other], [other, base]]) expect(mergeStates(a, b).workouts[0]).toMatchObject({ name: 'Push', entries: [{ swapPins: [{ id: 'bench', note: 'narrower grip' }] }] })
    })
  })
})
