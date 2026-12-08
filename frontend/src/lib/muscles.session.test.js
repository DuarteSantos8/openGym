import { describe, it, expect } from 'vitest'
import { dropBrokenRows } from './backup-sane.js'
import { buildSets } from './history.js'
import { EXIDX } from './exercises.ts'
import { MUSCLES, musclesOf, sessionLoad, sessionLoadKey, sessionLevels, loadOfWorkouts } from './muscles.ts'

// #670: the live workout's map. `done` is what the ticked sets hit, `planned` the whole session.
const SQUAT = '0043'
const BENCH = '0289'
const top = id => Object.entries(musclesOf(EXIDX[id])).sort((a, b) => b[1] - a[1])[0][0]
const set = (done, extra = {}) => ({ w: 20, r: 8, done, ...extra })

describe('sessionLoad', () => {
  it('counts ticked working sets as done and every working set as planned, never warm-ups', () => {
    const entries = [
      { id: BENCH, sets: [set(true, { warmup: true }), set(true), set(false), set(false)] },
      { id: SQUAT, sets: [set(false), set(false)] },
    ]
    const { done, planned } = sessionLoad(entries)
    const chest = top(BENCH)
    const quads = top(SQUAT)
    expect(done[chest]).toBeCloseTo(musclesOf(EXIDX[BENCH])[chest] * 1)
    expect(planned[chest]).toBeCloseTo(musclesOf(EXIDX[BENCH])[chest] * 3)
    expect(done[quads] || 0).toBe(0)
    expect(planned[quads]).toBeGreaterThan(0)
  })

  it('a session with every set ticked matches its finished workout map', () => {
    const entries = [{ id: BENCH, sets: [set(true, { warmup: true }), set(true), set(true)] }, { id: SQUAT, sets: [set(true)] }]
    const { done, planned } = sessionLoad(entries)
    expect(done).toEqual(loadOfWorkouts([{ entries }]))
    expect(planned).toEqual(done)
  })

  it('counts both flat timed sides as one planned set and each completed side as half', () => {
    const timed = buildSets({}, { id: BENCH, mode: 'time', sets: 2, sec: 30, side: true })
    expect(timed.map(row => row.side)).toEqual(['L', 'R', 'L', 'R'])
    const entries = [{ id: BENCH, sets: timed.map((row, i) => ({ ...row, done: i === 0 })) }]
    const muscle = top(BENCH)
    const weight = musclesOf(EXIDX[BENCH])[muscle]
    const { done, planned } = sessionLoad(entries)
    expect(done[muscle]).toBeCloseTo(weight / 2)
    expect(planned[muscle]).toBeCloseTo(weight * 2)
    expect(loadOfWorkouts([{ entries }])).toEqual(done)

    const complete = [{ id: BENCH, sets: timed.map(row => ({ ...row, done: true })) }]
    expect(loadOfWorkouts([{ entries: complete }])[muscle]).toBeCloseTo(weight * 2)
  })

  it('keeps untagged timed sets and other row types at their existing counts', () => {
    const sets = [
      { sec: 30, done: true },
      { m: 20, side: 'L', done: true },
      { sec: 20, side: 'L', done: true, phase: 'warmup' },
      { sides: { L: { done: true }, R: { done: false } }, done: false },
    ]
    const entries = [{ id: BENCH, sets }]
    const muscle = top(BENCH)
    const weight = musclesOf(EXIDX[BENCH])[muscle]
    const { done, planned } = sessionLoad(entries)
    expect(done[muscle]).toBeCloseTo(weight * 2.5)
    expect(planned[muscle]).toBeCloseTo(weight * 3)
    expect(loadOfWorkouts([{ entries }])).toEqual(done)
  })

  it('uses the restored entry target for tagged rows without duration and keeps explicit modes', () => {
    const workout = { entries: [{
      id: BENCH,
      target: { mode: 'time' },
      sets: [{ side: 'L', done: true }, { side: 'R', done: true }, { side: 'L', mode: 'distance', m: 20, done: true }],
    }] }
    const { state } = dropBrokenRows(JSON.parse(JSON.stringify({ workouts: [workout] })))
    const muscle = top(BENCH)
    const weight = musclesOf(EXIDX[BENCH])[muscle]
    const { done, planned } = sessionLoad(state.workouts[0].entries)
    expect(done[muscle]).toBeCloseTo(weight * 2)
    expect(planned[muscle]).toBeCloseTo(weight * 2)
    expect(loadOfWorkouts(state.workouts)).toEqual(done)
  })

  it('keeps the mode of logged rows after the entry is replanned', () => {
    const timed = buildSets({}, { id: BENCH, mode: 'time', sets: 1, sec: 30, side: true })
    const timedThenReps = { id: BENCH, target: { mode: 'reps' },
      sets: [...timed.map(row => ({ ...row, done: true })), set(false)] }
    const distanceThenTimed = { id: BENCH, target: { mode: 'time' },
      sets: [{ m: 20, side: 'R', done: true }, { sec: 20, side: 'L', done: false }] }
    const muscle = top(BENCH)
    const weight = musclesOf(EXIDX[BENCH])[muscle]
    for (const [entry, expectedPlanned] of [[timedThenReps, 2], [distanceThenTimed, 1.5]]) {
      const entries = [entry]
      const { done, planned } = sessionLoad(entries)
      expect(done[muscle]).toBeCloseTo(weight)
      expect(planned[muscle]).toBeCloseTo(weight * expectedPlanned)
      expect(loadOfWorkouts([{ entries }])).toEqual(done)
    }
  })

  it('copes with no session at all', () => {
    expect(sessionLoad(undefined)).toEqual({ done: {}, planned: {} })
  })
})

