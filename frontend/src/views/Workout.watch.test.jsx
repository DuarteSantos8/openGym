// @vitest-environment happy-dom
// A set ticked on the Apple Watch runs the workout screen's own tick (lib/watch-sync.js): the
// weight and reps from the watch go into the row, the row is done, and the rest starts, exactly
// as a tap on the phone does it. Applied once, however often the event arrives.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout, { _resetHintQuiet } from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { applyEvents, _resetWatchSync } from '../lib/watch-sync.js'
import { ownRowsFromSession } from '../lib/warmup-ramp.js'
import { liveReramp } from '../lib/history.js'
import { isWarmupRow } from '../lib/workout-model.js'
import { withExUnit, storedWeight } from '../lib/ex-unit.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), beacon: vi.fn(), appBase: () => '/' }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = v => JSON.parse(JSON.stringify(v))
let root, container

beforeEach(() => {
  _resetHintQuiet(); _resetWatchSync()
  vi.useFakeTimers()
  localStorage.clear()
  useUI.getState().stopRest()
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null, swipeHint: null })
  const S = clone(DEF)
  S.hints = { swipeSets: true }
  S.restSec = 90
  S.active = { id: 'w-watch', d: '2026-10-13', start: Date.now(), name: 'Watch test', cur: 0,
    entries: [{ id: '0025', target: { sets: 2, reps: 8, weight: 60 }, sets: [{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }] }] }
  useStore.setState({ S, user: null })
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
})
afterEach(() => {
  act(() => root.unmount()); container.remove()
  useUI.getState().stopRest()
  vi.clearAllTimers(); vi.useRealTimers()
})

describe('a set ticked on the watch', () => {
  it('takes the watch\'s numbers, is ticked by the screen\'s own tick, and starts the rest', () => {
    const ev = { id: 'e1', type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 0, w: 62.5, r: 7, at: Date.now() }
    act(() => { applyEvents([ev, ev], () => useStore.getState()) })
    const set = useStore.getState().S.active.entries[0].sets[0]
    expect(set).toMatchObject({ w: 62.5, r: 7, done: true })
    expect(typeof set.at).toBe('number')
    expect(useUI.getState().timer).toBeTruthy()           // the rest the tap would have started
    expect(useStore.getState().S.active.entries[0].sets[1].done).toBe(false)
    act(() => { applyEvents([ev], () => useStore.getState()) })
    expect(useStore.getState().S.active.entries[0].sets[0].done).toBe(true)   // not toggled back off
  })

  it('a row already ticked on the phone only takes the numbers', () => {
    act(() => { useStore.getState().update(s => { s.active.entries[0].sets[0].done = true }) })
    act(() => { applyEvents([{ id: 'e2', type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 0, w: 65, r: 6 }], () => useStore.getState()) })
    expect(useStore.getState().S.active.entries[0].sets[0]).toMatchObject({ w: 65, r: 6, done: true })
  })

  it('keeps the watch\'s time on the set, and the watch\'s Finish saves the workout like Finish and save', () => {
    const at = Date.now() - 60000
    act(() => { applyEvents([{ id: 'e3', type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 0, w: 60, r: 8, at }], () => useStore.getState()) })
    expect(useStore.getState().S.active.entries[0].sets[0].at).toBe(at)
    act(() => { applyEvents([{ id: 'f1', type: 'finish', wid: 'w-watch', at: at + 1000 }], () => useStore.getState()) })
    const S = useStore.getState().S
    expect(S.active).toBeNull()
    expect(S.workouts.at(-1)).toMatchObject({ id: 'w-watch' })
    expect(S.workouts.at(-1).entries[0].sets[0]).toMatchObject({ w: 60, r: 8, done: true, at })
  })

  it('the watch\'s RPE goes on the set it ticked, and a later phone rating is not overwritten', () => {
    act(() => { applyEvents([{ id: 'r1', type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 0, w: 60, r: 8, at: Date.now(), rpe: 8.5 }], () => useStore.getState()) })
    expect(useStore.getState().S.active.entries[0].sets[0]).toMatchObject({ done: true, rpe: 8.5 })
    expect(useStore.getState().S.active.entries[0].sets[0].rir).toBeUndefined()
    act(() => { useStore.getState().update(s => { Object.assign(s.active.entries[0].sets[1], { done: true, at: 9e12, rpe: 7 }) }) })
    act(() => { applyEvents([{ id: 'r2', type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 1, w: 60, r: 8, at: 1000, rpe: 10 }], () => useStore.getState()) })
    expect(useStore.getState().S.active.entries[0].sets[1].rpe).toBe(7)
  })

  it('the watch\'s Discard drops the workout without saving it', () => {
    const before = useStore.getState().S.workouts.length
    act(() => { applyEvents([{ id: 'x1', type: 'discard', wid: 'w-watch', at: Date.now() }], () => useStore.getState()) })
    const S = useStore.getState().S
    expect(S.active).toBeNull()
    expect(S.workouts.length).toBe(before)
  })
})

