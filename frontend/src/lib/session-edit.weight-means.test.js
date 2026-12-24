// Correcting what a saved dumbbell weight meant ("Weight means" in the editor of a saved workout):
// the typed numbers stay, volume and badges follow, and the correction survives a sync with a
// device that has the workout as it was. The stamp is target.dbLoad, which every version since
// 1.4.4 writes and reads, so an older app needs nothing new.
import { describe, expect, it } from 'vitest'
import { editCompletedSession, saveWorkoutEdit, editChangesNothing } from './session-edit.js'
import { setEntryDbLoad } from './dumbbells.ts'
import { mergeStates, stampChange } from './sync-merge.ts'
import { bestWeightFor } from './history.ts'

const BENCH = '0289'   // dumbbell bench press: two bells
const entry = (w, dbLoad) => ({ id: BENCH, topW: w, target: { mode: 'reps', reps: 10, ...(dbLoad ? { dbLoad } : {}) }, sets: [{ w, r: 10, done: true, drops: [{ w: w / 2, r: 5 }], type: 'dropset' }] })
const wk = (id, day, e, prs = []) => ({ id, d: '2026-12-0' + day, start: day * 1e6, end: day * 1e6 + 1000, name: 'Push', entries: [e], prs, vol: 1 })
const fixture = (...workouts) => ({ unit: 'kg', active: null, exWeights: { [BENCH]: { w: 20, d: '2026-12-01' } }, routines: [], bodyweight: [], workouts, _ts: 100 })
const numbers = w => w.entries.map(e => [e.topW, e.sets])
const correct = (state, id, mode, now = 5000) => {
  editCompletedSession(state, id)
  setEntryDbLoad(state.active.entries[0], mode)
  return saveWorkoutEdit(state, now)
}

describe('Weight means on a saved workout', () => {
  it('counts the volume again and leaves every typed number alone', () => {
    const state = fixture(wk('a', 1, entry(20)))
    const was = structuredClone(state.workouts[0])
    const saved = correct(state, 'a', 'each')
    expect(saved.entries[0].target.dbLoad).toBe('each')
    expect(saved.vol).toBe((20 * 10 + 10 * 5) * 2)
    expect(numbers(saved)).toEqual(numbers(was))
    expect(state.exWeights).toEqual({ [BENCH]: { w: 20, d: '2026-12-01' } })
    // And back: the record says what it said, but for the time of the edit.
    const back = correct(state, 'a', 'as', 6000)
    expect(back.entries).toEqual(was.entries)
    expect(back.vol).toBe(250)
  })

  it('is a change that asks on closing, and none once undone; closing without Save keeps the record', () => {
    const state = fixture(wk('a', 1, entry(20)), wk('b', 2, { ...entry(20), target: null }))
    const was = structuredClone(state.workouts)
    for (const id of ['a', 'b']) {
      editCompletedSession(state, id)
      const back = setEntryDbLoad(state.active.entries[0], 'each')
      expect(editChangesNothing(state)).toBe(false)
      back(state.active.entries[0])
      expect(editChangesNothing(state)).toBe(true)
      expect(state.active.entries[0].target).toEqual(state.workouts.find(w => w.id === id).entries[0].target)
      setEntryDbLoad(state.active.entries[0], 'total')
      state.active = null   // Don't save
      expect(state.workouts).toEqual(was)
    }
  })

  it('reads the records in the meaning each session was logged in', () => {
    // 40 for both, then 22 in each hand: a record, and still one after the first is touched.
    const state = fixture(wk('a', 1, entry(40, 'as'), [BENCH]), wk('b', 2, entry(22, 'each'), [BENCH]))
    correct(state, 'a', 'total')
    expect(state.workouts.map(w => w.prs)).toEqual([[BENCH], [BENCH]])
    expect(bestWeightFor(state, BENCH, 'each')).toBe(22)
    // The first was 40 in each hand after all: the later 22 is no record any more.
    correct(state, 'a', 'each', 6000)
    expect(state.workouts.map(w => w.prs)).toEqual([[BENCH], []])
    expect(bestWeightFor(state, BENCH, 'each')).toBe(40)
  })

  it('wins a sync over the copy that never heard of it, whichever copy is newer', () => {
    for (const [from, to] of [[undefined, 'each'], ['each', 'total'], ['each', 'as']]) {
      const base = fixture(wk('a', 1, entry(20, from)))
      const mine = structuredClone(base)
      const saved = correct(mine, 'a', to)
      stampChange(base, mine, 5000)
      const phone = { ...structuredClone(base), bodyweight: [{ d: '2026-12-02', w: 80 }], _ts: 9000 }
      for (const merged of [mergeStates(mine, phone), mergeStates(phone, mine)]) {
        expect(merged.workouts).toHaveLength(1)
        expect(merged.workouts[0].entries).toEqual(saved.entries)
        expect(merged.workouts[0].vol).toBe(saved.vol)
        expect(merged.bodyweight).toHaveLength(1)
      }
    }
  })
})
