// @vitest-environment happy-dom
// A circuit's clock on the watches (HIIT intervals): its rests reach every watch, its steps go to the
// interval screen (active.circuit), and Skip, Done and Pause there come back to the circuit player.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mergePlan } from './plan-share.js'
import { buildCombinedEntries } from './session-merge.js'
import {
  applyEvents, bindCircuitSource, circuitChanged, startWatchSync, watchCircuit, watchClocks, watchClockLive, buildSnapshot,
  CLOCK_START_MS, _setWatchPluginForTest, _resetWatchSync,
} from './watch-sync.ts'
import { garminSnapshot } from './garmin-snapshot.ts'
import { startRun, tickRun, skipStep, doneStep, pauseRun, stationsOf, circuitOf, runStep, stepEndsAt } from './circuit.js'
import { supersetUnits, modeOf } from './history.ts'
import { supersetMeta } from './superset-meta.js'

const T = 1_800_000_000_000

// Saturday of a plan with a lift before the intervals: Assault Bike, 15 s work, 70 s rest, 5 rounds.
const PLAN = {
  opengym_plan: 1,
  unit: 'kg',
  week: { 6: ['sq', 'bike'] },
  routines: [
    { id: 'sq', name: 'Day C', prog: 'double', ex: [{ id: '0042', sets: 3, reps: 6, weight: 50, repsMin: 4, restSec: 300 }] },
    { id: 'bike', name: 'Day C intervals', prog: 'off', ex: [{ id: '3893', sets: 5, mode: 'time', sec: 15, sg: 'hiit', sgCircuit: { mode: 'intervals', work: 15, rest: 70, rounds: 5 } }] },
  ],
  customEx: [],
}

function saturday () {
  const S = { unit: 'kg', restSec: 90, workouts: [], routines: [], customEx: [], week: {}, dayPlan: {} }
  mergePlan(S, { ...PLAN, routines: PLAN.routines.map(r => ({ ...r })) })
  const { entries } = buildCombinedEntries(S, S.routines.map(r => r.id))
  S.active = { id: 'w1', start: T - 40 * 60_000, cur: 0, entries }
  return S
}

function runFor (S, now) {
  const bike = S.active.entries.findIndex(e => e.target?.sgCircuit)
  const unit = supersetUnits(S.active.entries).find(u => u.includes(bike))
  return startRun({
    wid: 'w1', sg: S.active.entries[bike].sg, unit,
    cfg: circuitOf(S.active.entries, unit, { onTarget: true }),
    stations: stationsOf(S.active.entries, unit, c => modeOf(c)),
    roundRest: supersetMeta(S.active.entries, unit, { onTarget: true }).rest,
  }, now)
}

function store (initial) {
  let st = initial
  const subs = new Set()
  return { getState: () => st, setState: p => { const prev = st; st = { ...st, ...p }; subs.forEach(fn => fn(st, prev)) }, subscribe: fn => { subs.add(fn); return () => subs.delete(fn) } }
}
const bridge = () => ({ status: vi.fn(async () => ({ paired: true, installed: true })), sendSnapshot: vi.fn(async () => ({ sent: true })), sendClips: vi.fn(async () => ({})), dropClips: vi.fn(async () => ({})), drain: vi.fn(async () => ({ events: [] })), ack: vi.fn(async () => ({})), addListener: vi.fn(async () => ({ remove: () => {} })) })

// The watches' rule for the phone's rest (protocol 2): Apple Watch RestMath.follow, Wear OS
// RestFollow.of, Garmin Core.followRest. A change newer than the watch's newest is followed.
const follows = (snap, mine) => snap.active.restAt != null && snap.active.restAt > mine

beforeEach(() => { localStorage.clear(); _resetWatchSync() })
afterEach(() => { vi.useRealTimers(); bindCircuitSource(null) })

