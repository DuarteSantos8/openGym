// update_workout and delete_workout: the change they make to a profile (pure), the schema and the
// scopes they are offered under.
import { describe, test, expect } from 'vitest'
import { z } from 'zod'
import { editWorkout, removeWorkout, updateWorkoutTool, deleteWorkoutTool } from '../src/workout-edit-tools.js'
import { toolAllowed, TOOL_NEEDS } from '../src/server.js'

const at = (d, hh) => new Date(`${d}T${hh}:00`).getTime()
const doc = () => ({
  unit: 'kg',
  routines: [],
  customEx: [],
  workouts: [
    { id: 'w1', d: '2026-02-01', start: at('2026-02-01', '18:00'), end: at('2026-02-01', '19:00'), name: 'Push', prs: ['0025'], routineIds: [], note: 'ok',
      entries: [
        { id: '0025', sg: 'g1', sets: [{ w: 100, r: 5, done: true }, { w: 1000, r: 5, done: true }], topW: 1000, target: null },
        { id: '0294', sg: 'g1', sets: [{ w: 12, r: 12, done: true }], topW: 12, target: null },
      ] },
    { id: 'w2', d: '2026-02-03', start: at('2026-02-03', '18:00'), end: at('2026-02-03', '19:00'), name: 'Push', prs: [], routineIds: [],
      entries: [{ id: '0025', sets: [{ w: 95, r: 5, done: true }], topW: 95, target: null }] },
  ],
  exWeights: { '0025': { w: 1000, d: '2026-02-01' }, '0294': { w: 12, d: '2026-02-01' } },
  // A session running on the phone right now: it has to come out of the edit as it went in.
  active: { id: 'live', name: 'Legs', start: Date.now() - 60000, entries: [{ id: '0043', sets: [{ w: 60, r: 5, done: true }] }] },
  _rev: 7,
})
const NOW = at('2026-02-21', '12:00')

describe('editWorkout', () => {
  test('a typo fixed: the sets are replaced, the kept weight comes down, the running session stays', () => {
    const S = doc()
    const live = structuredClone(S.active)
    const out = editWorkout(S, { workout_id: 'w1', exercises: [{ position: 1, sets: [{ reps: 5, weight: 100 }, { reps: 5, weight: 100 }] }] }, { now: NOW })
    expect(out.problems).toBeUndefined()
    const w = S.workouts.find(x => x.id === 'w1')
    expect(w.entries[0].sets.map(s => [s.w, s.r, s.done])).toEqual([[100, 5, true], [100, 5, true]])
    expect(w.entries[0].sg).toBe('g1')                      // still in its superset
    expect(w.entries[1].sets.map(s => s.w)).toEqual([12])   // the other exercise untouched
    expect(w.vol).toBe(100 * 5 * 2 + 12 * 12)
    expect(w._ts).toBe(NOW)                                 // stamped, so the edit wins on every device
    expect(S.exWeights['0025'].w).toBe(100)                 // the 1000 is gone from the next weight too
    expect(S.active).toEqual(live)
    expect(S.workouts.map(x => x.id)).toEqual(['w1', 'w2'])
  })

  test('name and note, an exercise out, one added by name, weights in lb converted', () => {
    const S = doc()
    const out = editWorkout(S, {
      workout_id: 'w1', name: 'Push A', note: '',
      exercises: [{ position: 2, remove: true }],
      add_exercises: [{ exercise: 'barbell curl', sets: [{ reps: 10, weight: 66.14 }] }],
      unit: 'lb',
    }, { now: NOW })
    expect(out.problems).toBeUndefined()
    const w = S.workouts.find(x => x.id === 'w1')
    expect(w.name).toBe('Push A')
    expect(w.note).toBeUndefined()
    expect(w.entries.map(e => e.id)).toEqual(['0025', w.entries[1].id])
    expect(w.entries[1].id).not.toBe('0294')
    expect(w.entries[1].sets[0].w).toBeCloseTo(30, 0)
  })

  test('an exercise note alone, without touching its sets', () => {
    const S = doc()
    editWorkout(S, { workout_id: 'w1', exercises: [{ position: 2, note: 'slow eccentric' }] }, { now: NOW })
    const e = S.workouts[0].entries[1]
    expect(e.note).toBe('slow eccentric')
    expect(e.sets.map(s => s.w)).toEqual([12])
  })

  test('what it refuses, changing nothing', () => {
    const cases = [
      [{ workout_id: 'nope', name: 'x' }, 'workout_id'],
      [{ workout_id: 'w1' }, 'workout'],
      [{ workout_id: 'w1', exercises: [{ position: 3, remove: true }] }, 'exercises'],
      [{ workout_id: 'w1', exercises: [{ position: 1, remove: true }, { position: 1, remove: true }] }, 'exercises'],
      [{ workout_id: 'w1', exercises: [{ position: 1, remove: true, sets: [{ reps: 1 }] }] }, 'exercises'],
      [{ workout_id: 'w1', exercises: [{ position: 1, remove: true }, { position: 2, remove: true }] }, 'exercises'],
      [{ workout_id: 'w1', add_exercises: [{ exercise: 'zzqx nonexistent lift', sets: [{ reps: 5 }] }] }, 'add_exercises[0]'],
    ]
    for (const [p, field] of cases) {
      const S = doc()
      const before = structuredClone(S)
      const out = editWorkout(S, p, { now: NOW })
      expect(out.problems?.[0]?.field?.startsWith(field), JSON.stringify(p)).toBe(true)
      expect(S.workouts).toEqual(before.workouts)
      expect(S.active).toEqual(before.active)
    }
  })

  test('a workout open in the app\'s editor is left to the app', () => {
    const S = doc()
    S.active = { ...S.active, editingWorkoutId: 'w1' }
    expect(editWorkout(S, { workout_id: 'w1', name: 'x' }, { now: NOW }).problems[0].field).toBe('workout_id')
    expect(removeWorkout(S, 'w1').problems[0].field).toBe('workout_id')
  })
})

