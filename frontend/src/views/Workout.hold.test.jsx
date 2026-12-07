// @vitest-environment happy-dom
// The end of a hold, against the real store and work timer: it sounds once. The chime and its
// buzz pattern belong to the timer (store/useUI.js); the set it ticks adds neither its own beep,
// which clipped the chime's first note, nor its short buzz, which cut the pattern off.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { beep, chime, vibrate, alertBuzz } from '../lib/sound.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const plank = () => ({ id: '1001', target: { mode: 'time', sets: 2, sec: 10 }, sets: [{ sec: 10, w: 0, done: false }, { sec: 10, w: 0, done: false }] })

let root
let container

function renderWorkout(entries) {
  const S = clone(DEF)
  S.sound = true
  S.active = { id: 'hold-test', d: '2026-09-23', start: Date.now(), routineId: null, name: 'Hold', bw: null, cur: 0, entries }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}

const startHold = () => {
  const go = container.querySelector('button[aria-label*=": Start set"]')
  expect(go).toBeTruthy()
  act(() => go.click())
  expect(useUI.getState().work).not.toBeNull()
}
const tickBeeps = () => beep.mock.calls.filter(call => call[1] === 1040)
const doneOf = () => useStore.getState().S.active.entries[0].sets.map(s => s.done)

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  vi.mocked(beep).mockClear(); vi.mocked(chime).mockClear(); vi.mocked(vibrate).mockClear(); vi.mocked(alertBuzz).mockClear()
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
  root = null
  container = null
})

