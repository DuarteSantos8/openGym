// @vitest-environment happy-dom
// On a touch screen a set's weight and reps open the number wheel (components/NumberSheet.jsx, #1722);
// with a mouse they stay fields. The exercise here is in lb on a kg profile, so the wheel's value
// goes through the same unit conversion as a typed one.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { withExUnit, shownWeight } from '../lib/ex-unit.js'
import { numberButtons, shownNumber, typeNumber } from '../components/NumberSheet.test-util.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))

const BENCH = '0025'   // barbell bench press
const SQUAT = '0043'   // barbell squat
const CURL = '0294'    // dumbbell curl

const work = w => ({ w, r: 5, done: false })
const entry = (id, sets, target = {}) => ({ id, target: { sets: sets.length, reps: 5, mode: 'reps', ...target }, sets })

let root, container
beforeEach(() => { useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null }) })
afterEach(() => {
  if (root) act(() => root.unmount())
  if (container) container.remove()
  root = container = null
})

function mount(entries, patch = {}) {
  const S = clone(DEF)
  S.unit = 'kg'
  S.workoutView = 'list'
  Object.assign(S, patch)
  S.active = { id: 'u-test', d: '2026-10-09', start: Date.now(), routineId: null, name: 'Units', bw: null, cur: 0, entries, workoutView: S.workoutView }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
const LB = { exUnit: withExUnit({}, BENCH, 'lb', 1) }
const pointer = coarse => { window.matchMedia = q => ({ matches: coarse && q.includes('coarse'), media: q, addEventListener() {}, removeEventListener() {} }) }
const realMatch = window.matchMedia
afterEach(() => { window.matchMedia = realMatch })

describe('a set row on a touch screen', () => {
  it('shows the weight and reps as numbers that open the wheel', () => {
    pointer(true)
    mount([entry(BENCH, [work(61.235)]), entry(SQUAT, [work(100)])], LB)
    const [w, r] = numberButtons(container)
    expect([shownNumber(w), shownNumber(r)]).toEqual(['135', '5'])
    expect(container.querySelector('.setrow input')).toBeNull()
    act(() => w.click())
    expect(useUI.getState().sheets).toHaveLength(1)
  })

  it('stores a number typed in the sheet the way the field did, in kg and down the rows', () => {
    pointer(true)
    mount([entry(BENCH, [work(61.235), work(61.235), work(61.235)])], LB)
    typeNumber(numberButtons(container)[0], '225')
    const S = useStore.getState().S
    expect(S.active.entries[0].sets.map(s => s.w)).toEqual([102.0583, 102.0583, 102.0583])
    expect(S.active.entries[0].sets.map(s => shownWeight(S, BENCH, s.w))).toEqual([225, 225, 225])
  })

  it('says the number with its label', () => {
    pointer(true)
    mount([entry(SQUAT, [work(100)])])
    expect(numberButtons(container)[0].getAttribute('aria-label')).toMatch(/: 100$/)
  })

  it('drops an edit from a sheet whose rows moved while it was open (an Undo put a set back above)', () => {
    pointer(true)
    mount([entry(SQUAT, [work(100), work(80)])])
    typeNumber(numberButtons(container)[0], '120', () => useStore.setState(({ S }) => {
      const next = clone(S)
      next.active.entries[0].sets.unshift(work(60))
      return { S: next }
    }))
    expect(useStore.getState().S.active.entries[0].sets.map(s => s.w)).toEqual([60, 100, 80])
  })

  it('drops an edit after its row was swapped for another with the count unchanged (a lock-screen warm-up toggle)', () => {
    pointer(true)
    mount([entry(SQUAT, [work(100), work(80)])])
    typeNumber(numberButtons(container)[0], '120', () => useStore.setState(({ S }) => {
      const next = clone(S)
      next.active.entries[0].sets.reverse()
      return { S: next }
    }))
    expect(useStore.getState().S.active.entries[0].sets.map(s => s.w)).toEqual([80, 100])
  })

  it('keeps taking edits from the same sheet after its own', () => {
    pointer(true)
    mount([entry(SQUAT, [work(100), work(80)])])
    typeNumber(numberButtons(container)[2], ['85', '90'])
    expect(useStore.getState().S.active.entries[0].sets.map(s => s.w)).toEqual([100, 90])
  })
})

describe('a set row with a mouse', () => {
  it('keeps the fields', () => {
    pointer(false)
    mount([entry(BENCH, [work(60)])])
    expect(numberButtons(container)).toEqual([])
    expect(container.querySelectorAll('.setrow input.num')).toHaveLength(2)
  })
})