describe('removeWorkout', () => {
  test('the workout goes, the kept weight falls back to the best left, the running session stays', () => {
    const S = doc()
    const live = structuredClone(S.active)
    const out = removeWorkout(S, 'w1')
    expect(out.workout.id).toBe('w1')
    expect(S.workouts.map(x => x.id)).toEqual(['w2'])
    expect(S.exWeights['0025']).toEqual({ w: 95, d: '2026-02-03' })
    expect(S.exWeights['0294']).toBeUndefined()
    expect(S.active).toEqual(live)
    expect(removeWorkout(S, 'w1').problems[0].field).toBe('workout_id')
  })
})

describe('the tools', () => {
  test('delete needs confirm and a revision; update takes positions from 1', () => {
    const del = z.object(deleteWorkoutTool.schema)
    expect(del.safeParse({ workout_id: 'w1', expected_revision: 7 }).success).toBe(false)
    expect(del.safeParse({ workout_id: 'w1', confirm: true }).success).toBe(false)
    expect(del.safeParse({ workout_id: 'w1', confirm: true, expected_revision: 7 }).success).toBe(true)
    const upd = z.object(updateWorkoutTool.schema)
    expect(upd.safeParse({ workout_id: 'w1', exercises: [{ position: 0, remove: true }] }).success).toBe(false)
    expect(upd.safeParse({ workout_id: 'w1', exercises: [{ position: 1, sets: [{ reps: 5, weight: 100 }] }] }).success).toBe(true)
  })

  test('offered to a token that may change workouts, not to one that may only see them', () => {
    expect(TOOL_NEEDS.update_workout).toEqual(['workouts', 'apply'])
    expect(toolAllowed('delete_workout', { workouts: 'apply' })).toBe(true)
    expect(toolAllowed('delete_workout', { workouts: 'view', plans: 'apply' })).toBe(false)
    expect(toolAllowed('update_workout', { workouts: 'view' })).toBe(false)
  })
})
