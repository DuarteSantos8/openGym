import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { parseHTML } from 'linkedom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'

// This suite pins down the superset stepper regression: one tap on a +/- button must move the
// value by exactly one step. The bug was a stale closure — in a superset both ExerciseBlock
// instances share the same store subscription, so updating one member's field re-renders the
// partner and replaces the render-time `s` snapshot the button handler had closed over. The
// fix reads the current value from the store at call time. The mocked `update` below clones the
// whole state on every write (structuredClone), which is exactly what invalidates those
// snapshots, so this environment reproduces the original two-taps-per-increment behaviour.
const mocks = vi.hoisted(() => {
  const state = {
    S: null,
    startRest: vi.fn(),
    stopRest: vi.fn(),
    stopWork: vi.fn(),
    toast: vi.fn(),
  }
  state.storeSnapshot = () => ({
    S: state.S,
    user: null,
    update: mut => {
      const next = structuredClone(state.S)
      mut(next)
      state.S = next
    },
  })
  state.uiSnapshot = () => ({
    timer: null,
    work: null,
    startRest: state.startRest,
    stopRest: state.stopRest,
    stopWork: state.stopWork,
    shiftRestOwner: vi.fn(),
    startWork: vi.fn(),
    toast: state.toast,
  })
  return state
})

vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector(mocks.storeSnapshot())
  useStore.getState = mocks.storeSnapshot
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const useUI = selector => selector ? selector(mocks.uiSnapshot()) : mocks.uiSnapshot()
  useUI.getState = mocks.uiSnapshot
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../sheets.jsx', () => ({
  startFlow: vi.fn(),
  exercisePicker: vi.fn(),
  exConfigSheet: vi.fn(),
  exerciseDetailSheet: vi.fn(),
  finishWorkout: vi.fn(),
  finishWorkoutSheet: vi.fn(),
  workoutCompleteSheet: vi.fn(),
  confirmSheet: vi.fn(),
  swapActiveWorkoutExercise: vi.fn(),
  barWeightSheet: vi.fn(),
  exerciseNoteSheet: vi.fn(),
  sessionNoteSheet: vi.fn(),
  renameWorkoutSheet: vi.fn(),
}))
vi.mock('../components/Media.jsx', () => ({ default: () => null }))
vi.mock('../lib/api.js', () => ({
  api: vi.fn(() => Promise.resolve({})),
  IS_APPLE: false, IS_ANDROID: false, BIO: 'biometrics',
}))

let dom
let root
let container

function exercise(id, sets, extra = {}) {
  return {
    id,
    target: { mode: 'reps', reps: 5, weight: 60, bodyweight: false },
    sets: sets.map(done => ({ w: 60, r: 5, done })),
    ...extra,
  }
}

function workout(entries, cur = 0) {
  return {
    unit: 'kg', restSec: 90, sound: false, effort: 'none', gifSize: 'full',
    workouts: [], exWeights: {}, routines: [],
    active: { id: 'active', name: 'Test workout', start: Date.now(), cur, entries },
  }
}

function installDom() {
  const parsed = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>')
  dom = parsed.window
  globalThis.window = dom
  globalThis.document = dom.document
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.navigator })
  for (const key of ['HTMLElement', 'Node', 'Element', 'Event', 'Blob']) globalThis[key] = dom[key]
  dom.Element.prototype.scrollIntoView = vi.fn()
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.getElementById('root')
  root = createRoot(container)
}

async function mount(entries, cur = 0) {
  mocks.S = workout(entries, cur)
  installDom()
  await act(async () => { root.render(React.createElement(Workout)) })
}

async function unmount() {
  if (!root) return
  await act(async () => { root.unmount() })
  root = null
  container = null
  dom = null
}

// The +/- controls live in `.stp` cells, one per editable column. For a plain reps set the
// order is [weight, reps]; this returns the Increase/Decrease button for a given column of a
// given set row inside a given exercise block (addressed by its data-exidx wrapper).
function stepperButton(exidx, setRow, col, direction) {
  const block = container.querySelector(`[data-exidx="${exidx}"]`)
  expect(block).toBeTruthy()
  const row = block.querySelectorAll('.setrow')[setRow]
  expect(row).toBeTruthy()
  const cell = row.querySelectorAll('.stp')[col]
  expect(cell).toBeTruthy()
  return cell.querySelector(`button[aria-label*=": ${direction}"]`)
}