describe('sessionLoadKey', () => {
  it('changes if the same number of unticked rows has different planned set credit', () => {
    const pair = [{ side: 'L', sec: 30 }, { side: 'R', sec: 30 }]
    const bothSides = [{ id: BENCH, sets: pair }]
    const bilateral = [{ id: BENCH, sets: pair.map(({ sec }) => ({ sec })) }]
    expect(sessionLoadKey(bothSides)).not.toBe(sessionLoadKey(bilateral))
    const restored = [{ id: BENCH, target: { mode: 'time' }, sets: [{ side: 'L' }] }]
    const replanned = [{ ...restored[0], target: { mode: 'reps' } }]
    expect(sessionLoadKey(restored)).not.toBe(sessionLoadKey(replanned))
  })

  it('ignores weight and duration edits but notices the completion of an individual limb', () => {
    const timed = [{ id: BENCH, sets: [{ side: 'L', sec: 30, w: 8, done: true }] }]
    const edited = [{ id: BENCH, sets: [{ side: 'L', sec: 45, w: 12, done: true }] }]
    expect(sessionLoadKey(timed)).toBe(sessionLoadKey(edited))
    const paired = done => [{ id: BENCH, sets: [{ done: false, sides: { L: { done }, R: { done: false } } }] }]
    expect(sessionLoadKey(paired(false))).not.toBe(sessionLoadKey(paired(true)))
  })
})

describe('sessionLevels', () => {
  it('shows what is still to come faintly and what is done brighter', () => {
    const chest = top(BENCH)
    const quads = top(SQUAT)
    const fresh = sessionLevels(sessionLoad([{ id: BENCH, sets: [set(false), set(false)] }, { id: SQUAT, sets: [set(false), set(false)] }]))
    expect(fresh[chest]).toBe(1)
    expect(fresh[quads]).toBe(1)
    const unplanned = MUSCLES.find(m => !musclesOf(EXIDX[BENCH])[m] && !musclesOf(EXIDX[SQUAT])[m])
    expect(fresh[unplanned]).toBe(0)

    // one set of four: worked, but not yet the full accent
    const oneSet = sessionLevels(sessionLoad([{ id: BENCH, sets: [set(true), set(false), set(false), set(false)] }, { id: SQUAT, sets: [set(false), set(false)] }]))
    expect(oneSet[chest]).toBe(3)
    expect(oneSet[quads]).toBe(1)

    const finished = sessionLevels(sessionLoad([{ id: BENCH, sets: [set(true), set(true), set(true), set(true)] }, { id: SQUAT, sets: [set(false), set(false)] }]))
    expect(finished[chest]).toBe(4)
    expect(finished[quads]).toBe(1)
  })
})
