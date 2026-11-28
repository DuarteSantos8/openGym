// "Add time, then weight" (timeDouble) through the real session start: the rows a planned session
// opens with carry the seconds and the weight the policy prescribed, not last session's numbers.
// Every scenario trains the routine the way the app does (buildCombinedEntries → buildCompletedWorkout).
import { describe, it, expect } from 'vitest'
import { buildCombinedEntries } from './session-merge.js'
import { buildCompletedWorkout } from './finish-workout.js'
import { defaultIncrement } from './progression.js'
import { isWarmupRow } from './workout-model.js'

const BENCH = '0025'   // barbell bench press, loaded
const STEP = defaultIncrement(BENCH, 'kg')
const TIMED = { id: BENCH, mode: 'time', sets: 2, sec: 40, secMin: 30, weight: 20, prog: 'timeDouble' }
const clone = v => JSON.parse(JSON.stringify(v))
const state = (routines, extra = {}) => ({ unit: 'kg', exWeights: {}, routines: clone(routines), workouts: [], week: {}, dayPlan: {}, ...extra })
const start = (st, rids) => buildCombinedEntries(st, rids).entries
const opening = e => e.sets.filter(s => !isWarmupRow(s))

// Train the routine: start it, type `typed` into every work row, tick everything and finish.
let day = 1
function train(st, rids, typed) {
  const entries = start(st, rids).map(e => ({ ...e, sets: e.sets.map(s => (isWarmupRow(s)
    ? { ...s, done: true }
    : { ...s, ...typed, done: true })) }))
  const d = `2026-09-${String(day).padStart(2, '0')}`
  const active = { id: 'w' + day, d, start: day * 1000, routineIds: rids, name: 'x', entries }
  day++
  st.workouts.push(buildCompletedWorkout(active, { end: active.start + 1 }))
}

for (const startFrom of ['plan', 'last']) {
  describe(`a timed range opens at the prescribed seconds and weight (startFrom ${startFrom})`, () => {
    it('goes up in weight and back to the bottom of the range after a full top', () => {
      const st = state([{ id: 'h', name: 'Hold', ex: [TIMED] }], { startFrom })
      train(st, ['h'], { sec: 40 })
      const [e] = start(st, ['h'])
      expect(opening(e).map(s => s.sec)).toEqual([30, 30])
      expect(opening(e).map(s => s.w)).toEqual([20 + STEP, 20 + STEP])
      expect(e.target).toMatchObject({ sec: 30, weight: 20 + STEP })
    })

    it('climbs the seconds inside the range at the same weight', () => {
      const st = state([{ id: 'h', name: 'Hold', ex: [TIMED] }], { startFrom })
      train(st, ['h'], { sec: 40 })
      train(st, ['h'], { sec: 30 })
      const [e] = start(st, ['h'])
      expect(opening(e).map(s => s.sec)).toEqual([35, 35])
      expect(opening(e).map(s => s.w)).toEqual([20 + STEP, 20 + STEP])
    })

    it('opens both sides of a per-side hold at the same prescribed seconds and weight', () => {
      const st = state([{ id: 'h', name: 'Side', ex: [{ ...TIMED, sets: 1, side: true }] }], { startFrom })
      train(st, ['h'], { sec: 40 })
      const [e] = start(st, ['h'])
      expect(opening(e).length).toBe(2)
      expect(opening(e).map(s => s.sec)).toEqual([30, 30])
      expect(opening(e).map(s => s.w)).toEqual([20 + STEP, 20 + STEP])
    })
  })
}
