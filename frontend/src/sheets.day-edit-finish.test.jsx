// @vitest-environment happy-dom
// data-first-session-dayedit-sticks: the first session of a new exercise, trained on a day edited to
// other numbers, left its weight as the kept one, and the next normal session opened at it.
import { beforeEach, expect, it } from 'vitest'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { beginWorkout, finishWorkoutNow } from './sheets.jsx'
import { setDayEdit } from './lib/day-edit.ts'
import { buildCombinedEntries } from './lib/session-merge.js'
import { mergeStates } from './lib/sync-merge.ts'
import { todayISO } from './lib/format.ts'

const BENCH = '0025', ROW = '0027'
const S = () => useStore.getState().S
beforeEach(() => {
  localStorage.clear()
  useUI.setState({ sheets: [], timer: null, work: null })
  const st = structuredClone(DEF)
  st.weighIn = false
  st.routines = [{ id: 'a', name: 'Push', ex: [{ id: BENCH, sets: 3, reps: 8, weight: 60 }, { id: ROW, sets: 3, reps: 8, weight: 40 }] }]
  useStore.setState({ S: st, user: null })
})
const train = () => {
  beginWorkout(['a'], null)
  useStore.getState().update(s => { for (const e of s.active.entries) for (const x of e.sets) x.done = true })
  finishWorkoutNow({ end: Date.now() })
}
const next = () => buildCombinedEntries(S(), ['a'], { day: '2999-01-01' }).entries.map(e => e.sets.at(-1).w)

it('the next normal session opens at the routine\'s weight, not the edited day\'s', () => {
  useStore.getState().update(s => { setDayEdit(s, todayISO(), 'a', [{ ...s.routines[0].ex[0], weight: 45 }, { ...s.routines[0].ex[1] }], { today: todayISO() }) })
  train()
  expect(S().workouts[0].entries[0].sets[0].w).toBe(45)
  expect(S().exWeights[BENCH]).toBeUndefined()
  expect(S().exWeights[ROW].w).toBe(40)
  expect(next()[0]).toBe(60)
  // Nor does a merge work the weight out again from that session.
  const other = structuredClone(S())
  other.workouts[0]._ts = Date.now() + 5000
  other.workouts[0].entries[0].sets[0].r = 7
  expect(mergeStates(S(), other).exWeights[BENCH]).toBeUndefined()
})
it('an ordinary first session still keeps its weight', () => {
  train()
  expect(S().exWeights[BENCH].w).toBe(60)
})
