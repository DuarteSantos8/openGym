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
// The picker hands its choice to the workout screen; the test makes the choice.
const picker = vi.hoisted(() => ({ pick: null }))
vi.mock('../sheets.jsx', async orig => ({ ...(await orig()), exercisePicker: pick => { picker.pick = pick } }))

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

// In the List layout a hold can run on an exercise further down than the current one, and a new
// exercise goes in right after the current one: the held exercise moves down a place.
describe('an exercise added above the one being held', () => {
  const lift = { id: '0025', target: { mode: 'reps', sets: 1, reps: 5 }, sets: [{ w: 60, r: 5, done: false }] }
  const holdBelow = () => {
    renderWorkout([clone(lift), plank()])
    act(() => { useStore.getState().update(s => { s.active.workoutView = 'list' }) })
    startHold()
    expect(useUI.getState().work.owner).toMatchObject({ idx: 1, i: 0 })
  }
  const addWithButton = () => {
    const add = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Add exercise')
    act(() => add.click())
    act(() => picker.pick({ id: '0032' }, true))
  }
  const addWithSticker = () => act(() => { addExerciseToSession('0032') })
  const logged = () => {
    const [, added, held] = useStore.getState().S.active.entries
    expect([added.id, held.id]).toEqual(['0032', '1001'])
    expect(added.sets.some(s => s.done || s.sec != null)).toBe(false)
    return held.sets[0]
  }

  for (const [how, addAbove] of [['the Add button', addWithButton], ['an NFC sticker', addWithSticker]]) {
    it('added with ' + how + ': the hold ticks its own set when it runs out', () => {
      holdBelow()
      act(() => { vi.advanceTimersByTime(4_000) })
      addAbove()
      act(() => { vi.advanceTimersByTime(7_000) })
      expect(logged()).toMatchObject({ sec: 10, done: true })
    })
  }

  it('finished early with Done: its own set keeps the seconds held', () => {
    holdBelow()
    act(() => { vi.advanceTimersByTime(4_000) })
    addWithButton()
    act(() => useUI.getState().finishWorkEarly())
    expect(logged()).toMatchObject({ sec: 4, done: true })
  })

  it('displaced by a rest: its own set keeps the seconds held, unticked', () => {
    holdBelow()
    act(() => { vi.advanceTimersByTime(4_000) })
    addWithButton()
    act(() => useUI.getState().startRest(90, 0))
    expect(logged()).toMatchObject({ sec: 4, planSec: 10, done: false })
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