afterEach(() => {
  if (root) act(() => root.unmount())
  if (container) container.remove()
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('the end of a hold', () => {
  it('ran out on its own: the chime and its buzz pattern, and no tick beep or short buzz after them', () => {
    renderWorkout([plank()])
    startHold()
    act(() => { vi.advanceTimersByTime(11_000) })
    expect(doneOf()).toEqual([true, false])
    expect(chime).toHaveBeenCalledOnce()
    expect(tickBeeps()).toEqual([])
    // The end's buzz goes through alertBuzz, which can buzz as an alarm on silent (#375).
    expect(alertBuzz.mock.calls).toEqual([[[200, 100, 200]]])
    expect(vibrate).not.toHaveBeenCalled()
  })

  it('finished early with Done: the set ticks the way a tap does, beep and buzz', () => {
    renderWorkout([plank()])
    startHold()
    act(() => { vi.advanceTimersByTime(4_000) })
    act(() => useUI.getState().finishWorkEarly())
    expect(doneOf()).toEqual([true, false])
    expect(chime).not.toHaveBeenCalled()
    expect(tickBeeps()).toHaveLength(1)
    expect(vibrate).toHaveBeenLastCalledWith(30)
  })
})

// Owner's call: a timed per-side set pauses ten seconds to switch sides between its left and
// right hold, and rests in full only once both are held.
describe('a per-side hold', () => {
  const sidePlank = () => ({ id: '1001', target: { mode: 'time', sets: 2, sec: 10, side: true }, sets: [
    { sec: 10, w: 0, done: false, side: 'L' }, { sec: 10, w: 0, done: false, side: 'R' },
    { sec: 10, w: 0, done: false, side: 'L' }, { sec: 10, w: 0, done: false, side: 'R' },
  ] })
  const holdRow = n => {
    const go = container.querySelectorAll('button[aria-label*=": Start set"]')[n]
    act(() => go.click())
    act(() => { vi.advanceTimersByTime(11_000) })
  }

  it('left held: a 10 s "Switch sides" countdown, which ends with the chime and goes', () => {
    renderWorkout([sidePlank()])
    holdRow(0)
    expect(doneOf()).toEqual([true, false, false, false])
    const tm = useUI.getState().timer
    expect(tm).toMatchObject({ kind: 'switch', total: 10 })
    expect(chime).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(useUI.getState().timer).toBeNull()
    expect(chime).toHaveBeenCalledTimes(2)
    expect(alertBuzz).toHaveBeenCalledTimes(2)
  })

  it('right held too: the set\'s full rest, not another switch', () => {
    renderWorkout([sidePlank()])
    holdRow(0)
    holdRow(1)
    expect(doneOf()).toEqual([true, true, false, false])
    const tm = useUI.getState().timer
    expect(tm.kind).toBeUndefined()
    expect(tm.total).toBe(useStore.getState().S.restSec)
  })

  it('"no timer" between sides: no switch after the left, the full rest after the right (#636)', () => {
    const plank = sidePlank()
    plank.target.sideRestOff = true
    renderWorkout([plank])
    holdRow(0)
    expect(doneOf()).toEqual([true, false, false, false])
    expect(useUI.getState().timer).toBeNull()
    holdRow(1)
    expect(useUI.getState().timer.total).toBe(useStore.getState().S.restSec)
  })

  it('finishes both sides before the superset gap when recovery is Off', () => {
    const first = sidePlank()
    first.sg = 'g'
    Object.assign(first.target, { sg: 'g', sgGap: 15, restOff: true })
    const second = { id: '0025', sg: 'g', target: { mode: 'reps', sets: 2, reps: 8, sgGap: 15, restOff: true },
      sets: [{ w: 0, r: 8, done: false }, { w: 0, r: 8, done: false }] }
    renderWorkout([first, second])
    holdRow(0)
    expect(useStore.getState().S.active.cur).toBe(0)
    expect(useUI.getState().timer).toBeNull()
    holdRow(1)
    expect(useStore.getState().S.active.cur).toBe(1)
    expect(useUI.getState().timer.total).toBe(15)
  })

  it.each([
    { seconds: 90, paused: false },
    { seconds: 5, paused: true },
    { seconds: 5, paused: false },
  ])('manual side completion preserves recovery until transition: %o', ({ seconds, paused }) => {
    const first = sidePlank()
    first.sg = 'g'
    Object.assign(first.target, { sg: 'g', sgGap: 15, restOff: true })
    const second = { id: '0025', sg: 'g', target: { mode: 'reps', sets: 2, reps: 8, sgGap: 15, restOff: true },
      sets: [{ w: 0, r: 8, done: false }, { w: 0, r: 8, done: false }] }
    renderWorkout([first, second])
    const recovery = { left: seconds, total: seconds, endsAt: Date.now() + seconds * 1000, forIdx: 1, paused }
    act(() => useUI.setState({ timer: recovery }))
    act(() => container.querySelectorAll('[role="checkbox"]')[0].click())
    expect(doneOf()).toEqual([true, false, false, false])
    expect(useStore.getState().S.active.cur).toBe(0)
    expect(useUI.getState().timer).toEqual(recovery)
    act(() => container.querySelectorAll('[role="checkbox"]')[1].click())
    expect(doneOf()).toEqual([true, true, false, false])
    expect(useStore.getState().S.active.cur).toBe(1)
    if (paused || seconds > 15) expect(useUI.getState().timer).toEqual(recovery)
    else expect(useUI.getState().timer).toMatchObject({ total: 15, endsAt: Date.now() + 15000 })
  })

  it.each([0, 15])('keeps manual circuit hold behavior unchanged with hidden gap %s', gap => {
    const first = sidePlank()
    first.sg = 'g'
    const circuit = { mode: 'circuit', rounds: 2, gap: 0 }
    Object.assign(first.target, { sg: 'g', sgGap: gap, restOff: true, sgCircuit: circuit })
    const second = { id: '0025', sg: 'g', target: { mode: 'reps', sets: 2, reps: 8, sgGap: gap, restOff: true, sgCircuit: circuit },
      sets: [{ w: 0, r: 8, done: false }, { w: 0, r: 8, done: false }] }
    // Another unit keeps the optional circuit player from opening automatically.
    renderWorkout([first, second, plank()])
    holdRow(0)
    expect(useStore.getState().S.active.cur).toBe(1)
    expect(useUI.getState().timer).toBeNull()
  })

  it('Left and Right pills carry both words, so they are one width (#322)', () => {
    renderWorkout([sidePlank()])
    const pills = [...container.querySelectorAll('.sidepill')]
    expect(pills.map(p => p.querySelector('.full').textContent)).toEqual(['Left', 'Right', 'Left', 'Right'])
    // The one-letter badge a phone shows instead of the word, which has no room there (#1239).
    expect(pills.map(p => p.querySelector('.short').textContent)).toEqual(['L', 'R', 'L', 'R'])
    for (const p of pills) expect([p.dataset.l, p.dataset.r]).toEqual(['Left', 'Right'])
  })
})
