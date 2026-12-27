// @vitest-environment happy-dom
// Timed holds that run themselves, on the real workout screen and store (lib/auto-holds.js): one
// tap on the first hold, and the rest of the exercise runs by itself; the other side of a per-side
// hold after its switch pause; the chain moving on to a timed exercise after it and stopping at a
// reps one; Stop auto; and a phone that was locked through a whole hold.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout, { copyActiveSet } from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { swapActiveWorkoutToBackup } from '../sheets.jsx'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const REST = 30
const plank = (n = 3, extra = {}) => ({ id: '1001', target: { mode: 'time', sets: n, sec: 10, restSec: REST, ...extra }, sets: Array.from({ length: n }, () => ({ sec: 10, w: 0, done: false })) })

let root, container

function renderWorkout(entries, over = {}) {
  const S = clone(DEF)
  S.sound = true
  S.autoHolds = true
  Object.assign(S, over)
  S.active = { id: 'auto-test', d: '2026-10-27', start: Date.now(), routineId: null, name: 'Holds', bw: null, cur: 0, entries }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
const entriesNow = () => useStore.getState().S.active.entries
const doneOf = (idx = 0) => entriesNow()[idx].sets.map(s => s.done)
const tapStart = () => act(() => container.querySelector('button[aria-label*=": Start set"]').click())
const wait = ms => act(() => { vi.advanceTimersByTime(ms) })

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null, countIn: null })
  root = null
  container = null
})
afterEach(() => {
  if (root) act(() => root.unmount())
  if (container) container.remove()
  useUI.getState().stopCountIn()
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('holds that start by themselves', () => {
  it('runs the rest of the exercise after one tap: hold, rest, 3-2-1, hold', () => {
    renderWorkout([plank(3)])
    tapStart()
    expect(useUI.getState().work).toMatchObject({ auto: true, total: 10 })
    wait(10_000)
    expect(doneOf()).toEqual([true, false, false])
    expect(useUI.getState().timer).toMatchObject({ total: REST, autoNext: expect.any(String) })
    wait(REST * 1000)
    expect(useUI.getState().countIn).toMatchObject({ owner: { idx: 0, i: 1 } })
    wait(3000 + 10_000)
    expect(doneOf()).toEqual([true, true, false])
    wait(REST * 1000 + 3000 + 10_000)
    expect(doneOf()).toEqual([true, true, true])
    expect(entriesNow()[0].sets.map(s => s.sec)).toEqual([10, 10, 10])
    expect(useUI.getState().countIn).toBeNull()
  })

  it('waits for the play button with the setting off, as always', () => {
    renderWorkout([plank(2)], { autoHolds: false })
    tapStart()
    expect(useUI.getState().work.auto).toBeFalsy()
    wait(10_000 + REST * 1000)
    expect(useUI.getState().timer).toMatchObject({ ready: true })
    expect(useUI.getState().countIn).toBeNull()
  })

  it('an exercise switched on by itself runs even with the setting off', () => {
    renderWorkout([plank(2, { autoHold: true })], { autoHolds: false })
    tapStart()
    wait(10_000 + REST * 1000)
    expect(useUI.getState().countIn).not.toBeNull()
  })

  it('switches sides with the short pause, and the right side counts in by itself', () => {
    const side = { id: '1001', target: { mode: 'time', sets: 1, sec: 10, side: true, restSec: REST }, sets: [
      { sec: 10, w: 0, done: false, side: 'L' }, { sec: 10, w: 0, done: false, side: 'R' },
    ] }
    renderWorkout([side])
    tapStart()
    wait(10_000)
    expect(useUI.getState().timer).toMatchObject({ kind: 'switch', total: 10 })
    wait(10_000)
    expect(useUI.getState().countIn).toMatchObject({ owner: { i: 1 } })
    wait(13_000)
    expect(doneOf()).toEqual([true, true])
  })

  // #1854: the switch pause belongs to the set you started, so with the setting off the other
  // side still starts when it ends, right away and once.
  const sideHold = () => ({ id: '1001', target: { mode: 'time', sets: 2, sec: 10, side: true, restSec: REST }, sets: [
    { sec: 10, w: 0, done: false, side: 'L' }, { sec: 10, w: 0, done: false, side: 'R' },
    { sec: 10, w: 0, done: false, side: 'L' }, { sec: 10, w: 0, done: false, side: 'R' },
  ] })
  it('with the setting off, the other side starts when the switch pause ends, and the next set waits for Play', () => {
    renderWorkout([sideHold()], { autoHolds: false })
    tapStart()
    wait(10_000)
    expect(useUI.getState().timer).toMatchObject({ kind: 'switch' })
    wait(10_000)
    expect(useUI.getState().countIn).toBeNull()
    expect(useUI.getState().work).toMatchObject({ owner: { idx: 0, i: 1 } })
    wait(10_000)
    expect(doneOf()).toEqual([true, true, false, false])
    wait(REST * 1000 + 15_000)
    expect(useUI.getState().work).toBeNull()
    expect(doneOf()).toEqual([true, true, false, false])
  })

  it('skipping the switch pause starts the other side too', () => {
    renderWorkout([sideHold()], { autoHolds: false })
    tapStart()
    wait(10_000)
    act(() => useUI.getState().skipRest())
    expect(useUI.getState().work).toMatchObject({ owner: { idx: 0, i: 1 } })
  })

  it('with the setting on, the other side counts in once and is not started twice', () => {
    renderWorkout([sideHold()])
    tapStart()
    wait(20_000)
    expect(useUI.getState().countIn).toMatchObject({ owner: { i: 1 } })
    expect(useUI.getState().work).toBeNull()
    wait(3000)
    expect(useUI.getState().work).toMatchObject({ owner: { idx: 0, i: 1 }, auto: true })
    wait(10_000)
    expect(doneOf()).toEqual([true, true, false, false])
  })

  // #2073: the switch pause belongs to the set it splits. With the marker on the superset partner,
  // the partner's hold was counted in between the two sides.
  describe('in a superset, with the partner current', () => {
    const pair = extra => [{ ...plank(2, extra), sg: 'a' }, { ...sideHold(), id: '1002', sg: 'a' }]
    const startRight = () => {
      act(() => useStore.getState().update(s => { s.active.entries[1].sets[1].done = true }, true))
      act(() => useUI.getState().startRest(10, 1, { kind: 'switch', forSet: 1 }))
    }
    it('counts in the other side, and says so on the bar', () => {
      renderWorkout(pair())
      startRight()
      expect(useUI.getState().timer.autoNext).toBeTruthy()
      wait(10_000)
      expect(useUI.getState().countIn).toMatchObject({ owner: { idx: 1, i: 0 } })
      wait(13_000)
      expect(doneOf(1)).toEqual([true, true, false, false])
      expect(doneOf(0)).toEqual([false, false])
    })
    it('Skip goes to the other side too', () => {
      renderWorkout(pair())
      startRight()
      act(() => useUI.getState().skipRest())
      expect(useUI.getState().countIn).toMatchObject({ owner: { idx: 1, i: 0 } })
    })
    it('a side whose holds wait for a tap starts on its own, never the partner', () => {
      const [a, b] = pair()
      b.target.autoHold = false
      renderWorkout([a, b])
      startRight()
      expect(useUI.getState().timer.autoNext).toBeUndefined()
      wait(10_000)
      expect(useUI.getState().countIn).toBeNull()
      expect(useUI.getState().work).toMatchObject({ owner: { idx: 1, i: 0 } })
    })
    it('with the rest timer off, one side leads to the other before the partner', () => {
      const [a, b] = pair({ restSec: undefined })
      delete b.target.restSec
      renderWorkout([b, a], { restSec: 0 })
      tapStart()
      wait(10_000)
      expect(useStore.getState().S.active.cur).toBe(0)
      expect(useUI.getState().countIn).toMatchObject({ owner: { idx: 0, i: 1 } })
      wait(13_000)
      expect(doneOf(0)).toEqual([true, true, false, false])
      expect(useUI.getState().countIn).toMatchObject({ owner: { idx: 1, i: 0 } })
    })
  })

  it('after Stop auto the other side waits for its play button again', () => {
    renderWorkout([sideHold()])
    tapStart()
    act(() => useUI.getState().stopAuto())
    wait(20_000)
    expect(useUI.getState().work).toBeNull()
    expect(useUI.getState().countIn).toBeNull()
    expect(doneOf()).toEqual([true, false, false, false])
  })

  it('moves on to a timed exercise after it, making it the current one, and stops at a reps one', () => {
    const lsit = { id: '1002', target: { mode: 'time', sets: 1, sec: 8, restSec: REST }, sets: [{ sec: 8, w: 0, done: false }] }
    const bench = { id: '0025', target: { mode: 'reps', sets: 1, reps: 8 }, sets: [{ w: 60, r: 8, done: false }] }
    renderWorkout([plank(1), lsit, bench])
    tapStart()
    wait(10_000 + REST * 1000)
    expect(useUI.getState().countIn).toMatchObject({ owner: { idx: 1, i: 0 } })
    expect(useStore.getState().S.active.cur).toBe(1)
    wait(3000 + 8000)
    expect(doneOf(1)).toEqual([true])
    wait(REST * 1000)
    expect(useUI.getState().countIn).toBeNull()
    expect(useUI.getState().work).toBeNull()
    expect(doneOf(2)).toEqual([false])
  })

  it('Stop auto leaves the rest of the workout as it always was', () => {
    renderWorkout([plank(3)])
    tapStart()
    wait(10_000)
    act(() => useUI.getState().stopAuto())
    expect(useStore.getState().S.active.autoHoldsOff).toBe(true)
    wait(REST * 1000)
    expect(useUI.getState().timer).toMatchObject({ ready: true })
    expect(useUI.getState().countIn).toBeNull()
  })

  it('logs a hold that ran out while the phone was locked at the time it ended, its rest started then', () => {
    renderWorkout([plank(3)])
    tapStart()
    const t0 = Date.now()
    // Locked: the clock moves on past the hold (10) and 12 s of its rest, with no tick run.
    act(() => { vi.setSystemTime(t0 + 22_000); document.dispatchEvent(new Event('visibilitychange')) })
    expect(entriesNow()[0].sets[0]).toMatchObject({ done: true, sec: 10, at: t0 + 10_000 })
    expect(useUI.getState().timer).toMatchObject({ total: REST, endsAt: t0 + 10_000 + REST * 1000 })
  })

  it('never counts in under a sheet', () => {
    renderWorkout([plank(2)])
    tapStart()
    wait(10_000)
    act(() => { useUI.getState().openSheet(() => null) })
    wait(REST * 1000 + 5000)
    expect(useUI.getState().countIn).toMatchObject({ waiting: true })
    expect(useUI.getState().work).toBeNull()
    act(() => useUI.getState().closeAll())
    wait(3000)
    expect(useUI.getState().work).not.toBeNull()
  })
})

// The 3-2-1 knows its hold by its place in the list, so it moves with it like a running hold (#2250).
describe('the list changes during the count-in', () => {
  const press = done => ({ id: '0025', target: { mode: 'reps', sets: 2, reps: 5 }, sets: [{ w: 60, r: 5, done }, { w: 60, r: 5, done: false }] })
  const started = () => {
    wait(4000)
    return useUI.getState().work?.owner
  }

  it('a set copied above it: the hold starts on its own set', () => {
    renderWorkout([plank(3)])
    act(() => useUI.getState().startCountIn({ idx: 0, i: 1, id: '1001', plan: 10 }))
    act(() => { copyActiveSet(0, 0) })
    expect(started()).toMatchObject({ idx: 0, i: 2 })
  })

  it('its exercise moved: the hold still starts', () => {
    renderWorkout([plank(2), press(false)], { wc: { exerciseButtons: true } })
    act(() => useUI.getState().startCountIn({ idx: 0, i: 0, id: '1001', plan: 10 }))
    act(() => container.querySelector('button[aria-label="Move down"]').click())
    expect(entriesNow().map(e => e.id)).toEqual(['0025', '1001'])
    expect(started()).toMatchObject({ idx: 1, i: 0, id: '1001' })
  })

  it('an exercise above swapped after a logged set, which adds one: the hold still starts', () => {
    renderWorkout([press(true), plank(2)])
    act(() => useUI.getState().startCountIn({ idx: 1, i: 0, id: '1001', plan: 10 }))
    act(() => swapActiveWorkoutToBackup(0, '0047'))
    const box = document.createElement('div'), sheet = createRoot(box)
    act(() => sheet.render(useUI.getState().sheets.at(-1).render(() => useUI.setState({ sheets: [] }))))
    act(() => [...box.querySelectorAll('button')].find(b => b.textContent === 'Continue').click())
    act(() => { sheet.unmount(); useUI.setState({ sheets: [] }) })
    expect(entriesNow().map(e => e.id)).toEqual(['0025', '0047', '1001'])
    expect(started()).toMatchObject({ idx: 2, i: 0, id: '1001' })
  })
})
