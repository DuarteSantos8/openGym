import { describe, expect, it } from 'vitest'
import { nextExerciseMode, setNextExerciseMode } from './next-exercise.ts'
import { mergeStates, stampChange } from './sync-merge.ts'

describe('next exercise setting (#1360)', () => {
  it('reads the old switch as it was, and the new choice on top', () => {
    expect(nextExerciseMode({})).toBe('rest')
    expect(nextExerciseMode(null)).toBe('rest')
    expect(nextExerciseMode({ autoNextExercise: true })).toBe('rest')
    expect(nextExerciseMode({ autoNextExercise: false })).toBe('off')
    expect(nextExerciseMode({ autoNextNow: true })).toBe('now')
    // switched off in an older app, which does not know the new key
    expect(nextExerciseMode({ autoNextExercise: false, autoNextNow: true })).toBe('off')
  })
  it('writes what an older app can read, and nothing for the default', () => {
    const s = {}
    setNextExerciseMode(s, 'now')
    expect(s).toEqual({ autoNextNow: true })
    setNextExerciseMode(s, 'off')
    expect(s).toEqual({ autoNextExercise: false })
    setNextExerciseMode(s, 'rest')
    expect(s).toEqual({})
  })
  it('syncs, with the rest counter setting (#2063), beside a change from another device', () => {
    const base = { unit: 'kg', _ts: 1000, workouts: [], routines: [], customEx: [], bodyweight: [], measurements: [] }
    const edit = (fn, wall) => { const n = structuredClone(base); fn(n); n._ts = stampChange(base, n, wall); return n }
    const phone = edit(s => { setNextExerciseMode(s, 'now'); s.restCountOn = false }, 3000)
    const laptop = edit(s => { s.restSec = 120 }, 5000)
    for (const [a, b] of [[phone, laptop], [laptop, phone]]) expect(mergeStates(a, b)).toMatchObject({ autoNextNow: true, restCountOn: false, restSec: 120 })
  })
})