// The watch starts its rest when Done is pressed; the phone hears of the set a moment later, or
// much later when it slept in a pocket or was out of reach. Its rest counts from the tick too.
describe('the rest after a set ticked on the watch', () => {
  const tick = (at, over = {}) => ({ id: 'r' + at, type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 0, w: 60, r: 8, at, ...over })

  it('heard at once: the whole rest', () => {
    act(() => { applyEvents([tick(Date.now() - 400)], () => useStore.getState()) })
    expect(useUI.getState().timer.left).toBe(90)
  })

  it('heard half a minute late: ends when the watch\'s does', () => {
    const at = Date.now() - 30_000
    act(() => { applyEvents([tick(at)], () => useStore.getState()) })
    const tm = useUI.getState().timer
    expect(tm.left).toBe(60)
    expect(tm.endsAt).toBe(at + 90_000)
  })

  it('a set done twenty minutes ago (the phone was away) starts no rest now', () => {
    act(() => { applyEvents([tick(Date.now() - 20 * 60_000)], () => useStore.getState()) })
    expect(useUI.getState().timer).toBeNull()
    expect(useStore.getState().S.active.entries[0].sets[0].done).toBe(true)
  })

  it('a watch whose clock runs ahead leaves the phone\'s rest as it is', () => {
    act(() => { applyEvents([tick(Date.now() + 45_000)], () => useStore.getState()) })
    expect(useUI.getState().timer.left).toBe(90)
  })

  it('a whole backlog drained at once leaves no rest running and every set done', () => {
    const t = Date.now() - 15 * 60_000
    act(() => { applyEvents([tick(t), tick(t + 120_000, { setIdx: 1 })], () => useStore.getState()) })
    expect(useUI.getState().timer).toBeNull()
    expect(useStore.getState().S.active.entries[0].sets.map(s => s.done)).toEqual([true, true])
  })
})

describe('the same set on both sides', () => {
  it('a tick from the watch older than the phone\'s own keeps the phone\'s numbers, and its heart rate lands', () => {
    act(() => { useStore.getState().update(s => { Object.assign(s.active.entries[0].sets[0], { w: 70, r: 5, done: true, at: 5000 }) }) })
    act(() => { applyEvents([{ id: 'old', type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 0, w: 60, r: 8, at: 4000, hr: { avg: 120, max: 130 } }], () => useStore.getState()) })
    expect(useStore.getState().S.active.entries[0].sets[0]).toMatchObject({ w: 70, r: 5, done: true, at: 5000, hr: { avg: 120, max: 130 } })
  })
})

