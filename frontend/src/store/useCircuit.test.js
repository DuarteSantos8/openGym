// @vitest-environment happy-dom
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { useStore } from './useStore.js'
import { useCircuit, circuitUnitAt, restoreCircuit } from './useCircuit.js'
import { useUI } from './useUI.js'
import { buildCompletedWorkout } from '../lib/finish-workout.ts'
import { buildLiveActivity } from '../lib/live-activity.js'
import { watchRestTimer } from '../lib/watch-sync.ts'
import { PREP_SEC } from '../lib/circuit.js'
import { workoutVolume, sessionVolume, workSetsDone } from '../lib/history.ts'
import { syncSideAggregate } from '../lib/workout-model.ts'

const original = useStore.getState()
const entry = (id, sg, cfg, sets, target = {}) => ({ id, sg, target: { mode: 'reps', reps: 10, sg, sgCircuit: cfg, ...target }, sets })
const rows = (n, extra = {}) => Array.from({ length: n }, () => ({ w: 0, r: 10, done: false, ...extra }))
const sideRow = () => syncSideAggregate({ sides: { L: { r: 5, w: 20, done: false }, R: { r: 7, w: 16, done: false } } })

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

  it('logs all four movements independently in a complex, including after a reload and missed interval', () => {
    const cfg = { mode: 'emom', every: 60, count: 3, complex: true }
    const weights = [40, 35, 30, 25]
    const reps = [5, 6, 7, 8]
    seed(cfg, weights.map((w, i) => entry(`move${i}`, 'g', cfg, rows(3, { w, r: reps[i] }), { reps: reps[i] })))
    const c = useCircuit.getState()
    c.openAt(0); c.start()
    const start = 1_000_000 + PREP_SEC * 1000
    vi.setSystemTime(start + 30_000)
    c.done()
    expect(useStore.getState().S.active.entries.map(e => e.sets.filter(s => s.done).length)).toEqual([1, 1, 1, 1])
    const saved = localStorage.getItem('gym_circuit_v1')
    useCircuit.setState({ run: null })
    localStorage.setItem('gym_circuit_v1', saved)
    vi.setSystemTime(start + 130_000)
    expect(restoreCircuit()).toBe(true)
    expect(useStore.getState().S.active.entries.map(e => e.sets.filter(s => s.done).length)).toEqual([1, 1, 1, 1])
    vi.setSystemTime(start + 155_000)
    c.done()
    vi.setSystemTime(start + 180_000)
    c.tick()
    const A = useStore.getState().S.active
    expect(A.circuits[0]).toMatchObject({ mode: 'emom', rounds: 2, sec: 180, roundTimes: [30, 35], cfg })
    const w = buildCompletedWorkout(A, { end: Date.now() })
    expect(w.entries.map(e => e.sets.map(s => [s.r, s.w]))).toEqual(weights.map((w, i) => [[reps[i], w], [reps[i], w]]))
    expect(workoutVolume(w)).toBe(1640)
  })

  it('a complex circuit logs each movement once per confirmed round and keeps the correct volume', () => {
    const cfg = { mode: 'circuit', rounds: 3, gap: 15, complex: true }
    seed(cfg, [entry('a', 'g', cfg, rows(3, { r: 5, w: 40 })), entry('b', 'g', cfg, rows(3, { r: 6, w: 30 }))])
    const c = useCircuit.getState()
    c.openAt(0); c.start()
    const start = 1_000_000 + PREP_SEC * 1000
    vi.setSystemTime(start + 25_000); c.done()
    expect(workoutVolume(useStore.getState().S.active)).toBe(380)
    vi.setSystemTime(start + 40_000); c.skip()
    vi.setSystemTime(start + 65_000); c.done()
    const A = useStore.getState().S.active
    expect(A.circuits[0]).toMatchObject({ mode: 'circuit', rounds: 2, roundTimes: [25, 25], cfg })
    expect(A.entries.map(e => e.sets.length)).toEqual([2, 2])
    expect(workoutVolume(buildCompletedWorkout(A))).toBe(760)
  })

  it('a complex AMRAP lets the athlete log each movement of the unfinished round after the cap', () => {
    const cfg = { mode: 'amrap', cap: 60, complex: true }
    seed(cfg, [entry('a', 'g', cfg, rows(1, { r: 5, w: 40 })), entry('b', 'g', cfg, rows(1, { r: 6, w: 30 })), entry('c', 'g', cfg, rows(1, { r: 4, w: 20 }))])
    const c = useCircuit.getState()
    c.openAt(0); c.start()
    const start = 1_000_000 + PREP_SEC * 1000
    vi.setSystemTime(start + 24_000); c.done()
    vi.setSystemTime(start + 48_000); c.done()
    vi.setSystemTime(start + 60_000); c.tick()
    expect(useCircuit.getState().ask).toEqual({ members: [0, 1, 2] })
    // The pending reps can still be entered after closing or reloading the player.
    c.close()
    useCircuit.setState({ run: null, ask: null })
    expect(restoreCircuit()).toBe(true)
    c.openAt(0)
    expect(useCircuit.getState().ask).toEqual({ members: [0, 1, 2] })
    c.finish({ 0: 5, 1: 2, 2: 0 })
    const A = useStore.getState().S.active
    expect(A.circuits[0]).toMatchObject({ mode: 'amrap', rounds: 2, extra: 7, roundTimes: [24, 24], cfg })
    expect(A.entries.map(e => e.sets.map(s => s.r))).toEqual([[5, 5, 5], [6, 6, 2], [4, 4]])
    expect(workoutVolume(buildCompletedWorkout(A))).toBe(1180)
    c.finish({ 0: 5, 1: 2 })
    expect(useStore.getState().S.active.circuits).toHaveLength(1)
  })

  it.each([false, true].flatMap(complex => [
    { mode: 'emom', every: 60, count: 1, complex },
    { mode: 'amrap', cap: 60, complex },
    { mode: 'circuit', rounds: 1, gap: 10, complex },
  ]))('counts left and right independently in %j', cfg => {
    seed(cfg, [entry('a', 'g', cfg, [sideRow()], { side: true })])
    const c = useCircuit.getState()
    c.openAt(0); c.start()
    const start = 1_000_000 + PREP_SEC * 1000
    vi.setSystemTime(start + 20_000)
    c.adjust(0, { side: 'L', reps: 6 })
    c.adjust(0, { side: 'R', w: 18 })
    c.done()
    const A = useStore.getState().S.active
    const row = A.entries[0].sets[0]
    expect(row).toMatchObject({ done: true, r: 13, w: 20, sides: { L: { r: 6, w: 20, done: true }, R: { r: 7, w: 18, done: true } } })
    expect(sessionVolume(A, useStore.getState().S)).toBe(246)
    // End EMOM/AMRAP at their clock boundary; the conventional circuit already ended.
    if (cfg.mode !== 'circuit') {
      vi.setSystemTime(start + 60_000); c.tick()
      if (useCircuit.getState().ask) c.finish({})
    }
    const w = buildCompletedWorkout(useStore.getState().S.active)
    expect(workoutVolume(w)).toBe(246)
    expect(workSetsDone(w)).toBe(2)
  })

  it.each([false, true])('retains only the completed side of the final AMRAP round (complex: %s)', complex => {
    const cfg = { mode: 'amrap', cap: 60, complex }
    seed(cfg, [entry('a', 'g', cfg, [sideRow()], { side: true })])
    const c = useCircuit.getState()
    c.openAt(0); c.start()
    const start = 1_000_000 + PREP_SEC * 1000
    vi.setSystemTime(start + 25_000); c.done()
    vi.setSystemTime(start + 60_000); c.tick()
    expect(useCircuit.getState().ask).toEqual({ members: [0] })
    c.finish({ 0: { L: 3, R: 0 } })
    const A = useStore.getState().S.active
    expect(A.circuits[0]).toMatchObject({ rounds: 1, extra: 3 })
    expect(A.entries[0].sets[1]).toMatchObject({ done: false, sides: { L: { r: 3, w: 20, done: true }, R: { r: 0, w: 16, done: false } } })
    const w = buildCompletedWorkout(A)
    expect(workoutVolume(w)).toBe(272)
    expect(workSetsDone(w)).toBe(3)
  })

  it('restores an older unilateral clock without losing independent side targets', () => {
    const cfg = { mode: 'emom', every: 60, count: 2, complex: true }
    seed(cfg, [entry('a', 'g', cfg, [sideRow(), sideRow()], { side: true })])
    const c = useCircuit.getState()
    c.openAt(0); c.start()
    const start = 1_000_000 + PREP_SEC * 1000
    vi.setSystemTime(start + 20_000); c.done()
    const saved = JSON.parse(localStorage.getItem('gym_circuit_v1'))
    delete saved.stations[0].sides
    delete saved.log[0].sides
    // Reproduce the old clock's inconsistent first row: the wrapper was ticked, the sides weren't.
    useStore.getState().update(s => { s.active.entries[0].sets[0] = { ...sideRow(), done: true } })
    localStorage.setItem('gym_circuit_v1', JSON.stringify(saved))
    useCircuit.setState({ run: null })
    vi.setSystemTime(start + 65_000)
    expect(restoreCircuit()).toBe(true)
    expect(workoutVolume(useStore.getState().S.active)).toBe(212)
    vi.setSystemTime(start + 80_000)
    c.done()
    expect(workoutVolume(useStore.getState().S.active)).toBe(424)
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