describe('a circuit on the watches', () => {
  it('every rest and the get ready reach the watches, after a rest earlier in the workout too', async () => {
    vi.useFakeTimers({ now: T })
    const b = bridge()
    _setWatchPluginForTest(b)
    const S = { ...saturday(), autoHolds: true }
    const ui = store({ timer: null })
    const stop = await startWatchSync({ useStore: store({ S, ready: true }), useUI: ui })
    await vi.advanceTimersByTimeAsync(1000)
    const last = () => JSON.parse(b.sendSnapshot.mock.calls.at(-1)[0].json)
    // The squat's rest: stamped and followed, as before.
    ui.setState({ timer: { endsAt: Date.now() + 90_000, total: 90 } })
    await vi.advanceTimersByTimeAsync(1000)
    let mine = last().active.restAt
    expect(mine).toBeGreaterThan(0)
    expect(last().settings.autoHolds).toBe(true)
    await vi.advanceTimersByTimeAsync(90_000)
    ui.setState({ timer: null })
    await vi.advanceTimersByTimeAsync(1000)

    let run = runFor(S, Date.now())
    bindCircuitSource(() => run)
    circuitChanged()
    await vi.advanceTimersByTimeAsync(300)
    const seen = []
    for (let k = 0; k < 10; k++) {
      const s = last()
      const step = runStep(run)
      if (step.k !== 'work') {
        // A rest or the get ready: newer than anything the watch has, so it is followed.
        expect(follows(s, mine)).toBe(true)
        expect(s.active.rest.endsAt).toBe(stepEndsAt(run))
        mine = s.active.restAt
      }
      // The watch's own holds never start by themselves under the phone's clock.
      expect(s.settings.autoHolds).toBeUndefined()
      seen.push(step.k)
      await vi.advanceTimersByTimeAsync(stepEndsAt(run) - Date.now())
      run = tickRun(run, Date.now()).run
      circuitChanged()
      await vi.advanceTimersByTimeAsync(300)
    }
    expect(seen).toEqual(['prep', 'work', 'rest', 'work', 'rest', 'work', 'rest', 'work', 'rest', 'work'])
    stop()
  })

  it('each step goes to the interval screen: get ready, work with the rest after it, rest with what is up next', () => {
    const S = saturday()
    const bike = S.active.entries.findIndex(e => e.target?.sgCircuit)
    let run = runFor(S, T)
    let c = watchCircuit(run, S.active, T)
    expect(c).toEqual({ s: 0, run: run.id, k: 'prep', mode: 'intervals', i: bike, r: 1, n: 5, sec: 15, endsAt: T + 10_000, total: 10 })
    run = tickRun(run, T + 10_000).run
    c = watchCircuit(run, S.active, T + 10_000)
    expect(c).toEqual({ s: 1, run: run.id, k: 'work', mode: 'intervals', i: bike, r: 1, n: 5, sec: 15, rest: 70, endsAt: T + 25_000, total: 15 })
    run = tickRun(run, T + 25_000).run
    c = watchCircuit(run, S.active, T + 25_000)
    expect(c).toEqual({ s: 2, run: run.id, k: 'rest', mode: 'intervals', i: bike, r: 2, n: 5, sec: 15, endsAt: T + 95_000, total: 70 })
    // The last work: no rest after it, the run ends with it.
    const end = T + 10_000 + 4 * 85_000 + 15_000
    run = tickRun(run, end - 15_000).run
    c = watchCircuit(run, S.active, end - 15_000)
    expect(c).toMatchObject({ k: 'work', r: 5, n: 5, last: true })
    expect(c.rest).toBeUndefined()
    // Paused: it says so, with the seconds standing.
    const paused = pauseRun(run, end - 10_000)
    expect(watchCircuit(paused, S.active, end - 5_000)).toMatchObject({ k: 'work', paused: true, left: 10 })
    // Ended, or another workout's: nothing.
    expect(watchCircuit(tickRun(run, end).run, S.active, end)).toBe(null)
    expect(watchCircuit(run, { ...S.active, id: 'w2' }, end - 15_000)).toBe(null)
  })

  it('the snapshot carries it, and the Garmin snapshot too', async () => {
    vi.useFakeTimers({ now: T })
    const b = bridge()
    _setWatchPluginForTest(b)
    const S = saturday()
    const stop = await startWatchSync({ useStore: store({ S, ready: true }), useUI: store({ timer: null }) })
    await vi.advanceTimersByTimeAsync(1000)
    const last = () => JSON.parse(b.sendSnapshot.mock.calls.at(-1)[0].json)
    expect(last().active.circuit).toBeUndefined()
    let run = runFor(S, Date.now())
    bindCircuitSource(() => run)
    circuitChanged()
    await vi.advanceTimersByTimeAsync(300)
    expect(last().active.circuit).toMatchObject({ s: 0, k: 'prep', r: 1, n: 5 })
    run = tickRun(run, Date.now() + 10_000).run
    circuitChanged()
    await vi.advanceTimersByTimeAsync(300)
    const snap = last()
    expect(snap.active.circuit).toMatchObject({ s: 1, k: 'work', sec: 15, rest: 70 })
    expect(garminSnapshot(snap).active.circuit).toEqual(snap.active.circuit)
    stop()
  })

  it('Skip, Done, Pause and Resume on the interval screen are the player\'s, for the step the watch showed', () => {
    const S = saturday()
    let run = tickRun(runFor(S, T), T + 10_000).run
    const act = { skip: vi.fn(), done: vi.fn(), pause: vi.fn(), resume: vi.fn() }
    bindCircuitSource(() => run, act)
    applyEvents([{ id: 'c1', type: 'circuit', wid: 'w1', act: 'skip', s: 1, run: run.id, at: T + 12_000 }], () => ({ S }), T + 12_000)
    expect(act.skip).toHaveBeenCalledTimes(1)
    // A late one for a step that is over: nothing (it must not skip the next one).
    run = skipStep(run, T + 12_000).run
    applyEvents([{ id: 'c2', type: 'circuit', wid: 'w1', act: 'skip', s: 1, run: run.id, at: T + 12_500 }], () => ({ S }), T + 13_000)
    expect(act.skip).toHaveBeenCalledTimes(1)
    applyEvents([{ id: 'c3', type: 'circuit', wid: 'w1', act: 'pause', s: 2, run: run.id, at: T + 13_000 }], () => ({ S }), T + 13_000)
    expect(act.pause).toHaveBeenCalledTimes(1)
    // Another workout's, or something no player knows: nothing.
    applyEvents([{ id: 'c4', type: 'circuit', wid: 'w2', act: 'skip', s: 2, run: run.id, at: T + 13_000 }], () => ({ S }), T + 13_000)
    applyEvents([{ id: 'c5', type: 'circuit', wid: 'w1', act: 'restart', s: 2, run: run.id, at: T + 13_000 }], () => ({ S }), T + 13_000)
    expect(act.skip).toHaveBeenCalledTimes(1)
    // One that names no run (it cannot tell this run from one stopped since): nothing.
    applyEvents([{ id: 'c6', type: 'circuit', wid: 'w1', act: 'pause', s: 2, at: T + 13_000 }], () => ({ S }), T + 13_000)
    expect(act.pause).toHaveBeenCalledTimes(1)
    // Nor one that names the run but no step (it could be any step of it).
    applyEvents([{ id: 'c7', type: 'circuit', wid: 'w1', act: 'pause', run: run.id, at: T + 13_000 }], () => ({ S }), T + 13_000)
    expect(act.pause).toHaveBeenCalledTimes(1)
    // The same event again (the watch had not heard it was applied): applied once.
    applyEvents([{ id: 'c3', type: 'circuit', wid: 'w1', act: 'pause', s: 2, run: run.id, at: T + 13_000 }], () => ({ S }), T + 13_100)
    expect(act.pause).toHaveBeenCalledTimes(1)
  })

  it('a reps station carries its target as the player has it now, for the watch to show what Done logs', () => {
    const st = { idx: 0, id: 'a', mode: 'reps', reps: 10, w: 0, sec: 0, m: 0, base: 0 }
    let run = startRun({ wid: 'w1', sg: 'x', unit: [0], cfg: { mode: 'amrap', cap: 600 }, stations: [st] }, T)
    run = { ...tickRun(run, T + 10_000).run, adj: { 0: { reps: 12 } } }
    const c = watchCircuit(run, null, T + 10_000)
    expect(c).toMatchObject({ k: 'work', mode: 'amrap', reps: 12 })
  })

  it('an AMRAP station that would run past the cap ends at the cap on the watch, paused too', () => {
    // A 60 s station under a 100 s cap: the cap starts with the first work (after get ready), and
    // the second round would end 20 s after it.
    const st = { idx: 0, id: 'a', mode: 'time', sec: 60, reps: 0, w: 0, m: 0, base: 0 }
    let run = startRun({ wid: 'w1', sg: 'x', unit: [0], cfg: { mode: 'amrap', cap: 100 }, stations: [st] }, T)
    run = tickRun(run, T + 10_000).run
    const cap = T + 110_000
    expect(run.capEndsAt).toBe(cap)
    // the station's own end, before the cap, as it was
    expect(watchCircuit(run, null, T + 20_000)).toMatchObject({ k: 'work', r: 1, endsAt: T + 70_000 })
    run = tickRun(run, T + 75_000).run
    expect(watchCircuit(run, null, T + 75_000)).toMatchObject({ k: 'work', r: 2, endsAt: cap })
    // paused 20 s before the cap: 20 s to hold, not the station's 40
    expect(watchCircuit(pauseRun(run, T + 90_000), null, T + 95_000)).toMatchObject({ paused: true, left: 20 })
  })

  it('a late Skip on a rest screen never skips a later rest or a restarted clock\'s get ready', () => {
    const S = saturday()
    // The first rest runs from T + 25 s; the watch tapped Skip at T + 30 s.
    let run = tickRun(runFor(S, T), T + 25_000).run
    const act = { skip: vi.fn(), tick: vi.fn() }
    bindCircuitSource(() => run, act)
    // Delivered only once the phone was on the next rest (T + 110 s on): tapped before it began.
    run = tickRun(run, T + 111_000).run
    expect(runStep(run).k).toBe('rest')
    applyEvents([{ id: 'l1', type: 'rest', wid: 'w1', endsAt: null, at: T + 32_000, off: 2_000 }], () => ({ S }), T + 111_000)
    expect(act.skip).not.toHaveBeenCalled()
    // The clock stopped and started again: the old tap is older than the new get ready.
    run = runFor(S, T + 200_000)
    applyEvents([{ id: 'l2', type: 'rest', wid: 'w1', endsAt: null, at: T + 32_000, off: 2_000 }], () => ({ S }), T + 201_000)
    expect(act.skip).not.toHaveBeenCalled()
    // One that names another run or step: nothing either. One tapped during this get ready: Skip.
    applyEvents([{ id: 'l3', type: 'rest', wid: 'w1', endsAt: null, s: 0, run: run.id + 1, at: T + 200_500 }], () => ({ S }), T + 201_000)
    expect(act.skip).not.toHaveBeenCalled()
    applyEvents([{ id: 'l4', type: 'rest', wid: 'w1', endsAt: null, at: T + 202_500, off: 2_000 }], () => ({ S }), T + 201_000)
    expect(act.skip).toHaveBeenCalledTimes(1)
  })

  it('a rest-screen Skip on the watch\'s own clock (no offset) is not trusted: a watch ahead of the phone never skips a later rest', () => {
    const S = saturday()
    let run = tickRun(runFor(S, T), T + 25_000).run
    const act = { skip: vi.fn(), tick: vi.fn() }
    bindCircuitSource(() => run, act)
    // Tapped at T + 30 s on the phone's clock, on a watch 2 minutes ahead (a small Garmin measures
    // no offset, so none comes): it reads T + 150 s, after the next rest began at T + 110 s.
    run = tickRun(run, T + 111_000).run
    expect(runStep(run).k).toBe('rest')
    applyEvents([{ id: 'a1', type: 'rest', wid: 'w1', endsAt: null, at: T + 150_000 }], () => ({ S }), T + 160_000)
    expect(act.skip).not.toHaveBeenCalled()
    // Nor during the very rest it was meant for: its time cannot be told from the phone's.
    applyEvents([{ id: 'a2', type: 'rest', wid: 'w1', endsAt: null, at: T + 112_000 }], () => ({ S }), T + 112_000)
    expect(act.skip).not.toHaveBeenCalled()
    // Half a name is no name: a step alone could be another run's, a run alone any of its steps.
    applyEvents([{ id: 'a4', type: 'rest', wid: 'w1', endsAt: null, s: run.i, at: T + 999_000 }], () => ({ S }), T + 112_000)
    applyEvents([{ id: 'a5', type: 'rest', wid: 'w1', endsAt: null, run: run.id, at: T + 999_000 }], () => ({ S }), T + 112_000)
    expect(act.skip).not.toHaveBeenCalled()
    // One that names this step is tied to it, whatever its clock says.
    applyEvents([{ id: 'a3', type: 'rest', wid: 'w1', endsAt: null, s: run.i, run: run.id, at: T + 999_000 }], () => ({ S }), T + 112_000)
    expect(act.skip).toHaveBeenCalledTimes(1)
  })

  it('Skip on a rest screen during an EMOM minute finished early starts the next one; not before Done', () => {
    const S = saturday()
    const st = { idx: 0, id: 'a', mode: 'reps', reps: 10, w: 0, sec: 0, m: 0, base: 0 }
    let run = tickRun(startRun({ wid: 'w1', sg: 'x', unit: [0], cfg: { mode: 'emom', every: 60, count: 4 }, stations: [st] }, T), T + 10_000).run
    const act = { skip: vi.fn(), tick: vi.fn() }
    bindCircuitSource(() => run, act)
    // still at work: the watch shows no rest, its Skip does nothing
    applyEvents([{ id: 'e1', type: 'rest', wid: 'w1', endsAt: null, at: T + 15_001, off: 1 }], () => ({ S }), T + 15_000)
    expect(act.skip).not.toHaveBeenCalled()
    // Done at T + 20 s: the rest of the minute is rest on the watch, and its Skip goes on
    run = doneStep(run, T + 20_000).run
    applyEvents([{ id: 'e2', type: 'rest', wid: 'w1', endsAt: null, at: T + 25_001, off: 1 }], () => ({ S }), T + 25_000)
    expect(act.skip).toHaveBeenCalledTimes(1)
  })

  it('a Skip names its run, and the clock is brought up to now before it counts', () => {
    const S = saturday()
    let run = tickRun(runFor(S, T), T + 10_000).run
    expect(watchCircuit(run, S.active, T + 10_000).run).toBe(run.id)
    const act = { skip: vi.fn(), tick: vi.fn() }
    bindCircuitSource(() => run, act)
    // Meant for an earlier run of the workout (stopped since): its step 1 is not this run's.
    applyEvents([{ id: 'k1', type: 'circuit', wid: 'w1', act: 'skip', s: 1, run: run.id + 1, at: T + 12_000 }], () => ({ S }), T + 12_000)
    expect(act.skip).not.toHaveBeenCalled()
    applyEvents([{ id: 'k2', type: 'circuit', wid: 'w1', act: 'skip', s: 1, run: run.id, at: T + 12_000 }], () => ({ S }), T + 12_000)
    expect(act.skip).toHaveBeenCalledTimes(1)
    // The phone had not ticked since the work ran out: the tick moves it on, and the Skip for that
    // work no longer matches the step that runs.
    act.tick.mockImplementation(() => { run = tickRun(run, T + 30_000).run })
    applyEvents([{ id: 'k3', type: 'circuit', wid: 'w1', act: 'skip', s: run.i, run: run.id, at: T + 29_000 }], () => ({ S }), T + 30_000)
    expect(act.tick).toHaveBeenCalled()
    expect(act.skip).toHaveBeenCalledTimes(1)
  })

  it('Skip on a rest screen (a watch without the interval screen) skips the circuit\'s rest, never its work', () => {
    const S = saturday()
    let run = tickRun(runFor(S, T), T + 25_000).run
    expect(runStep(run).k).toBe('rest')
    const act = { skip: vi.fn() }
    bindCircuitSource(() => run, act)
    applyEvents([{ id: 'r1', type: 'rest', wid: 'w1', endsAt: null, at: T + 30_000, off: 1 }], () => ({ S }), T + 30_000)
    expect(act.skip).toHaveBeenCalledTimes(1)
    // ±15: a circuit's steps are fixed.
    applyEvents([{ id: 'r2', type: 'rest', wid: 'w1', endsAt: T + 110_000, at: T + 31_000 }], () => ({ S }), T + 31_000)
    expect(act.skip).toHaveBeenCalledTimes(1)
    run = skipStep(run, T + 32_000).run
    expect(runStep(run).k).toBe('work')
    applyEvents([{ id: 'r3', type: 'rest', wid: 'w1', endsAt: null, at: T + 33_000, off: 1 }], () => ({ S }), T + 33_000)
    expect(act.skip).toHaveBeenCalledTimes(1)
  })

  it('the groups the clock runs go to the watches for their ready page, the lift none', () => {
    const S = saturday()
    const bike = S.active.entries.findIndex(e => e.target?.sgCircuit)
    const sq = S.active.entries.findIndex(e => e.id === '0042')
    // 5 × 15 s work and 4 × 70 s rest between them, and the 10 s get ready: 6:05.
    expect(watchClocks(S.active)).toEqual([
      { at: [bike], mode: 'intervals', title: 'Intervals', plan: '0:15 on, 1:10 off × 5', time: '6:05 on the clock' },
    ])
    // A saved workout being edited, or a past one logged: no clock to start from the wrist.
    expect(watchClocks({ ...S.active, editingWorkoutId: 'old' })).toEqual([])
    expect(watchClocks({ ...S.active, backfill: true })).toEqual([])
    const snap = buildSnapshot(S)
    expect(snap.active.clocks).toEqual(watchClocks(S.active))
    expect(snap.active.clocks.some(c => c.at.includes(sq))).toBe(false)
    // The Garmin window holds the exercise up now and the block after it: the squat first, then the bike.
    const g = garminSnapshot(snap)
    expect(g.active.entries.map(e => e.i)).toContain(bike)
    expect(g.active.clocks).toEqual(snap.active.clocks)
    // A workout without one sends none.
    const plain = { ...S, active: { ...S.active, entries: S.active.entries.filter(e => e.id === '0042') } }
    expect(buildSnapshot(plain).active.clocks).toBeUndefined()
    expect(garminSnapshot(buildSnapshot(plain)).active.clocks).toBeUndefined()
  })

  it('Start the clock on a watch starts the phone\'s clock on that group, once, while nothing runs', () => {
    const S = saturday()
    const bike = S.active.entries.findIndex(e => e.target?.sgCircuit)
    const sq = S.active.entries.findIndex(e => e.id === '0042')
    let run = null
    const act = { start: vi.fn(() => { run = runFor(S, T) }) }
    bindCircuitSource(() => run, act)
    // On the squat (no clock there), or for another workout: nothing.
    applyEvents([{ id: 'g1', type: 'circuitStart', wid: 'w1', entryIdx: sq, at: T }], () => ({ S }), T)
    applyEvents([{ id: 'g2', type: 'circuitStart', wid: 'w2', entryIdx: bike, at: T }], () => ({ S }), T)
    expect(act.start).not.toHaveBeenCalled()
    // A tap from long ago (the watch gave up waiting for a phone asleep): nothing.
    applyEvents([{ id: 'g3', type: 'circuitStart', wid: 'w1', entryIdx: bike, at: T - CLOCK_START_MS - 1000 }], () => ({ S }), T)
    expect(act.start).not.toHaveBeenCalled()
    applyEvents([{ id: 'g4', type: 'circuitStart', wid: 'w1', entryIdx: bike, at: T - 2000 }], () => ({ S }), T)
    expect(act.start).toHaveBeenCalledTimes(1)
    expect(act.start).toHaveBeenCalledWith(bike)
    // The same tap again (the watch had not heard yet), or another one while the clock runs: nothing more.
    applyEvents([{ id: 'g4', type: 'circuitStart', wid: 'w1', entryIdx: bike, at: T - 2000 }], () => ({ S }), T + 1000)
    applyEvents([{ id: 'g5', type: 'circuitStart', wid: 'w1', entryIdx: bike, at: T + 1000 }], () => ({ S }), T + 1000)
    expect(act.start).toHaveBeenCalledTimes(1)
    // The run over ("Again" on the phone): a new tap starts it again.
    run = { ...run, ended: true }
    applyEvents([{ id: 'g6', type: 'circuitStart', wid: 'w1', entryIdx: bike, at: T + 400_000 }], () => ({ S }), T + 400_000)
    expect(act.start).toHaveBeenCalledTimes(2)
  })

  it('the clock is live for the relay while it runs, or while its group has a set to do', () => {
    const S = saturday()
    const bike = S.active.entries.findIndex(e => e.target?.sgCircuit)
    expect(watchClockLive(S, null)).toBe(true)
    const done = { ...S, active: { ...S.active, entries: S.active.entries.map((e, i) => i === bike ? { ...e, sets: e.sets.map(r => ({ ...r, done: true })) } : e) } }
    expect(watchClockLive(done, null)).toBe(false)
    expect(watchClockLive(done, runFor(S, T))).toBe(true)
    expect(watchClockLive(done, { ...runFor(S, T), ended: true })).toBe(false)
    expect(watchClockLive({ ...S, active: null }, null)).toBe(false)
  })
})
