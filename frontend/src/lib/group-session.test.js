import { describe, it, expect } from 'vitest'
import {
  createGroupSession,
  toggleGroupSet,
  updateGroupSetField,
  addGroupSet,
  removeGroupSet,
  addGroupExercise,
  participantProgress,
  sessionProgress,
  buildGroupLogPayload,
  buildSelfCompletedWorkout,
  convertGroupWeight,
} from './group-session.js'

const sampleRoutines = [
  {
    id: 'r1',
    name: 'Push',
    ex: [
      { id: '0025', sets: 2, reps: 10, weight: 40, restSec: 90, inc: 2.5 },
      { id: '0030', sets: 1, reps: 12, weight: 20, restSec: 60, inc: 2.5 },
    ],
  },
]

const sampleParticipants = [
  { id: 'u1', name: 'Profe', isSelf: true, unit: 'kg', defaults: { '0025': { w: 80, r: 8, unit: 'kg' } } },
  { id: 'u2', name: 'Ana', isSelf: false, unit: 'lb', defaults: { '0025': { w: 110, r: 10, unit: 'lb' } } },
]

describe('group-session', () => {
  it('initializes each participant with their own previous weights converted to host unit', () => {
    const s = createGroupSession({
      id: 'grp_1',
      date: '2026-11-28',
      now: 1000,
      routines: sampleRoutines,
      unit: 'kg',
      participants: sampleParticipants,
    })
    expect(s.participants).toHaveLength(2)
    expect(s.participants[0].entries[0].sets[0]).toEqual({ w: 80, r: 8, done: false })
    expect(s.participants[1].entries[0].sets[0].w).toBe(convertGroupWeight(110, 'lb', 'kg'))
    // Exercise without prior default falls back to routine target
    expect(s.participants[1].entries[1].sets[0]).toEqual({ w: 20, r: 12, done: false })
  })

  it('rotates turns per set across participants and then advances to next exercise', () => {
    let s = createGroupSession({
      id: 'grp_1',
      date: '2026-11-28',
      now: 1000,
      routines: sampleRoutines,
      unit: 'kg',
      participants: sampleParticipants,
    })

    // Profe finishes set 1 of ex 0 -> advances to Ana (turnIdx 1) on ex 0
    let r = toggleGroupSet(s, 0, 0, 0, 2000)
    s = r.session
    expect(s.exIdx).toBe(0)
    expect(s.turnIdx).toBe(1)
    expect(r.advancedTo.participantName).toBe('Ana')
    expect(r.advancedTo.exChanged).toBe(false)

    // Ana finishes set 1 of ex 0 -> back to Profe (turnIdx 0) on ex 0
    r = toggleGroupSet(s, 1, 0, 0, 3000)
    s = r.session
    expect(s.exIdx).toBe(0)
    expect(s.turnIdx).toBe(0)

    // Profe finishes set 2 of ex 0 -> Ana on ex 0
    r = toggleGroupSet(s, 0, 0, 1, 4000)
    s = r.session
    expect(s.exIdx).toBe(0)
    expect(s.turnIdx).toBe(1)

    // Ana finishes set 2 of ex 0 -> all done on ex 0, advances to ex 1, turnIdx 0
    r = toggleGroupSet(s, 1, 0, 1, 5000)
    s = r.session
    expect(s.exIdx).toBe(1)
    expect(s.turnIdx).toBe(0)
    expect(r.advancedTo.exChanged).toBe(true)

    // Finish ex 1 for both -> allDone: true
    s = toggleGroupSet(s, 0, 1, 0, 6000).session
    r = toggleGroupSet(s, 1, 1, 0, 7000)
    expect(r.advancedTo.allDone).toBe(true)
    expect(sessionProgress(r.session)).toEqual({ done: 6, total: 6 })
  })

  it('cascades weight edits to subsequent unchecked sets and supports add/remove set and exercise', () => {
    let s = createGroupSession({
      id: 'grp_1',
      date: '2026-11-28',
      routines: sampleRoutines,
      unit: 'kg',
      participants: sampleParticipants,
    })
    s = updateGroupSetField(s, 0, 0, 0, 'w', 85)
    expect(s.participants[0].entries[0].sets[0].w).toBe(85)
    expect(s.participants[0].entries[0].sets[1].w).toBe(85)

    s = addGroupSet(s, 0, 0)
    expect(s.participants[0].entries[0].sets).toHaveLength(3)
    s = removeGroupSet(s, 0, 0, 2)
    expect(s.participants[0].entries[0].sets).toHaveLength(2)

    s = addGroupExercise(s, { id: '0043', sets: 3, reps: 8, weight: 60 })
    expect(s.exercises).toHaveLength(3)
    expect(s.participants[0].entries).toHaveLength(3)
    expect(s.participants[1].entries).toHaveLength(3)
  })

  it('builds group log payload excluding self by default and counting only completed sets', () => {
    let s = createGroupSession({
      id: 'grp_1',
      date: '2026-11-28',
      now: 1000,
      routines: sampleRoutines,
      unit: 'kg',
      participants: sampleParticipants,
    })
    s = toggleGroupSet(s, 0, 0, 0, 2000).session
    s = toggleGroupSet(s, 1, 0, 0, 3000).session

    const payload = buildGroupLogPayload(s, { includeSelf: false, now: 5000 })
    expect(payload.participants).toHaveLength(1)
    expect(payload.participants[0].userId).toBe('u2')
    expect(payload.participants[0].entries).toHaveLength(1)
    expect(payload.participants[0].entries[0].sets).toHaveLength(1)
    expect(participantProgress(s.participants[0]).done).toBe(1)
  })

  it('converts self-completed sets to host profile unit and preserves cardio mode', () => {
    let s = createGroupSession({
      id: 'grp_2',
      ownerId: 'u1',
      date: '2026-11-28',
      now: 1000,
      routines: [
        {
          id: 'r2',
          name: 'Mix',
          ex: [
            { id: '0025', sets: 1, reps: 5, weight: 100 },
            { id: 'c1', mode: 'cardio', sets: 1, min: 25, km: 5 },
          ],
        },
      ],
      unit: 'kg',
      participants: [{ id: 'u1', name: 'Profe', isSelf: true, unit: 'kg', defaults: {} }],
    })
    expect(s.exercises[1].mode).toBe('cardio')
    expect(s.participants[0].entries[1].sets[0]).toEqual({ min: 25, km: 5, done: false })

    s = toggleGroupSet(s, 0, 0, 0, 2000).session
    const built = buildSelfCompletedWorkout(s, { unit: 'lb', workouts: [] }, 3000)
    expect(built.unit).toBe('lb')
    expect(built.workout.entries[0].sets[0].w).toBe(convertGroupWeight(100, 'kg', 'lb'))
  })
})
