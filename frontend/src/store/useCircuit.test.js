// @vitest-environment happy-dom
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { useStore } from './useStore.js'
import { useCircuit, circuitUnitAt, restoreCircuit } from './useCircuit.js'
import { useUI } from './useUI.js'
import { buildCompletedWorkout } from '../lib/finish-workout.ts'
import { buildLiveActivity } from '../lib/live-activity.js'
import { watchRestTimer } from '../lib/watch-sync.ts'
import { PREP_SEC } from '../lib/circuit.js'

const original = useStore.getState()
const entry = (id, sg, cfg, sets, target = {}) => ({ id, sg, target: { mode: 'reps', reps: 10, sg, sgCircuit: cfg, ...target }, sets })
const rows = (n, extra = {}) => Array.from({ length: n }, () => ({ w: 0, r: 10, done: false, ...extra }))

function seed(cfg, entries) {
  useStore.setState({ S: { ...original.S, sound: false, spokenCues: false, workouts: [], active: { id: 'w1', name: 'Burner', start: Date.now(), d: '2026-11-06', cur: 0, entries } } })
}

describe('the circuit player\'s clock', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); useCircuit.getState().reset() })
  afterEach(() => { useCircuit.getState().reset(); useUI.getState().stopRest(); vi.useRealTimers(); useStore.setState({ S: original.S }) })

  it('finds the circuit around an entry, and nothing for a plain superset', () => {
    const cfg = { mode: 'emom', every: 60, count: 4 }
    seed(cfg, [entry('a', 'g', cfg, rows(2)), entry('b', 'g', cfg, rows(2)), { id: 'c', sg: 'h', target: { sg: 'h' }, sets: rows(1) }, { id: 'd', sg: 'h', target: { sg: 'h' }, sets: rows(1) }])
    expect(circuitUnitAt(useStore.getState().S.active, 1)).toMatchObject({ unit: [0, 1], sg: 'g', cfg })
    expect(circuitUnitAt(useStore.getState().S.active, 2)).toBe(null)
  })

  it('each round keeps its own reps and weight, and a change stays in its round', () => {
    const cfg = { mode: 'circuit', rounds: 3 }
    const plan = [[50, 12], [55, 10], [60, 8]]
    seed(cfg, [entry('a', 'g', cfg, plan.map(([w, r]) => ({ w, r, done: false }))), entry('b', 'g', cfg, rows(3, { w: 20 }))])
    const c = useCircuit.getState()
    c.openAt(0); c.start(); c.done()
    for (let r = 0; r < 3; r++) {
      if (r === 1) { c.adjust(0, { reps: 9 }, 1); c.adjust(1, { reps: 11 }, 1) }
      vi.setSystemTime(Date.now() + 30_000); c.done()
      vi.setSystemTime(Date.now() + 30_000); c.done()
    }
    const [a, b] = useStore.getState().S.active.entries
    expect(a.sets.map(x => [x.w, x.r])).toEqual([[50, 12], [55, 9], [60, 8]])
    expect(b.sets.map(x => [x.w, x.r])).toEqual([[20, 10], [20, 11], [20, 11]])
  })

  it('rounds past the planned sets go on at the lighter end, not at the top set', () => {
    const cfg = { mode: 'circuit', rounds: 5 }
    const run = plan => {
      seed(cfg, [entry('a', 'g', cfg, plan.map(([w, r]) => ({ w, r, done: false })))])
      const c = useCircuit.getState()
      c.reset(); c.openAt(0); c.start(); c.done()
      for (let r = 0; r < 5; r++) {
        if (r === 3) c.adjust(0, { reps: 6 }, 3)
        vi.setSystemTime(Date.now() + 30_000); c.done()
      }
      return useStore.getState().S.active.entries[0].sets.map(x => [x.w, x.r])
    }
    expect(run([[65, 5], [75, 5], [85, 5]])).toEqual([[65, 5], [75, 5], [85, 5], [65, 6], [65, 5]])
    expect(run([[100, 5], [80, 8], [80, 8]])).toEqual([[100, 5], [80, 8], [80, 8], [80, 6], [80, 8]])
    expect(run([[80, 5], [40, 8], [80, 5]]).slice(3)).toEqual([[40, 6], [40, 8]])
  })

  it('a set ticked by hand out of order is left as it is', () => {
    const cfg = { mode: 'circuit', rounds: 2 }
    seed(cfg, [entry('a', 'g', cfg, [{ w: 50, r: 12, done: false }, { w: 100, r: 5, done: true }, { w: 60, r: 10, done: false }])])
    const c = useCircuit.getState()
    c.openAt(0); c.start(); c.done()
    for (let r = 0; r < 2; r++) { vi.setSystemTime(Date.now() + 30_000); c.done() }
    expect(useStore.getState().S.active.entries[0].sets.map(x => [x.w, x.r, x.done])).toEqual([[50, 12, true], [100, 5, true], [60, 10, true]])
  })

  it('writes each station into the session as the clock runs, and the result at the end', () => {
    const cfg = { mode: 'emom', every: 60, count: 2 }
    seed(cfg, [entry('a', 'g', cfg, rows(1)), entry('b', 'g', cfg, rows(1))])
    useUI.getState().startRest(90)
    const c = useCircuit.getState()
    c.openAt(0)
    expect(useCircuit.getState().open).toBe(true)
    c.start()
    // one clock at a time
    expect(useUI.getState().timer).toBe(null)
    vi.setSystemTime(1_000_000 + PREP_SEC * 1000 + 20_000)
    useCircuit.getState().done()          // the split of interval 1
    vi.setSystemTime(1_000_000 + PREP_SEC * 1000 + 61_000)
    useCircuit.getState().tick()
    let A = useStore.getState().S.active
    expect(A.entries[0].sets[0]).toMatchObject({ done: true, r: 10 })
    expect(A.cur).toBe(1)
    vi.setSystemTime(1_000_000 + PREP_SEC * 1000 + 121_000)
    useCircuit.getState().tick()
    A = useStore.getState().S.active
    expect(A.entries[1].sets[0].done).toBe(true)
    expect(A.circuits).toHaveLength(1)
    expect(A.circuits[0]).toMatchObject({ mode: 'emom', rounds: 1, ids: ['a', 'b'], ended: 'done' })
    expect(useCircuit.getState().result.rounds).toBe(1)
    // and the saved workout keeps it
    const w = buildCompletedWorkout(A, { end: Date.now() })
    expect(w.circuits[0].mode).toBe('emom')
  })

  it('left and right sets count in the saved workout (#2249)', () => {
    const cfg = { mode: 'emom', every: 60, count: 1 }
    const side = r => ({ w: 20, r, done: false })
    seed(cfg, [entry('a', 'g', cfg, [{ w: 20, r: 12, done: false, sides: { L: side(6), R: side(6) } }], { side: true })])
    useCircuit.getState().openAt(0)
    useCircuit.getState().start()
    vi.setSystemTime(1_000_000 + PREP_SEC * 1000 + 61_000)
    useCircuit.getState().tick()
    const w = buildCompletedWorkout(useStore.getState().S.active, { end: Date.now() })
    expect(w.entries).toHaveLength(1)
    expect(w.entries[0].sets[0]).toMatchObject({ done: true, sides: { L: { done: true }, R: { done: true } } })
  })

  it('paused, no timer is left running; resumed, the clock goes on where it was', () => {
    const cfg = { mode: 'emom', every: 60, count: 2 }
    seed(cfg, [entry('a', 'g', cfg, rows(1)), entry('b', 'g', cfg, rows(1))])
    const before = vi.getTimerCount()
    useCircuit.getState().openAt(0)
    useCircuit.getState().start()
    vi.advanceTimersByTime(PREP_SEC * 1000 + 20_000)
    expect(vi.getTimerCount()).toBeGreaterThan(before)
    useCircuit.getState().pause()
    const idle = vi.getTimerCount()
    // a reload while paused starts none either
    const run = useCircuit.getState().run
    restoreCircuit()
    expect(vi.getTimerCount()).toBe(idle)
    expect(useCircuit.getState().run.i).toBe(run.i)
    vi.advanceTimersByTime(300_000)
    expect(useCircuit.getState().run.i).toBe(run.i)
    useCircuit.getState().resume()
    expect(vi.getTimerCount()).toBe(idle + 1)
    vi.advanceTimersByTime(41_000)
    expect(useCircuit.getState().run.i).toBeGreaterThan(run.i)
    expect(useStore.getState().S.active.entries[0].sets[0].done).toBe(true)
  })

  it('asks for the reps of the station the AMRAP cap caught, then saves them', () => {
    const cfg = { mode: 'amrap', cap: 60 }
    seed(cfg, [entry('a', 'g', cfg, rows(1, { r: 5 }), { reps: 5 }), entry('b', 'g', cfg, rows(1, { r: 5 }), { reps: 5 })])
    const c = useCircuit.getState()
    c.openAt(0); c.start()
    vi.setSystemTime(1_000_000 + PREP_SEC * 1000)
    useCircuit.getState().tick()
    for (let k = 1; k <= 3; k++) { vi.setSystemTime(1_000_000 + PREP_SEC * 1000 + k * 15_000); useCircuit.getState().done() }
    vi.setSystemTime(1_000_000 + PREP_SEC * 1000 + 61_000)
    useCircuit.getState().tick()
    expect(useCircuit.getState().ask).toEqual({ m: 1 })
    useCircuit.getState().finish(3)
    const A = useStore.getState().S.active
    expect(A.circuits[0]).toMatchObject({ rounds: 1, extra: 5 + 3 })
    expect(A.entries[1].sets.map(s => s.r)).toEqual([5, 3])
    // nothing owed: unticked rows are gone
    expect(A.entries.every(e => e.sets.every(s => s.done))).toBe(true)
  })

  it('comes back after a reload where the clock is', () => {
    const cfg = { mode: 'intervals', work: 20, rest: 10, rounds: 3 }
    seed(cfg, [entry('a', 'g', cfg, rows(3), { mode: 'time', sec: 20 })])
    useCircuit.getState().openAt(0); useCircuit.getState().start()
    const saved = localStorage.getItem('gym_circuit_v1')
    useCircuit.setState({ run: null })
    localStorage.setItem('gym_circuit_v1', saved)
    vi.setSystemTime(1_000_000 + PREP_SEC * 1000 + 45_000)
    expect(restoreCircuit()).toBe(true)
    const A = useStore.getState().S.active
    // two work intervals ran while the page was gone (0-20, 30-50 s: the second still runs)
    expect(A.entries[0].sets.filter(s => s.done).length).toBe(1)
    expect(A.entries[0].sets[0].sec).toBe(20)
  })

  it('the Lock Screen and the watch count the circuit\'s rests', () => {
    const cfg = { mode: 'intervals', work: 20, rest: 10, rounds: 2 }
    seed(cfg, [entry('a', 'g', cfg, rows(2), { mode: 'time', sec: 20 })])
    useCircuit.getState().openAt(0); useCircuit.getState().start()
    const run = useCircuit.getState().run
    // get ready is a rest
    expect(watchRestTimer(null, run)).toEqual({ endsAt: 1_000_000 + PREP_SEC * 1000, total: PREP_SEC })
    // #1149, #1165: a paused get-ready says it is paused, so the watch holds its countdown instead of ending it
    useCircuit.getState().pause()
    expect(watchRestTimer(null, useCircuit.getState().run)).toMatchObject({ paused: true, left: PREP_SEC })
    useCircuit.getState().resume()
    let live = buildLiveActivity(useStore.getState().S, null, { circuit: run })
    expect(live.state.restEndsAt).toBe(1_000_000 + PREP_SEC * 1000)
    vi.setSystemTime(1_000_000 + PREP_SEC * 1000 + 1000)
    useCircuit.getState().tick()
    const work = useCircuit.getState().run
    live = buildLiveActivity(useStore.getState().S, null, { circuit: work })
    expect(live.state).toMatchObject({ holdKind: 'hold', holdEndsAt: 1_000_000 + PREP_SEC * 1000 + 20_000, restEndsAt: null })
    // a work interval is not a rest on the watch
    expect(watchRestTimer({ endsAt: 5 }, work)).toBe(null)
    expect(watchRestTimer({ endsAt: 5 }, null)).toEqual({ endsAt: 5 })
  })

  it('a finish with the clock still going stops it and keeps what was done', () => {
    const cfg = { mode: 'circuit', rounds: 3 }
    seed(cfg, [entry('a', 'g', cfg, rows(3))])
    useCircuit.getState().openAt(0); useCircuit.getState().start()
    useCircuit.getState().done()                    // go now
    vi.setSystemTime(1_000_030); useCircuit.getState().done()   // round 1 done
    useCircuit.getState().wrapUp()
    const A = useStore.getState().S.active
    expect(A.circuits[0]).toMatchObject({ rounds: 1, ended: 'stopped' })
    expect(A.entries[0].sets.length).toBe(1)
  })
})
