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
import { addExerciseToSession } from '../components/Nfc.jsx'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const plank = () => ({ id: '1001', target: { mode: 'time', sets: 2, sec: 10 }, sets: [{ sec: 10, w: 0, done: false }, { sec: 10, w: 0, done: false }] })

let root
let container

function renderWorkout(entries, over = {}) {
  const S = Object.assign(clone(DEF), over)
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

// The List layout can hold a set further down than the current exercise, and a new exercise goes in
// right after the current one: the held one moves down a place (#2250).
describe('an exercise added above the one being held', () => {
  const press = () => ({ id: '0025', target: { mode: 'reps', sets: 1, reps: 5 }, sets: [{ w: 60, r: 5, done: false }] })
  const holdThenAdd = () => {
    renderWorkout([press(), plank()], { workoutView: 'list' })
    startHold()
    expect(useUI.getState().work.owner).toEqual({ idx: 1, i: 0, id: '1001' })
    act(() => { vi.advanceTimersByTime(4_000) })
    act(() => { addExerciseToSession('0032') })
    expect(useStore.getState().S.active.entries.map(e => e.id)).toEqual(['0025', '0032', '1001'])
  }
  const heldSet = () => {
    const [, added, held] = useStore.getState().S.active.entries
    expect(added.sets.some(s => s.done || s.sec != null)).toBe(false)
    return held.sets[0]
  }

  it('ran out: ticks its own set', () => {
    holdThenAdd()
    act(() => { vi.advanceTimersByTime(7_000) })
    expect(heldSet()).toMatchObject({ sec: 10, done: true })
    expect(useUI.getState().timer.forIdx).toBe(2)
  })

  it('Done early: its own set keeps the seconds held', () => {
    holdThenAdd()
    act(() => useUI.getState().finishWorkEarly())
    expect(heldSet()).toMatchObject({ sec: 4, done: true })
  })

  it('displaced by a rest: its own set keeps the seconds, unticked', () => {
    holdThenAdd()
    act(() => useUI.getState().startRest(90, 0))
    expect(heldSet()).toMatchObject({ sec: 4, planSec: 10, done: false })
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

  it('Left and Right pills carry both words, so they are one width (#322)', () => {
    renderWorkout([sidePlank()])
    const pills = [...container.querySelectorAll('.sidepill')]
    expect(pills.map(p => p.querySelector('.full').textContent)).toEqual(['Left', 'Right', 'Left', 'Right'])
    // The one-letter badge a phone shows instead of the word, which has no room there (#1239).
    expect(pills.map(p => p.querySelector('.short').textContent)).toEqual(['L', 'R', 'L', 'R'])
    for (const p of pills) expect([p.dataset.l, p.dataset.r]).toEqual(['Left', 'Right'])
  })
})

// One side held, the other to come: Focus shows that one next, whatever pause there is between them.
describe('a per-side hold in Focus', () => {
  const side = (s, done = false) => ({ sec: 10, w: 0, done, side: s })
  const plankOf = (over = {}, target = {}) => ({ id: '1001', target: { mode: 'time', sets: 3, sec: 10, side: true, ...target }, sets: [side('L'), side('R'), side('L'), side('R'), side('L'), side('R')], ...over })
  const squat = () => ({ id: '0043', sg: 'g', target: { mode: 'reps', sets: 3, reps: 5 }, sets: [{ w: 60, r: 5, done: false }, { w: 60, r: 5, done: false }, { w: 60, r: 5, done: false }] })
  const start = () => {
    const go = [...container.querySelectorAll('button')].find(b => b.textContent === 'Start')
    expect(go).toBeTruthy()
    act(() => go.click())
    act(() => { vi.advanceTimersByTime(11_000) })
  }
  const done = i => useStore.getState().S.active.entries[i].sets.map(s => s.done)

  it('walks through every side with rest off', () => {
    renderWorkout([plankOf()], { workoutView: 'focus', restSec: 0 })
    for (let n = 1; n <= 6; n++) {
      start()
      expect(done(0).filter(Boolean)).toHaveLength(n)
    }
  })
  it('walks through every side with no timer between the sides', () => {
    renderWorkout([plankOf({}, { sideRestOff: true })], { workoutView: 'focus', restSec: 30 })
    start(); start()
    expect(done(0)).toEqual([true, true, false, false, false, false])
  })
  it('holds both sides before the superset partner, with a switch pause or without', () => {
    for (const restSec of [0, 60]) {
      renderWorkout([plankOf({ sg: 'g' }), squat()], { workoutView: 'focus', restSec })
      start(); act(() => { vi.advanceTimersByTime(12_000) }); start()
      expect(done(0).slice(0, 3)).toEqual([true, true, false])
      expect(useStore.getState().S.active.cur).toBe(1)
      act(() => root.unmount()); container.remove(); root = null; container = null
      useUI.getState().stopRest()
    }
  })
})

describe('a set added after a rest-pause set', () => {
  it('asks for the reps before the bursts', () => {
    renderWorkout([{ id: '0025', target: { mode: 'reps', sets: 1, reps: 8, weight: 60 }, sets: [{ w: 60, r: 14, done: false, type: 'restpause', act: true, clusters: [{ r: 6, restSec: 15 }] }] }])
    act(() => container.querySelector('button.wk-add').click())
    expect(useStore.getState().S.active.entries[0].sets[1]).toMatchObject({ w: 60, r: 8, done: false })
  })
})