async function tap(button) {
  expect(button).toBeTruthy()
  await act(async () => { button.dispatchEvent(new dom.Event('click', { bubbles: true })) })
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(async () => {
  await unmount()
})

describe('superset stepper — one tap moves one step', () => {
  // Weight steps by 2.5. A single tap on the first exercise of a superset must land on 62.5,
  // not stay at 60 waiting for a second tap.
  it('increments a superset member weight by one step per tap', async () => {
    await mount([
      exercise('press', [false], { sg: 'group' }),
      exercise('row', [false], { sg: 'group' }),
    ])

    await tap(stepperButton(0, 0, 0, 'Increase'))

    expect(mocks.S.active.entries[0].sets[0].w).toBe(62.5)
  })

  // Reps step by 1 and do not cascade, so they isolate the stepper from weight's carry-through.
  // Three taps must reach 8 (5 -> 6 -> 7 -> 8); the stale closure made every tap after the
  // first re-apply against last render's value, so the count would lag behind the taps.
  it('advances reps by exactly one per tap across repeated taps', async () => {
    await mount([
      exercise('press', [false], { sg: 'group' }),
      exercise('row', [false], { sg: 'group' }),
    ])

    await tap(stepperButton(0, 0, 1, 'Increase'))
    await tap(stepperButton(0, 0, 1, 'Increase'))
    await tap(stepperButton(0, 0, 1, 'Increase'))

    expect(mocks.S.active.entries[0].sets[0].r).toBe(8)
  })

  // The partner exercise shares the subscription that gets replaced on every write. Tapping its
  // stepper after the first exercise has already been bumped must still act on the partner's own
  // current value, not a snapshot from before the clone.
  it('steps the partner exercise correctly after the first member was changed', async () => {
    await mount([
      exercise('press', [false], { sg: 'group' }),
      exercise('row', [false], { sg: 'group' }),
    ])

    await tap(stepperButton(0, 0, 1, 'Increase'))
    await tap(stepperButton(1, 0, 1, 'Increase'))

    expect(mocks.S.active.entries[0].sets[0].r).toBe(6)
    expect(mocks.S.active.entries[1].sets[0].r).toBe(6)
  })

  // Decrement walks the same path and must not undershoot or need a double tap either.
  it('decrements a superset member weight by one step per tap', async () => {
    await mount([
      exercise('press', [false], { sg: 'group' }),
      exercise('row', [false], { sg: 'group' }),
    ])

    await tap(stepperButton(0, 0, 0, 'Decrease'))

    expect(mocks.S.active.entries[0].sets[0].w).toBe(57.5)
  })
})

describe('weight stepper — repeated taps preserve the original followers', () => {
  const loaded = (weights, extra = {}) => exercise('press', [], {
    sets: weights.map(w => ({ w, r: 5, done: false })),
    ...extra,
  })
  const weights = () => mocks.S.active.entries[0].sets.map(row => row.w)
  const step = (row, direction) => tap(container.querySelectorAll('.setrow')[row]
    .querySelector('.stp').querySelector('button[aria-label*=": ' + direction + '"]'))

  it.each([
    ['pyramid', [100, 95, 85], [[97.5, 95, 85], [95, 95, 85], [92.5, 95, 85], [90, 95, 85]]],
    ['non-adjacent follower', [100, 95, 100, 85], [[97.5, 95, 97.5, 85], [95, 95, 95, 85], [92.5, 95, 92.5, 85], [90, 95, 90, 85]]],
  ])('does not recruit a temporarily matching %s row', async (_name, initial, down) => {
    await mount([loaded(initial)])
    for (const expected of down) {
      await step(0, 'Decrease')
      expect(weights()).toEqual(expected)
    }
    for (const expected of [...down.slice(0, -1).reverse(), initial]) {
      await step(0, 'Increase')
      expect(weights()).toEqual(expected)
    }
  })

  it('continues to update flat followers on every tap', async () => {
    await mount([loaded([75, 75, 75])])
    await step(0, 'Increase')
    expect(weights()).toEqual([77.5, 77.5, 77.5])
    await step(0, 'Increase')
    expect(weights()).toEqual([80, 80, 80])
  })

  it('starts fresh after stepping a different row', async () => {
    await mount([loaded([100, 95, 100, 85])])
    for (let i = 0; i < 2; i++) await step(0, 'Decrease')
    await step(3, 'Increase')
    await step(0, 'Decrease')
    expect(weights()).toEqual([92.5, 92.5, 92.5, 87.5])
  })

  it('does not take follower indices across a same-length reorder', async () => {
    await mount([loaded([100, 95, 100, 85])])
    for (let i = 0; i < 2; i++) await step(0, 'Decrease')
    mocks.storeSnapshot().update(S => {
      const rows = S.active.entries[0].sets
      ;[rows[2], rows[3]] = [rows[3], rows[2]]
    })
    await step(0, 'Decrease')
    expect(weights()).toEqual([92.5, 92.5, 85, 92.5])
  })
})