// Every kind of set the watch logs: one side of a per-side set at a time, a hold with its seconds.
describe('sets of every kind from the watch', () => {
  const sideRow = () => ({ w: 20, r: 16, done: false, sides: { L: { w: 20, r: 8, done: false }, R: { w: 20, r: 8, done: false } } })
  const load = entries => act(() => { useStore.getState().update(s => { s.active.entries = entries }) })

  it('a per-side set: each side ticked on its own, the row done with both', () => {
    load([{ id: 'split', target: { sets: 1, reps: 16, weight: 20, side: true }, sets: [sideRow()] }])
    act(() => { applyEvents([{ id: 'l', type: 'setDone', wid: 'w-watch', exId: 'split', entryIdx: 0, setIdx: 0, side: 'L', w: 22.5, r: 8, at: 10 }], () => useStore.getState()) })
    let row = useStore.getState().S.active.entries[0].sets[0]
    expect(row.sides.L).toMatchObject({ w: 22.5, r: 8, done: true })
    expect(row.sides.R.done).toBe(false)
    expect(row.done).toBe(false)
    act(() => { applyEvents([{ id: 'r', type: 'setDone', wid: 'w-watch', exId: 'split', entryIdx: 0, setIdx: 0, side: 'R', w: 20, r: 7, at: 20 }], () => useStore.getState()) })
    row = useStore.getState().S.active.entries[0].sets[0]
    expect(row.sides.R).toMatchObject({ w: 20, r: 7, done: true })
    expect(row).toMatchObject({ done: true, r: 15, w: 22.5 })
    // the same side again changes nothing
    act(() => { applyEvents([{ id: 'r2', type: 'setDone', wid: 'w-watch', exId: 'split', entryIdx: 0, setIdx: 0, side: 'R', w: 20, r: 7, at: 20 }], () => useStore.getState()) })
    expect(useStore.getState().S.active.entries[0].sets[0].sides.R.done).toBe(true)
  })

  it('a fixed warm-up whose weight was changed on the watch is kept at that weight, one only ticked at its own', () => {
    const warm = (w, more) => ({ w, r: 5, done: false, phase: 'warmup', warmup: true, wf: w, ...more })
    const side = w => ({ w, r: 5, done: false })
    load([{ id: '0025', target: { sets: 1, reps: 8, weight: 60 }, sets: [warm(40), warm(20, { wf: 15 }), warm(35, { sides: { L: side(35), R: side(35) } }), { w: 60, r: 8, done: false }] }])
    act(() => { applyEvents([
      { id: 'a', type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 0, w: 45, r: 5, at: 10 },
      { id: 'b', type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 1, w: 20, r: 8, at: 20 },
      { id: 'c', type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 2, side: 'L', w: 37.5, r: 5, at: 30 },
    ], () => useStore.getState()) })
    const rows = ownRowsFromSession(useStore.getState().S.active.entries[0].sets, 20, 2.5)
    expect(rows.map(x => [x.wf, x.r])).toEqual([[45, 5], [15, 8], [37.5, 5]])
  })

  it('a fixed warm-up the watch changed keeps that weight when it is unticked here and the work set goes lighter', () => {
    load([{ id: '0025', target: { sets: 1, reps: 8, weight: 60 }, sets: [{ w: 40, r: 5, done: false, phase: 'warmup', warmup: true, wf: 40 }, { w: 60, r: 8, done: false }] }])
    act(() => { applyEvents([{ id: 'u', type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 0, w: 42.5, r: 5, at: 10 }], () => useStore.getState()) })
    act(() => container.querySelector('button[aria-label^="Warm-up 1: Done"]').click())
    expect(useStore.getState().S.active.entries[0].sets[0].done).toBe(false)
    act(() => { useStore.getState().update(s => { const e = s.active.entries[0]; e.sets = liveReramp(e.sets.map(x => (isWarmupRow(x) ? x : { ...x, w: 35 })), 2.5) }) })
    const sets = useStore.getState().S.active.entries[0].sets
    expect(sets[0].w).toBe(42.5)
    expect(ownRowsFromSession(sets, 20, 2.5)[0].wf).toBe(42.5)
  })

  it('in an exercise kept in lb on a kg profile, only a weight the watch changed is marked as typed', () => {
    const S0 = { unit: 'kg', exUnit: withExUnit({}, '0025', 'lb', 1) }
    const kg = lb => storedWeight(S0, '0025', lb)
    const warm = (lb, more) => ({ w: kg(lb), r: 5, done: false, phase: 'warmup', warmup: true, wf: kg(lb), ...more })
    const side = lb => ({ w: kg(lb), r: 5, done: false })
    act(() => { useStore.getState().update(s => { s.exUnit = S0.exUnit; s.active.entries = [{ id: '0025', target: { sets: 1, reps: 8, weight: kg(135) }, sets: [warm(90), warm(95), warm(105, { sides: { L: side(105), R: side(105) } }), { w: kg(135), r: 8, done: false }] }] }) })
    act(() => { applyEvents([
      { id: 'a', type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 0, w: 90, r: 6, at: 10 },
      { id: 'b', type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 1, w: 100, r: 5, at: 20 },
      { id: 'c', type: 'setDone', wid: 'w-watch', exId: '0025', entryIdx: 0, setIdx: 2, side: 'L', w: 105, r: 4, at: 30 },
    ], () => useStore.getState()) })
    const sets = useStore.getState().S.active.entries[0].sets
    expect([sets[0].weightOrigin, sets[1].weightOrigin, sets[2].sides.L.weightOrigin]).toEqual([undefined, 'manual', undefined])
    expect(sets[0].w).toBe(kg(90))
    expect(ownRowsFromSession(sets, 0, 2.5).map(x => [x.wf, x.r])).toEqual([[kg(90), 6], [kg(100), 5], [kg(105), 5]])
  })

  it('a hold: done with the seconds it lasted on the watch', () => {
    load([{ id: 'plank', target: { sets: 1, sec: 45, mode: 'time' }, sets: [{ sec: 45, done: false }] }])
    act(() => { applyEvents([{ id: 'h', type: 'setDone', wid: 'w-watch', exId: 'plank', entryIdx: 0, setIdx: 0, sec: 52, at: 30 }], () => useStore.getState()) })
    expect(useStore.getState().S.active.entries[0].sets[0]).toMatchObject({ sec: 52, done: true })
  })
})
