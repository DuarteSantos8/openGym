import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { parseHTML } from 'linkedom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { api, beacon } from '../lib/api.js'
import { nextPrescription } from '../lib/progression.ts'
import { buildCombinedEntries } from '../lib/session-merge.js'
import { buildCompletedWorkout } from '../lib/finish-workout.ts'
import { isWarmupRow } from '../lib/workout-model.ts'
import { discardedFor } from '../lib/watch-sync.ts'
import { finishWorkout, finishWorkoutSheet } from '../sheets.jsx'
import { menuItemsOf } from '../lib/menu-items.js'

// A menu's actions in order, whether it came as one list or in groups (menuSheet `sections`).

const mocks = vi.hoisted(() => {
  const state = {
    S: null,
    user: null,
    timer: null,
    work: null,
    startWork: vi.fn(),
    startRest: vi.fn(),
    startWork: vi.fn(),
    stopRest: null,
    stopWork: null,
    confirmSheet: vi.fn(),
    workoutCompleteSheet: vi.fn(),
    exercisePicker: vi.fn(),
    exConfigSheet: vi.fn(),
    toast: vi.fn(),
    scrollCalls: [],
    headerHeight: 0,
    swapActiveWorkoutExercise: vi.fn(),
    swapActiveWorkoutToBackup: vi.fn(),
    menuSheet: vi.fn(),
    effortPickerSheet: vi.fn(),
    exerciseHistorySheet: vi.fn(),
    renameWorkoutSheet: vi.fn(),
    durationSheet: vi.fn(),
    workoutSettingsSheet: vi.fn(),
    nav: vi.fn(),
    setNoteSheet: vi.fn(),
    addRest: vi.fn(),
    live: null,
  }
  state.stopRest = vi.fn(() => { state.timer = null })
  state.stopWork = vi.fn(() => { state.work = null })
  state.storeSnapshot = () => ({
    S: state.S,
    user: state.user,
    update: mut => {
      const next = structuredClone(state.S)
      mut(next)
      state.S = next
    },
  })
  state.uiSnapshot = () => ({
    timer: state.timer,
    work: state.work,
    startRest: state.startRest,
    stopRest: state.stopRest,
    stopWork: state.stopWork,
    shiftRestOwner: vi.fn(),
    addRest: state.addRest,
    startWork: state.startWork,
    toast: state.toast,
    sheets: [],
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
  // A move hands the running rest to its exercise's new index (Workout.jsx moveUnitAt).
  useUI.setState = patch => {
    const next = typeof patch === 'function' ? patch(mocks.uiSnapshot()) : patch
    if ('timer' in next) mocks.timer = next.timer
    if ('work' in next) mocks.work = next.work
  }
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav, useLocation: () => ({ pathname: '/workout', state: mocks.route || null }) }))
// The Live Activity's Done (lib/live-activity.js): the handler the workout screen binds.
vi.mock('../lib/live-activity.js', () => ({ bindLiveActions: h => { mocks.live = h; return () => { if (mocks.live === h) mocks.live = null } } }))
vi.mock('../sheets.jsx', () => ({
  startFlow: vi.fn(),
  exercisePicker: mocks.exercisePicker,
  exConfigSheet: mocks.exConfigSheet,
  exerciseDetailSheet: vi.fn(),
  finishWorkout: vi.fn(),
  finishWorkoutSheet: vi.fn(),
  exitWorkoutEdit: vi.fn(),
  workoutCompleteSheet: mocks.workoutCompleteSheet,
  confirmSheet: mocks.confirmSheet,
  swapActiveWorkoutExercise: mocks.swapActiveWorkoutExercise,
  swapActiveWorkoutToBackup: mocks.swapActiveWorkoutToBackup,
  menuSheet: mocks.menuSheet,
  barWeightSheet: vi.fn(),
  // Both note sheets belong here even though the tests never open one: Workout.jsx reads
  // sessionNoteSheet during render, so a missing export is a render crash, not a no-op.
  exerciseNoteSheet: vi.fn(),
  setNoteSheet: mocks.setNoteSheet,
  sessionNoteSheet: vi.fn(),
  renameWorkoutSheet: mocks.renameWorkoutSheet,
  effortPickerSheet: mocks.effortPickerSheet,
  exerciseHistorySheet: mocks.exerciseHistorySheet,
  addRoutineToSessionSheet: vi.fn(),
}))
vi.mock('../components/Media.jsx', () => ({ default: () => null }))
// A set's own form video: the sheet that films it is its own test's (components/SetVideo.test.jsx);
// here only what the workout screen does with it.
const filmMocks = vi.hoisted(() => ({ filmSetSheet: vi.fn() }))
vi.mock('../components/SetVideo.jsx', async () => {
  const React = await import('react')
  return {
    filmSetSheet: filmMocks.filmSetSheet,
    SetVideoBadge: ({ open, onToggle }) => React.createElement('button', { className: 'fv-badge', 'aria-expanded': open, onClick: onToggle }, 'Form video'),
    ActiveSetVideo: ({ m, at }) => React.createElement('div', { className: 'fv-inline', 'data-hash': m.hash, 'data-at': at.entry + ':' + at.set }),
  }
})
vi.mock('../components/WorkoutThumb.jsx', () => ({
  default: ({ onExpand }) => React.createElement('button', { className: 'wthumb', 'aria-label': 'Expand', onClick: onExpand }),
  hasWorkoutMedia: () => true,
}))
vi.mock('../components/DurationWheel.jsx', () => ({ durationSheet: mocks.durationSheet }))
vi.mock('../components/WorkoutSettingsSheet.jsx', () => ({ workoutSettingsSheet: mocks.workoutSettingsSheet }))
// api.js reads navigator.userAgent at module scope. This file installs its own DOM inside the
// tests rather than declaring a vitest environment, so it must not depend on an ambient one.
vi.mock('../lib/api.js', () => ({
  api: vi.fn(() => Promise.resolve({})),
  beacon: vi.fn(),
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

function workout(entries, cur = 0, overrides = {}) {
  const { active: activeOverrides = {}, ...stateOverrides } = overrides
  return {
    unit: 'kg', restSec: 90, sound: false, effort: 'none', gifSize: 'full',
    workouts: [], exWeights: {}, routines: [],
    active: { id: 'active', name: 'Test workout', start: Date.now(), cur, entries, ...activeOverrides },
    ...stateOverrides,
  }
}

const frames = []

function installDom() {
  const parsed = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>')
  dom = parsed.window
  globalThis.window = dom
  globalThis.document = dom.document
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.navigator })
  for (const key of ['HTMLElement', 'Node', 'Element', 'Event', 'Blob']) globalThis[key] = dom[key]
  delete dom.matchMedia   // linkedom's window is the shared global: one test's reduced motion would outlive it
  dom.Element.prototype.scrollIntoView = vi.fn(function (options) {
    mocks.scrollCalls.push({ node: this, options })
  })
  frames.length = 0
  dom.requestAnimationFrame = cb => frames.push(cb)
  dom.cancelAnimationFrame = id => { const i = frames.indexOf(id); if (i >= 0) frames.splice(i, 1) }
  // linkedom has no layout; the sticky workout header reports the height a test gives it.
  Object.defineProperty(dom.HTMLElement.prototype, 'offsetHeight', {
    configurable: true, get() { return this.classList.contains('whdr') ? mocks.headerHeight : 0 },
  })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.getElementById('root')
  root = createRoot(container)
}

async function mount(entries, cur = 0, overrides = {}) {
  mocks.S = workout(entries, cur, overrides)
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

async function toggleSet(index) {
  const checkbox = container.querySelectorAll('[role="checkbox"]')[index]
  expect(checkbox).toBeTruthy()
  await act(async () => { checkbox.dispatchEvent(new dom.Event('click', { bubbles: true })) })
}

async function pressNext() {
  const button = [...container.querySelectorAll('button')]
    .find(button => button.textContent.trim() === 'Next')
  expect(button).toBeTruthy()
  await act(async () => { button.dispatchEvent(new dom.Event('click', { bubbles: true })) })
}

const buttonNamed = name => container.querySelector(`button[aria-label="${name}"]`)
const click = async element => {
  expect(element).toBeTruthy()
  await act(async () => { element.dispatchEvent(new dom.Event('click', { bubbles: true })) })
}

async function pressProgression(index = 0) {
  const button = container.querySelectorAll('.progline')[index]
  expect(button).toBeTruthy()
  await act(async () => { button.dispatchEvent(new dom.Event('click', { bubbles: true })) })
  return button
}

// Discard lives in the Finish sheet only (#751); the header's ⌄ only leaves the screen.
async function requestDiscard() {
  const button = container.querySelector('.whdr-finish')
  expect(button).toBeTruthy()
  await act(async () => { button.dispatchEvent(new dom.Event('click', { bubbles: true })) })
  const { onDiscard } = finishWorkoutSheet.mock.calls.at(-1)[0]
  expect(onDiscard).toBeTypeOf('function')
  await act(async () => { onDiscard() })
}

async function rerender() {
  await act(async () => { root.render(React.createElement(Workout)) })
}

async function addExerciseThroughSheets(ex = { id: 'added-exercise' }, cfg = { mode: 'reps', sets: 1, reps: 5, weight: 0 }) {
  const addButton = [...container.querySelectorAll('button')]
    .find(button => button.textContent.trim() === 'Add exercise')
  expect(addButton).toBeTruthy()
  await act(async () => { addButton.dispatchEvent(new dom.Event('click', { bubbles: true })) })

  const pickerCall = mocks.exercisePicker.mock.calls.at(-1)
  expect(pickerCall?.[0]).toEqual(expect.any(Function))
  await act(async () => { pickerCall[0](ex) })

  const configCall = mocks.exConfigSheet.mock.calls.at(-1)
  expect(configCall?.[2]).toEqual(expect.any(Function))
  await act(async () => { configCall[2](cfg) })
}

// The list's scroll-to-current waits for the next frame. linkedom has no requestAnimationFrame,
// and leaning on the component's 0 ms fallback made this race under a loaded full-suite run — so
// the DOM gets a frame queue the test drains itself, which is also the path a browser takes.
async function flushFrame() {
  const due = frames.splice(0)
  await act(async () => { due.forEach(cb => cb(0)) })
}

async function rerenderAt(cur) {
  mocks.S.active.cur = cur
  await act(async () => { root.render(React.createElement(Workout)) })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.user = null
  mocks.timer = null
  mocks.work = null
  mocks.scrollCalls.length = 0
  mocks.headerHeight = 0
})

it('edits a saved set without running live completion, rest or success feedback', async () => {
  await mount([exercise('plain-bench', [false], {
    plan: { policy: 'linear', kind: 'first', why: ['Nothing logged yet, so this session sets the baseline.'] },
  })], 0, {
    active: { editingWorkoutId: 'saved' },
  })
  await toggleSet(0)
  expect(mocks.S.active.entries[0].sets[0].done).toBe(true)
  expect(mocks.startRest).not.toHaveBeenCalled()
  expect(mocks.workoutCompleteSheet).not.toHaveBeenCalled()
  expect(mocks.toast).not.toHaveBeenCalled()
  expect(container.textContent).toContain('Editing a saved workout')
  expect(container.querySelector('.progline')).toBeNull()
  const more = container.querySelector('button[aria-label="More options"]')
  await act(async () => { more.dispatchEvent(new dom.Event('click', { bubbles: true })) })
  expect(menuItemsOf(mocks.menuSheet.mock.calls.at(-1)[0]).map(item => item.label)).not.toContain('Progression settings')
})

afterEach(async () => {
  await unmount()
})

describe('Workout set completion flow', () => {
  it('rests the exercise\'s warm-up rest between ramp sets, and its working rest after the last ramp set', async () => {
    await mount([exercise('ramped-squat', [false, false, false, false], {
      target: { mode: 'reps', reps: 6, weight: 125, bodyweight: false, restSec: 150, warmupRestSec: 45 },
      sets: [
        { w: 60, r: 8, done: false, phase: 'warmup' },
        { w: 95, r: 5, done: false, phase: 'warmup' },
        { w: 125, r: 6, done: false, phase: 'work' },
        { w: 125, r: 6, done: false, phase: 'work' },
      ],
    })])
    await toggleSet(0)
    expect(mocks.startRest).toHaveBeenLastCalledWith(45, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number), rest: 'warmup' }))
    await toggleSet(1)
    expect(mocks.startRest).toHaveBeenLastCalledWith(150, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number), rest: 'warmup' }))
    await toggleSet(2)
    // #165: the rest between working sets is its own kind, for its own sound
    expect(mocks.startRest).toHaveBeenLastCalledWith(150, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number), rest: 'work' }))
    expect(mocks.startRest).toHaveBeenCalledTimes(3)
  })

  // D#487: a rest of its own after an exercise's last set, into the next one.
  it('rests the transition rest after the last set when another exercise follows, the work rest between sets', async () => {
    await mount([
      exercise('bench', [false, false], { target: { mode: 'reps', reps: 5, weight: 60, bodyweight: false, restSec: 90 } }),
      exercise('row', [false], { target: { mode: 'reps', reps: 5, weight: 60, bodyweight: false, restSec: 90, nextRestOff: true } }),
      exercise('curl', [false]),
    ], 0, { nextRestSec: 180, active: { workoutView: 'list' } })
    await toggleSet(0)
    expect(mocks.startRest).toHaveBeenLastCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
    await toggleSet(1)
    expect(mocks.startRest).toHaveBeenLastCalledWith(180, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
    // The row's own "No timer" into the next exercise beats the profile's.
    await toggleSet(2)
    expect(mocks.startRest).toHaveBeenLastCalledWith(0, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
  })

  // Discord "set-specific rest timers": "no timer" between ramp sets, a break between sides.
  it('with "no timer" for warm-ups, a ramp set starts no rest; the last ramp set still rests the work rest', async () => {
    await mount([exercise('ramped-squat', [false, false, false], {
      target: { mode: 'reps', reps: 6, weight: 125, bodyweight: false, restSec: 150, warmupRestOff: true },
      sets: [{ w: 60, r: 8, done: false, phase: 'warmup' }, { w: 95, r: 5, done: false, phase: 'warmup' }, { w: 125, r: 6, done: false }, { w: 125, r: 6, done: false }],
    })])
    await toggleSet(0)
    expect(mocks.startRest).toHaveBeenLastCalledWith(0, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
    await toggleSet(1)
    expect(mocks.startRest).toHaveBeenLastCalledWith(150, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
  })

  it('a per-side set rests the exercise\'s break between sides; without one, nothing between them as before', async () => {
    const lunge = extra => exercise('split-squat', [false], {
      target: { mode: 'reps', reps: 10, weight: 20, side: true, ...extra },
      sets: [{ w: 20, r: 10, done: false, sides: { L: { w: 20, r: 5, done: false }, R: { w: 20, r: 5, done: false } } }, { w: 20, r: 10, done: false, sides: { L: { w: 20, r: 5, done: false }, R: { w: 20, r: 5, done: false } } }],
    })
    await mount([lunge({ sideRestSec: 20 })], 0, { active: { workoutView: 'focus' } })
    await click(container.querySelector('[data-focus-side="L"] button[aria-label="Complete left side"]'))
    expect(mocks.startRest).toHaveBeenLastCalledWith(20, 0, { kind: 'switch', forSet: 0 })
    await unmount()
    mocks.startRest.mockClear()
    await mount([lunge({})], 0, { active: { workoutView: 'focus' } })
    await click(container.querySelector('[data-focus-side="L"] button[aria-label="Complete left side"]'))
    expect(mocks.startRest).not.toHaveBeenCalled()
  })

  it('a per-side set with its own rest pauses that long between its sides (#853)', async () => {
    const half = (extra = {}) => ({ w: 20, r: 10, done: false, ...extra, sides: { L: { w: 20, r: 5, done: false }, R: { w: 20, r: 5, done: false } } })
    const lunge = row => exercise('split-squat', [false], {
      target: { mode: 'reps', reps: 10, weight: 20, side: true, sideRestSec: 20 },
      sets: [half({ phase: 'warmup', ...row }), half()],
    })
    await mount([lunge({ restSec: 45 })], 0, { active: { workoutView: 'focus' } })
    await click(container.querySelector('[data-focus-side="L"] button[aria-label="Complete left side"]'))
    expect(mocks.startRest).toHaveBeenLastCalledWith(45, 0, { kind: 'switch', forSet: 0 })
    await unmount()
    mocks.startRest.mockClear()
    // "No timer" on the set: no pause between its sides either
    await mount([lunge({ restSec: 0 })], 0, { active: { workoutView: 'focus' } })
    await click(container.querySelector('[data-focus-side="L"] button[aria-label="Complete left side"]'))
    expect(mocks.startRest).not.toHaveBeenCalled()
  })

  it('starts rest after a non-final ordinary set, but stops rest without restarting it on the final set', async () => {
    await mount([exercise('plain-bench', [false, false, false])])
    await toggleSet(0)

    expect(mocks.startRest).toHaveBeenCalledOnce()
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
    expect(mocks.stopRest).not.toHaveBeenCalled()

    await unmount()
    vi.clearAllMocks()
    await mount([exercise('plain-treadmill', [false], {
      target: { mode: 'cardio', min: 20, speed: 8 },
    })])
    await toggleSet(0)

    expect(mocks.stopRest).toHaveBeenCalledOnce()
    expect(mocks.startRest).not.toHaveBeenCalled()
  })

  it('auto-captures a completed weighted exercise without prompting, leaving navigation to Next', async () => {
    await mount([exercise('plain-bench', [false]), exercise('next', [false])])

    await toggleSet(0)

    expect(mocks.S.active.entries[0].topW).toBe(60)
    expect(mocks.S.exWeights['plain-bench']).toBeUndefined()   // written at the finish, not while ticking
    expect(mocks.S.active.cur).toBe(0)
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))

    await pressNext()

    expect(mocks.S.active.cur).toBe(1)
  })

  it('auto-captures superset members without prompting, then leaves the completed unit for Next', async () => {
    const group = 'superset-1'
    await mount([
      exercise('superset-a', [false], { sg: group }),
      exercise('superset-b', [false], { sg: group }),
      exercise('next', [false]),
    ])

    await toggleSet(0)

    expect(mocks.S.active.cur).toBe(1)
    expect(mocks.startRest).not.toHaveBeenCalled()

    await rerender()
    await toggleSet(1)

    expect(mocks.S.active.cur).toBe(1)
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))

    await pressNext()

    expect(mocks.S.active.cur).toBe(2)
  })

  it.each(['warmup', 'warm-up', 'warm_up'])(
    'rests after the last set even when the next ordinary exercise starts with a %s row (#853)',
    async phase => {
      await mount([
        exercise('current', [false], { asked: true }),
        exercise('next', [false, false], {
          asked: true,
          sets: [
            { w: 30, r: 5, done: false, phase },
            { w: 60, r: 5, done: false },
          ],
        }),
      ])

      await toggleSet(0)

      expect(mocks.S.active.cur).toBe(0)
      expect(mocks.startRest).toHaveBeenCalledTimes(1)
      expect(mocks.startRest).toHaveBeenCalledWith(expect.any(Number), 0, expect.objectContaining({ forSet: 0 }))
    },
  )

  it('rests after a completed superset round even when the next exercise starts with a warm-up (#853)', async () => {
    await mount([
      exercise('superset-a', [true], { sg: 'group', asked: true }),
      exercise('superset-b', [false], { sg: 'group', asked: true }),
      exercise('next', [false, false], {
        asked: true,
        sets: [
          { w: 30, r: 5, done: false, phase: 'warmup' },
          { w: 60, r: 5, done: false },
        ],
      }),
    ], 1)

    await toggleSet(1)

    expect(mocks.S.active.cur).toBe(1)
    expect(mocks.startRest).toHaveBeenCalledTimes(1)
    expect(mocks.startRest).toHaveBeenCalledWith(expect.any(Number), 1, expect.objectContaining({ forSet: 0 }))
  })

  it('runs a superset member\'s warm-ups on their own, with their rest, before the rounds (#2051)', async () => {
    const warm = { w: 20, r: 10, done: false, phase: 'warmup' }
    const work = { w: 60, r: 5, done: false }
    await mount([
      exercise('superset-a', [], { sg: 'group', asked: true, target: { mode: 'reps', reps: 5, weight: 60, bodyweight: false, warmupRestSec: 30 }, sets: [{ ...warm }, { ...warm }, { ...work }] }),
      exercise('superset-b', [], { sg: 'group', asked: true, sets: [{ ...warm }, { ...work }] }),
    ])
    const tick = async (idx, i) => {
      const before = mocks.S.active.entries.flatMap((e, k) => e.sets.map((s, j) => ({ k, j, s }))).findIndex(x => x.k === idx && x.j === i)
      mocks.startRest.mockClear()
      await toggleSet(before)
      await rerender()
      return [mocks.S.active.cur, mocks.startRest.mock.calls.map(c => c.slice(0, 2))]
    }
    expect(await tick(0, 0)).toEqual([0, [[30, 0]]])     // on up its own ramp
    expect(await tick(0, 1)).toEqual([1, [[90, 0]]])     // the ramp done: the work rest, then the partner's ramp
    expect(await tick(1, 0)).toEqual([0, [[90, 1]]])     // now the rounds
    expect(await tick(0, 2)).toEqual([1, []])            // no rest inside a round
  })

  it('leaves the completed ordinary exercise selected and still rests before the next exercise\'s warm-up (#853)', async () => {
    await mount([
      exercise('current-loaded', [false]),
      exercise('next', [false, false], {
        asked: true,
        sets: [
          { w: 30, r: 5, done: false, phase: 'warmup' },
          { w: 60, r: 5, done: false },
        ],
      }),
    ])

    await toggleSet(0)

    expect(mocks.S.active.cur).toBe(0)
    expect(mocks.startRest).toHaveBeenCalledTimes(1)
  })

  it('a re-check of the closing set before the next exercise\'s warm-up still owes its rest (#853)', async () => {
    await mount([
      exercise('current', [true], { asked: true }),
      exercise('next', [false, false], {
        asked: true,
        sets: [
          { w: 30, r: 5, done: false, phase: 'warmup' },
          { w: 60, r: 5, done: false },
        ],
      }),
    ])

    await toggleSet(0)
    await rerender()
    await toggleSet(0)

    expect(mocks.S.active.cur).toBe(0)
    expect(mocks.startRest).toHaveBeenCalledTimes(1)
  })

  // A rest that ran out stays on screen as Ready (#204) until it is dismissed. It is not a rest
  // counting down, so re-checking a finished set still owes the rest it always did (issue #3).
  it('starts the rest a re-check owes while the last one only shows Ready', async () => {
    await mount([exercise('current', [true, false, false])])
    mocks.timer = { left: 0, total: 90, endsAt: Date.now() - 1000, forIdx: 0, ready: true }

    await toggleSet(0)
    await rerender()
    await toggleSet(0)

    expect(mocks.startRest).toHaveBeenCalledWith(90, 0, expect.objectContaining({ forSet: expect.any(Number) }))
  })

  it('leaves a rest that is still counting down alone on a re-check', async () => {
    await mount([exercise('current', [true, false, false])])
    mocks.timer = { left: 40, total: 90, endsAt: Date.now() + 40000, forIdx: 0 }

    await toggleSet(0)
    await rerender()
    await toggleSet(0)

    expect(mocks.startRest).not.toHaveBeenCalled()
  })

  it('leaves a completed superset selected without opening a top-weight sheet', async () => {
    const group = 'superset-1'
    await mount([
      exercise('superset-a', [true, true, true], { sg: group, asked: true }),
      exercise('superset-b', [true, true, false], { sg: group }),
      exercise('next-exercise', [false, false, false]),
    ], 1)
    await toggleSet(5)

    expect(mocks.S.active.cur).toBe(1)
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
  })

  it('does not auto-select an unfinished superset after completing an ordinary exercise', async () => {
    await mount([
      exercise('current-hold', [false], { asked: true, target: { mode: 'time', sec: 30, weight: 0 } }),
      exercise('already-done', [true], { asked: true }),
      exercise('pending-a', [false], { sg: 'pending-group' }),
      exercise('pending-b', [false], { sg: 'pending-group' }),
    ])

    await toggleSet(0)

    expect(mocks.S.active.cur).toBe(0)
    expect(mocks.workoutCompleteSheet).not.toHaveBeenCalled()
    expect(mocks.toast).toHaveBeenCalledWith('Hold logged')
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
  })

  it('does not auto-select earlier unfinished work after completing an ordinary exercise', async () => {
    await mount([
      exercise('pending-earlier', [false], { asked: true }),
      exercise('current-hold', [false], { asked: true, target: { mode: 'time', sec: 30, weight: 0 } }),
    ], 1)

    await toggleSet(0)

    expect(mocks.S.active.cur).toBe(1)
    expect(mocks.workoutCompleteSheet).not.toHaveBeenCalled()
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
  })

  it('leaves a completed ordinary exercise selected without declaring completion while work remains', async () => {
    await mount([
      exercise('current-loaded', [false]),
      exercise('pending', [false], { asked: true }),
    ])

    await toggleSet(0)

    expect(mocks.workoutCompleteSheet).not.toHaveBeenCalled()
    expect(mocks.S.active.cur).toBe(0)
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
  })

  it('shows workout completion only when no unfinished unit remains', async () => {
    await mount([
      exercise('already-done', [true], { asked: true }),
      exercise('final-hold', [false], { asked: true, target: { mode: 'time', sec: 30, weight: 0 } }),
    ], 1)

    await toggleSet(0)

    expect(mocks.workoutCompleteSheet).toHaveBeenCalledOnce()
    expect(mocks.S.active.cur).toBe(1)
    expect(mocks.startRest).not.toHaveBeenCalled()
  })
})

describe('set ticks for screen readers', () => {
  it('names each tick by its set, not just "checkbox"', async () => {
    await mount([exercise('named-ticks', [false, false])])
    const labels = [...container.querySelectorAll('[role="checkbox"]')].map(c => c.getAttribute('aria-label'))
    expect(labels).toEqual(['Set 1 done', 'Set 2 done'])
  })
})

describe('Workout add exercise flow', () => {
  it.each([
    ['freestyle', {}],
    ['planned', {
      active: { routineId: 'routine-1' },
      routines: [{ id: 'routine-1', ex: [] }],
    }],
  ])('inserts after the current unit and leaves the inserted exercise selected after completion in a %s session', async (_label, overrides) => {
    await mount([
      exercise('current', [true], { asked: true }),
      exercise('pending', [false], { asked: true }),
    ], 0, overrides)

    await addExerciseThroughSheets(
      { id: 'inserted' },
      { mode: 'time', sets: 1, sec: 30, weight: 0 },
    )

    expect(mocks.S.active.entries.map(entry => entry.id)).toEqual(['current', 'inserted', 'pending'])
    expect(mocks.S.active.cur).toBe(1)

    await rerender()
    await toggleSet(0)

    expect(mocks.S.active.entries[1].sets[0].done).toBe(true)
    expect(mocks.S.active.cur).toBe(1)
    expect(mocks.workoutCompleteSheet).not.toHaveBeenCalled()
  })

  it('inserts after the complete current superset without splitting the group', async () => {
    await mount([
      exercise('current-a', [true], { sg: 'current-group', asked: true }),
      exercise('current-b', [true], { sg: 'current-group', asked: true }),
      exercise('pending', [false], { asked: true }),
    ])

    await addExerciseThroughSheets({ id: 'inserted' })

    expect(mocks.S.active.entries.map(entry => entry.id)).toEqual([
      'current-a', 'current-b', 'inserted', 'pending',
    ])
    expect(mocks.S.active.entries.slice(0, 2).map(entry => entry.sg)).toEqual([
      'current-group', 'current-group',
    ])
    expect(mocks.S.active.cur).toBe(2)
    // The confirm says where the exercise goes: this workout, not the routine (QA 1.3.9).
    expect(mocks.exConfigSheet.mock.calls.at(-1)[7]).toBe('Add to this workout')
  })
})

// An exercise added to the block of a routine kept out of progression (a rehab or deload
// routine) belongs to that block: its routine's own numbers, and no count toward progression.
describe('adding an exercise to a block kept out of progression', () => {
  const BENCH = '0025'
  const history = [{
    d: '2026-08-27', routineIds: ['main'],
    entries: [{ id: BENCH, rid: 'main', target: { sets: 1, reps: 5, weight: 100 }, sets: [{ w: 100, r: 5, done: true }] }],
  }]
  const routines = [{ id: 'rehab', name: 'Rehab', excludeFromProgression: true, ex: [] }, { id: 'main', name: 'Main', ex: [] }]

  it('is kept out too, at the numbers typed for it', async () => {
    await mount([exercise('band-pull', [false], { rid: 'rehab', noProg: true })], 0, { routines, workouts: history })
    await addExerciseThroughSheets({ id: BENCH }, { mode: 'reps', sets: 1, reps: 12, weight: 40 })
    const added = mocks.S.active.entries[1]
    expect(added).toMatchObject({ id: BENCH, rid: 'rehab', noProg: true })
    expect(added.plan.kind).toBe('off')
    expect(added.sets.map(s => [s.w, s.r])).toEqual([[40, 12]])
  })

  it('still progresses when the block is a regular routine\'s', async () => {
    await mount([exercise('row', [false], { rid: 'main' })], 0, { routines, workouts: history })
    await addExerciseThroughSheets({ id: BENCH }, { mode: 'reps', sets: 1, reps: 5, weight: 40 })
    const added = mocks.S.active.entries[1]
    expect(added.noProg).toBeUndefined()
    expect(added.plan.kind).toBe('up')
    expect(added.sets.map(s => s.w)).toEqual([102.5])
  })

  // #284 review: an exercise added to a workout logged into the past is built from what came
  // before that day, like the rest of it, not from a session logged after it.
  it('builds an exercise added to a workout logged into the past from the history before its day', async () => {
    const later = [...history, {
      d: '2026-08-31', routineIds: ['main'],
      entries: [{ id: BENCH, rid: 'main', target: { sets: 1, reps: 5, weight: 102.5 }, sets: [{ w: 102.5, r: 5, done: true }] }],
    }]
    const past = { d: '2026-08-29', start: Date.parse('2026-08-29T18:00:00'), backfill: { durationMin: 60, replaceId: null } }
    await mount([exercise('row', [false], { rid: 'main' })], 0, { routines, workouts: later, active: past })
    await addExerciseThroughSheets({ id: BENCH }, { mode: 'reps', sets: 1, reps: 5, weight: 40 })
    expect(mocks.S.active.entries[1].sets.map(s => s.w)).toEqual([102.5])
  })

  it('does not pass on an exercise kept out by hand for today (its ⋯ menu)', async () => {
    await mount([exercise('row', [false], { rid: 'main', noProg: true })], 0, { routines, workouts: history })
    await addExerciseThroughSheets({ id: BENCH }, { mode: 'reps', sets: 1, reps: 5, weight: 40 })
    const added = mocks.S.active.entries[1]
    expect(added.noProg).toBeUndefined()
    expect(added.plan.kind).toBe('up')
    expect(added.sets.map(s => s.w)).toEqual([102.5])
  })
})

// What a stepper button does, without the set, the field and (with several exercises on screen)
// the exercise its name carries: "Set 1: Weight (kg): Increase, Bench" is an "Increase".
const stepName = b => (b.getAttribute('aria-label') || '').split(', ')[0].split(': ').pop()

describe('active workout weight controls', () => {
  const press = async (label, selector) => {
    const control = container.querySelector(selector)
    // A row's stepper buttons say their set and field ("Set 1: Weight (kg): Increase", P4).
    const button = control?.querySelector(`button[aria-label="${label}"]`) || [...(control?.querySelectorAll('button[aria-label]') || [])].find(b => stepName(b) === label)
    expect(button).toBeTruthy()
    await act(async () => { button.dispatchEvent(new dom.Event('click', { bubbles: true })) })
    await rerender()
  }

  it('uses the configured reps weight step for manual increases and decreases, with the default fallback', async () => {
    await mount([exercise('plain-bench', [false], {
      target: { mode: 'reps', reps: 5, weight: 60, bodyweight: false, inc: 1 },
    })])

    await press('Increase', '.setrow .stp.w')
    expect(mocks.S.active.entries[0].sets[0].w).toBe(61)
    await press('Decrease', '.setrow .stp.w')
    expect(mocks.S.active.entries[0].sets[0].w).toBe(60)

    await unmount()
    await mount([exercise('plain-bench', [false])])
    await press('Increase', '.setrow .stp.w')
    expect(mocks.S.active.entries[0].sets[0].w).toBe(62.5)
  })

  // "Your last session" carries only the warm-ups you set up (#525): stepping a ramp rung makes it
  // yours, the work set next to it and an untouched rung stay unmarked.
  it('marks a warm-up you changed as set by hand, and nothing else', async () => {
    await mount([exercise('plain-bench', [false, false], {
      target: { mode: 'reps', reps: 5, weight: 60 },
      sets: [{ w: 30, r: 5, done: false, phase: 'warmup', warmup: true }, { w: 60, r: 5, done: false }],
    })])
    expect(mocks.S.active.entries[0].sets[0].edited).toBeUndefined()
    await press('Increase', '.setrow .stp.r')
    const [warm, work] = mocks.S.active.entries[0].sets
    expect([warm.r, warm.edited]).toEqual([6, true])
    expect(work.edited).toBeUndefined()
  })

  it.each(['list', 'cards', 'compact'])('keeps added weight editable at zero in %s view', async workoutView => {
    await mount([exercise('bodyweight-pull-up', [false], {
      target: { mode: 'reps', reps: 8, weight: 0, bodyweight: true, inc: 1 },
      sets: [{ w: 0, r: 8, done: false }],
    })], 0, { workoutView })

    expect(container.querySelector('.sethead').textContent).toContain('Added (kg)')
    await press('Increase', '.setrow .stp.w')
    expect(mocks.S.active.entries[0].sets[0]).toMatchObject({ w: 1, r: 8 })
    await press('Decrease', '.setrow .stp.w')
    expect(mocks.S.active.entries[0].sets[0].w).toBe(0)
    expect(container.querySelector('.sethead').textContent).toContain('Added (kg)')
    await press('Increase', '.setrow .stp.w')
    expect(mocks.S.active.entries[0].sets[0]).toMatchObject({ w: 1, r: 8 })
  })

  it('matches automatic progression rounding for a fractional configured step', async () => {
    const target = { mode: 'reps', sets: 1, reps: 5, weight: 60, bodyweight: false, inc: 1.25 }
    const automatic = nextPrescription({
      unit: 'kg',
      workouts: [{ d: '2026-08-30', entries: [{ id: 'plain-bench', target, sets: [{ w: 60, r: 5, done: true }] }] }],
    }, { id: 'plain-bench', ...target })

    await mount([exercise('plain-bench', [false], { target, sets: [{ w: 60, r: 5, done: false }] })])
    await press('Increase', '.setrow .stp.w')

    expect(automatic.weight).toBe(61.25)   // the quarter kept, one place stored it as 61.3
    expect(mocks.S.active.entries[0].sets[0].w).toBe(automatic.weight)
  })

  it('uses the configured reps weight step for drop-set weight controls', async () => {
    await mount([exercise('plain-bench', [false], {
      target: { mode: 'reps', reps: 5, weight: 60, bodyweight: false, inc: 1 },
      sets: [{ w: 60, r: 5, done: false, type: 'dropset', drops: [{ w: 50, r: 5 }] }],
    })])

    await press('Increase', '.subrow .stp')

    expect(mocks.S.active.entries[0].sets[0].drops[0].w).toBe(51)
  })

  it('keeps timed seconds and optional timed weight on their existing steps', async () => {
    await mount([exercise('timed-plank', [false], {
      target: { mode: 'time', sec: 30, weight: 60, bodyweight: false, inc: 1 },
      sets: [{ sec: 30, w: 60, done: false }],
    })])

    // The load comes first, as on a set of reps, then the seconds (#2210).
    await press('Increase', '.setrow .stp.w')
    expect(mocks.S.active.entries[0].sets[0].w).toBe(62.5)
    await press('Increase', '.setrow .stp.r')
    expect(mocks.S.active.entries[0].sets[0].sec).toBe(35)
  })
})

// A rest that starts while a hold is running takes the hold down (useUI: the two must never run
// together), so the hold hands back what it held on the way out and its own row keeps it. It is
// explicitly not a finish: the row stays unticked and starts no rest of its own, because the rest
// that displaced it is the one counting down. And `sec` on a timed row is both the plan and the
// log, so a part-held set must not become the next hold's target.
describe('a hold a rest displaced', () => {
  const timed = (sec = 30) => exercise('timed-plank', [false, false], {
    target: { mode: 'time', sec, weight: 0, bodyweight: true },
    sets: [{ sec, w: 0, done: false }, { sec, w: 0, done: false }],
  })
  const pressStart = async (index = 0) => {
    const button = container.querySelectorAll('button.setgo')[index]
    expect(button).toBeTruthy()
    await act(async () => { button.dispatchEvent(new dom.Event('click', { bubbles: true })) })
    await rerender()
  }
  // What useUI.abandonWork hands the owner: the seconds held, and "this was not a finish".
  const handBack = async (elapsed, call = 0) => {
    await act(async () => { mocks.startWork.mock.calls[call][2](elapsed, { abandoned: true }) })
    await rerender()
  }

  it('keeps its seconds, stays unticked and starts no rest', async () => {
    await mount([timed()])
    await pressStart(0)
    mocks.startRest.mockClear()

    await handBack(18)

    expect(mocks.S.active.entries[0].sets[0]).toMatchObject({ sec: 18, done: false })
    expect(mocks.startRest).not.toHaveBeenCalled()
  })

  it('shows what it held without becoming the next hold\'s target', async () => {
    await mount([timed(30)])
    await pressStart(0)
    expect(mocks.startWork.mock.calls[0][0]).toBe(30)

    await handBack(3)
    expect(mocks.S.active.entries[0].sets[0]).toMatchObject({ sec: 3, planSec: 30, done: false })

    await pressStart(0)                                          // hold it again
    expect(mocks.startWork.mock.calls[1][0]).toBe(30)            // the plan, not the 3 s it managed
  })

  it('a plan you edited yourself survives the same way', async () => {
    await mount([timed(55)])
    await pressStart(0)
    expect(mocks.startWork.mock.calls[0][0]).toBe(55)
    await handBack(4)
    await pressStart(0)
    expect(mocks.startWork.mock.calls[1][0]).toBe(55)
  })

  it('and typing a duration is the new plan, so the plan it kept aside goes', async () => {
    await mount([timed(30)])
    await pressStart(0)
    await handBack(3)
    expect(mocks.S.active.entries[0].sets[0].planSec).toBe(30)

    // The seconds stepper on a timed row is the '.stp.r' one (the second column, after the load).
    const button = [...container.querySelectorAll('.setrow .stp.r button')].find(b => stepName(b) === 'Increase')
    expect(button).toBeTruthy()
    await act(async () => { button.dispatchEvent(new dom.Event('click', { bubbles: true })) })
    await rerender()

    expect(mocks.S.active.entries[0].sets[0].planSec).toBeUndefined()
    const typed = mocks.S.active.entries[0].sets[0].sec
    await pressStart(0)
    expect(mocks.startWork.mock.calls[1][0]).toBe(typed)         // what the field says, not the old plan
  })

  it('and once the row is ticked, the plan it kept aside goes', async () => {
    await mount([timed(30)])
    await pressStart(0)
    await handBack(3)
    expect(mocks.S.active.entries[0].sets[0].planSec).toBe(30)

    await toggleSet(0)                                           // ticked by hand
    expect(mocks.S.active.entries[0].sets[0].planSec).toBeUndefined()
    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)
  })

  // Ticking the held row's own Check is the same mechanism from the other side: the tick starts
  // the rest, the rest displaces the hold, and the hand-back lands on the row the tick just
  // ticked. So the row logs what was actually held rather than its target, and keeps no plan.
  it('ticking the held row by hand logs what was held, not the target', async () => {
    await mount([timed(30)])
    await pressStart(0)
    mocks.work = { left: 12, total: 30, endsAt: Date.now() + 12_000, label: 'timed-plank' }
    await rerender()

    await toggleSet(0)
    await handBack(18)               // what useUI.abandonWork hands back under that tick

    expect(mocks.S.active.entries[0].sets[0]).toMatchObject({ sec: 18, done: true })
    expect(mocks.S.active.entries[0].sets[0].planSec).toBeUndefined()
  })

  it('a hold held to the end still logs and ticks, and keeps no plan behind', async () => {
    await mount([timed(30)])
    await pressStart(0)
    await act(async () => { mocks.startWork.mock.calls[0][2](30) })   // no abandoned flag: a finish
    await rerender()

    expect(mocks.S.active.entries[0].sets[0]).toMatchObject({ sec: 30, done: true })
    expect(mocks.S.active.entries[0].sets[0].planSec).toBeUndefined()
  })
})

describe('Workout discard timer lifecycle', () => {
  it('preserves active timers while discard is awaiting confirmation', async () => {
    const timer = { left: 30, total: 90, endsAt: Date.now() + 30_000 }
    const work = { left: 20, total: 45, endsAt: Date.now() + 20_000, label: 'Plank' }
    mocks.timer = timer
    mocks.work = work
    await mount([exercise('timed-plank', [false])])

    await requestDiscard()

    expect(mocks.confirmSheet).toHaveBeenCalledOnce()
    expect(mocks.timer).toBe(timer)
    expect(mocks.work).toBe(work)
    expect(mocks.stopRest).not.toHaveBeenCalled()
    expect(mocks.stopWork).not.toHaveBeenCalled()
    expect(mocks.S.active).not.toBeNull()
  })

  it('clears rest and work timers only after discard is confirmed', async () => {
    mocks.timer = { left: 30, total: 90, endsAt: Date.now() + 30_000 }
    mocks.work = { left: 20, total: 45, endsAt: Date.now() + 20_000, label: 'Plank' }
    await mount([exercise('timed-plank', [false])])
    await requestDiscard()

    await act(async () => { mocks.confirmSheet.mock.calls[0][0].onConfirm() })

    expect(mocks.S.active).toBeNull()
    expect(mocks.timer).toBeNull()
    expect(mocks.work).toBeNull()
    expect(mocks.stopRest).toHaveBeenCalledOnce()
    expect(mocks.stopWork).toHaveBeenCalledOnce()
  })

  // #776: gone from the watch's snapshot, a discarded workout looked finished and was saved to
  // Apple Health. Discard names it for the watch first.
  it('tells the watch the workout was discarded, not finished', async () => {
    const kept = new Map()
    vi.stubGlobal('localStorage', { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: k => kept.delete(k) })
    await mount([exercise('timed-plank', [false])])
    const wid = mocks.S.active.id
    expect(wid).toBeTruthy()
    await requestDiscard()
    expect(discardedFor()).not.toContain(wid)
    await act(async () => { mocks.confirmSheet.mock.calls[0][0].onConfirm() })
    expect(discardedFor()).toContain(wid)
    vi.unstubAllGlobals()
  })
})

// The live-presence "left" signal goes through lib/api.js beacon() (upstream's: the web app's
// own origin, nothing on a phone, where the api() call beside it reaches the server).
describe('Workout live-presence heartbeat', () => {
  it('leaving the screen signed in sends the "left" signal through beacon() and the API, as navigated', async () => {
    mocks.user = { id: 'u1', name: 'Boris' }
    await mount([exercise('plain-bench', [false])])
    expect(api).toHaveBeenCalledWith('/api/activity', expect.objectContaining({ method: 'POST' }))
    await unmount()
    expect(beacon).toHaveBeenCalledTimes(1)
    expect(beacon).toHaveBeenCalledWith('/api/activity', { active: false, reason: 'navigated' })
    expect(api).toHaveBeenLastCalledWith('/api/activity', { method: 'POST', body: JSON.stringify({ active: false, reason: 'navigated' }) })
  })

  it('a guest has no server session, so there is no heartbeat and no signal', async () => {
    await mount([exercise('plain-bench', [false])])
    await unmount()
    expect(beacon).not.toHaveBeenCalled()
    expect(api).not.toHaveBeenCalledWith('/api/activity', expect.anything())
  })
})

// A closed tab, or a home-screen app swiped away or killed by the phone, never unmounts the screen,
// so the "left" signal in the effect cleanup never went and "training now" kept the athlete until
// the server's presence expiry. The page going away sends it itself, with the reason the server
// goes by: `closed` drops the athlete at once, `hidden` gives a heartbeat 45 s to cancel it.
describe('Workout live-presence "left" signal when the page goes away', () => {
  let visibility
  const setVisibility = async state => {
    visibility = state
    await act(async () => { document.dispatchEvent(new dom.Event('visibilitychange')) })
  }
  const pagehide = async () => { await act(async () => { window.dispatchEvent(new dom.Event('pagehide')) }) }
  const pageshow = async persisted => {
    await act(async () => { window.dispatchEvent(Object.assign(new dom.Event('pageshow'), { persisted })) })
  }
  const heartbeats = () => vi.mocked(api).mock.calls.filter(([path, opts]) => path === '/api/activity' && JSON.parse(opts.body).active === true).length
  const reasons = () => vi.mocked(beacon).mock.calls.map(([, body]) => body.reason)
  const signedInMount = async () => {
    mocks.user = { id: 'u1', name: 'Boris' }
    await mount([exercise('plain-bench', [false])])
    visibility = 'visible'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  }
  afterEach(() => { vi.useRealTimers() })

  it('a closing tab (pagehide) sends it through beacon() as closed while the screen is still mounted', async () => {
    await signedInMount()
    await pagehide()
    expect(beacon).toHaveBeenCalledTimes(1)
    expect(beacon).toHaveBeenCalledWith('/api/activity', { active: false, reason: 'closed' })
  })

  it('an iOS home-screen app going hidden sends it as hidden, once, however many hidden events follow', async () => {
    await signedInMount()
    await setVisibility('hidden')
    await setVisibility('hidden')
    expect(beacon).toHaveBeenCalledTimes(1)
    expect(beacon).toHaveBeenCalledWith('/api/activity', { active: false, reason: 'hidden' })
  })

  it('a close whose pagehide follows the hidden visibilitychange still sends closed, once', async () => {
    await signedInMount()
    await setVisibility('hidden')
    await pagehide()
    await pagehide()
    expect(reasons()).toEqual(['hidden', 'closed'])
  })

  it('nothing follows closed: a visibilitychange to hidden after the pagehide sends nothing more', async () => {
    await signedInMount()
    await pagehide()
    await setVisibility('hidden')
    expect(reasons()).toEqual(['closed'])
  })

  it('shown again, the page heartbeats at once, and the next hide sends it again', async () => {
    await signedInMount()
    const before = heartbeats()
    await setVisibility('hidden')
    await setVisibility('visible')
    expect(heartbeats()).toBe(before + 1)
    await setVisibility('hidden')
    expect(reasons()).toEqual(['hidden', 'hidden'])
  })

  it('a page back from the back/forward cache heartbeats at once, and its next close sends closed again', async () => {
    await signedInMount()
    const before = heartbeats()
    await pagehide()
    await pageshow(false)
    expect(heartbeats()).toBe(before)
    await pageshow(true)
    expect(heartbeats()).toBe(before + 1)
    await pagehide()
    expect(reasons()).toEqual(['closed', 'closed'])
  })

  it('a hidden page that keeps heartbeating is re-armed, for hidden and for the close that follows', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    await signedInMount()
    await setVisibility('hidden')
    expect(reasons()).toEqual(['hidden'])
    const before = heartbeats()
    await act(async () => { vi.advanceTimersByTime(20000) })
    expect(heartbeats()).toBe(before + 1)
    await setVisibility('hidden')
    expect(reasons()).toEqual(['hidden', 'hidden'])
    await pagehide()
    expect(reasons()).toEqual(['hidden', 'hidden', 'closed'])
  })

  it('a guest sends nothing, and an unmounted screen stops listening', async () => {
    await mount([exercise('plain-bench', [false])])
    await pagehide()
    expect(beacon).not.toHaveBeenCalled()
    await unmount()

    await signedInMount()
    const win = window
    const doc = document
    await unmount()
    expect(reasons()).toEqual(['navigated'])                 // the cleanup's own
    const after = heartbeats()
    win.dispatchEvent(new win.Event('pagehide'))
    visibility = 'hidden'
    doc.dispatchEvent(new win.Event('visibilitychange'))
    expect(beacon).toHaveBeenCalledTimes(1)
    expect(heartbeats()).toBe(after)
  })
})

describe('progression guidance', () => {
  it('labels the visible outcome with the policy that calculated it', async () => {
    await mount([exercise('plain-bench', [false, false, false], {
      plan: {
        policy: 'linear',
        kind: 'up',
        weight: 62.5,
        why: ['Every rep last time. {0} {1} more.', 2.5, 'kg'],
      },
    })])

    expect(container.querySelector('.progline')?.textContent)
      .toContain('Linear progression · Every rep last time. 2.5 kg more.')
  })

  it('does not say the rule twice when its reason names it (QA 1.4.7)', async () => {
    await mount([exercise('plain-bench', [false, false, false], {
      plan: { policy: 'wendler', kind: 'hold', weight: 65, why: ['5/3/1 starts at week 1 on a training max of {0} {1}, from your plan.', 100, 'kg'] },
    })])
    expect(container.querySelector('.progline')?.textContent).toBe('5/3/1 starts at week 1 on a training max of 100 kg, from your plan.')
  })

  it('is a keyboard-accessible button that opens settings for the pressed grouped entry', async () => {
    const plan = {
      policy: 'linear', kind: 'up', weight: 62.5,
      why: ['Every rep last time. {0} {1} more.', 2.5, 'kg'],
    }
    const first = exercise('plain-bench', [false], { sg: 'group', plan })
    const second = exercise('plain-bench', [false], {
      sg: 'group', plan, target: { mode: 'reps', reps: 8, weight: 80, bodyweight: false },
    })
    await mount([first, second])
    const firstBefore = JSON.stringify(mocks.S.active.entries[0])

    const button = await pressProgression(1)

    expect(button.tagName).toBe('BUTTON')
    expect(button.getAttribute('type')).toBe('button')
    // In a superset the name says which exercise's settings (P4).
    expect(button.getAttribute('aria-label')).toMatch(/^Open exercise settings, \S/)
    expect(mocks.exConfigSheet).toHaveBeenCalledOnce()
    // An entry with no stamped plan opens at its target.
    expect(mocks.exConfigSheet.mock.calls[0][1]).toEqual(second.target)
    expect(mocks.exConfigSheet.mock.calls[0][4]).toBe(mocks.S.routines[0])

    mocks.exConfigSheet.mock.calls[0][2]({ ...second.target, prog: 'double', repsMin: 6 })
    expect(JSON.stringify(mocks.S.active.entries[0])).toBe(firstBefore)
    expect(mocks.S.active.entries[1].target.prog).toBe('double')
    expect(mocks.S.active.cur).toBe(0)
  })

  it('saving a superset member\'s settings keeps the group\'s own name and rests (#1656)', async () => {
    const plan = { policy: 'linear', kind: 'up', weight: 62.5, why: ['Every rep last time. {0} {1} more.', 2.5, 'kg'] }
    const meta = { sgName: 'Arms', sgRest: 90, sgGap: 15 }
    const entries = [0, 1].map(() => exercise('plain-bench', [false, false], {
      sg: 'group', plan, target: { mode: 'reps', sets: 2, reps: 8, weight: 60, bodyweight: false, ...meta },
    }))
    await mount(entries)
    await pressProgression(0)
    await act(async () => mocks.exConfigSheet.mock.calls.at(-1)[2]({ mode: 'reps', sets: 2, reps: 10, weight: 60 }))
    expect(mocks.S.active.entries[0].target).toMatchObject({ reps: 10, ...meta })
  })

  it('does not save into a different duplicate occurrence after the entry list shifts', async () => {
    const plan = {
      policy: 'linear', kind: 'up', weight: 62.5,
      why: ['Every rep last time. {0} {1} more.', 2.5, 'kg'],
    }
    const first = exercise('plain-bench', [false], { plan, target: { mode: 'reps', reps: 5, weight: 60, marker: 'first' } })
    const second = exercise('plain-bench', [false], { plan, target: { mode: 'reps', reps: 8, weight: 80, marker: 'second' } })
    const third = exercise('plain-bench', [false], { plan, target: { mode: 'reps', reps: 10, weight: 100, marker: 'third' } })
    await mount([first, second, third], 1)
    await pressProgression()
    const save = mocks.exConfigSheet.mock.calls[0][2]

    mocks.S.active.entries.splice(0, 1)
    await act(async () => { save({ ...second.target, prog: 'double', repsMin: 6 }) })

    expect(mocks.S.active.entries.map(entry => entry.target.marker)).toEqual(['second', 'third'])
    expect(mocks.S.active.entries[0].target.prog).toBeUndefined()
    expect(mocks.S.active.entries[1].target.prog).toBeUndefined()
  })

  it('does not save through a sheet left open from a replaced workout', async () => {
    const plan = {
      policy: 'linear', kind: 'up', weight: 62.5,
      why: ['Every rep last time. {0} {1} more.', 2.5, 'kg'],
    }
    const original = exercise('plain-bench', [false], { plan })
    await mount([original])
    await pressProgression()
    const save = mocks.exConfigSheet.mock.calls[0][2]
    const replacement = exercise('plain-bench', [false], {
      plan,
      target: { mode: 'reps', reps: 10, weight: 100, marker: 'replacement' },
    })
    mocks.S.active = { ...mocks.S.active, id: 'replacement-workout', entries: [replacement] }

    await act(async () => { save({ ...original.target, prog: 'double', repsMin: 6 }) })

    expect(mocks.S.active.entries[0].target).toEqual(replacement.target)
    expect(mocks.S.active.entries[0].target.prog).toBeUndefined()
  })

  it('leaves the active entry unchanged when progression settings are cancelled', async () => {
    const entry = exercise('plain-bench', [true, false], {
      plan: {
        policy: 'linear', kind: 'up', weight: 62.5,
        why: ['Every rep last time. {0} {1} more.', 2.5, 'kg'],
      },
    })
    await mount([entry])
    const before = JSON.stringify(mocks.S.active.entries[0])

    await pressProgression()

    expect(JSON.stringify(mocks.S.active.entries[0])).toBe(before)
  })

  it('saves the active policy, preserves completed rows, and refreshes guidance immediately', async () => {
    const entry = exercise('plain-bench', [true, false], {
      plan: {
        policy: 'linear', kind: 'up', weight: 62.5,
        why: ['Every rep last time. {0} {1} more.', 2.5, 'kg'],
      },
    })
    await mount([entry])
    mocks.S.workouts = [{
      d: '2026-08-27',
      entries: [{
        id: entry.id,
        target: { sets: 2, reps: 5, weight: 60 },
        sets: [{ w: 60, r: 5, done: true }, { w: 60, r: 5, done: true }],
      }],
    }]
    const completed = mocks.S.active.entries[0].sets[0]
    await pressProgression()
    const save = mocks.exConfigSheet.mock.calls[0][2]

    await act(async () => {
      save({ ...entry.target, prog: 'double', repsMin: 3 })
      root.render(React.createElement(Workout))
    })

    const saved = mocks.S.active.entries[0]
    expect(saved.target.prog).toBe('double')
    expect(saved.sets[0]).toEqual(completed)
    expect(saved.sets[0]).toEqual({ w: 60, r: 5, done: true })
    expect(saved.sets[1]).toEqual({ w: 62.5, r: 3, done: false })
    expect(container.querySelector('.progline')?.textContent)
      .toContain('Double progression · Top of the rep range in every set. 2.5 kg more, back to 3 reps.')

    const persisted = JSON.parse(JSON.stringify(mocks.S))
    await unmount()
    mocks.S = persisted
    installDom()
    await act(async () => { root.render(React.createElement(Workout)) })
    expect(container.querySelector('.progline')?.textContent)
      .toContain('Double progression · Top of the rep range in every set. 2.5 kg more, back to 3 reps.')
  })
})

// Editing an exercise mid-session rebuilds its open rows the way the session start builds them:
// the same reps source and the same stamped target, so saving "2 × 10" over a session carried at
// 15 opens 10s, and the target the session is judged by says what the rows say.
describe('progression settings rebuild the rows like a session start', () => {
  const history = [{
    d: '2026-08-27',
    entries: [{ id: 'plain-bench', target: { sets: 2, reps: 15, weight: 40 }, sets: [{ w: 40, r: 15, done: true }, { w: 40, r: 15, done: true }] }],
  }]
  const plan = { policy: 'linear', kind: 'up', weight: 42.5, why: ['Every rep last time. {0} {1} more.', 2.5, 'kg'] }
  const saveTen = async state => {
    await mount([exercise('plain-bench', [false, false], { plan, target: { mode: 'reps', sets: 2, reps: 15, weight: 40 } })], 0, state)
    await pressProgression()
    const save = mocks.exConfigSheet.mock.calls.at(-1)[2]
    await act(async () => { save({ mode: 'reps', sets: 2, reps: 10, weight: 40, prog: 'linear' }) })
    return mocks.S.active.entries[0]
  }

  it('an exercise edited for the day only keeps its typed numbers and the routine\'s own plan', async () => {
    const own = { id: 'plain-bench', mode: 'reps', sets: 3, reps: 5, weight: 30, prog: 'linear' }
    const state = { workouts: history, routines: [{ id: 'r', name: 'Push', ex: [own] }],
      dayEdits: { '2026-09-01': { r: { ex: [{ ...own, sets: 2, weight: 25 }], at: 7 } } } }
    const [entry] = buildCombinedEntries({ ...mocks.S, ...state, active: null }, ['r'], { day: '2026-09-01' }).entries
    expect(entry.sets.map(x => [x.w, x.r])).toEqual([[25, 5], [25, 5]])
    await mount([entry], 0, state)
    const more = container.querySelector('button[aria-label="More options"]')
    await act(async () => { more.dispatchEvent(new dom.Event('click', { bubbles: true })) })
    await act(async () => { menuItemsOf(mocks.menuSheet.mock.calls.at(-1)[0]).find(x => x.label === 'Exercise settings').onClick() })
    const [, opened, save] = mocks.exConfigSheet.mock.calls.at(-1)
    expect(opened).toMatchObject({ sets: 2, reps: 5, weight: 25 })
    await act(async () => { save({ ...opened, reps: 6 }) })
    const saved = mocks.S.active.entries[0]
    expect(saved.sets.map(x => [x.w, x.r])).toEqual([[25, 6], [25, 6]])
    expect(saved.planned).toEqual({ sets: 3, reps: 5, weight: 30 })
    expect(saved.dayEdit).toEqual({ at: 7, plan: { sets: 2, reps: 6, weight: 25 }, apart: true })
  })

  it('opens the plan\'s reps and stamps the prescription into the target', async () => {
    const saved = await saveTen({ workouts: history })
    expect(saved.sets.map(s => [s.w, s.r])).toEqual([[42.5, 10], [42.5, 10]])
    expect(saved.target).toMatchObject({ id: 'plain-bench', sets: 2, reps: 10, weight: 42.5 })
    expect(saved.plan.kind).toBe('up')
    // The plan this session now follows, so the next one can tell it apart from the routine's.
    expect(saved.planned).toEqual({ sets: 2, reps: 10, weight: 40 })
  })

  it('carries last session\'s reps when the profile starts from the last session', async () => {
    const saved = await saveTen({ workouts: history, startFrom: 'last' })
    expect(saved.sets.map(s => s.r)).toEqual([15, 15])
    expect(saved.target.reps).toBe(10)
  })

  // A per-side set with only its left side ticked is logged work too: a rebuild dropped it (#636).
  it('keeps a per-side set that has only one side done', async () => {
    const half = { w: 20, r: 10, done: false, sides: { L: { w: 20, r: 10, done: true }, R: { w: 20, r: 10, done: false } } }
    await mount([exercise('plain-bench', [false, false], { plan, target: { mode: 'reps', sets: 2, reps: 10, weight: 20, side: true },
      sets: [half, { w: 20, r: 10, done: false, sides: { L: { w: 20, r: 10, done: false }, R: { w: 20, r: 10, done: false } } }] })], 0)
    await pressProgression()
    const save = mocks.exConfigSheet.mock.calls.at(-1)[2]
    await act(async () => { save({ mode: 'reps', sets: 3, reps: 8, weight: 20, side: true }) })
    const sets = mocks.S.active.entries[0].sets
    expect(sets).toHaveLength(3)
    expect(sets[0].sides.L).toMatchObject({ done: true, r: 10 })
  })
})

// The settings sheet edits the plan, so it opens at the plan's sets and reps, not at today's
// prescription. Opened at today's numbers, a save that changed nothing stamped a double
// progression's raised session, or a bodyweight climb, as the plan: "Plan changed", the raise
// undone within the session, the climb started again at the next one (#275).
describe('saving progression settings unchanged', () => {
  const BENCH = '0025'    // barbell bench press
  const PUSHUP = '0662'   // push-up
  const rows = entry => entry.sets.filter(s => !isWarmupRow(s)).map(s => [s.w, s.r])
  // Start the routine for real, tick every row and log it the way finishing a workout does.
  let day = 1
  const trainOnce = st => {
    const entries = buildCombinedEntries(st, ['A']).entries.map(e => ({ ...e, sets: e.sets.map(x => ({ ...x, done: true })) }))
    const active = { id: 'w' + day, d: `2026-08-${String(day).padStart(2, '0')}`, start: day * 1000, routineIds: ['A'], name: 'A', entries }
    day++
    st.workouts.push(buildCompletedWorkout(active, { end: active.start + 1 }))
  }
  const history = (cfg, sessions) => {
    const st = { unit: 'kg', exWeights: {}, routines: [{ id: 'A', name: 'A', ex: [cfg] }], workouts: [] }
    for (let i = 0; i < sessions; i++) trainOnce(st)
    return st
  }
  // What the sheet hands back when it is saved as it opened: its own fields, nothing else.
  const unchanged = opened => {
    const { sets, mode, reps, repsMin, weight, prog, repsMax } = opened
    return JSON.parse(JSON.stringify({ sets, mode: mode || 'reps', reps, repsMin, weight, prog, repsMax }))
  }
  const saveUnchanged = async st => {
    const built = buildCombinedEntries(st, ['A']).entries
    await mount(built, 0, { routines: st.routines, workouts: st.workouts })
    const before = structuredClone(mocks.S.active.entries[0])
    await pressProgression()
    const [, opened, save] = mocks.exConfigSheet.mock.calls.at(-1)
    await act(async () => { save(unchanged(opened)) })
    return { before, opened, after: mocks.S.active.entries[0] }
  }
  // Finish the session in front of you and build the next one from the same routine.
  const next = st => {
    const active = structuredClone(mocks.S.active)
    active.entries.forEach(e => e.sets.forEach(x => { x.done = true }))
    st.workouts.push(buildCompletedWorkout({ ...active, d: '2026-09-01', routineIds: ['A'] }, { end: Date.now() }))
    return buildCombinedEntries(st, ['A']).entries[0]
  }

  it('keeps a double-progression raise in place, and the next session builds on it', async () => {
    const st = history({ id: BENCH, sets: 3, reps: 12, repsMin: 8, weight: 40, prog: 'double' }, 1)
    const { before, opened, after } = await saveUnchanged(st)
    expect(before.plan.kind).toBe('up')
    expect(opened).toMatchObject({ sets: 3, reps: 12, repsMin: 8 })
    expect(rows(after)).toEqual([[42.5, 8], [42.5, 8], [42.5, 8]])
    expect(after.plan.kind).toBe('up')
    expect(after.planned).toEqual(before.planned)
    expect(after.target).toMatchObject({ weight: 42.5, reps: 8, repsMin: 8 })
    expect(container.querySelector('.planline')?.textContent).toBe('Plan: 3 × 8–12')
    const following = next(st)
    expect(following.plan.why[0]).not.toBe('Plan changed, so starting from your new target.')
    expect(rows(following)).toEqual([[42.5, 9], [42.5, 9], [42.5, 9]])
  })

  it('keeps a bodyweight climb, and the next session climbs on from it', async () => {
    const st = history({ id: PUSHUP, sets: 2, reps: 10, weight: 0, bodyweight: true }, 3)
    const { before, opened, after } = await saveUnchanged(st)
    expect(rows(before)).toEqual([[0, 13], [0, 13]])
    expect(opened).toMatchObject({ sets: 2, reps: 10 })
    expect(rows(after)).toEqual([[0, 13], [0, 13]])
    expect(after.planned).toEqual(before.planned)
    const following = next(st)
    expect(following.plan.kind).toBe('up')
    expect(rows(following)).toEqual([[0, 14], [0, 14]])
  })

  it('keeps a set the rep ceiling added, and the plan line still reads the plan', async () => {
    const st = history({ id: PUSHUP, sets: 2, reps: 10, repsMax: 11, weight: 0, bodyweight: true }, 2)
    const { before, opened, after } = await saveUnchanged(st)
    expect(rows(before)).toEqual([[0, 10], [0, 10], [0, 10]])
    expect(opened.sets).toBe(2)
    expect(rows(after)).toEqual([[0, 10], [0, 10], [0, 10]])
    expect(after.planned).toEqual(before.planned)
    expect(container.querySelector('.planline')?.textContent).toBe('Plan: 2 × 10 · today 3 × 10')
    expect(rows(next(st))).toEqual([[0, 11], [0, 11], [0, 11]])
  })

  it('a rest changed alone is no new plan, whatever the sheet writes its own way (#2287)', async () => {
    // The routine's rule climbs a range this exercise never spelled out: the sheet saves one.
    const st = history({ id: BENCH, sets: 3, reps: 12, repsMax: 15, weight: 40 }, 1)
    st.routines[0].prog = 'double'
    await mount(buildCombinedEntries(st, ['A']).entries, 0, { routines: st.routines, workouts: st.workouts })
    const before = structuredClone(mocks.S.active.entries[0])
    await pressProgression()
    const [, opened, save] = mocks.exConfigSheet.mock.calls.at(-1)
    const asOpened = { ...unchanged(opened), repsMin: 10 }
    await act(async () => { save({ ...asOpened, restSec: 180 }, asOpened) })
    const after = mocks.S.active.entries[0]
    expect(after.target).toMatchObject({ restSec: 180, repsMax: 15 })
    expect(after.planned).toEqual(before.planned)
    expect(rows(after)).toEqual(rows(before))
    expect(next(st).plan.why[0]).not.toBe('Plan changed, so starting from your new target.')
  })

  it('keeps the plan\'s weight when only the reps are edited, so the restart holds what was lifted', async () => {
    const st = history({ id: BENCH, sets: 3, reps: 12, repsMin: 8, weight: 40, prog: 'double' }, 1)
    await mount(buildCombinedEntries(st, ['A']).entries, 0, { routines: st.routines, workouts: st.workouts })
    await pressProgression()
    const [, opened, save] = mocks.exConfigSheet.mock.calls.at(-1)
    expect(opened.weight).toBe(42.5)          // today's, the one on the bar
    await act(async () => { save({ ...unchanged(opened), reps: 10 }) })
    const after = mocks.S.active.entries[0]
    expect(after.planned).toEqual({ sets: 3, reps: 10, repsMin: 8, weight: 40 })
    expect(after.plan.why[0]).toBe('Plan changed, so starting from your new target.')
    expect(rows(after).map(r => r[0])).toEqual([40, 40, 40])
  })
})

// Settings → Workout → Rate warm-ups too (#1374, thanks @lodepav for the idea in #1374).
describe('rate warm-ups too, switched off', () => {
  const ramped = () => exercise('plain-bench', [false, false], {
    sets: [{ w: 30, r: 5, done: false, phase: 'warmup', rir: 2 }, { w: 60, r: 5, done: false }],
  })
  const shownEffort = () => [...container.querySelectorAll('.setrow .effcell:not(.effgap), .setrow .effcell-stp')]

  it('rates warm-ups like any set by default', async () => {
    await mount([ramped()], 0, { effort: 'rir' })
    expect(shownEffort()).toHaveLength(2)
  })

  for (const view of ['cards', 'list', 'compact']) {
    it(`${view}: the warm-up keeps a hidden slot, the work set its cell, the logged rating its value`, async () => {
      await mount([ramped()], 0, { effort: 'rir', warmupEffort: false, active: { workoutView: view } })
      const rows = [...container.querySelectorAll('.setrow')]
      expect(rows[0].querySelector('.effgap[aria-hidden="true"]')).toBeTruthy()
      expect(rows[0].querySelector('.effcell:not(.effgap), .effcell-stp')).toBeNull()
      expect(rows[1].querySelector('.effcell')).toBeTruthy()
      expect(mocks.S.active.entries[0].sets[0].rir).toBe(2)
    })
  }

  it('Focus shows no effort button on the warm-up', async () => {
    await mount([ramped()], 0, { effort: 'rir', warmupEffort: false, active: { workoutView: 'focus' } })
    expect(container.querySelector('.focus-effort')).toBeNull()
  })
})

describe('effort cell (colour-coded RIR/RPE quick picker)', () => {
  // A rep exercise whose sets can carry an effort rating. `rir` per set is optional — an
  // unrated set simply omits the key, which is what the empty cell has to represent.
  const effExercise = (rirs) => ({
    id: 'plain-bench',
    target: { mode: 'reps', reps: 5, weight: 60, bodyweight: false },
    sets: rirs.map(rir => ({ w: 60, r: 5, done: false, ...(rir == null ? {} : { rir }) })),
  })
  // A cell is one of two shapes: an empty `.effcell` button (label, opens picker) or, once a
  // rating is logged, a `.effcell-stp` −/value/+ group. `.effcell-list` returns the outer
  // element of each (carrying the colour on the logged one); `effCells` normalises them to the
  // value-bearing, picker-opening element so the existing assertions read the same either way:
  // for the empty button that is the button itself, for the stepper it is the `.val` button.
  const effCellList = () => [...container.querySelectorAll('.effcell,.effcell-stp')]
  const effCells = () => effCellList().map(el =>
    el.classList.contains('effcell-stp') ? el.querySelector('.val') : el)

  async function mountEffort(rirs, scale = 'rir') {
    mocks.S = workout([effExercise(rirs)])
    mocks.S.effort = scale
    installDom()
    await act(async () => { root.render(React.createElement(Workout)) })
  }

  it('shows the effort column only when the profile logs a scale', async () => {
    await mount([exercise('plain-bench', [false])])   // effort: 'none' from workout()
    expect(effCells()).toHaveLength(0)
    await unmount()
    await mountEffort([null])
    expect(effCells()).toHaveLength(1)
  })

  it('labels an unrated cell with the scale name, not a value or a colour', async () => {
    await mountEffort([null], 'rir')
    const cell = effCells()[0]
    expect(cell.textContent).toBe('RIR')
    expect(cell.className).toContain('is-empty')
    // no rating means no inline colour on the button
    expect(cell.getAttribute('style') || '').not.toMatch(/color/)
  })

  it('uses the profile scale for the empty label — RPE profile reads "RPE"', async () => {
    await mountEffort([null], 'rpe')
    expect(effCells()[0].textContent).toBe('RPE')
  })

  it('shows a logged rating as its number, tinted by the band it falls in', async () => {
    await mountEffort([0, 2, null])
    const cells = effCells()
    const outer = effCellList()
    expect(cells[0].textContent).toBe('0')
    expect(outer[0].className).toContain('effcell-stp')   // logged: the stepper, not the label
    // 0 RIR = to failure = purple; 2 RIR = yellow (the colours effortColor assigns) — the
    // colour rides the outer stepper (border + tinted background), not the inner value button
    expect(outer[0].getAttribute('style')).toContain('--purple')
    expect(cells[1].textContent).toBe('2')
    expect(outer[1].getAttribute('style')).toContain('--yellow')
    expect(cells[2].textContent).toBe('RIR')      // the unrated one stays a label
    expect(outer[2].className).toContain('is-empty')
  })

  it('displays a logged value on the profile scale — RIR 2 reads as RPE 8', async () => {
    // the set is stored on whatever scale the profile logs; an RPE profile stores s.rpe
    mocks.S = workout([{
      id: 'plain-bench',
      target: { mode: 'reps', reps: 5, weight: 60, bodyweight: false },
      sets: [{ w: 60, r: 5, done: false, rpe: 8 }],
    }])
    mocks.S.effort = 'rpe'
    installDom()
    await act(async () => { root.render(React.createElement(Workout)) })
    expect(effCells()[0].textContent).toBe('8')
    // RPE 8 == RIR 2 == yellow: the colour is the effort, independent of the scale shown
    expect(effCellList()[0].getAttribute('style')).toContain('--yellow')
  })

  it('opens the picker for the set on tap, passing scale, current value and a writer', async () => {
    await mountEffort([2])
    await act(async () => {
      effCells()[0].dispatchEvent(new dom.Event('click', { bubbles: true }))
    })
    expect(mocks.effortPickerSheet).toHaveBeenCalledOnce()
    const [scale, value, onPick] = mocks.effortPickerSheet.mock.calls[0]
    expect(scale).toBe('rir')
    expect(value).toBe(2)
    // the writer stores the chosen value back on the set, and null clears the key
    onPick(1)
    expect(mocks.S.active.entries[0].sets[0].rir).toBe(1)
    onPick(null)
    expect('rir' in mocks.S.active.entries[0].sets[0]).toBe(false)
  })

  // The mock store is a plain snapshot with no subscription, so a click updates mocks.S but
  // does not re-render on its own; each step is checked from its own mount rather than chained.
  const clickStep = async label => {
    await act(async () => {
      [...effCellList()[0].querySelectorAll('button[aria-label]')].find(b => stepName(b) === label)
        .dispatchEvent(new dom.Event('click', { bubbles: true }))
    })
  }

  it('steps a logged rating up 0.5 on the scale with the + button, not through the picker', async () => {
    await mountEffort([2])
    expect([...effCellList()[0].querySelectorAll('button[aria-label]')].map(stepName).filter(n => n === 'Increase' || n === 'Decrease')).toHaveLength(2)
    await clickStep('Increase')
    expect(mocks.S.active.entries[0].sets[0].rir).toBe(2.5)
    expect(mocks.effortPickerSheet).not.toHaveBeenCalled()
  })

  it('steps a logged rating down 0.5 with the − button', async () => {
    await mountEffort([2])
    await clickStep('Decrease')
    expect(mocks.S.active.entries[0].sets[0].rir).toBe(1.5)
  })

  it('clears the rating when stepped down off the floor', async () => {
    // RIR 0 is the bottom of the scale — one more − is a mistap-undo, dropping the key rather
    // than sticking at 0 (which reads as "went to failure")
    await mountEffort([0])
    await clickStep('Decrease')
    expect('rir' in mocks.S.active.entries[0].sets[0]).toBe(false)
  })
})

describe('superset flow survives an exercise being removed mid-session', () => {
  // removeActiveExercise splices A.entries, shifting every index above the removal down.
  // The high-water marks are index-keyed, so without re-baselining the shifted exercise
  // inherits its predecessor's mark and its next completed set reads as an uncheck/re-check
  // — no advance, and no rest at the end of the round.
  it('still advances and rests for sets completed after a removal', async () => {
    // warm(2 sets, both done) ahead of a bench/row superset with nothing done yet.
    await mount([
      exercise('warm', [true, true]),
      exercise('bench', [false, false], { sg: 'g1' }),
      exercise('row', [false, false], { sg: 'g1' }),
    ], 1)

    // Drop the first exercise: bench moves 1 -> 0, row moves 2 -> 1.
    // Stale marks would be [2, 0, 0] against entries that are now [bench, row].
    await act(async () => {
      mocks.S.active.entries.splice(0, 1)
      mocks.S.active.cur = 0
      root.render(React.createElement(Workout))
    })
    mocks.startRest.mockClear()

    // First member of the group: real progress, so the flow advances to the partner.
    await toggleSet(0)
    await act(async () => { root.render(React.createElement(Workout)) })
    expect(mocks.S.active.cur).toBe(1)

    // Partner closes the round (each still has a second set), which is what starts the rest.
    await toggleSet(2)
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
  })
})

describe('superset actionable-set centring', () => {
  it('centres the newly active exercise first incomplete set row', async () => {
    await mount([
      exercise('bench', [true, false], { sg: 'g1' }),
      exercise('row', [true, false, false], { sg: 'g1' }),
    ])
    mocks.scrollCalls.length = 0

    await rerenderAt(1)

    const rows = container.querySelector('[data-exidx="1"]').querySelectorAll('.setrow')
    expect(mocks.scrollCalls).toEqual([
      { node: rows[1], options: { behavior: 'smooth', block: 'center' } },
    ])
  })

  it('centres the last set row when the newly active exercise is complete', async () => {
    await mount([
      exercise('bench', [true, false], { sg: 'g1' }),
      exercise('row', [true, true], { sg: 'g1' }),
    ])
    mocks.scrollCalls.length = 0

    await rerenderAt(1)

    const rows = container.querySelector('[data-exidx="1"]').querySelectorAll('.setrow')
    expect(mocks.scrollCalls).toEqual([
      { node: rows[1], options: { behavior: 'smooth', block: 'center' } },
    ])
  })

  it('centres the exercise wrapper when the newly active exercise has no set row', async () => {
    await mount([
      exercise('bench', [true, false], { sg: 'g1' }),
      exercise('row', [], { sg: 'g1' }),
    ])
    mocks.scrollCalls.length = 0

    await rerenderAt(1)

    const wrapper = container.querySelector('[data-exidx="1"]')
    expect(mocks.scrollCalls).toEqual([
      { node: wrapper, options: { behavior: 'smooth', block: 'center' } },
    ])
  })

  it('does not auto-scroll set rows for ordinary exercise navigation', async () => {
    await mount([
      exercise('bench', [true, false]),
      exercise('row', [false, false]),
    ])
    mocks.scrollCalls.length = 0

    await rerenderAt(1)

    expect(mocks.scrollCalls).toEqual([])
  })
})

describe('active workout whole-unit move controls', () => {
  // These exercise-level buttons are opt-in now (Settings → Workout controls); the menu path is covered below.
  const mountLegacy = (entries, cur) => mount(entries, cur, { wc: { exerciseButtons: true } })
  const action = label => container.querySelector(`button[aria-label="${label}"]`)

  it('shows labelled controls and moves the selected standalone exercise one unit', async () => {
    const selected = exercise('duplicate', [false], {
      occurrenceId: 'duplicate#2',
      target: { mode: 'reps', reps: 7, weight: 82.5, notes: 'Keep this target' },
      sets: [{ w: 77.5, r: 6, done: true, rir: 2 }],
    })
    await mountLegacy([
      exercise('duplicate', [false], { occurrenceId: 'duplicate#1' }),
      exercise('middle', [false]),
      selected,
    ], 2)

    expect(action('Move up')?.textContent.trim()).toBe('Move up')
    expect(action('Move down')?.textContent.trim()).toBe('Move down')
    await act(async () => { action('Move up').dispatchEvent(new dom.Event('click', { bubbles: true })) })

    expect(mocks.S.active.entries.map(entry => entry.occurrenceId || entry.id)).toEqual(['duplicate#1', 'duplicate#2', 'middle'])
    expect(mocks.S.active.entries[1]).toEqual(selected)
    expect(mocks.S.active.entries[1].target).toEqual({ mode: 'reps', reps: 7, weight: 82.5, notes: 'Keep this target' })
    expect(mocks.S.active.entries[1].sets).toEqual([{ w: 77.5, r: 6, done: true, rir: 2 }])
    expect(mocks.S.active.cur).toBe(1)
    expect(mocks.stopWork).toHaveBeenCalledOnce()
    expect(mocks.stopRest).not.toHaveBeenCalled()
  })

  it('moves the selected contiguous group as one unit without changing its metadata', async () => {
    const first = exercise('group-a', [false], { sg: 'pair', occurrenceId: 'group-a#1' })
    const selected = exercise('group-b', [true], { sg: 'pair', occurrenceId: 'group-b#1' })
    const groupMeta = { pair: { kind: 'complex', label: 'Carry pair', cues: 'Stay braced.' } }
    await mountLegacy([
      exercise('before', [false]),
      first,
      selected,
      exercise('after', [false]),
    ], 2)
    mocks.S.active.groupMeta = groupMeta

    await act(async () => { action('Move up').dispatchEvent(new dom.Event('click', { bubbles: true })) })

    expect(mocks.S.active.entries.map(entry => entry.id)).toEqual(['group-a', 'group-b', 'before', 'after'])
    expect(mocks.S.active.entries.slice(0, 2)).toEqual([first, selected])
    expect(mocks.S.active.entries.slice(0, 2).map(entry => entry.sg)).toEqual(['pair', 'pair'])
    expect(mocks.S.active.groupMeta).toEqual(groupMeta)
    expect(mocks.S.active.entries[mocks.S.active.cur]).toEqual(selected)
  })

  it('disables both moves while a work timer can still write by index', async () => {
    mocks.work = { left: 5, total: 5, endsAt: Date.now() + 5000 }
    await mountLegacy([exercise('first', [false]), exercise('second', [false])], 1)

    expect(action('Move up')?.disabled).toBe(true)
    expect(action('Move down')?.disabled).toBe(true)
  })
})

describe('moving an exercise in the list by hold-and-drag (Discord 2026-11-21)', () => {
  const grips = () => [...container.querySelectorAll('.wl-unit [data-reorder-handle]')]
  const key = async (el, k) => {
    const e = new dom.Event('keydown', { bubbles: true })
    Object.defineProperty(e, 'key', { value: k })
    await act(async () => { el.dispatchEvent(e) })
  }
  it('every unit in the list is a reorder row with a grip named for it, and its arrow keys move it', async () => {
    await mount([exercise('first', [true]), exercise('second', [false]), exercise('third', [false])], 1, { active: { workoutView: 'list' } })
    const rows = [...container.querySelectorAll('.workout-list > [data-reorder-row]')]
    expect(rows.length).toBe(3)
    expect(grips().length).toBe(3)
    expect(grips()[0].getAttribute('aria-label')).toMatch(/^Move /)
    await key(grips()[0], 'ArrowDown')
    expect(mocks.S.active.entries.map(e => e.id)).toEqual(['second', 'first', 'third'])
    // the marker stays on the exercise it was on
    expect(mocks.S.active.entries[mocks.S.active.cur].id).toBe('second')
    expect(mocks.stopWork).toHaveBeenCalled()
  })
  it('no grip while a timed set runs, since it writes by index', async () => {
    mocks.work = { left: 5, total: 5, endsAt: Date.now() + 5000 }
    await mount([exercise('first', [false]), exercise('second', [false])], 0, { active: { workoutView: 'list' } })
    expect(grips()).toEqual([])
  })
})

describe('active exercise swap control', () => {
  const mountLegacy = (entries, cur) => mount(entries, cur, { wc: { exerciseButtons: true } })
  it('opens the swap flow for the selected duplicate occurrence', async () => {
    await mountLegacy([exercise('bench', [false]), exercise('bench', [false]), exercise('row', [false])], 1)

    const swap = container.querySelector('button[aria-label="Swap exercise"]')
    expect(swap).toBeTruthy()
    await act(async () => { swap.dispatchEvent(new dom.Event('click', { bubbles: true })) })

    expect(mocks.swapActiveWorkoutExercise).toHaveBeenCalledOnce()
    expect(mocks.swapActiveWorkoutExercise).toHaveBeenCalledWith(1)
  })
})

describe('workout focus view', () => {
  it('shows only the first incomplete set with its prescription and tactile controls', async () => {
    await mount([exercise('plain-bench', [true, false, false], {
      target: { mode: 'reps', reps: 5, repsMin: 3, weight: 60, restSec: 120 },
    })], 0, { active: { workoutView: 'focus' }, effort: 'rpe' })

    expect(container.querySelector('[data-testid="focus-view"]')).toBeTruthy()
    expect(container.querySelectorAll('[data-testid="focus-set"]').length).toBe(1)
    expect(container.textContent).toContain('2/3')
    expect(container.textContent).toContain('3–5 Reps')
    expect(container.textContent).toContain('@ 60 kg')
    expect(container.textContent).toContain('Rest 120s')
    expect(buttonNamed('Previous set').disabled).toBe(false)
    expect(buttonNamed('Next set').disabled).toBe(false)
  })

  it('moves with chevrons, dots, and Skip without completing a set', async () => {
    await mount([exercise('plain-bench', [false, false, false])], 0, { active: { workoutView: 'focus' } })

    await click(buttonNamed('Next set'))
    expect(container.textContent).toContain('2/3')
    await click(container.querySelector('button[aria-label="Set 3"]'))
    expect(container.textContent).toContain('3/3')
    await click(buttonNamed('Previous set'))
    expect(container.textContent).toContain('2/3')
    await click(buttonNamed('Skip set'))
    expect(container.textContent).toContain('3/3')
    expect(mocks.S.active.entries[0].sets.every(set => !set.done)).toBe(true)
  })

  it('locks later Focus sets while keeping them inspectable', async () => {
    await mount([exercise('plain-bench', [false, false])], 0, { active: { workoutView: 'focus' }, effort: 'rpe' })

    await click(buttonNamed('Next set'))

    expect(container.querySelector('[data-testid="focus-set"]').classList.contains('locked')).toBe(true)
    expect(container.textContent).toContain('Complete set 1 to edit this one.')
    expect(buttonNamed('Increase load').disabled).toBe(true)
    expect(buttonNamed('Increase reps').disabled).toBe(true)
    expect(buttonNamed('RPE').disabled).toBe(true)
  })

  it('pairs adjacent exercises from Focus and can unpair them', async () => {
    await mount([exercise('plain-bench', [false]), exercise('plain-row', [false])], 0, { active: { workoutView: 'focus' } })

    await click(buttonNamed('More options'))
    const pair = menuItemsOf(mocks.menuSheet.mock.calls.at(-1)[0]).find(item => item?.label === 'Make superset with next')
    expect(pair).toBeTruthy()
    await act(async () => { pair.onClick() })
    await rerender()
    expect(container.querySelector('.focus-superset')).toBeNull()
    expect(container.querySelector('.focus-card .focus-superset-inline')).toBeTruthy()

    await click(buttonNamed('Unpair'))
    await rerender()
    expect(container.querySelector('.focus-superset')).toBeNull()
  })

  it('uses the shared effort picker for the selected RPE scale', async () => {
    await mount([exercise('plain-bench', [false])], 0, { active: { workoutView: 'focus' }, effort: 'rpe' })

    await click(buttonNamed('Increase load'))
    await click(buttonNamed('Increase reps'))
    await click(buttonNamed('RPE'))
    const [, value, onPick] = mocks.effortPickerSheet.mock.calls.at(-1)
    expect(mocks.effortPickerSheet.mock.calls.at(-1)[0]).toBe('rpe')
    expect(value).toBeNull()
    await act(async () => { onPick(6.5) })

    expect(mocks.S.active.entries[0].sets[0].w).toBe(62.5)
    expect(mocks.S.active.entries[0].sets[0].r).toBe(6)
    expect(mocks.S.active.entries[0].sets[0].rpe).toBe(6.5)
  })

  it('hides effort in Focus when Settings selects none and stores the selected RIR scale', async () => {
    await mount([exercise('plain-bench', [false])], 0, { active: { workoutView: 'focus' }, effort: 'none' })
    expect(buttonNamed('RPE')).toBeNull()
    expect(buttonNamed('RIR')).toBeNull()

    await mount([exercise('plain-bench', [false])], 0, { active: { workoutView: 'focus' }, effort: 'rir' })
    await click(buttonNamed('RIR'))
    const [, , onPick] = mocks.effortPickerSheet.mock.calls.at(-1)
    await act(async () => { onPick(2) })
    expect(mocks.S.active.entries[0].sets[0]).toMatchObject({ rir: 2 })
  })

  it('locks completed set inputs and mutes their values', async () => {
    await mount([exercise('plain-bench', [false])], 0, { active: { workoutView: 'focus' }, effort: 'rpe' })

    await click(buttonNamed('Complete set'))
    await rerender()

    expect(container.querySelector('[data-testid="focus-set"]').classList.contains('complete')).toBe(true)
    expect(buttonNamed('Increase load').disabled).toBe(true)
    expect(buttonNamed('Increase reps').disabled).toBe(true)
    expect(container.querySelectorAll('[data-testid="focus-set"] .stp input:disabled')).toHaveLength(2)
    expect(buttonNamed('RPE').disabled).toBe(true)
  })

  it('renders and updates independent unilateral sides', async () => {
    await mount([exercise('split-squat', [false], {
      target: { mode: 'reps', reps: 10, weight: 20, side: true },
      sets: [{
        w: 20, r: 10, done: false,
        sides: {
          L: { w: 20, r: 5, done: false },
          R: { w: 20, r: 5, done: false },
        },
      }],
    })], 0, { active: { workoutView: 'focus' } })

    expect(container.querySelectorAll('[data-focus-side]').length).toBe(2)
    await click(container.querySelector('[data-focus-side="L"] button[aria-label="Increase reps"]'))
    expect(mocks.S.active.entries[0].sets[0].sides.L.r).toBe(6)
    expect(mocks.S.active.entries[0].sets[0].sides.R.r).toBe(5)
    await click(container.querySelector('[data-focus-side="L"] button[aria-label="Complete left side"]'))
    expect(mocks.S.active.entries[0].sets[0].sides.L.done).toBe(true)
    expect(mocks.S.active.entries[0].sets[0].done).toBe(false)
  })

  it('completes both unilateral sides through the side mutator before advancing Focus', async () => {
    await mount([
      exercise('split-squat', [false], {
        target: { mode: 'reps', reps: 10, weight: 20, side: true },
        sets: [{ w: 20, r: 10, done: false, sides: {
          L: { w: 20, r: 5, done: false }, R: { w: 20, r: 5, done: false },
        } }],
      }),
      exercise('plain-row', [false]),
    ], 0, { active: { workoutView: 'focus' } })

    await click(buttonNamed('Complete set'))

    const set = mocks.S.active.entries[0].sets[0]
    expect(set.sides.L.done).toBe(true)
    expect(set.sides.R.done).toBe(true)
    expect(set.done).toBe(true)
    expect(mocks.S.active.cur).toBe(1)
  })

  it('advances Focus when the second individual side is completed', async () => {
    await mount([
      exercise('split-squat', [false], {
        target: { mode: 'reps', reps: 10, weight: 20, side: true },
        sets: [{ w: 20, r: 10, done: false, sides: {
          L: { w: 20, r: 5, done: false }, R: { w: 20, r: 5, done: false },
        } }],
      }),
      exercise('plain-row', [false]),
    ], 0, { active: { workoutView: 'focus' } })

    await click(buttonNamed('Complete left side'))
    await rerender()
    await click(buttonNamed('Complete right side'))

    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)
    expect(mocks.S.active.cur).toBe(1)
  })

  it('renders and edits unilateral extras added through the set menu', async () => {
    await mount([exercise('split-squat', [false], {
      target: { mode: 'reps', reps: 10, weight: 20, side: true },
      sets: [{
        w: 20, r: 10, done: false,
        sides: {
          L: { w: 20, r: 5, done: false },
          R: { w: 20, r: 5, done: false },
        },
      }],
    })], 0, { active: { workoutView: 'focus' } })

    await click(buttonNamed('Set menu'))
    await act(async () => { menuItemsOf(mocks.menuSheet.mock.calls.at(-1)[0]).find(item => item.label === 'Add drop set').onClick() })
    await rerender()
    const left = container.querySelector('[data-focus-side="L"]')
    expect(left.textContent).toContain('Drop 1')
    await click(left.querySelectorAll('button[aria-label="Increase load"]')[1])
    expect(mocks.S.active.entries[0].sets[0].sides.L.drops[0].w).toBe(18.5)
    expect(mocks.S.active.entries[0].sets[0].sides.R.drops[0].w).toBe(16)

    await click(buttonNamed('Set menu'))
    await act(async () => { menuItemsOf(mocks.menuSheet.mock.calls.at(-1)[0]).find(item => item.label === 'Add burst').onClick() })
    await rerender()
    const burstLeft = container.querySelector('[data-focus-side="L"]')
    expect(burstLeft.textContent).toContain('Drop 1')
    expect(burstLeft.textContent).toContain('Burst 1')
    const burst = [...burstLeft.querySelectorAll('.focus-extra')].find(row => row.textContent.includes('Burst 1'))
    await click(burst.querySelector('button[aria-label="Increase reps"]'))
    expect(mocks.S.active.entries[0].sets[0].sides.L.clusters[0].r).toBe(4)
    expect(mocks.S.active.entries[0].sets[0].sides.R.clusters[0].r).toBe(3)
  })

  it('shows the existing timer action instead of reps for timed sets', async () => {
    await mount([exercise('plank', [false], {
      target: { mode: 'time', sec: 45, weight: 0 },
      sets: [{ sec: 45, w: 0, done: false }],
    })], 0, { active: { workoutView: 'focus' } })

    expect(container.textContent).toContain('45s hold')
    expect(buttonNamed('Start set')).toBeTruthy()
    expect(buttonNamed('Increase reps')).toBeNull()
    await click(buttonNamed('Start set'))
    expect(mocks.uiSnapshot().startWork).toHaveBeenCalled()
  })

  it('advances Focus when a timed set finishes through the shared timer', async () => {
    await mount([
      exercise('plank', [false], {
        target: { mode: 'time', sec: 45, weight: 0 },
        sets: [{ sec: 45, w: 0, done: false }],
      }),
      exercise('plain-row', [false]),
    ], 0, { active: { workoutView: 'focus' } })

    await click(buttonNamed('Start set'))
    await act(async () => { mocks.uiSnapshot().startWork.mock.calls.at(-1)[2](45) })

    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)
    expect(mocks.S.active.cur).toBe(1)
  })

  it('does not advance Focus when rechecking a completed final set', async () => {
    await mount([
      exercise('plain-bench', [true]),
      exercise('plain-row', [false]),
    ], 0, { active: { workoutView: 'focus' } })

    await click(buttonNamed('Complete set'))
    await rerender()
    await click(buttonNamed('Complete set'))

    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)
    expect(mocks.S.active.cur).toBe(0)
  })

  it('uses the established duration and speed fields for cardio', async () => {
    await mount([exercise('plain-treadmill', [false], {
      target: { mode: 'cardio', min: 20, speed: 8 },
      sets: [{ min: 20, speed: 8, done: false }],
    })], 0, { active: { workoutView: 'focus' } })

    expect(container.textContent).toContain('Duration (min)')
    expect(container.textContent).toContain('Speed (km/h)')
    expect(container.querySelectorAll('button[aria-label="Increase reps"]').length).toBe(0)
    await click(container.querySelector('button[aria-label="Increase duration"]'))
    await click(container.querySelector('button[aria-label="Increase speed"]'))
    expect(mocks.S.active.entries[0].sets[0]).toMatchObject({ min: 21, speed: 8.5 })
  })

  it('rates a cardio set in RPE from the focus card\'s set menu', async () => {
    await mount([exercise('plain-treadmill', [false], {
      target: { mode: 'cardio', min: 20, speed: 8 },
      sets: [{ min: 20, speed: 8, done: false }],
    })], 0, { active: { workoutView: 'focus' } })
    await click(buttonNamed('Set menu'))
    const rate = menuItemsOf(mocks.menuSheet.mock.calls.at(-1)[0]).find(item => item.label === 'How hard it felt')
    expect(rate.sub).toBe('Not rated yet')
    await act(async () => { rate.onClick() })
    const [scale, , onPick, opts] = mocks.effortPickerSheet.mock.calls.at(-1)
    expect([scale, opts]).toEqual(['rpe', { cardio: true }])
    await act(async () => { onPick(7.5) })
    expect(mocks.S.active.entries[0].sets[0].rpe).toBe(7.5)
  })

  it('keeps drop and burst rows editable and opens every set action', async () => {
    await mount([exercise('plain-bench', [false], {
      sets: [{
        w: 60, r: 8, done: false,
        drops: [{ w: 45, r: 8 }],
        clusters: [{ r: 3, restSec: 15 }],
      }],
    })], 0, { active: { workoutView: 'focus' } })

    expect(container.textContent).toContain('Drop 1')
    expect(container.textContent).toContain('Burst 1')
    await click(container.querySelectorAll('button[aria-label="Increase load"]')[1])
    await click(container.querySelectorAll('button[aria-label="Increase reps"]')[2])
    expect(mocks.S.active.entries[0].sets[0].drops[0].w).toBe(47.5)
    expect(mocks.S.active.entries[0].sets[0].clusters[0].r).toBe(4)
    expect(mocks.S.active.entries[0].sets[0].r).toBe(9)
    await click(buttonNamed('Set menu'))
    const labels = menuItemsOf(mocks.menuSheet.mock.calls.at(-1)[0]).map(item => item.label)
    expect(labels).toEqual(['Taken to failure', 'Add drop set', 'Add burst', 'Mark as warm-up', 'Delete set'])
    // Taken to failure toggles the mark, and the focus card shows its F.
    await act(async () => { menuItemsOf(mocks.menuSheet.mock.calls.at(-1)[0]).find(item => item.label === 'Taken to failure').onClick() })
    expect(mocks.S.active.entries[0].sets[0].failure).toBe(true)
    await rerender()
    expect(container.querySelector('.focus-failure').textContent).toBe('F')
  })

  it('does not expose a Focus-only set note action', async () => {
    await mount([exercise('plain-bench', [false, false])], 0, { active: { workoutView: 'focus' } })
    await click(buttonNamed('Next set'))
    expect(buttonNamed('Set note')).toBeNull()
  })

  it('completes, starts rest, advances sets, then advances to the next unfinished exercise', async () => {
    await mount([
      exercise('plain-bench', [false, false]),
      exercise('plain-row', [false]),
    ], 0, { active: { workoutView: 'focus' } })

    await click(buttonNamed('Complete set'))
    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
    expect(container.textContent).toContain('2/2')

    await click(buttonNamed('Complete set'))
    expect(mocks.S.active.entries[0].sets[1].done).toBe(true)
    expect(mocks.S.active.cur).toBe(1)
  })

  it('shows one superset member and follows round-major completion order', async () => {
    await mount([
      exercise('0968', [false, false], { sg: 'arms' }),
      exercise('1254', [false, false], { sg: 'arms' }),
      exercise('squat', [false]),
    ], 0, { active: { workoutView: 'focus' } })

    expect(container.textContent).toContain('band alternating biceps curl + band bench press')
    expect(container.textContent).toContain('Round 1')
    expect(container.textContent).toContain('Exercise 1 of 2')

    await click(buttonNamed('Complete set'))
    expect(mocks.S.active.cur).toBe(1)
    await rerender()
    expect(container.textContent).toContain('Exercise 2 of 2')

    await click(buttonNamed('Complete set'))
    expect(mocks.S.active.cur).toBe(0)
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
    await rerender()
    expect(container.textContent).toContain('Round 2')

    await click(buttonNamed('Complete set'))
    expect(mocks.S.active.cur).toBe(1)
    await rerender()
    await click(buttonNamed('Complete set'))
    expect(mocks.S.active.cur).toBe(2)
  })

  it('uses the superset chevrons and dots for inspection without completing work', async () => {
    await mount([
      exercise('0968', [false, false], { sg: 'arms' }),
      exercise('1254', [false, false], { sg: 'arms' }),
    ], 0, { active: { workoutView: 'focus' } })

    await click(buttonNamed('Next superset set'))
    expect(mocks.S.active.cur).toBe(1)
    await rerender()
    expect(container.textContent).toContain('Exercise 2 of 2')
    expect(mocks.S.active.entries.flatMap(entry => entry.sets).every(set => !set.done)).toBe(true)
  })

  it('clears inspected set pointers when superset completion auto-advances', async () => {
    await mount([
      exercise('0968', [false, false], { sg: 'arms' }),
      exercise('1254', [false, false], { sg: 'arms' }),
    ], 0, { active: { workoutView: 'focus' } })

    await click(buttonNamed('Next superset set'))
    await rerender()
    await click(buttonNamed('Previous superset set'))
    await rerender()
    await click(buttonNamed('Complete set'))
    await rerender()
    await click(buttonNamed('Complete set'))
    await rerender()

    expect(container.textContent).toContain('Round 2')
    expect(container.textContent).toContain('2/2')
  })

  it('clears a manually selected set when an uneven superset auto-selects the same entry', async () => {
    await mount([
      exercise('0968', [false, false], { sg: 'arms' }),
      exercise('1254', [true], { sg: 'arms' }),
    ], 0, { active: { workoutView: 'focus' } })

    await click(buttonNamed('Set 1'))
    await click(buttonNamed('Complete set'))
    expect(mocks.S.active.cur).toBe(0)
    await rerender()

    expect(container.textContent).toContain('Round 2')
    expect(container.textContent).toContain('2/2')
  })

  it('the superset arrows walk the warm-ups first, then the rounds (#2051)', async () => {
    const warm = { w: 20, r: 10, done: false, phase: 'warmup' }
    const work = { w: 60, r: 5, done: false }
    await mount([
      exercise('superset-a', [], { sg: 'group', sets: [{ ...warm }, { ...warm }, { ...work }] }),
      exercise('superset-b', [], { sg: 'group', sets: [{ ...work }] }),
    ], 0, { active: { workoutView: 'focus' } })
    await click(buttonNamed('Next superset set'))
    await rerender()
    expect(mocks.S.active.cur).toBe(0)
    await click(buttonNamed('Next superset set'))
    await rerender()
    expect(mocks.S.active.cur).toBe(0)
    await click(buttonNamed('Next superset set'))
    await rerender()
    expect(mocks.S.active.cur).toBe(1)
    expect(buttonNamed('Next superset set').disabled).toBe(true)
  })

  it('omits missing member sets from the superset sequence', async () => {
    await mount([
      exercise('0968', [false, false], { sg: 'arms' }),
      exercise('1254', [false], { sg: 'arms' }),
    ], 0, { active: { workoutView: 'focus' } })

    await click(buttonNamed('Next superset set'))
    await rerender()
    await click(buttonNamed('Next superset set'))
    await rerender()

    expect(container.textContent).toContain('Round 2')
    expect(container.textContent).toContain('Exercise 1 of 2')
    expect(buttonNamed('Next superset set').disabled).toBe(true)
  })

  it('clears set pointers after an exercise move changes entry indexes', async () => {
    await mount([
      exercise('plain-bench', [false, false, false]),
      exercise('plain-row', [false, false, false]),
    ], 0, { active: { workoutView: 'focus' }, wc: { exerciseButtons: true } })

    await click(container.querySelector('button[aria-label="Set 3"]'))
    await rerenderAt(1)
    await click(container.querySelector('button[aria-label="Move up"]'))
    await rerender()

    expect(container.textContent).toContain('1/3')
  })

  it('clears an inspected set pointer before Focus swaps the exercise', async () => {
    await mount([exercise('plain-bench', [false, false, false])], 0, { active: { workoutView: 'focus' } })

    await click(container.querySelector('button[aria-label="Set 3"]'))
    await click(buttonNamed('More options'))
    await act(async () => {
      menuItemsOf(mocks.menuSheet.mock.calls.at(-1)[0]).find(item => item?.label === 'Swap exercise').onClick()
      mocks.S.active.entries[0] = exercise('plain-row', [true, false, false])
    })
    await rerender()

    expect(mocks.swapActiveWorkoutExercise).toHaveBeenCalledWith(0)
    expect(container.textContent).toContain('2/3')
  })

  it('clears an inspected set pointer before the Focus bottom swap button', async () => {
    await mount([exercise('plain-bench', [false, false, false])], 0, {
      active: { workoutView: 'focus' }, wc: { exerciseButtons: true },
    })

    await click(container.querySelector('button[aria-label="Set 3"]'))
    await click(container.querySelector('button[aria-label="Swap exercise"]'))
    mocks.S.active.entries[0] = exercise('plain-row', [true, false, false])
    await rerender()

    expect(mocks.swapActiveWorkoutExercise).toHaveBeenCalledWith(0)
    expect(container.textContent).toContain('2/3')
  })
})

describe('workout list view', () => {
  const units = () => [...container.querySelectorAll('.wl-unit')]
  const focusButton = unit => [...unit.querySelectorAll('button')].find(b => b.textContent.trim() === 'Set current')

  it('opens at the current exercise instead of the top of the session (#224)', async () => {
    await mount([exercise('plain-bench', [true]), exercise('plain-row', [true]), exercise('plain-curl', [false])], 2, { workoutView: 'list' })
    // Not in the mount's own effect pass: App restores the route's scroll position in a frame
    // of its own, so the list scrolls in the frame after it, or the restore would win.
    expect(mocks.scrollCalls.length).toBe(0)
    await flushFrame()
    expect(mocks.scrollCalls.length).toBe(1)
    expect(mocks.scrollCalls[0].node).toBe(units()[2])
    expect(mocks.scrollCalls[0].node.classList.contains('cur')).toBe(true)
  })

  it('clears the sticky header at its measured height, not a one-line guess (QA C27)', async () => {
    mocks.headerHeight = 143   // a routine name that wraps to three lines at 368 px
    await mount([exercise('plain-bench', [true]), exercise('plain-row', [true]), exercise('plain-curl', [false])], 2, { workoutView: 'list' })
    await flushFrame()
    expect(mocks.scrollCalls.length).toBe(1)
    expect(container.querySelector('.workout-list').style.getPropertyValue('--whdr-h')).toBe('143px')
  })

  it('re-anchors on the current exercise when the layout changes between list and compact (QA C1)', async () => {
    await mount([exercise('plain-bench', [true]), exercise('plain-row', [true]), exercise('plain-curl', [false])], 2, { workoutView: 'list' })
    await flushFrame()
    mocks.scrollCalls.length = 0
    mocks.S.active.workoutView = 'compact'
    await rerender()
    await flushFrame()
    expect(mocks.scrollCalls.length).toBe(1)
    expect(mocks.scrollCalls[0].node.classList.contains('cur')).toBe(true)
    // ...but not when "current" merely moves inside the open list (that was #224's rule).
    mocks.scrollCalls.length = 0
    await rerenderAt(1)
    await flushFrame()
    expect(mocks.scrollCalls.length).toBe(0)
  })

  it('stacks every exercise, labels each unit, and hides card navigation', async () => {
    await mount([exercise('plain-bench', [false, false]), exercise('plain-row', [false])], 0, { workoutView: 'list' })

    expect(container.querySelector('[data-testid="workout-list"]')).toBeTruthy()
    expect(container.querySelector('[data-testid="workout-swipe-surface"]')).toBeNull()
    expect(units().length).toBe(2)
    // Every set in the session is visible at once: 2 + 1 checkboxes, not just the current one.
    expect(container.querySelectorAll('[role="checkbox"]').length).toBe(3)
    expect(units().map(u => u.querySelector('.wl-hd .muted')?.textContent)).toEqual([
      'Exercise 1 / 2', 'Exercise 2 / 2',
    ])
    expect(units()[0].textContent).toContain('Current')
    expect(focusButton(units()[1])).toBeTruthy()
    const navButtons = [...container.querySelectorAll('button')]
      .filter(b => b.textContent.trim() === 'Prev' || b.textContent.trim() === 'Next')
    expect(navButtons.length).toBe(0)
  })

  it('marks the current unit and moves the mark with Set current', async () => {
    await mount([exercise('plain-bench', [false]), exercise('plain-row', [false])], 0, { workoutView: 'list' })

    await act(async () => { focusButton(units()[1]).dispatchEvent(new dom.Event('click', { bubbles: true })) })
    expect(mocks.S.active.cur).toBe(1)

    // The list is the saved default here, so the tap only moves the mark and the list stays.
    await rerender()
    expect(mocks.S.active.workoutView).toBeUndefined()
    expect(units()[0].textContent).not.toContain('Current')
    expect(units()[1].textContent).toContain('Current')
    expect(focusButton(units()[0])).toBeTruthy()
  })

  it('stays in the list on Set current when the list was only opened for this session (#641)', async () => {
    await mount([exercise('plain-bench', [false]), exercise('plain-row', [false])], 0, {
      workoutView: 'cards', active: { workoutView: 'list' },
    })

    await act(async () => { focusButton(units()[1]).dispatchEvent(new dom.Event('click', { bubbles: true })) })
    // The list was picked from the ⋮ menu on purpose: the tap moves the mark and nothing else.
    expect(mocks.S.active.cur).toBe(1)
    expect(mocks.S.active.workoutView).toBe('list')
    await rerender()
    expect(units()[1].textContent).toContain('Current')
  })

  it('stays in the list on Set current when the exercise buttons act on the current exercise', async () => {
    await mount([exercise('plain-bench', [false]), exercise('plain-row', [false])], 0, {
      workoutView: 'cards', wc: { exerciseButtons: true }, active: { workoutView: 'list' },
    })

    await act(async () => { focusButton(units()[1]).dispatchEvent(new dom.Event('click', { bubbles: true })) })
    // Move/Swap/Remove below the list act on the exercise marked Current, so the tap picks their
    // target and jumping away to cards would take the buttons out from under the athlete.
    expect(mocks.S.active.cur).toBe(1)
    expect(mocks.S.active.workoutView).toBe('list')
  })

  // Since !92 finishing an exercise no longer moves the current marker on its own (cards use
  // Next, the list uses "Set current"); completion still starts the rest like cards do.
  it('completing a set in list mode starts the rest and leaves the current marker in place, like cards do', async () => {
    await mount([
      exercise('plain-bench', [false], { asked: true }),
      exercise('plain-row', [false], { asked: true }),
    ], 0, { workoutView: 'list' })

    await toggleSet(0)

    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)
    expect(mocks.S.active.cur).toBe(0)
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
  })

  it('does not declare the workout complete after a set of a non-current exercise while sets remain', async () => {
    // The marker stays on the finished bench (!92); ticking the first of three row sets must
    // not open the completion sheet — the row's own unit still has two sets to go.
    await mount([
      exercise('plain-bench', [true], { asked: true }),
      exercise('plain-row', [false, false, false], { asked: true }),
    ], 0, { workoutView: 'list' })

    await toggleSet(1)

    expect(mocks.S.active.entries[1].sets[0].done).toBe(true)
    expect(mocks.workoutCompleteSheet).not.toHaveBeenCalled()
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
  })

  it('renders a superset as one grouped unit with its own unpair control', async () => {
    await mount([
      exercise('bench', [false], { sg: 'g1', asked: true }),
      exercise('row', [false], { sg: 'g1', asked: true }),
      exercise('squat', [false], { asked: true }),
    ], 0, { workoutView: 'list' })

    expect(units().length).toBe(2)
    expect(units()[0].querySelector('.ss-card')).toBeTruthy()
    expect(units()[1].querySelector('.ss-card')).toBeNull()
    expect(units().map(u => u.querySelector('.wl-hd .muted')?.textContent)).toEqual([
      'Superset 1 / 2', 'Exercise 2 / 2',
    ])
  })

  it('defaults to cards when the setting is absent (pre-existing profiles)', async () => {
    await mount([exercise('plain-bench', [false]), exercise('plain-row', [false])])

    expect(container.querySelector('[data-testid="workout-list"]')).toBeNull()
    expect(container.querySelector('[data-testid="workout-swipe-surface"]')).toBeTruthy()
    // Only the current exercise's sets are on screen.
    expect(container.querySelectorAll('[role="checkbox"]').length).toBe(1)
  })

  it('reads the layout from s.active first, then the global default', async () => {
    // Global says list, the session was started as cards — the session wins.
    await mount([exercise('plain-bench', [false])], 0, {
      workoutView: 'list', active: { workoutView: 'cards' },
    })
    expect(container.querySelector('[data-testid="workout-swipe-surface"]')).toBeTruthy()
    expect(container.querySelector('[data-testid="workout-list"]')).toBeNull()
  })
})

// The card slid in during a swipe is the card that lands (renderPreview). Rendered without the
// progression line, it grew by that line the moment it snapped into place.
it('shows the progression line on the card a swipe slides in, as the card itself will', async () => {
  const planned = id => exercise(id, [false], {
    plan: { policy: 'linear', kind: 'up', weight: 62.5, why: ['Every rep last time. {0} {1} more.', 2.5, 'kg'] },
  })
  await mount([planned('plain-bench'), planned('plain-row')])
  const surface = container.querySelector('[data-testid="workout-swipe-surface"]')
  const pointer = (type, x) => {
    const event = new dom.Event(type, { bubbles: true })
    Object.assign(event, { pointerId: 1, pointerType: 'touch', clientX: x, clientY: 20 })
    return act(async () => { surface.dispatchEvent(event) })
  }
  await pointer('pointerdown', 250)
  await pointer('pointermove', 150)
  const preview = container.querySelector('.workout-swipe-preview')
  expect(preview).toBeTruthy()
  expect(preview.querySelector('.progline')).toBeTruthy()
  await pointer('pointercancel', 150)
})

// A swipe to the next card, held half way and then let go past the commit distance: the card it
// slid in, and the card that landed. Compared as markup, but for the ids React makes up per
// element (useId): the landed card is mounted anew, so each exercise's set-menu hint id is
// numbered afresh. Renumbered in order of first appearance, so which button points at which hint
// is still compared.
async function swipeToNext() {
  const surface = container.querySelector('[data-testid="workout-swipe-surface"]')
  const pointer = (type, x) => {
    const event = new dom.Event(type, { bubbles: true })
    Object.assign(event, { pointerId: 1, pointerType: 'touch', clientX: x, clientY: 20 })
    return act(async () => { surface.dispatchEvent(event) })
  }
  const markup = el => {
    const ids = new Map()
    return el.innerHTML.replace(/_r_[0-9a-z]+_/g, m => { if (!ids.has(m)) ids.set(m, 'id' + ids.size); return ids.get(m) })
  }
  await pointer('pointerdown', 250)
  await pointer('pointermove', 150)
  const preview = container.querySelector('.workout-swipe-preview')
  const slidIn = markup(preview)
  await pointer('pointerup', 150)
  await act(async () => { await new Promise(r => setTimeout(r, 260)) })   // SwipeCards' 200 ms slide
  await act(async () => { root.render(React.createElement(Workout)) })
  return { preview, slidIn, landed: markup(container.querySelector('.workout-swipe-card')) }
}

// The same for a superset: its card slid in without the header's Unpair button, and the header's
// words moved over as the card landed and the button appeared.
it('slides a superset in exactly as it lands, Unpair and all', async () => {
  await mount([exercise('plain-bench', [false]), exercise('plain-row', [false, false], { sg: 'g' }), exercise('plain-press', [false, false], { sg: 'g' })])
  const { preview, slidIn, landed } = await swipeToNext()
  expect(preview.querySelector('.ss-card')).toBeTruthy()
  expect(preview.querySelector('.ss-hd button')?.textContent).toBe('Unpair')
  expect(mocks.S.active.cur).toBe(1)
  expect(landed).toBe(slidIn)
})

// And for a lone exercise with Settings' "Make superset" buttons on: it slid in without them, and
// they appeared, pushing the card down, as it landed.
it('slides a lone exercise in with its Make superset buttons, as it lands', async () => {
  await mount([exercise('plain-bench', [false]), exercise('plain-row', [false]), exercise('plain-press', [false])], 0, { wc: { pairButtons: true } })
  const { preview, slidIn, landed } = await swipeToNext()
  expect([...preview.querySelectorAll('button')].map(b => b.textContent).filter(x => x.startsWith('Make superset')))
    .toEqual(['Make superset with previous', 'Make superset with next'])
  expect(mocks.S.active.cur).toBe(1)
  expect(landed).toBe(slidIn)
})

describe('workout compact view', () => {
  const units = () => [...container.querySelectorAll('.wl-unit')]
  const withExtras = done => exercise('plain-bench', done, {
    plan: {
      policy: 'linear', kind: 'up', weight: 62.5,
      why: ['Every rep last time. {0} {1} more.', 2.5, 'kg'],
    },
  })

  it('stacks every exercise like list mode does', async () => {
    await mount([withExtras([false, false]), exercise('plain-row', [false])], 0, { workoutView: 'compact' })

    expect(container.querySelector('[data-testid="workout-list"]')).toBeTruthy()
    expect(container.querySelector('[data-testid="workout-swipe-surface"]')).toBeNull()
    expect(units().length).toBe(2)
    expect(container.querySelectorAll('[role="checkbox"]').length).toBe(3)
    // The unit header and its "Set current" chip are part of list mode, kept in compact.
    expect(units()[0].textContent).toContain('Current')
  })

  it('strips the progression line, tags and last-time recap that list mode shows', async () => {
    const state = {
      workoutView: 'compact',
      exWeights: { 'plain-bench': { w: 80 } },
      workouts: [{ d: '2026-08-27', entries: [{ id: 'plain-bench', target: { reps: 5, weight: 60 }, sets: [{ w: 60, r: 5, done: true }] }] }],
    }
    await mount([withExtras([false])], 0, state)

    expect(container.querySelector('.progline')).toBeNull()
    expect(container.textContent).not.toContain('Best:')
    expect(container.textContent).not.toContain('Last time')
    // The sets card and the ⋯ menu button survive — nothing is truly unreachable.
    expect(container.querySelector('.setrow')).toBeTruthy()
    expect(container.querySelector('button[aria-label^="More"]')).toBeTruthy()
  })

  it('keeps those same elements in list mode (the strip is compact-only)', async () => {
    const state = {
      workoutView: 'list',
      exWeights: { 'plain-bench': { w: 80 } },
      workouts: [{ d: '2026-08-27', entries: [{ id: 'plain-bench', target: { reps: 5, weight: 60 }, sets: [{ w: 60, r: 5, done: true }] }] }],
    }
    await mount([withExtras([false])], 0, state)

    expect(container.querySelector('.progline')).toBeTruthy()
    expect(container.textContent).toContain('Best:')
    expect(container.textContent).toContain('Last time')
  })

  it('completing a set still starts the rest, like list and cards', async () => {
    await mount([
      exercise('plain-bench', [false], { asked: true }),
      exercise('plain-row', [false], { asked: true }),
    ], 0, { workoutView: 'compact' })

    await toggleSet(0)

    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
  })
})

// Issue #275: the card says what the routine planned, in every view, and when the rows opened
// somewhere else — progression moved them, or they carry last session's reps.
describe('the plan line', () => {
  const planned = (extra = {}) => exercise('plain-bench', [false, false], {
    planned: { sets: 2, reps: 10, weight: 60 },
    target: { mode: 'reps', sets: 2, reps: 10, weight: 62.5, bodyweight: false },
    ...extra,
  })
  const line = () => container.querySelector('.planline')?.textContent

  it('shows the plan quietly when the rows are the plan', async () => {
    await mount([planned()])
    expect(line()).toBe('Plan: 2 × 10')
  })

  it('leads the same row as the muscle and equipment pills', async () => {
    await mount([{ ...planned(), id: '0025' }])   // a real exercise, so it has muscle and equipment pills
    const row = container.querySelector('.planline').parentElement
    expect(row.firstElementChild).toBe(container.querySelector('.planline'))
    expect(row.querySelectorAll('.tag').length).toBeGreaterThan(0)
  })

  it('says when progression moved the sets or reps', async () => {
    await mount([planned({ target: { mode: 'reps', sets: 3, reps: 10, weight: 0, bodyweight: true } })])
    expect(line()).toBe('Plan: 2 × 10 · today 3 × 10')
  })

  it('says when the reps were carried over from the last session', async () => {
    await mount([planned({ carried: true, sets: [{ w: 62.5, r: 15, done: false }, { w: 62.5, r: 15, done: false }] })])
    expect(line()).toBe('Plan: 2 × 10 · reps from your last session')
  })

  it('reads a double-progression aim inside the range as the plan', async () => {
    await mount([planned({ planned: { sets: 3, reps: 12, repsMin: 8, weight: 40 }, target: { mode: 'reps', sets: 3, reps: 11, repsMin: 8, weight: 40 } })])
    expect(line()).toBe('Plan: 3 × 8–12')
  })

  it('stays in compact view, where the last-time recap and progression line go', async () => {
    await mount([planned()], 0, { workoutView: 'compact' })
    expect(line()).toBe('Plan: 2 × 10')
    expect(container.textContent).not.toContain('Last time')
  })

  it('sits next to a "Last time" that reads this routine\'s own last session (#216)', async () => {
    const session = (d, rid, w, r) => ({ d, routineIds: [rid], entries: [{ id: 'plain-bench', rid, target: { reps: r, weight: w }, sets: [{ w, r, done: true }] }] })
    await mount([planned({ rid: 'A' })], 0, { workouts: [session('2026-08-24', 'A', 60, 10), session('2026-08-26', 'B', 40, 15)] })
    expect(container.textContent).toContain('60×10')
    expect(container.textContent).not.toContain('40×15')
  })

  it('reads a pyramid as its targets, like the routine row (#367)', async () => {
    await mount([planned({ planned: { sets: 5, reps: 12 }, target: { mode: 'reps', sets: 5, reps: 12, pyramid: [12, 8, 6, 'max', 12] } })])
    expect(line()).toBe('Plan: 12 · 8 · 6 · Max · 12')
  })

  it('carries the failure mark the routine row has (QA 1.4.7)', async () => {
    await mount([planned({ target: { mode: 'reps', sets: 2, reps: 10, weight: 62.5, lastToFailure: true } })])
    expect(line()).toBe('Plan: 2 × 10(+)')
  })

  it('reads a 5/3/1 week as the rule plans it, with its TM, not the slot\'s sets (QA 1.4.7)', async () => {
    await mount([planned({
      planned: { sets: 4, reps: 8, weight: 60, tm: 100, tmU: 'kg' },
      target: { mode: 'reps', prog: 'wendler', sets: 3, reps: 5, weight: 65, tm: 100, tmU: 'kg', wk: 0, rowReps: [5, 5, 5] },
    })])
    expect(line()).toBe('Plan: 3 × 5+ · TM 100 kg')
  })

  it('is not there for an entry with no plan (freestyle, or started before plans were kept)', async () => {
    await mount([exercise('plain-bench', [false])])
    expect(container.querySelector('.planline')).toBeNull()
  })
})

describe('workout view header menu', () => {
  const openMenu = async () => {
    const btn = container.querySelector('button[aria-label="Workout options"]')
    expect(btn).toBeTruthy()
    await act(async () => { btn.dispatchEvent(new dom.Event('click', { bubbles: true })) })
    return mocks.menuSheet.mock.calls.at(-1)[0]
  }
  const item = (menu, label) => menuItemsOf(menu).find(it => it.label === label)

  // The header ⋮ now leads with "Add routine"; the layouts moved to a nested "Layout" sheet.
  const openLayout = async menu => {
    await act(async () => { item(menu, 'Layout').onClick() })
    return mocks.menuSheet.mock.calls.at(-1)[0]
  }

  it('leads with Workout settings and the three things done mid-session, folds the rest under More, Discard only while nothing is ticked (#2070, #751), then a Layout sheet with the four layouts marked current', async () => {
    await mount([exercise('plain-bench', [false])], 0, { active: { workoutView: 'list', routineIds: [] } })

    const menu = await openMenu()
    // v1.4.4: four rows on show, the once-in-a-while ones in one More fold.
    expect(menu.sections.map(g => g.more ? 'more' : g.items.filter(Boolean).map(it => it.label))).toEqual([
      ['Workout settings'], ['Pause workout', 'Add exercise', 'Add session note', 'Layout'], 'more', ['Discard workout'],
    ])
    expect(menuItemsOf({ sections: menu.sections[2].more }).map(it => it.label)).toEqual(['Add routine', 'Rename workout', 'Mark all sets done', 'Don’t count for progression'])
    // Discard ended this menu as a red trash, right where the exercise ⋯ keeps Remove exercise, and
    // got hit by mistake (#751). It is here only with nothing to lose; the Finish sheet has it always.
    expect(menuItemsOf(menu).map(it => it.label)).toEqual([
      'Workout settings', 'Pause workout', 'Add exercise', 'Add session note', 'Layout', 'Add routine', 'Rename workout', 'Mark all sets done', 'Don’t count for progression', 'Discard workout',
    ])
    expect(menuItemsOf(menu).filter(it => it.danger).map(it => it.label)).toEqual(['Discard workout'])
    expect(item(menu, 'Workout settings').sub).toBe('1:30 rest · Silent')
    expect(item(menu, 'Don’t count for progression')).toMatchObject({ sub: 'Every exercise in this workout', on: false })
    expect(item(menu, 'Layout').sub).toBe('List')

    await act(async () => { item(menu, 'Rename workout').onClick() })
    expect(mocks.renameWorkoutSheet).toHaveBeenCalled()

    const layout = await openLayout(menu)
    expect(menuItemsOf(layout).map(it => it.label)).toEqual(['Cards', 'List', 'Compact', 'Focus', 'Collapse completed exercises', 'Collapse all but the current one'])
    expect(item(layout, 'List').on).toBe(true)
    expect(item(layout, 'Cards').on).toBe(false)
  })

  describe('Discard workout in the menu (#2070)', () => {
    const sided = { w: 40, r: 10, done: false, sides: { L: { w: 20, r: 5, done: true }, R: { w: 20, r: 5, done: false } } }
    it('is gone once a set, or one side of one, is ticked, and while editing a saved workout', async () => {
      await mount([exercise('plain-bench', [true, false])])
      expect(item(await openMenu(), 'Discard workout')).toBeUndefined()
      await unmount()
      await mount([exercise('plain-bench', [], { sets: [sided] })])
      expect(item(await openMenu(), 'Discard workout')).toBeUndefined()
      await unmount()
      await mount([exercise('plain-bench', [false])], 0, { active: { editingWorkoutId: 'w9' } })
      expect(item(await openMenu(), 'Discard workout')).toBeUndefined()
    })
    it('asks first, then throws the workout away', async () => {
      await mount([exercise('plain-bench', [false])])
      const menu = await openMenu()
      await act(async () => { item(menu, 'Discard workout').onClick() })
      const ask = mocks.confirmSheet.mock.calls.at(-1)[0]
      expect(ask).toMatchObject({ title: 'Discard workout?', message: 'No set is ticked yet, so it goes without a trace.', confirmText: 'Discard', danger: true })
      expect(mocks.S.active).not.toBeNull()
      await act(async () => { ask.onConfirm() })
      expect(mocks.S.active).toBeNull()
    })
    it('a set ticked while it asked keeps the workout', async () => {
      await mount([exercise('plain-bench', [false])])
      const menu = await openMenu()
      await act(async () => { item(menu, 'Discard workout').onClick() })
      mocks.S.active.entries[0].sets[0].done = true
      await act(async () => { mocks.confirmSheet.mock.calls.at(-1)[0].onConfirm() })
      expect(mocks.S.active).not.toBeNull()
    })
  })

  it('marks Focus current in the Layout sheet when the session is in the focus view', async () => {
    await mount([exercise('plain-bench', [false])], 0, { active: { workoutView: 'focus', routineIds: [] } })

    const menu = await openMenu()
    expect(item(menu, 'Layout').sub).toBe('Focus')

    const layout = await openLayout(menu)
    expect(menuItemsOf(layout).map(it => it.label)).toEqual(['Cards', 'List', 'Compact', 'Focus'])
    expect(item(layout, 'Focus').on).toBe(true)
    expect(item(layout, 'Cards').on).toBe(false)
  })

  it('writes the layout pick onto s.active without touching the global default', async () => {
    await mount([exercise('plain-bench', [false])], 0, { workoutView: 'cards', active: { workoutView: 'cards', routineIds: [] } })

    const layout = await openLayout(await openMenu())
    await act(async () => { item(layout, 'Compact').onClick() })

    expect(mocks.S.active.workoutView).toBe('compact')
    expect(mocks.S.workoutView).toBe('cards')
  })

  it('toggles completed exercises for the running list session and can show them again', async () => {
    await mount([exercise('bench', [true]), exercise('row', [false])], 1, { active: { workoutView: 'list' } })
    let layout = await openLayout(await openMenu())
    expect(item(layout, 'Collapse completed exercises').on).toBe(false)
    await act(async () => { item(layout, 'Collapse completed exercises').onClick() })
    await rerender()
    expect(container.querySelectorAll('.wl-summary').length).toBe(1)
    expect(mocks.S.collapseCompleted).toBeUndefined()
    layout = await openLayout(await openMenu())
    expect(item(layout, 'Collapse completed exercises').on).toBe(true)
    await act(async () => { item(layout, 'Collapse completed exercises').onClick() })
    await rerender()
    expect(container.querySelector('.wl-summary')).toBeNull()
    expect(container.querySelectorAll('[role="checkbox"]').length).toBe(2)
  })

  it('only offers collapsing in layouts that show more than the current exercise', async () => {
    await mount([exercise('bench', [true])], 0, { active: { workoutView: 'cards' } })
    expect(item(await openLayout(await openMenu()), 'Collapse completed exercises')).toBeUndefined()
  })
})

describe('collapsing completed workout exercises', () => {
  const units = () => [...container.querySelectorAll('.wl-unit')]
  const setCurrent = async index => {
    const button = [...units()[index].querySelectorAll('button')].find(b => b.textContent.trim() === 'Set current')
    await act(async () => { button.dispatchEvent(new dom.Event('click', { bubbles: true })) })
    await rerender()
  }

  it.each(['list', 'compact'])('folds the current exercise in %s the moment its last set is ticked, and opens it again on a tap', async workoutView => {
    await mount([exercise('bench', [true, false]), exercise('row', [false])], 0,
      { workoutView, active: { workoutView, collapseCompleted: true } })
    const loggedBefore = structuredClone(mocks.S.active.entries[0].sets)
    await toggleSet(1)
    await rerender()
    // the marker moved on to what is left, so the finished one folded
    expect(mocks.S.active.cur).toBe(1)
    expect(units()[0].querySelector('.wl-summary')).toBeTruthy()
    expect(units()[0].querySelector('.setrow')).toBeNull()
    expect(units()[0].querySelector('.exmedia')).toBeNull()
    expect(units()[1].classList.contains('cur')).toBe(true)
    expect(units()[1].querySelector('.setrow')).toBeTruthy()
    expect(mocks.S.active.entries[0].sets).toEqual([...loggedBefore.slice(0, 1), { ...loggedBefore[1], done: true, at: expect.any(Number) }])
    // a tap on the line opens the sets again, without making it current
    const summary = units()[0].querySelector('button.wl-summary')
    expect(summary.getAttribute('aria-expanded')).toBe('false')
    await click(summary)
    expect(units()[0].querySelectorAll('.setrow').length).toBe(2)
    expect(mocks.S.active.cur).toBe(1)
    const fold = [...units()[0].querySelectorAll('button')].find(b => b.textContent.trim() === 'Fold away')
    expect(fold.getAttribute('aria-expanded')).toBe('true')
    await click(fold)
    expect(units()[0].querySelector('.wl-summary')).toBeTruthy()
    // Set current still brings it back as the one you are on
    await setCurrent(0)
    expect(units()[0].querySelectorAll('.setrow').length).toBe(2)
    // unticking and ticking again is not new progress: the marker stays
    await toggleSet(1)
    await toggleSet(1)
    await rerender()
    expect(mocks.S.active.cur).toBe(0)
  })

  it('keeps the marker where it is when collapsing is off', async () => {
    await mount([exercise('bench', [true, false]), exercise('row', [false])], 0, { active: { workoutView: 'list' } })
    await toggleSet(1)
    await rerender()
    expect(mocks.S.active.cur).toBe(0)
    expect(container.querySelector('.wl-summary')).toBeNull()
  })

  it('leaves the marker alone when the exercise finished last is not the current one', async () => {
    await mount([exercise('bench', [false]), exercise('row', [false]), exercise('squat', [false])], 2,
      { active: { workoutView: 'list', collapseCompleted: true } })
    await toggleSet(0)
    await rerender()
    expect(mocks.S.active.cur).toBe(2)
    expect(units()[0].querySelector('.wl-summary')).toBeTruthy()
  })

  it('stays on the last exercise when nothing is left, and offers the finish', async () => {
    await mount([exercise('bench', [true]), exercise('row', [false])], 1,
      { active: { workoutView: 'list', collapseCompleted: true } })
    await toggleSet(0)   // the bench is folded already, so the row's set is the only tick on screen
    await rerender()
    expect(mocks.S.active.cur).toBe(1)
    expect(mocks.workoutCompleteSheet).toHaveBeenCalledOnce()
    expect(units()[1].querySelector('.wl-summary')).toBeNull()
  })

  it('leaves completed exercises expanded unless the option is enabled', async () => {
    await mount([exercise('bench', [true]), exercise('row', [false])], 1, { workoutView: 'list' })
    expect(container.querySelector('.wl-summary')).toBeNull()
  })

  it('keeps an unfinished warm-up, one unfinished side and an empty exercise expanded', async () => {
    await mount([
      exercise('warmup', [false, true], { sets: [{ w: 20, r: 5, phase: 'warmup', done: false }, { w: 60, r: 5, done: true }] }),
      exercise('side', [false], { target: { mode: 'reps', side: true }, sets: [{ done: false, sides: { L: { done: true }, R: { done: false } } }] }),
      exercise('empty', []), exercise('current', [false]),
    ], 3, { active: { workoutView: 'list', collapseCompleted: true } })
    expect(container.querySelector('.wl-summary')).toBeNull()
  })

  it('collapses a superset only after all members are done and the group is no longer current', async () => {
    await mount([exercise('bench', [true], { sg: 'pair' }), exercise('row', [false], { sg: 'pair' }), exercise('squat', [false])], 2,
      { workoutView: 'list', active: { workoutView: 'list', collapseCompleted: true } })
    expect(units()[0].querySelector('.wl-summary')).toBeNull()
    await toggleSet(1)
    await rerender()
    expect(units()[0].querySelectorAll('.wl-summary .tag').length).toBe(2)
    await setCurrent(0)
    expect(units()[0].querySelectorAll('[role="checkbox"]').length).toBe(2)
  })

  it('treats duplicate exercise occurrences separately when restoring a running session', async () => {
    await mount([exercise('bench', [true]), exercise('bench', [false]), exercise('row', [false])], 2,
      { active: { workoutView: 'compact', collapseCompleted: true } })
    expect(units()[0].querySelector('.wl-summary')).toBeTruthy()
    expect(units()[1].querySelector('.wl-summary')).toBeNull()
  })
})

// Discord: "I use the list layout... I want to minimize/collapse completed exercises so I view
// only what I have yet to do. Not the same as hiding the exercise image."
describe('list layout: only what is left to do (Discord request, #241)', () => {
  const units = () => [...container.querySelectorAll('.wl-unit')]
  const ticks = () => [...container.querySelectorAll('[role="checkbox"]')]
  const session = () => [
    exercise('bench', [false, false]),
    exercise('fly', [false], { sg: 'pair' }), exercise('row', [false], { sg: 'pair' }),
    exercise('squat', [false]),
  ]
  // linkedom has no layout: the header ends at 120 px, the unit with `key` starts at `top`, and
  // every other unit sits above the screen.
  let realRect = null
  afterEach(() => {
    // linkedom's element classes are shared between windows: put the real one back
    if (realRect) parseHTML('<p></p>').window.Element.prototype.getBoundingClientRect = realRect
    realRect = null
  })
  // Its first open set starts `set` px into it, 50 px tall; the rest bar, when one runs, at `bar`.
  const layout = (key, top, { set = 150, bar } = {}) => {
    realRect ||= dom.Element.prototype.getBoundingClientRect
    dom.innerHeight = 800
    dom.scrollY = 0
    dom.scrollTo = vi.fn()
    if (bar) { const el = document.createElement('div'); el.id = 'timer'; document.body.appendChild(el) }
    dom.Element.prototype.getBoundingClientRect = function () {
      if (this.id === 'timer') return { top: bar, bottom: 790 }
      if (this.classList?.contains('whdr')) return { top: 0, bottom: 120 }
      if (this.classList?.contains('setrow') && this.closest('.wl-unit').dataset.unitKey === key) return { top: top + set, bottom: top + set + 50 }
      if (this.classList?.contains('wl-unit') && this.dataset.unitKey === key) return { top, bottom: top + 400 }
      return { top: -400, bottom: -100 }
    }
  }

  it('folds every finished exercise to one line as the session goes, superset included, and keeps it after a reload', async () => {
    // switched on once in Settings: the session itself never chose
    await mount(session(), 0, { workoutView: 'list', collapseCompleted: true, active: { workoutView: 'list' } })
    expect(mocks.S.active.collapseCompleted).toBeUndefined()
    await toggleSet(0)
    await toggleSet(1)
    await rerender()
    expect(units()[0].querySelector('.wl-summary')).toBeTruthy()
    expect(units()[1].classList.contains('cur')).toBe(true)
    // the superset: its first member moves the marker to its partner, the second finishes the round
    await toggleSet(0)
    await rerender()
    expect(units()[1].querySelector('.wl-summary')).toBeNull()
    await toggleSet(1)
    await rerender()
    expect(units()[1].querySelectorAll('.wl-summary .tag').length).toBe(2)
    expect(units()[2].classList.contains('cur')).toBe(true)
    // what is left is all that is open
    expect(ticks()).toHaveLength(1)
    expect(container.querySelectorAll('.wl-summary').length).toBe(2)
    // a reload (or Resume) brings the same picture back from the saved session
    const saved = structuredClone(mocks.S)
    await unmount()
    mocks.S = saved
    installDom()
    await act(async () => { root.render(React.createElement(Workout)) })
    expect(container.querySelectorAll('.wl-summary').length).toBe(2)
    expect(ticks()).toHaveLength(1)
  })

  it('brings the next exercise up when it is left low on the screen, and leaves the page alone when it is in reach', async () => {
    await mount(session(), 0, { active: { workoutView: 'list', collapseCompleted: true } })
    await flushFrame()   // the list's own open-at-current scroll
    layout('1-2', 700)
    mocks.scrollCalls.length = 0
    await toggleSet(0)
    await toggleSet(1)
    await rerender()   // the mocked store does not render by itself
    expect(mocks.scrollCalls).toHaveLength(1)
    expect(mocks.scrollCalls[0].node.dataset.unitKey).toBe('1-2')
    expect(mocks.scrollCalls[0].options).toEqual({ block: 'start', behavior: 'smooth' })

    await unmount()
    await mount(session(), 0, { active: { workoutView: 'list', collapseCompleted: true } })
    await flushFrame()
    layout('1-2', 300)
    mocks.scrollCalls.length = 0
    await toggleSet(0)
    await toggleSet(1)
    await rerender()
    expect(mocks.S.active.cur).toBe(1)
    expect(mocks.scrollCalls).toEqual([])
  })

  // QA 1.4.8: with full-size animations the next exercise landed under the header and its first set
  // under the rest bar.
  const foldFirst = async (top, opts) => {
    await mount([exercise('bench', [false]), exercise('row', [false, false])], 0, { active: { workoutView: 'list', collapseCompleted: true } })
    await flushFrame()
    layout('1', top, opts)
    mocks.scrollCalls.length = 0
    if (opts?.before) opts.before()
    await toggleSet(0)
    await rerender()
    expect(mocks.S.active.cur).toBe(1)
    return { cards: mocks.scrollCalls.length, page: dom.scrollTo.mock.calls.map(c => c[0]).filter(c => c.behavior !== 'instant') }   // instant: the anchor's
  }
  it('brings the first open set out from under the rest bar, and leaves it alone above it', async () => {
    // set at 650..700, bar at 690: with the card under the header it ends at 486
    expect(await foldFirst(300, { set: 350, bar: 690 })).toEqual({ cards: 1, page: [] })
    await unmount()
    expect(await foldFirst(300, { set: 350 })).toEqual({ cards: 0, page: [] })
    await unmount()
    // low on the screen, but its set is in view all the same: no jump
    expect(await foldFirst(500, { set: 150 })).toEqual({ cards: 0, page: [] })
  })

  it('goes past the picture when that alone fills the screen, the set just above the bar', async () => {
    // set at 900..950; 690 less 16 is where it may end
    expect(await foldFirst(300, { set: 600, bar: 690 })).toEqual({ cards: 0, page: [{ top: 950 - 674, behavior: 'smooth' }] })
  })

  it('does not pull the page from under a finger', async () => {
    const down = () => { dom.dispatchEvent(new dom.Event('pointerdown')) }
    expect(await foldFirst(700, { before: down })).toEqual({ cards: 0, page: [] })
    dom.dispatchEvent(new dom.Event('pointerup'))
    await unmount()
    expect((await foldFirst(700)).cards).toBe(1)
  })

  it('goes to the first stretch when a block is added behind a finished workout, not to a routine added midway', async () => {
    const add = async done => {
      await mount([exercise('bench', [true]), exercise('row', [done])], 1, { active: { workoutView: 'list' } })
      await flushFrame()
      layout('2', 1500)
      mocks.scrollCalls.length = 0
      mocks.S.active.entries.push(exercise('hold', [false]), exercise('hold2', [false]))
      if (done) mocks.S.active.cur = 2
      await rerender()
      return mocks.scrollCalls.map(c => c.node.dataset.unitKey)
    }
    expect(await add(true)).toEqual(['2'])
    await unmount()
    expect(await add(false)).toEqual([])
  })

  it('rings the chip of the open exercise, not of the folded one above it', async () => {
    await mount([exercise('bench', [true]), exercise('row', [false])], 1, { active: { workoutView: 'list', collapseCompleted: true } })
    await flushFrame()
    realRect ||= dom.Element.prototype.getBoundingClientRect
    dom.innerHeight = 800
    dom.Element.prototype.getBoundingClientRect = function () {
      const top = { 0: 130, 1: 250 }[this.dataset?.unitKey] ?? 0
      return { top, bottom: top + 100, height: 100 }
    }
    dom.dispatchEvent(new dom.Event('scroll'))
    await flushFrame()
    expect([...container.querySelectorAll('.wchip')].map(c => c.classList.contains('cur') || c.getAttribute('aria-current') != null)).toEqual([false, true])
  })

  it('is one switch in Settings for every session, and the Layout menu still flips it for this one', async () => {
    await mount([exercise('bench', [true]), exercise('row', [false])], 1, { collapseCompleted: true, active: { workoutView: 'list' } })
    expect(container.querySelectorAll('.wl-summary').length).toBe(1)
    await click(container.querySelector('button[aria-label="Workout options"]'))
    await act(async () => { menuItemsOf(mocks.menuSheet.mock.calls.at(-1)[0]).find(it => it.label === 'Layout').onClick() })
    const toggleItem = menuItemsOf(mocks.menuSheet.mock.calls.at(-1)[0]).find(it => it.label === 'Collapse completed exercises')
    expect(toggleItem.on).toBe(true)
    await act(async () => { toggleItem.onClick() })
    await rerender()
    expect(mocks.S.active.collapseCompleted).toBe(false)
    expect(mocks.S.collapseCompleted).toBe(true)
    expect(container.querySelector('.wl-summary')).toBeNull()
  })

  it('opens a folded exercise when its chip at the top is tapped, and scrolls to it', async () => {
    await mount([exercise('bench', [true]), exercise('row', [false])], 1, { active: { workoutView: 'list', collapseCompleted: true } })
    await flushFrame()
    mocks.scrollCalls.length = 0
    await click(container.querySelectorAll('.wchip')[0])
    expect(units()[0].querySelector('.wl-summary')).toBeNull()
    await flushFrame()
    expect(mocks.scrollCalls.at(-1).node.dataset.unitKey).toBe('0')
    expect(mocks.S.active.cur).toBe(1)
  })
})

describe('exercise chips at the top of the workout (#323)', () => {
  const chips = () => [...container.querySelectorAll('.wchip')]
  const chip = n => chips()[n - 1]
  const session = () => [exercise('bench', [true, true]), exercise('fly', [true, false], { sg: 'pair' }), exercise('row', [false], { sg: 'pair' }), exercise('squat', [false])]

  it('shows one chip per unit with its state in Cards, a superset as one, in place of "Exercise N / M"', async () => {
    await mount(session(), 3)
    expect(chips().map(c => c.className)).toEqual(['wchip done', 'wchip partial', 'wchip todo cur'])
    expect(chip(3).getAttribute('aria-current')).toBe('step')
    expect(chip(1).getAttribute('aria-current')).toBeNull()
    // test ids are not in the catalogue, so each name reads as the unknown-exercise fallback
    expect(chip(1).getAttribute('aria-label')).toMatch(/^Exercise 1: .+ \(Finished\)$/)
    expect(chip(2).getAttribute('aria-label')).toMatch(/^Superset 2: .+ \+ .+ \(Started\)$/)
    expect(chip(3).getAttribute('aria-label')).toMatch(/^Exercise 3: .+ \(Not started yet\)$/)
    expect(chip(2).querySelector('[data-icon="link"]')).toBeTruthy()
    expect(container.querySelector('nav.wchips').getAttribute('aria-label')).toBe('Exercises in this workout')
    expect(container.textContent).not.toContain('Exercise 3 / 3')
  })

  it('jumps to the tapped exercise in Cards, and only on a tap', async () => {
    await mount(session(), 3)
    await click(chip(2))
    expect(mocks.S.active.cur).toBe(1)
    await rerender()
    expect(chip(2).getAttribute('aria-current')).toBe('step')
    expect(container.querySelectorAll('.ss-card').length).toBe(1)
    // the current chip is a no-op, not a write
    const before = mocks.S
    await click(chip(2))
    expect(mocks.S).toBe(before)
  })

  it('follows the ticks: waiting, then started, then finished', async () => {
    await mount([exercise('bench', [false, false]), exercise('row', [false])], 0)
    expect(chip(1).className).toBe('wchip todo cur')
    await toggleSet(0)
    await rerender()
    expect(chip(1).className).toBe('wchip partial cur')
    await toggleSet(1)
    await rerender()
    expect(chip(1).className).toBe('wchip done cur')
    // ticking never moved the marker, so the chip did not either
    expect(mocks.S.active.cur).toBe(0)
  })

  it('switches the exercise in Focus', async () => {
    await mount(session(), 3, { active: { workoutView: 'focus' } })
    await click(chip(1))
    expect(mocks.S.active.cur).toBe(0)
    await rerender()
    expect(chip(1).getAttribute('aria-current')).toBe('step')
  })

  it.each(['list', 'compact'])('rides in the pinned header in %s and scrolls to the unit without moving Current', async workoutView => {
    await mount(session(), 0, { active: { workoutView } })
    expect(container.querySelector('.whdr .wchips')).toBeTruthy()
    await flushFrame()   // the list's own open-at-current scroll
    mocks.scrollCalls.length = 0
    mocks.headerHeight = 150
    await click(chip(3))
    expect(mocks.scrollCalls).toEqual([])   // waits for the frame, like opening the list
    await flushFrame()
    expect(mocks.scrollCalls).toHaveLength(1)
    expect(mocks.scrollCalls[0].node.dataset.unitKey).toBe('3')
    expect(mocks.scrollCalls[0].options).toEqual({ block: 'start', behavior: 'smooth' })
    expect(container.querySelector('.workout-list').style.getPropertyValue('--whdr-h')).toBe('150px')
    expect(mocks.S.active.cur).toBe(0)
  })

  it('jumps without the glide when the system asks for less motion', async () => {
    await mount(session(), 0, { active: { workoutView: 'list' } })
    dom.matchMedia = q => ({ matches: q.includes('reduce') })
    await flushFrame()
    mocks.scrollCalls.length = 0
    await click(chip(2))
    await flushFrame()
    expect(mocks.scrollCalls[0].options).toEqual({ block: 'start' })
  })

  it('goes away with its switch, and the old line comes back', async () => {
    await mount(session(), 3, { wc: { exerciseChips: false } })
    expect(container.querySelector('.wchips')).toBeNull()
    expect(container.textContent).toContain('Exercise 3 / 3')
    await unmount()
    await mount(session(), 0, { wc: { exerciseChips: false }, active: { workoutView: 'list' } })
    expect(container.querySelector('.wchips')).toBeNull()
  })

  it('has nothing to show in an empty freestyle session', async () => {
    await mount([], 0)
    expect(container.querySelector('.wchips')).toBeNull()
  })
})

describe('workout controls: the more menu and the set menu', () => {
  const lastMenu = () => mocks.menuSheet.mock.calls.at(-1)[0]
  const item = label => menuItemsOf(lastMenu()).find(it => it.label === label)

  it('shows one More button per exercise and no legacy button rows by default', async () => {
    await mount([exercise('plain-bench', [false]), exercise('plain-row', [false])])
    expect(container.querySelector('button[aria-label="More options"]')).toBeTruthy()
    for (const label of ['Move up', 'Swap exercise']) expect(container.querySelector(`button[aria-label="${label}"]`)).toBeNull()
    expect([...container.querySelectorAll('button')].some(b => b.textContent.trim() === 'Remove exercise')).toBe(false)
    expect([...container.querySelectorAll('button')].some(b => b.textContent.trim() === '+ Drop')).toBe(false)
    expect([...container.querySelectorAll('button')].some(b => b.textContent.trim() === 'Add set')).toBe(true)
  })

  it('routes swap, move, remove, warm-up and details through the More menu of that exercise', async () => {
    await mount([exercise('plain-bench', [false]), exercise('plain-row', [false])], 0)
    await act(async () => { container.querySelector('button[aria-label="More options"]').dispatchEvent(new dom.Event('click', { bubbles: true })) })
    expect(mocks.menuSheet).toHaveBeenCalledOnce()
    expect(menuItemsOf(lastMenu()).map(it => it.label)).toEqual(expect.arrayContaining([
      'Add note', 'How to do it', 'Add warm-up set', 'Make superset with next', 'Swap exercise', 'Move up', 'Move down', 'Remove exercise',
    ]))
    expect(item('Move up').disabled).toBe(true)
    expect(item('Move down').disabled).toBe(false)
    expect(item('Remove exercise').danger).toBe(true)

    item('Swap exercise').onClick()
    expect(mocks.swapActiveWorkoutExercise).toHaveBeenCalledWith(0)

    await act(async () => { item('Add warm-up set').onClick() })
    expect(mocks.S.active.entries[0].sets.some(s => s.phase === 'warmup' || s.warmup)).toBe(true)

    await act(async () => { item('Remove exercise').onClick() })
    expect(mocks.confirmSheet).toHaveBeenCalled()
  })

  it('adds an in-session warm-up at the bar, never under it', async () => {
    const bench = exercise('0025', [false], { target: { mode: 'reps', reps: 10, weight: 55 }, sets: [{ w: 55, r: 10, done: false }] })
    await mount([bench], 0, { unit: 'lb' })
    await act(async () => { container.querySelector('button[aria-label="More options"]').dispatchEvent(new dom.Event('click', { bubbles: true })) })
    await act(async () => { item('Add warm-up set').onClick() })
    expect(mocks.S.active.entries[0].sets.map(s => s.w)).toEqual([45, 55])
    // added by hand, so it is part of your setup (#525)
    expect(mocks.S.active.entries[0].sets.map(s => s.edited)).toEqual([true, undefined])
  })

  // Move down on a superset member's More menu moved the whole superset and left the member next
  // to the same partner (#377 reports it in the routine editor). It now swaps inside the superset.
  it('moves a superset member inside its superset from that member\'s More menu', async () => {
    await mount([
      exercise('bench', [true]),
      exercise('pull-up', [false], { sg: 'm' }),
      exercise('leg-raise', [false], { sg: 'm' }),
      exercise('plank', [false], { sg: 'm' }),
    ], 1)
    const more = container.querySelector('.ss-ex[data-exidx="2"] button[aria-label^="More options, "]')
    expect(more).toBeTruthy()
    await act(async () => { more.dispatchEvent(new dom.Event('click', { bubbles: true })) })
    expect(item('Move up').disabled).toBe(false)
    expect(item('Move down').disabled).toBe(false)
    await act(async () => { item('Move down').onClick() })

    expect(mocks.S.active.entries.map(entry => entry.id)).toEqual(['bench', 'pull-up', 'plank', 'leg-raise'])
    expect(mocks.S.active.entries.slice(1).map(entry => entry.sg)).toEqual(['m', 'm', 'm'])
    expect(mocks.S.active.entries[mocks.S.active.cur].id).toBe('pull-up')
  })

  // A move reorders the entries, and two things the screen keeps by index have to follow their
  // exercise: the running rest (timer.forIdx) and how many sets of each exercise have already
  // counted as progress (the mark a tick is compared against to tell new work from a re-check).
  const openMore = async exIdx => {
    const more = container.querySelector(`.ss-ex[data-exidx="${exIdx}"] button[aria-label^="More options, "]`)
      || container.querySelector('button[aria-label="More options"]')
    await act(async () => { more.dispatchEvent(new dom.Event('click', { bubbles: true })) })
  }
  const restFor = forIdx => ({ left: 60, total: 60, endsAt: Date.now() + 60_000, forIdx, kind: 'set' })

  it('a member swap during a rest hands the rest to the moved exercise\'s new place', async () => {
    await mount([
      exercise('bench', [true]),
      exercise('pull-up', [true, false], { sg: 'm' }),
      exercise('leg-raise', [true, false], { sg: 'm' }),
      exercise('plank', [false, false], { sg: 'm' }),
    ], 1)
    mocks.timer = restFor(2)
    await openMore(2)
    await act(async () => { item('Move down').onClick() })

    expect(mocks.S.active.entries.map(entry => entry.id)).toEqual(['bench', 'pull-up', 'plank', 'leg-raise'])
    expect(mocks.timer.forIdx).toBe(3)
    expect(mocks.S.active.entries[mocks.timer.forIdx].id).toBe('leg-raise')
    expect(mocks.timer.endsAt).toBeGreaterThan(Date.now())
    expect(mocks.stopRest).not.toHaveBeenCalled()
  })

  it('a whole-superset move during a rest hands the rest to the resting exercise\'s new place', async () => {
    await mount([
      exercise('bench', [true, false]),
      exercise('pull-up', [false], { sg: 'm' }),
      exercise('leg-raise', [false], { sg: 'm' }),
    ], 1)
    mocks.timer = restFor(0)
    await openMore(1)
    await act(async () => { item('Move up').onClick() })

    expect(mocks.S.active.entries.map(entry => entry.id)).toEqual(['pull-up', 'leg-raise', 'bench'])
    expect(mocks.timer.forIdx).toBe(2)
    expect(mocks.S.active.entries[mocks.timer.forIdx].id).toBe('bench')
  })

  it('a member swap keeps each exercise\'s counted sets with it, so its next tick still counts', async () => {
    // pull-up has two sets counted, leg-raise none. After the swap, the leg raise's first tick
    // is new work and moves on through the superset; read against the pull-up's two it would be
    // taken for a re-check and go nowhere.
    await mount([
      exercise('bench', [true]),
      exercise('pull-up', [true, true, false], { sg: 'm' }),
      exercise('leg-raise', [false, false, false], { sg: 'm' }),
      exercise('plank', [false, false, false], { sg: 'm' }),
    ], 1)
    await openMore(1)
    await act(async () => { item('Move down').onClick() })
    expect(mocks.S.active.entries.map(entry => entry.id)).toEqual(['bench', 'leg-raise', 'pull-up', 'plank'])
    expect(mocks.S.active.cur).toBe(1)

    const tick = container.querySelector('.ss-ex[data-exidx="1"] [role="checkbox"]')
    await act(async () => { tick.dispatchEvent(new dom.Event('click', { bubbles: true })) })
    expect(mocks.S.active.entries[1].sets.filter(set => set.done)).toHaveLength(1)
    expect(mocks.S.active.cur).toBe(2)
  })

  it('opens the exercise history sheet from the More menu, for the tapped exercise', async () => {
    // the screen shows one exercise at a time, so "the tapped exercise" is the current one
    await mount([exercise('plain-bench', [false]), exercise('plain-row', [false])], 1)
    await act(async () => { container.querySelector('button[aria-label="More options"]').dispatchEvent(new dom.Event('click', { bubbles: true })) })
    const history = item('History')
    expect(history.icon).toBe('history')
    history.onClick()
    expect(mocks.exerciseHistorySheet).toHaveBeenCalledWith('plain-row')
  })

  // #532: the rest after a timed exercise's last set runs out, and the next exercise comes up.
  it('after the last hold\'s rest runs out, Cards moves on to the next exercise; weighted work waits', async () => {
    const plank = exercise('plain-plank', [true, true], { target: { mode: 'time', sec: 30 } })
    await mount([plank, exercise('plain-row', [false])], 0)
    mocks.timer = { ready: true, left: 0, forIdx: 0, endsAt: 123 }
    await rerender()
    expect(mocks.S.active.cur).toBe(1)
    await unmount()
    mocks.timer = null
    // weighted work with "Next exercise when the rest ends" switched off stays where it is
    await mount([exercise('plain-bench', [true, true]), exercise('plain-row', [false])], 0, { autoNextExercise: false })
    mocks.timer = { ready: true, left: 0, forIdx: 0, endsAt: 124 }
    await rerender()
    expect(mocks.S.active.cur).toBe(0)
    mocks.timer = null
  })

  // #1017: "Next exercise when the rest ends" does the same for weighted work, not mid-superset.
  // On unless switched off (#1149): lifters expect the app to move on after the last set.
  it('by default weighted work moves on too; a running rest or the last exercise does not', async () => {
    await mount([exercise('plain-bench', [true, true]), exercise('plain-row', [false])], 0)
    mocks.timer = { ready: true, left: 0, forIdx: 0, endsAt: 125 }
    await rerender()
    expect(mocks.S.active.cur).toBe(1)
    await unmount()
    // the rest still running: nothing yet
    mocks.timer = { ready: false, left: 30, forIdx: 0, endsAt: 126 }
    await mount([exercise('plain-bench', [true, true]), exercise('plain-row', [false])], 0, { autoNextExercise: true })
    await rerender()
    expect(mocks.S.active.cur).toBe(0)
    await unmount()
    // the exercise not finished yet: the rest between its sets stays on it
    mocks.timer = { ready: true, left: 0, forIdx: 0, endsAt: 127 }
    await mount([exercise('plain-bench', [true, false]), exercise('plain-row', [false])], 0, { autoNextExercise: true })
    await rerender()
    expect(mocks.S.active.cur).toBe(0)
    mocks.timer = null
  })

  // #1360: "Right away" brings it up with the last set, the rest still counting.
  describe('Next exercise comes up: Right away', () => {
    const two = () => [exercise('plain-bench', [true, false], { asked: true }), exercise('plain-row', [false])]
    it('moves on with the last set in Cards, and the rest belongs to the set just done', async () => {
      await mount(two(), 0, { autoNextNow: true })
      await toggleSet(1)
      expect(mocks.S.active.cur).toBe(1)
      expect(mocks.startRest).toHaveBeenCalledWith(90, 0, expect.objectContaining({ forSet: 1 }))
    })
    it('not in the list, not before the last set, and not by default', async () => {
      await mount(two(), 0, { autoNextNow: true, active: { workoutView: 'list' } })
      await toggleSet(1)
      expect(mocks.S.active.cur).toBe(0)
      await unmount()
      await mount([exercise('plain-bench', [false, false], { asked: true }), exercise('plain-row', [false])], 0, { autoNextNow: true })
      await toggleSet(0)
      expect(mocks.S.active.cur).toBe(0)
      await unmount()
      await mount(two(), 0)
      await toggleSet(1)
      expect(mocks.S.active.cur).toBe(0)
    })
    it('Focus goes one exercise on, never two; switched off it stays', async () => {
      const three = () => [...two(), exercise('plain-curl', [false])]
      await mount(three(), 0, { autoNextNow: true, active: { workoutView: 'focus' } })
      await click(buttonNamed('Complete set'))
      expect(mocks.S.active.cur).toBe(1)
      await unmount()
      await mount(three(), 0, { autoNextExercise: false, active: { workoutView: 'focus' } })
      await click(buttonNamed('Complete set'))
      expect(mocks.S.active.cur).toBe(0)
    })
  })

  // #2063: ticking a superset member mid-round starts no rest, so a finished one does not count on.
  it('a set ticked inside a superset round closes a rest that already ran out', async () => {
    mocks.timer = { ready: true, left: 0, forIdx: 1, endsAt: 130 }
    await mount([exercise('superset-a', [false, false], { sg: 'g', asked: true }), exercise('superset-b', [false, false], { sg: 'g', asked: true })])
    mocks.stopRest.mockClear()
    await toggleSet(0)
    expect(mocks.stopRest).toHaveBeenCalled()
    expect(mocks.startRest).not.toHaveBeenCalled()
    mocks.timer = null
  })

  // #523: "Skip completed exercises" makes Next hop over a finished exercise in Cards.
  it('with skip completed on, Next hops over a finished exercise; off, it steps to it', async () => {
    const three = () => [exercise('plain-bench', [false]), exercise('plain-row', [true, true]), exercise('plain-curl', [false])]
    await mount(three(), 0, { skipCompleted: true })
    await pressNext()
    expect(mocks.S.active.cur).toBe(2)
    await unmount()
    await mount(three(), 0)
    await pressNext()
    expect(mocks.S.active.cur).toBe(1)
  })

  it('opens a per-set menu from the set number with drop, burst and remove', async () => {
    await mount([exercise('plain-bench', [false, false])])
    await act(async () => { container.querySelector('button[aria-label="Set 2"]').dispatchEvent(new dom.Event('click', { bubbles: true })) })
    expect(menuItemsOf(lastMenu()).map(it => it.label)).toEqual(['Taken to failure', 'Drop set', 'Rest-pause burst', 'Copy this set', 'Film this set', 'Note', 'Make it a warm-up set', 'Tempo', 'Rest after this set', 'Colour tag', 'Remove this set'])
    expect(item('Make it a warm-up set').icon).toBe('sunrise')

    await act(async () => { item('Drop set').onClick() })
    expect(mocks.S.active.entries[0].sets[1].drops?.length).toBe(1)

    await act(async () => { container.querySelector('button[aria-label="Set 2"]').dispatchEvent(new dom.Event('click', { bubbles: true })) })
    await act(async () => { item('Remove this set').onClick() })
    expect(mocks.S.active.entries[0].sets.length).toBe(1)
  })

  it('rates a timed hold in RPE from its set menu too', async () => {
    await mount([exercise('plain-plank', [false], {
      target: { mode: 'time', sec: 60 },
      sets: [{ sec: 60, done: true }],
    })], 0, { effort: 'rir' })
    await act(async () => { container.querySelector('button[aria-label="Set 1"]').dispatchEvent(new dom.Event('click', { bubbles: true })) })
    expect(item('Taken to failure')).toBeTruthy()
    await act(async () => { item('How hard it felt').onClick() })
    const [scale, value, onPick, opts] = mocks.effortPickerSheet.mock.calls.at(-1)
    expect([scale, value, opts]).toEqual(['rpe', null, { cardio: true }])
    await act(async () => { onPick(8) })
    expect(mocks.S.active.entries[0].sets[0]).toMatchObject({ rpe: 8, sec: 60 })
  })

  // Cardio effort (Discord thehypetrainhobo): the third column stays the incline, so the rating
  // sits in the set menu, RPE only, and lands on the row as `rpe` for the fatigue model.
  it('rates a cardio row in RPE from its set menu, whatever the profile logs', async () => {
    await mount([exercise('plain-treadmill', [false], {
      target: { mode: 'cardio', min: 30, speed: 5 },
      sets: [{ min: 30, speed: 5, done: true }],
    })], 0, { effort: 'rir' })
    const openSet = async () => { await act(async () => { container.querySelector('button[aria-label="Set 1"]').dispatchEvent(new dom.Event('click', { bubbles: true })) }) }
    await openSet()
    expect(item('Taken to failure')).toBeUndefined()
    expect(item('How hard it felt').sub).toBe('Not rated yet')
    mocks.effortPickerSheet.mockClear()
    await act(async () => { item('How hard it felt').onClick() })
    const [scale, value, onPick, opts] = mocks.effortPickerSheet.mock.calls.at(-1)
    expect([scale, value, opts]).toEqual(['rpe', null, { cardio: true }])
    await act(async () => { onPick(6) })
    expect(mocks.S.active.entries[0].sets[0]).toMatchObject({ rpe: 6, done: true })
    expect('rir' in mocks.S.active.entries[0].sets[0]).toBe(false)
    await rerender()
    await openSet()
    expect(item('How hard it felt').sub).toBe('RPE 6')
    // Cleared, the key goes again.
    await act(async () => { item('How hard it felt').onClick() })
    await act(async () => { mocks.effortPickerSheet.mock.calls.at(-1)[2](null) })
    expect('rpe' in mocks.S.active.entries[0].sets[0]).toBe(false)
  })

  // Q5: the same rating as a chip on the row, so nobody has to know about the set menu.
  it('shows a cardio row\'s effort as a chip: "Rate it", then "RPE 6" in its colour, off with the Effort module', async () => {
    const tread = () => [exercise('plain-treadmill', [false], { target: { mode: 'cardio', min: 30, speed: 5 }, sets: [{ min: 30, speed: 5, done: false }] })]
    await mount(tread(), 0)
    const chip = () => container.querySelector('.cardio-eff')
    expect(chip().textContent).toBe('Rate it')
    expect(chip().getAttribute('aria-label')).toBe('Rate how hard it felt')
    mocks.effortPickerSheet.mockClear()
    await act(async () => { chip().dispatchEvent(new dom.Event('click', { bubbles: true })) })
    const [scale, value, onPick, opts] = mocks.effortPickerSheet.mock.calls.at(-1)
    expect([scale, value, opts]).toEqual(['rpe', null, { cardio: true }])
    await act(async () => { onPick(6) })
    await rerender()
    expect(mocks.S.active.entries[0].sets[0].rpe).toBe(6)
    expect(chip().textContent).toBe('RPE 6')
    expect(chip().classList.contains('on')).toBe(true)
    expect(chip().style.getPropertyValue('--eff')).not.toBe('')
    await unmount()
    await mount(tread(), 0, { modules: { effort: false } })
    expect(chip()).toBeNull()
  })

  it('puts no effort chip on a lift or a cardio warm-up', async () => {
    await mount([exercise('plain-bench', [false])])
    expect(container.querySelector('.cardio-eff')).toBeNull()
  })

  it('rates cardio from the focus card\'s chip too, also after the set is done', async () => {
    await mount([exercise('plain-treadmill', [false], { target: { mode: 'cardio', min: 20, speed: 8 }, sets: [{ min: 20, speed: 8, done: true }] })], 0, { active: { workoutView: 'focus' } })
    const chip = container.querySelector('.focus-cardio-eff .cardio-eff')
    expect(chip.disabled).toBe(false)
    await act(async () => { chip.dispatchEvent(new dom.Event('click', { bubbles: true })) })
    await act(async () => { mocks.effortPickerSheet.mock.calls.at(-1)[2](8) })
    expect(mocks.S.active.entries[0].sets[0].rpe).toBe(8)
  })

  it('offers no effort row on a lift, where the column already does it', async () => {
    await mount([exercise('plain-bench', [false])])
    await act(async () => { container.querySelector('button[aria-label="Set 1"]').dispatchEvent(new dom.Event('click', { bubbles: true })) })
    expect(item('How hard it felt')).toBeUndefined()
  })

  // #609: one set's rest, from its menu, this session only.
  it('gives one set its own rest: No timer, a picked time, and back to the default', async () => {
    await mount([exercise('ramped-squat', [false, false, false, false], {
      target: { mode: 'reps', reps: 6, weight: 125, bodyweight: false, restSec: 150 },
      sets: [{ w: 125, r: 6, done: false }, { w: 125, r: 6, done: false }, { w: 125, r: 6, done: false }, { w: 125, r: 6, done: false }],
    })])
    const openSet = async label => { await act(async () => { container.querySelector(`button[aria-label="${label}"]`).dispatchEvent(new dom.Event('click', { bubbles: true })) }) }
    await openSet('Set 1')
    expect(item('Rest after this set').sub).toBe('Default (2:30)')
    await act(async () => { item('Rest after this set').onClick() })
    expect(menuItemsOf(lastMenu()).map(it => it.label)).toEqual(['Default (2:30)', 'No timer', 'Pick a time'])
    await act(async () => { item('No timer').onClick() })
    expect(mocks.S.active.entries[0].sets[0].restSec).toBe(0)

    await openSet('Set 2')
    await act(async () => { item('Rest after this set').onClick() })
    await act(async () => { item('Pick a time').onClick() })
    const wheel = mocks.durationSheet.mock.calls.at(-1)[0]
    expect(wheel).toMatchObject({ title: 'Rest after this set', value: 150, off: 'No timer' })
    await act(async () => { wheel.onDone(240) })
    expect(mocks.S.active.entries[0].sets[1].restSec).toBe(240)
    await rerender()
    await openSet('Set 2')
    expect(item('Rest after this set').sub).toBe('4:00')

    // The flow rests what the set says; an untouched set rests the exercise's rest.
    await toggleSet(0)
    expect(mocks.startRest).toHaveBeenLastCalledWith(0, 0, expect.objectContaining({ forSet: 0 }))
    await toggleSet(1)
    expect(mocks.startRest).toHaveBeenLastCalledWith(240, 0, expect.objectContaining({ forSet: 1 }))
    await toggleSet(2)
    expect(mocks.startRest).toHaveBeenLastCalledWith(150, 0, expect.objectContaining({ forSet: 2 }))

    // Default takes it away again.
    await openSet('Set 2')
    await act(async () => { item('Rest after this set').onClick() })
    await act(async () => { item('Default (2:30)').onClick() })
    expect('restSec' in mocks.S.active.entries[0].sets[1]).toBe(false)
  })

  it('has no set rest in the editor of a saved workout', async () => {
    await mount([exercise('plain-bench', [true, true])], 0, { active: { editingWorkoutId: 'saved' } })
    await act(async () => { container.querySelector('button[aria-label="Set 1"]').dispatchEvent(new dom.Event('click', { bubbles: true })) })
    expect(item('Rest after this set')).toBeFalsy()
  })

  it('marks a set as taken to failure from its menu, with an F on its number, and back', async () => {
    await mount([exercise('plain-bench', [false, false])])
    const openSet = async label => { await act(async () => { container.querySelector(`button[aria-label="${label}"]`).dispatchEvent(new dom.Event('click', { bubbles: true })) }) }
    await openSet('Set 2')
    expect(item('Taken to failure').on).toBe(false)
    await act(async () => { item('Taken to failure').onClick() })
    expect(mocks.S.active.entries[0].sets[1].failure).toBe(true)
    expect(mocks.S.active.entries[0].sets[0].failure).toBeUndefined()
    await rerender()
    const n = container.querySelector('button[aria-label="Set 2, Taken to failure"]')
    expect(n.querySelector('.failmark').textContent).toBe('F')
    await openSet('Set 2, Taken to failure')
    expect(item('Taken to failure').on).toBe(true)
    await act(async () => { item('Taken to failure').onClick() })
    expect('failure' in mocks.S.active.entries[0].sets[1]).toBe(false)
  })

  it('makes a work set a warm-up and back, and keeps one work set', async () => {
    await mount([exercise('plain-bench', [true, false])])
    // a warm-up's number button is "Set 1" too, so rows are picked by position
    const openSet = async k => { await act(async () => { container.querySelectorAll('button.n')[k].dispatchEvent(new dom.Event('click', { bubbles: true })) }) }
    await openSet(1)
    await act(async () => { item('Make it a warm-up set').onClick() })
    const sets = () => mocks.S.active.entries[0].sets
    // moved in front of the work sets, in the shape Add warm-up set gives one
    expect(sets()[0]).toEqual({ w: 60, r: 5, done: false, phase: 'warmup', warmup: true, edited: true })
    expect(isWarmupRow(sets()[1])).toBe(false)
    // the last work set cannot become one too
    await rerender()
    await openSet(1)
    expect(item('Make it a warm-up set')).toBeUndefined()
    // and a warm-up counts as a working set again
    await openSet(0)
    expect(lastMenu().title).toBe('Warm-up')
    await act(async () => { item('Count it as a working set').onClick() })
    expect(sets().every(x => !isWarmupRow(x))).toBe(true)
    expect(sets()[0]).toEqual({ w: 60, r: 5, done: false })
  })

  // #575: a per-side exercise's set menu had no "Make it a warm-up set".
  it('makes a per-side set a warm-up and back, both sides kept', async () => {
    const side = (l, r) => ({ w: 20, r: l + r, done: false, sides: { L: { w: 20, r: l, done: false }, R: { w: 20, r: r, done: false } } })
    await mount([{ id: 'plain-lunge', target: { mode: 'reps', reps: 10, weight: 20, side: true }, sets: [side(5, 5), side(4, 6)] }])
    const openSet = async k => { await act(async () => { container.querySelectorAll('button.n')[k].dispatchEvent(new dom.Event('click', { bubbles: true })) }) }
    await openSet(1)
    await act(async () => { item('Make it a warm-up set').onClick() })
    const sets = () => mocks.S.active.entries[0].sets
    expect(isWarmupRow(sets()[0])).toBe(true)
    expect(sets()[0].sides).toEqual({ L: { w: 20, r: 4, done: false }, R: { w: 20, r: 6, done: false } })
    await rerender()
    await openSet(0)
    await act(async () => { item('Count it as a working set').onClick() })
    expect(sets().every(x => !isWarmupRow(x))).toBe(true)
    expect(sets()[0].sides).toEqual({ L: { w: 20, r: 4, done: false }, R: { w: 20, r: 6, done: false } })
  })

  it('brings the legacy button rows back per switch', async () => {
    await mount([exercise('plain-bench', [false]), exercise('plain-row', [false])], 0, {
      wc: { setShortcuts: true, pairButtons: true, exerciseButtons: true },
    })
    const labels = [...container.querySelectorAll('button')].map(b => b.textContent.trim())
    expect(labels).toEqual(expect.arrayContaining(['+ Drop', 'Add warm-up set', 'Remove set', 'Make superset with next', 'Move up', 'Swap exercise', 'Remove exercise']))
  })

  it('drops the +/- buttons when steppers are off and keeps the number field', async () => {
    await mount([exercise('plain-bench', [false])], 0, { wc: { steppers: false } })
    expect([...container.querySelectorAll('.setrow .stp button')].filter(b => /Increase|Decrease/.test(b.getAttribute('aria-label') || ''))).toHaveLength(0)
    expect(container.querySelector('.setrow .stp.plain .num')).toBeTruthy()
  })
})

// Rating a set's effort concludes it (issue #64): picking an RIR/RPE value ticks the set and
// starts the rest timer, so you don't confirm a finished set twice.
describe('effort rating auto-ends the set', () => {
  // Open the effort picker for set `index` and return the onPick callback the cell handed it.
  async function openEffortPicker(index = 0) {
    const cell = container.querySelectorAll('.setrow .effcell.is-empty, .setrow .effcell-stp .val')[index]
    expect(cell).toBeTruthy()
    await act(async () => { cell.dispatchEvent(new dom.Event('click', { bubbles: true })) })
    const call = mocks.effortPickerSheet.mock.calls.at(-1)
    expect(call?.[2]).toEqual(expect.any(Function))
    return call[2]
  }

  it('ticks the set and starts the rest timer when a rating is picked', async () => {
    await mount([exercise('plain-bench', [false, false])], 0, { effort: 'rir' })
    const onPick = await openEffortPicker(0)

    await act(async () => { onPick(2) })

    expect(mocks.S.active.entries[0].sets[0].rir).toBe(2)
    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
  })

  it('does not re-toggle a set that is already done — a rating change leaves it done', async () => {
    await mount([exercise('plain-bench', [true, false])], 0, { effort: 'rir' })
    const onPick = await openEffortPicker(0)

    await act(async () => { onPick(1) })

    expect(mocks.S.active.entries[0].sets[0].rir).toBe(1)
    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)   // stays done, not toggled off
    // No rest timer for a re-rate of already-finished work (would have been the "recheck" path).
    expect(mocks.startRest).not.toHaveBeenCalled()
  })

  it('clearing a rating never un-ticks the set — ending a set stays a manual undo', async () => {
    await mount([exercise('plain-bench', [false]), exercise('next', [false])], 0, { effort: 'rir' })
    const onPick = await openEffortPicker(0)

    await act(async () => { onPick(3) })          // rate → done
    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)

    await act(async () => { onPick(null) })        // clear the number
    expect(mocks.S.active.entries[0].sets[0].rir).toBeUndefined()
    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)   // still done
  })
})

describe('per-side effort completion', () => {
  it.each(['rir', 'rpe'])('completes only the rated side for %s and keeps undo explicit', async scale => {
    const side = () => ({ w: 20, r: 8, done: false })
    await mount([exercise('plain-bench', [false], {
      target: { mode: 'reps', side: true, reps: 16, weight: 20, bodyweight: false },
      sets: [
        { w: 20, r: 16, done: false, sides: { L: side(), R: side() } },
        { w: 20, r: 16, done: false, sides: { L: side(), R: side() } },
      ],
    })], 0, { effort: scale })
    const cells = container.querySelectorAll('.side-rows .effcell.is-empty')
    await act(async () => { cells[0].dispatchEvent(new dom.Event('click', { bubbles: true })) })
    const leftPick = mocks.effortPickerSheet.mock.calls.at(-1)[2]
    await act(async () => { leftPick(scale === 'rir' ? 2 : 8) })
    let set = mocks.S.active.entries[0].sets[0]
    expect(set.sides.L.done).toBe(true)
    expect(set.sides.R.done).toBe(false)
    expect(set.done).toBe(false)
    expect(mocks.startRest).not.toHaveBeenCalled()
    await act(async () => { leftPick(3); leftPick(null) })
    expect(mocks.S.active.entries[0].sets[0].sides.L.done).toBe(true)
    expect(mocks.S.active.entries[0].sets[0].sides.L[scale]).toBeUndefined()
    await act(async () => { cells[1].dispatchEvent(new dom.Event('click', { bubbles: true })) })
    const rightPick = mocks.effortPickerSheet.mock.calls.at(-1)[2]
    await act(async () => { rightPick(scale === 'rir' ? 0 : 10) })
    set = mocks.S.active.entries[0].sets[0]
    expect(set.done).toBe(true)
    expect(mocks.startRest).toHaveBeenCalledWith(90, expect.any(Number), expect.objectContaining({ forSet: expect.any(Number) }))
    const calls = mocks.startRest.mock.calls.length
    await act(async () => { rightPick(1) })
    expect(set.sides.R.done).toBe(true)
    expect(mocks.startRest).toHaveBeenCalledTimes(calls)
  })
})

// QA C9: custom exercises store their target as a muscle-map id ("gluteal"); the tag under the
// exercise name has to show the same label the detail sheet does (Glutes), not the raw id.
describe('Workout exercise tags', () => {
  it('names a custom exercise\'s target muscle by its display name', async () => {
    const { registerCustom } = await import('../lib/exercises.ts')
    registerCustom([{ id: 'cqa1', n: 'QA Custom Thrust', bp: 'upper legs', eq: 'barbell', custom: true, tg: 'gluteal', sm: [], primaries: ['gluteal'], secondaries: [], muscleGroups: ['gluteal'] }])
    try {
      await mount([exercise('cqa1', [false])])
      const tags = [...container.querySelectorAll('.tag')].map(tag => tag.textContent.trim())
      expect(tags).toContain('Glutes')
      expect(tags).not.toContain('gluteal')
    } finally { registerCustom([]) }
  })

  // The cardio target "cardiovascular system" is a translated key of its own; mapping it through
  // MUSCLE_NAME must not turn "Herz-Kreislauf" back into English for every built-in cardio exercise.
  it('keeps the cardio target translated (burpee, de)', async () => {
    const { _setLangState } = await import('../lib/i18n-core.ts')
    const { default: de } = await import('../locales/de.js')
    _setLangState('de', de, null, null)
    try {
      await mount([exercise('1160', [false])])
      const tags = [...container.querySelectorAll('.tag')].map(tag => tag.textContent.trim())
      expect(tags).toContain('Herz-Kreislauf')
      expect(tags).not.toContain('Cardiovascular system')
    } finally { _setLangState('en', null, null, null) }
  })
})

describe('set-row column header', () => {
  // A screen reader lands on the number fields and the +/- buttons without seeing the column
  // header above them: each field carries the header's name, and its stepper is a named group.
  it('names every weight and reps field after its column', async () => {
    await mount([exercise('plain-bench', [false, false])])
    const row = container.querySelector('.setrow')
    const fields = [...row.querySelectorAll('input.num')]
    expect(fields.length).toBe(2)
    // With the set in front, since every row has the same two fields (P4).
    expect(fields[0].getAttribute('aria-label')).toMatch(/^Set 1: Weight/)
    expect(fields[1].getAttribute('aria-label')).toBe('Set 1: Reps')
    for (const f of fields) {
      const group = f.closest('.stp')
      expect(group.getAttribute('role')).toBe('group')
      expect(group.getAttribute('aria-label')).toBe(f.getAttribute('aria-label'))
    }
  })
  // P4 (1.4.5): a row's steppers, fields, effort cell and tick all repeat down the sets, so each
  // says its set, and a warm-up says "Warm-up 1" instead of sharing "Set 1" with the first work set.
  const namesIn = root => [...root.querySelectorAll('button, input, [role="checkbox"]')]
    .filter(el => !el.closest('[inert], [aria-hidden="true"]'))
    .map(el => `${el.getAttribute('role') || el.tagName.toLowerCase()}|${el.getAttribute('aria-label') || el.textContent.trim()}`)
  const repeated = names => [...new Set(names.filter((n, i) => names.indexOf(n) !== i))]
  it('gives every control of every set row a name of its own', async () => {
    await mount([exercise('plain-bench', [false, false, false], {
      sets: [{ w: 30, r: 5, done: false, warmup: true }, { w: 60, r: 5, done: false, rir: 2 }, { w: 60, r: 5, done: false }, { w: 60, r: 5, done: false }],
    })], 0, { effort: 'rir' })
    const card = container.querySelector('.setrow').closest('.card')
    const names = namesIn(card)
    expect(repeated(names)).toEqual([])
    expect(names).toEqual(expect.arrayContaining([
      'button|Warm-up 1', 'input|Warm-up 1: Reps', 'checkbox|Warm-up 1: Done',
      'button|Set 1', 'button|Set 1: Reps: Decrease', 'input|Set 1: Reps', 'button|Set 1: Reps: Increase', 'checkbox|Set 1 done',
      'button|Set 2: RIR', 'button|Set 3: RIR', 'checkbox|Set 3 done',
    ]))
    expect(names.some(n => /^button\|Set 1: Weight \(kg\): Increase$/.test(n))).toBe(true)
    // What is on screen did not change: the empty effort cell still reads "RIR".
    expect([...card.querySelectorAll('.effcell.is-empty')].map(b => b.textContent)).toEqual(['RIR', 'RIR', 'RIR'])
  })
  it('names the swipe actions after their set, and drops and bursts after theirs', async () => {
    await mount([exercise('plain-bench', [false, false], {
      sets: [{ w: 60, r: 5, done: false, type: 'dropset', drops: [{ w: 50, r: 5 }, { w: 40, r: 5 }] }, { w: 60, r: 5, done: false, type: 'restpause', clusters: [{ r: 2, restSec: 15 }] }],
    })])
    const panes = [...container.querySelectorAll('.swpane button')].map(b => [b.getAttribute('aria-label'), b.textContent.trim()])
    expect(panes).toEqual([['Set 1: Copy set', 'Copy set'], ['Set 1: Delete', 'Delete'], ['Set 2: Copy set', 'Copy set'], ['Set 2: Delete', 'Delete']])
    const subs = [...container.querySelectorAll('.subrow button, .subrow input')].map(el => el.getAttribute('aria-label'))
    expect(repeated(subs)).toEqual([])
    expect(subs).toEqual(expect.arrayContaining(['Set 1: Drop 1: Reps', 'Set 1: Drop 2: Reps: Increase', 'Set 1: Drop 2: Remove', 'Set 2: Burst 1: Remove']))
  })
  it('adds the exercise when several are on screen, so two exercises never share a "Set 1"', async () => {
    await mount([exercise('0025', [false, false]), exercise('0027', [false, false])], 0, { active: { workoutView: 'list' } })
    const names = namesIn(container).filter(n => /Set \d|More|Add set/.test(n))
    expect(repeated(names)).toEqual([])
    const more = [...container.querySelectorAll('.exhd button.iconbtn')].map(b => b.getAttribute('aria-label'))
    expect(more).toHaveLength(2)
    expect(more.every(n => /^More options, \S/.test(n))).toBe(true)
    expect(names.filter(n => /^input\|Set 1: Reps, /.test(n))).toEqual(['input|Set 1: Reps, Barbell Bench Press', 'input|Set 1: Reps, Barbell Bent Over Row'])
    // One exercise on screen (the default cards): the short names, no exercise in them.
    await unmount()
    await mount([exercise('0025', [false, false]), exercise('0027', [false, false])])
    expect(container.querySelector('.exhd button.iconbtn').getAttribute('aria-label')).toBe('More options')
    expect(namesIn(container)).toContain('input|Set 1: Reps')
  })
  it('tells the same exercise twice in one session apart by its place', async () => {
    await mount([exercise('0025', [false, false]), exercise('0027', [false]), exercise('0025', [false, false])], 0, { active: { workoutView: 'list' } })
    const names = namesIn(container).filter(n => /Set \d|More|Add set|Minimize|Expand/.test(n))
    expect(repeated(names)).toEqual([])
    expect(names).toEqual(expect.arrayContaining(['input|Set 1: Reps, 1. Barbell Bench Press', 'input|Set 1: Reps, 3. Barbell Bench Press', 'input|Set 1: Reps, Barbell Bent Over Row']))
  })
  it('keeps the exercise last in a drop’s stepper names, like the rows above it', async () => {
    await mount([exercise('0025', [false], { sets: [{ w: 60, r: 5, done: false, type: 'dropset', drops: [{ w: 50, r: 5 }] }] }), exercise('0027', [false])], 0, { active: { workoutView: 'list' } })
    const subs = [...container.querySelectorAll('.subrow button, .subrow input')].map(el => el.getAttribute('aria-label'))
    expect(subs).toEqual(expect.arrayContaining([
      'Set 1: Drop 1: Reps: Decrease, Barbell Bench Press', 'Set 1: Drop 1: Reps, Barbell Bench Press', 'Set 1: Drop 1: Reps: Increase, Barbell Bench Press', 'Set 1: Drop 1: Remove, Barbell Bench Press',
    ]))
    expect(subs.filter(n => /Press: (In|De)crease$/.test(n))).toEqual([])
  })
  it('names each superset’s Unpair in the list view', async () => {
    await mount([exercise('0025', [false], { sg: 'a' }), exercise('0027', [false], { sg: 'a' }), exercise('0031', [false], { sg: 'b' }), exercise('0032', [false], { sg: 'b' })], 0, { active: { workoutView: 'list' } })
    const unpair = [...container.querySelectorAll('.ss-hd button')].map(b => [b.getAttribute('aria-label'), b.textContent.trim()])
    expect(unpair).toEqual([['Superset 1 / 2: Unpair', 'Unpair'], ['Superset 2 / 2: Unpair', 'Unpair']])
  })
  // The L/R rows carry a badge in front of the weight cell that a straight row does not have, so
  // the shared header needs to know it is sitting over per-side rows to offset its columns (QA C5).
  it('marks the header of a per-side exercise so the CSS can offset it by the L/R badge', async () => {
    const side = () => ({ w: 20, r: 8, done: false })
    await mount([
      exercise('plain-bench', [false]),
      exercise('side-curl', [false], {
        target: { mode: 'reps', side: true, reps: 16, weight: 20, bodyweight: false },
        sets: [{ w: 20, r: 16, done: false, sides: { L: side(), R: side() } }],
      }),
    ], 0, { active: { workoutView: 'list' } })
    const heads = container.querySelectorAll('.sethead')
    expect(heads.length).toBe(2)
    expect(heads[0].classList.contains('per-side')).toBe(false)
    expect(heads[1].classList.contains('per-side')).toBe(true)
    expect(container.querySelector('.setrow-side .sidetag')).toBeTruthy()
  })

  // A unilateral warm-up is a side set too (issue #60), so it renders as the L/R stack like the
  // work set below it — not the old single scalar row where 12 reps meant 6 per side on one line
  // with one shared RIR. The render guard dropped its `!warm` exclusion for exactly this.
  it('renders a per-side warm-up as its own L/R stack, not a single scalar row', async () => {
    const side = (r) => ({ w: 20, r, done: false })
    await mount([
      exercise('side-curl', [], {
        target: { mode: 'reps', side: true, reps: 16, weight: 20, bodyweight: false },
        sets: [
          // a per-side warm-up (half the reps on each side) ...
          { w: 10, r: 16, phase: 'warmup', warmup: true, done: false, sides: { L: side(8), R: side(8) } },
          // ... and a per-side work set
          { w: 20, r: 16, done: false, sides: { L: side(8), R: side(8) } },
        ],
      }),
    ])
    // both the warm-up and the work set render as L/R stacks: two side rows, four L/R badges
    expect(container.querySelectorAll('.setrow-side').length).toBe(2)
    expect(container.querySelectorAll('.setrow-side .sidetag').length).toBe(4)
    // the warm-up phase label is present, and no warm-up fell through to a scalar .setrow
    expect(container.querySelector('.setph')).toBeTruthy()
  })

  // A weighted hold's row has the play button in front of the tick, so its cells get less room than
  // a straight row's and the CSS sizes them (and the header over them) by the `timed` marker.
  it('marks a timed hold\'s rows and header, and neither on a rep set', async () => {
    await mount([
      exercise('timed-plank', [false], {
        target: { mode: 'time', sec: 30, weight: 60, bodyweight: false },
        sets: [{ sec: 30, w: 60, done: false }],
      }),
      exercise('plain-bench', [false]),
    ], 0, { active: { workoutView: 'list' } })
    const heads = container.querySelectorAll('.sethead')
    expect(heads[0].classList.contains('timed')).toBe(true)
    expect(container.querySelector('.setrow.timed .setgo')).toBeTruthy()
    expect(heads[1].classList.contains('timed')).toBe(false)
    expect(container.querySelectorAll('.setrow.timed').length).toBe(1)
  })

  // Rep rows shrink their numbers for the effort column (eff3). A row with no third column (a timed
  // hold, a carry by distance, cardio without an incline) says the profile rates effort, and the CSS
  // gives its numbers the same size.
  it('marks the rows with no third column when the profile rates effort, and not otherwise', async () => {
    const rows = () => [
      exercise('timed-carry', [false], { target: { mode: 'time', sec: 40, weight: 16, bodyweight: false }, sets: [{ sec: 40, w: 16, done: false }] }),
      exercise('plain-walk', [false], { target: { mode: 'distance', m: 20, weight: 16 }, sets: [{ m: 20, w: 16, done: false }] }),
      exercise('plain-run', [false], { target: { mode: 'cardio', min: 20, speed: 8 }, sets: [{ min: 20, speed: 8, done: false }] }),
      exercise('plain-hill', [false], { target: { mode: 'cardio', min: 20, speed: 8 }, sets: [{ min: 20, speed: 8, incline: 4, done: false }] }),
    ]
    await mount([...rows(), exercise('plain-bench', [false])], 0, { effort: 'rir', active: { workoutView: 'list' } })
    expect(container.querySelectorAll('.setrow.effort-on').length).toBe(3)
    expect(container.querySelectorAll('.setrow.eff3').length).toBe(2)
    expect(container.querySelectorAll('.setrow.eff3.effort-on').length).toBe(0)
    await unmount()
    await mount(rows(), 0, { active: { workoutView: 'list' } })
    expect(container.querySelectorAll('.setrow.effort-on').length).toBe(0)
  })

  // With the +/- buttons switched off the cells' floors are the bare numbers; the header must
  // freeze its columns the same way or the labels drift, so it carries the cells' `plain`.
  it('carries `plain` on the header when the steppers are off', async () => {
    await mount([exercise('plain-bench', [false])], 0, { wc: { steppers: false } })
    expect(container.querySelector('.sethead').classList.contains('plain')).toBe(true)
    expect(container.querySelector('.setrow .stp.w').classList.contains('plain')).toBe(true)
  })
})

// #173: the line under an exercise holds the rows against the last time in this routine, or
// against the best set of the exercise; tapping the line switches, for every exercise.
describe('the reference line: last time or best set', () => {
  const session = (d, rid, w, r) => ({ d, start: Date.parse(d + 'T18:00:00'), routineIds: [rid], entries: [{ id: 'plain-bench', rid, target: { reps: r, weight: w }, sets: [{ w, r, done: true }] }] })
  const history = [session('2026-08-10', 'B', 80, 5), session('2026-08-24', 'A', 60, 10), session('2026-08-26', 'A', 55, 8)]
  const line = () => container.querySelector('.refline')

  it('reads last time in this routine by default, and the best set once switched', async () => {
    await mount([exercise('plain-bench', [false], { rid: 'A' })], 0, { workouts: history })
    expect(line().textContent).toMatch(/^Last time \(.+\): 55×8$/)
    await act(async () => { line().dispatchEvent(new dom.Event('click', { bubbles: true })) })
    expect(mocks.S.logRef).toBe('best')
    await rerender()
    // the heaviest set of the exercise from any routine, not just this one
    expect(line().textContent).toMatch(/^Best set \(.+\): 80×5$/)
    await act(async () => { line().dispatchEvent(new dom.Event('click', { bubbles: true })) })
    expect(mocks.S.logRef).toBe('last')
  })

  // #363: how long ago, counted from the session's own day; the date stays in the title and name.
  it('says how long ago, counted from the day the session is logged on', async () => {
    await mount([exercise('plain-bench', [false], { rid: 'A' })], 0, { workouts: history, active: { d: '2026-08-29' } })
    expect(line().textContent).toBe('Last time (3 days ago): 55×8')
    const time = line().querySelector('time')
    expect(time.outerHTML).toMatch(/datetime="2026-08-26"/i)
    expect(time.getAttribute('title')).toMatch(/2026/)
    expect(line().getAttribute('aria-label')).toMatch(/^Last time \(3 days ago, .+2026\): 55×8\. Show your best set instead$/)
    await unmount()
    // back-filled into the past: last time is counted from that day, not from today
    await mount([exercise('plain-bench', [false], { rid: 'A' })], 0, { workouts: history.slice(0, 2), active: { d: '2026-08-25' } })
    expect(line().textContent).toBe('Last time (yesterday): 60×10')
  })

  it('is not there before the exercise was ever logged', async () => {
    await mount([exercise('plain-bench', [false])], 0, { logRef: 'best' })
    expect(line()).toBeNull()
  })

  // Logged before only as a hold, today as reps: there is a last time but no best set in this
  // mode. The line used to vanish, and the switch back to "Last time" with it.
  it('stays on the card when there is no best set in this mode yet, and still switches back', async () => {
    const hold = { d: '2026-08-26', start: Date.parse('2026-08-26T18:00:00'), routineIds: ['A'],
      entries: [{ id: 'plain-bench', rid: 'A', target: { mode: 'time', sec: 30 }, sets: [{ sec: 30, w: 0, done: true }] }] }
    await mount([exercise('plain-bench', [false], { rid: 'A' })], 0, { workouts: [hold], logRef: 'best' })
    expect(line().textContent).toBe('Best set: nothing logged this way yet')
    await act(async () => { line().dispatchEvent(new dom.Event('click', { bubbles: true })) })
    expect(mocks.S.logRef).toBe('last')
    await rerender()
    expect(line().textContent).toMatch(/^Last time \(.+\): 0:30$/)
  })

  // #284 review: a workout logged into the past is held against what came before its day, the
  // history its rows were built from, not against a session logged after it.
  it('reads the history before the day of a workout logged into the past', async () => {
    const later = [...history, session('2026-08-28', 'A', 90, 3)]
    const past = { d: '2026-08-25', start: Date.parse('2026-08-25T18:00:00'), backfill: { durationMin: 60, replaceId: null } }
    await mount([exercise('plain-bench', [false], { rid: 'A' })], 0, { workouts: later, active: past })
    expect(line().textContent).toMatch(/^Last time \(.+\): 60×10$/)
    await act(async () => { line().dispatchEvent(new dom.Event('click', { bubbles: true })) })
    await rerender()
    expect(line().textContent).toMatch(/^Best set \(.+\): 80×5$/)
    expect(container.textContent).toContain('Best: 80 kg')
  })

  // Arabic: a set right after the label took the label's direction and read 8×60, while the
  // sets after a Latin "RIR" read 60×8. Each set is its own left-to-right island.
  it('isolates every set from the text around it', async () => {
    const two = [{ d: '2026-08-26', start: Date.parse('2026-08-26T18:00:00'), routineIds: ['A'],
      entries: [{ id: 'plain-bench', rid: 'A', target: { reps: 8, weight: 60 }, sets: [{ w: 60, r: 8, rir: 3, done: true }, { w: 60, r: 8, rir: 2, done: true }] }] }]
    await mount([exercise('plain-bench', [false], { rid: 'A' })], 0, { workouts: two })
    const sets = [...line().querySelectorAll('bdi')]
    expect(sets.map(b => [b.getAttribute('dir'), b.textContent])).toEqual([['ltr', '60×8 (RIR 3)'], ['ltr', '60×8 (RIR 2)']])
    expect(line().textContent).toMatch(/^Last time \(.+\): 60×8 \(RIR 3\), 60×8 \(RIR 2\)$/)
  })

  // A per-side set in Arabic carries its side words ("يسار 15×8 · يمين 15×7"). Forced left to
  // right, each word stood on the wrong side of its numbers and the numbers after it turned
  // round; isolated in its own direction it reads as before, next to sets that are forced.
  it('leaves a set with right-to-left words in its own direction', async () => {
    const { _setLangState } = await import('../lib/i18n-core.ts')
    const { default: ar } = await import('../locales/ar.js')
    const side = r => ({ w: 15, r, done: true })
    const sided = [{ d: '2026-08-26', start: Date.parse('2026-08-26T18:00:00'), routineIds: ['A'],
      entries: [{ id: 'plain-bench', rid: 'A', target: { mode: 'reps', side: true, reps: 16, weight: 15, bodyweight: false },
        sets: [{ w: 15, r: 15, done: true, sides: { L: side(8), R: side(7) } }] }] }]
    _setLangState('ar', ar, null, null)
    try {
      await mount([exercise('plain-bench', [false], { rid: 'A' })], 0, { workouts: sided })
      const sets = [...line().querySelectorAll('bdi')]
      // the label carries its own isolates now (lib/bidi.js): first-strong around it, each
      // weight×reps a left-to-right run inside it
      expect(sets.map(b => [b.getAttribute('dir'), b.textContent.replaceAll('\u00a0', ' ')])).toEqual([['auto', `\u2068${ar.L} \u206615×8\u2069 · ${ar.R} \u206615×7\u2069\u2069`]])
    } finally { _setLangState('en', null, null, null) }
    await mount([exercise('plain-bench', [false], { rid: 'A' })], 0, { workouts: sided })
    expect([...line().querySelectorAll('bdi')].map(b => [b.getAttribute('dir'), b.textContent])).toEqual([['ltr', 'L 15×8 · R 15×7']])
  })

  // The text is the reference; the name also says what a tap does, after the text it shows.
  it('names the switch a tap makes', async () => {
    await mount([exercise('plain-bench', [false], { rid: 'A' })], 0, { workouts: history })
    expect(line().getAttribute('aria-label')).toMatch(/^Last time \(.+\): 55×8\. Show your best set instead$/)
    await act(async () => { line().dispatchEvent(new dom.Event('click', { bubbles: true })) })
    await rerender()
    expect(line().getAttribute('aria-label')).toMatch(/^Best set \(.+\): 80×5\. Show last time instead$/)
  })
})

// #284: logging a past workout that went as planned takes one tap, not one per set.
describe('mark all sets done while logging a past workout', () => {
  const openMenu = async () => {
    const btn = container.querySelector('button[aria-label="Workout options"]')
    await act(async () => { btn.dispatchEvent(new dom.Event('click', { bubbles: true })) })
    return mocks.menuSheet.mock.calls.at(-1)[0]
  }
  const labels = menu => menuItemsOf(menu).map(it => it.label)

  it('ticks every set, stamps the top weight and offers the finish', async () => {
    await mount([
      exercise('plain-bench', [false, true]),
      exercise('plain-row', [false], { sets: [{ w: 40, r: 8, done: false, phase: 'warmup' }, { w: 70, r: 8, done: false }] }),
    ], 0, { active: { backfill: { durationMin: 60, replaceId: null }, routineIds: [] } })
    const menu = await openMenu()
    // The one thing to do in a past workout leads the rows on show, ahead of Add exercise.
    expect(menu.sections[1].items.filter(Boolean)[0].label).toBe('Mark all sets done')
    await act(async () => { menu.sections[1].items.filter(Boolean)[0].onClick() })
    expect(mocks.S.active.entries.every(e => e.sets.every(s => s.done))).toBe(true)
    expect(mocks.S.active.entries.map(e => e.topW)).toEqual([60, 70])
    expect(mocks.workoutCompleteSheet).toHaveBeenCalledTimes(1)
  })

  it('sits under More in a live workout, asks first and starts no rest', async () => {
    await mount([exercise('plain-bench', [false, true]), exercise('plain-row', [false])], 0, { active: { routineIds: [] } })
    const menu = await openMenu()
    // Not among the rows on show: one stray tap there would tick a whole session.
    expect(menu.sections[1].items.filter(Boolean).map(it => it.label)).not.toContain('Mark all sets done')
    const item = menuItemsOf(menu).find(it => it.label === 'Mark all sets done')
    expect(item).toBeTruthy()
    await act(async () => { item.onClick() })
    expect(mocks.S.active.entries.every(e => e.sets.every(s => s.done))).toBe(false)
    const ask = mocks.confirmSheet.mock.calls.at(-1)[0]
    expect(ask.message).toContain('2 sets')
    await act(async () => { ask.onConfirm() })
    expect(mocks.S.active.entries.every(e => e.sets.every(s => s.done))).toBe(true)
    expect(mocks.startRest).not.toHaveBeenCalled()
    expect(mocks.workoutCompleteSheet).toHaveBeenCalledTimes(1)
    // The toast puts the sets back the way they were.
    const [, opts] = mocks.toast.mock.calls.at(-1)
    await act(async () => { opts.onAction() })
    expect(mocks.S.active.entries.map(e => e.sets.map(s => s.done))).toEqual([[false, true], [false]])
  })

  it('is not offered once every set is ticked', async () => {
    await mount([exercise('plain-bench', [true])], 0, { active: { routineIds: [] } })
    expect(labels(await openMenu())).not.toContain('Mark all sets done')
  })
})

describe('Update routine, from the More menu of an exercise', () => {
  const lastMenu = () => mocks.menuSheet.mock.calls.at(-1)[0]
  const item = label => menuItemsOf(lastMenu()).find(it => it.label === label)
  const openMore = async () => {
    await act(async () => { container.querySelector('button[aria-label="More options"]').dispatchEvent(new dom.Event('click', { bubbles: true })) })
  }
  const routine = (slot = {}) => ({ id: 'A', name: 'Push', ex: [{ id: 'plain-bench', sets: 1, mode: 'reps', reps: 5, weight: 60, ...slot }] })
  const ownEntry = (extra = {}) => exercise('plain-bench', [false], { rid: 'A', ...extra })

  it('is not offered while the routine already says what the session does', async () => {
    await mount([ownEntry()], 0, { routines: [routine()] })
    await openMore()
    expect(item('Update routine')).toBeUndefined()
  })

  it('is offered once a warm-up is added, and saves it into the routine after confirming', async () => {
    await mount([ownEntry()], 0, { routines: [routine()] })
    await openMore()
    await act(async () => { item('Add warm-up set').onClick() })
    await rerender()
    await openMore()

    const update = item('Update routine')
    expect(update).toBeTruthy()
    expect(update.sub).toBe('Warm-up sets 0 → 1')

    // Nothing is written until the confirmation is accepted.
    update.onClick()
    expect(mocks.confirmSheet).toHaveBeenCalledOnce()
    expect(mocks.S.routines[0].ex[0].warmupSets).toBeUndefined()

    mocks.confirmSheet.mock.calls[0][0].onConfirm()
    expect(mocks.S.routines[0].ex[0].warmupSets).toBe(1)
    // The rest of the slot is exactly what it was.
    expect(mocks.S.routines[0].ex[0]).toEqual({ id: 'plain-bench', sets: 1, mode: 'reps', reps: 5, weight: 60, warmupSets: 1 })
    expect(mocks.toast).toHaveBeenCalledWith('Routine updated')
  })

  it('names the rest and note edited on the settings sheet mid-session', async () => {
    await mount([ownEntry({ target: { mode: 'reps', reps: 5, weight: 60, restSec: 150, note: 'pause on the chest' } })], 0, { routines: [routine({ restSec: 90 })] })
    await openMore()
    expect(item('Update routine').sub).toBe('Rest 1:30 → 2:30 · Note')
    item('Update routine').onClick()
    mocks.confirmSheet.mock.calls[0][0].onConfirm()
    expect(mocks.S.routines[0].ex[0]).toMatchObject({ restSec: 150, note: 'pause on the chest' })
  })

  it('names a slot with no rest of its own as the default, as the wheel does', async () => {
    await mount([ownEntry({ target: { mode: 'reps', reps: 5, weight: 60, restSec: 180 } })], 0, { routines: [routine()] })
    await openMore()
    expect(item('Update routine').sub).toBe('Rest Default (1:30) → 3:00')
  })

  it('leaves the note added for today with the workout, and says so before confirming', async () => {
    // "Add note" in the ⋯ menu is today's note (entry.note, kept with the finished workout and
    // optionally pinned for next time); the routine's own note is the one on Progression settings.
    await mount([ownEntry({ note: 'Elbows tucked' })], 0, { routines: [routine()] })
    await openMore()
    expect(item('Update routine')).toBeUndefined()
    await act(async () => { item('Add warm-up set').onClick() })
    await rerender()
    await openMore()
    expect(item('Update routine').sub).toBe('Warm-up sets 0 → 1')
    item('Update routine').onClick()
    const { message } = mocks.confirmSheet.mock.calls[0][0]
    expect(message).toMatch(/Exercise settings/)
    expect(message).toMatch(/note added for today stays with this workout/)
    mocks.confirmSheet.mock.calls[0][0].onConfirm()
    expect(mocks.S.routines[0].ex[0].note).toBeUndefined()
  })

  it('does not write into a workout that changed while the confirmation was open', async () => {
    await mount([ownEntry({ target: { mode: 'reps', reps: 5, weight: 60, restSec: 150 } })], 0, { routines: [routine()] })
    await openMore()
    item('Update routine').onClick()
    mocks.S.active = { ...mocks.S.active, id: 'another-workout' }
    mocks.confirmSheet.mock.calls[0][0].onConfirm()
    expect(mocks.S.routines[0].ex[0].restSec).toBeUndefined()
    expect(mocks.toast).not.toHaveBeenCalled()
  })

  it('is not offered for a freestyle exercise, one the routine never had, or a saved workout being edited', async () => {
    await mount([exercise('plain-bench', [false], { target: { mode: 'reps', reps: 5, weight: 60, restSec: 150 } })], 0, { routines: [routine()] })
    await openMore()
    expect(item('Update routine')).toBeUndefined()
    await unmount()

    await mount([ownEntry({ id: 'plain-row', target: { mode: 'reps', reps: 5, weight: 60, restSec: 150 } })], 0, { routines: [routine()] })
    await openMore()
    expect(item('Update routine')).toBeUndefined()
    await unmount()

    await mount([ownEntry({ target: { mode: 'reps', reps: 5, weight: 60, restSec: 150 } })], 0, { routines: [routine()], active: { editingWorkoutId: 'saved' } })
    await openMore()
    expect(item('Update routine')).toBeUndefined()
  })
})

describe('the workout screen chrome (v1.3.11)', () => {
  const lastMenu = () => mocks.menuSheet.mock.calls.at(-1)[0]
  const item = label => menuItemsOf(lastMenu()).find(it => it.label === label)
  const click = async el => { await act(async () => { el.dispatchEvent(new dom.Event('click', { bubbles: true })) }) }
  const openMore = () => click(container.querySelector('button[aria-label="More options"]'))

  it('has a labelled Finish pill and a ⌄ that leaves the screen with the session still running', async () => {
    await mount([exercise('plain-bench', [false])])
    const pill = container.querySelector('.whdr-finish')
    expect(pill.textContent).toBe('Finish')
    expect(container.querySelector('button[aria-label="Discard"]')).toBeNull()
    // the pill opens the Finish sheet, whose Discard is the screen's own (with its confirm)
    finishWorkoutSheet.mockClear()
    await click(pill)
    expect(finishWorkoutSheet).toHaveBeenCalledOnce()
    finishWorkoutSheet.mock.calls[0][0].onDiscard()
    expect(mocks.confirmSheet.mock.calls.at(-1)[0].title).toBe('Discard workout?')
    await click(container.querySelector('button[aria-label="Minimize"]'))
    expect(mocks.nav).toHaveBeenCalledWith('/home')
    expect(mocks.S.active).not.toBeNull()
  })

  it('says Save in the editor of a saved workout, and keeps its close button', async () => {
    await mount([exercise('plain-bench', [true])], 0, { active: { editingWorkoutId: 'saved' } })
    const pill = container.querySelector('.whdr-finish')
    expect(pill.textContent).toBe('Save')
    expect(pill.getAttribute('aria-label')).toBe('Save changes')
    finishWorkoutSheet.mockClear(); finishWorkout.mockClear()
    await click(pill)
    expect(finishWorkout).toHaveBeenCalledOnce()           // the editor saves at once
    expect(finishWorkoutSheet).not.toHaveBeenCalled()
    expect(container.querySelector('button[aria-label="Close editor"]')).toBeTruthy()
    expect(container.querySelector('button[aria-label="Minimize"]')).toBeNull()
  })

  it('leads the workout menu with Workout settings, which opens its sheet', async () => {
    await mount([exercise('plain-bench', [false])], 0, { restSec: 0, sound: true })
    await click(container.querySelector('button[aria-label="Workout options"]'))
    const ws = menuItemsOf(lastMenu())[0]
    expect(ws).toMatchObject({ label: 'Workout settings', sub: 'No rest timer · Sound', accent: true })
    ws.onClick()
    expect(mocks.workoutSettingsSheet).toHaveBeenCalledOnce()
  })

  it('adds an exercise from the workout menu the same way as the button under the session', async () => {
    await mount([exercise('plain-bench', [false])])
    await click(container.querySelector('button[aria-label="Workout options"]'))
    item('Add exercise').onClick()
    expect(mocks.exercisePicker).toHaveBeenCalledOnce()
  })

  // v1.4.4 ("the ⋯ menu has a lot lot lot"): the five reached for at the gym on show, the rest in
  // one More fold, grouped, and Remove on its own at the end.
  it('groups the exercise menu: five on show, the rest under More, and Remove on its own', async () => {
    await mount([exercise('plain-bench', [false]), exercise('plain-row', [false])])
    await openMore()
    const groupsOf = sections => sections.map(g => g.more ? ['More', groupsOf(g.more)] : [g.title, g.items.filter(Boolean).map(it => it.label)])
    expect(groupsOf(lastMenu().sections)).toEqual([
      [undefined, ['Add note', 'Swap exercise', 'Add warm-up set', 'Rest timer', 'History']],
      ['More', [
        ['Exercise', ['Exercise settings', 'Plate loading', 'How to do it']],
        ['Order and supersets', ['Make superset with next', 'Move up', 'Move down']],
        ['This session', ['Film a set', 'Don’t count for progression']],
      ]],
      [undefined, ['Remove exercise']],
    ])
  })

  it('offers each planned backup of the slot in one tap, and only the ones that exist (#649)', async () => {
    const { EXIDX } = await import('../lib/exercises.ts')
    const { exerciseNameText } = await import('../lib/format.ts')
    await mount([exercise('0025', [false], { target: { mode: 'reps', sets: 3, reps: 5, weight: 60, subs: ['0047', 'gone', '0025'] } })])
    await openMore()
    const today = lastMenu().sections[0].items.filter(Boolean)
    const name = exerciseNameText(EXIDX['0047'])
    expect(today.map(it => it.label)).toEqual(['Add note', 'Swap exercise', 'Swap to ' + name, 'Add warm-up set', 'Rest timer', 'History'])
    expect(item('Swap to ' + name).sub).toBe('Planned backup, same sets and reps')
    item('Swap to ' + name).onClick()
    expect(mocks.swapActiveWorkoutToBackup).toHaveBeenCalledWith(0, '0047', { onUndo: expect.any(Function) })
  })

  it('shows the planned backup as a Swap chip until a set is ticked, in Cards and in Focus', async () => {
    const backup = { target: { mode: 'reps', sets: 2, reps: 5, weight: 60, subs: ['0047'] } }
    for (const workoutView of ['cards', 'focus']) {
      mocks.swapActiveWorkoutToBackup.mockClear()
      await mount([exercise('0025', [false, false], backup)], 0, { workoutView })
      await click(container.querySelector('.swap-chip'))
      expect(mocks.swapActiveWorkoutToBackup).toHaveBeenCalledWith(0, '0047', { onUndo: expect.any(Function) })
      await mount([exercise('0025', [true, false], backup)], 0, { workoutView })
      expect(container.querySelector('.swap-chip')).toBeNull()
      await mount([exercise('0025', [false])], 0, { workoutView })
      expect(container.querySelector('.swap-chip')).toBeNull()
    }
  })

  it('several planned backups: the chip asks which one', async () => {
    await mount([exercise('0025', [false], { target: { mode: 'reps', reps: 5, weight: 60, subs: ['0047', '0289'] } })])
    await click(container.querySelector('.swap-chip'))
    expect(mocks.swapActiveWorkoutToBackup).not.toHaveBeenCalled()
    expect(menuItemsOf(lastMenu()).length).toBe(2)
  })

  const fresh = (sets, extra) => exercise('0025', sets, { target: { mode: 'reps', reps: 8, weight: 0 }, sets: sets.map(done => ({ w: 0, r: 8, done })), plan: { policy: 'linear', kind: 'first', why: ['Nothing logged yet, so this session sets the baseline.'] }, ...extra })
  it('an exercise never done says how to pick a weight, and a set ticked at 0 asks for it quietly', async () => {
    for (const workoutView of ['cards', 'focus']) {
      await mount([fresh([false, false])], 0, { workoutView })
      expect(container.querySelector('.first-w').textContent).toContain('First time: pick a weight you could lift 2 or 3 more times than asked.')
      expect(container.querySelector('.first-w').textContent).toMatch(/The empty bar is .*20.kg.* and counts too\./)
      expect(container.textContent).not.toContain('Nothing logged yet')
      expect(container.querySelector('.no-w')).toBeNull()
      // Ticked anywhere, a watch too: the line reads the sets, not the tap.
      await mount([fresh([true, false])], 0, { workoutView })
      expect(container.querySelectorAll('.no-w').length).toBe(1)
      expect(container.querySelector('.no-w').textContent).toContain('No weight yet. Tap to add it.')
    }
  })

  it('a tick at 0 is never held up', async () => {
    await mount([fresh([false, false])])
    await toggleSet(0)
    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)
    expect(mocks.S.active.entries[0].sets[0].w).toBe(0)
  })

  it('an exercise with a history or a planned weight keeps its progression line', async () => {
    await mount([exercise('0025', [true], { plan: { policy: 'linear', kind: 'first', why: ['Nothing logged yet, so this session sets the baseline.'] } })])
    expect(container.querySelector('.first-w')).toBeNull()
    expect(container.querySelector('.progline')).toBeTruthy()
    await mount([fresh([true])], 0, { workouts: [{ id: 'w', d: '2026-01-01', entries: [{ id: '0025', sets: [{ w: 0, r: 8, done: true }] }] }] })
    expect(container.querySelector('.first-w')).toBeNull()
    expect(container.querySelector('.no-w')).toBeNull()
  })

  it('a finished exercise fills Next and names where it goes; the last one is Finish workout', async () => {
    const { EXIDX } = await import('../lib/exercises.ts')
    const { exerciseNameText } = await import('../lib/format.ts')
    await mount([exercise('0025', [true]), exercise('0047', [false])])
    const next = container.querySelector('.wk-next')
    expect(next.className).toContain('primary')
    expect(next.textContent).toBe('Next: ' + exerciseNameText(EXIDX['0047']))
    expect(container.querySelector('.whdr-finish').className).not.toContain('primary')
    await click(next)
    expect(mocks.S.active.cur).toBe(1)
    await mount([exercise('0025', [true]), exercise('0047', [false])], 1)
    expect(container.querySelector('.wk-next')).toBeNull()
    await mount([exercise('0025', [true]), exercise('0047', [true])], 1)
    expect(container.querySelector('.wk-next').textContent).toBe('Finish workout')
    expect([...container.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Finish workout').length).toBe(1)
    expect(container.querySelector('.whdr-finish').className).toContain('primary')
  })

  it('sets an exercise’s own rest: the default, no timer, or a time on a wheel that opens on the rest that applies (#735)', async () => {
    await mount([exercise('plain-bench', [false])])
    await openMore()
    expect(item('Rest timer').sub).toBe('Default (1:30)')
    item('Rest timer').onClick()
    const restItems = () => menuItemsOf(lastMenu())
    expect(restItems().map(it => [it.label, !!it.on])).toEqual([['Default (1:30)', true], ['No timer', false], ['Pick a time', false]])
    restItems()[2].onClick()
    const opts = mocks.durationSheet.mock.calls.at(-1)[0]
    // Not 0:00: the dials sit on the 1:30 that applies, and 0:00 on them is no timer.
    expect(opts).toMatchObject({ title: 'Rest for this exercise', value: 90, max: 900, off: 'No timer' })
    await act(async () => { opts.onDone(135) })
    expect(mocks.S.active.entries[0].target.restSec).toBe(135)
    await rerender()
    await openMore()
    expect(item('Rest timer').sub).toBe('2:15')
    item('Rest timer').onClick()
    restItems()[2].onClick()
    expect(mocks.durationSheet.mock.calls.at(-1)[0].value).toBe(135)
    // 0:00 on the wheel is "No timer" now, stored as restOff, never as a 0 that reads as the default.
    await act(async () => { mocks.durationSheet.mock.calls.at(-1)[0].onDone(0) })
    expect(mocks.S.active.entries[0].target).toMatchObject({ restOff: true })
    expect('restSec' in mocks.S.active.entries[0].target).toBe(false)
    await rerender()
    await openMore()
    expect(item('Rest timer').sub).toBe('No timer')
    item('Rest timer').onClick()
    await act(async () => { restItems()[0].onClick() })
    expect('restOff' in mocks.S.active.entries[0].target || 'restSec' in mocks.S.active.entries[0].target).toBe(false)
  })

  it('has no rest item in the editor of a saved workout', async () => {
    await mount([exercise('plain-bench', [true])], 0, { active: { editingWorkoutId: 'saved' } })
    await openMore()
    expect(item('Rest timer')).toBeUndefined()
  })

  it('groups the set menu: effort and what goes on top first, the phase and rest under More, Remove on its own', async () => {
    await mount([exercise('plain-bench', [false, false])])
    await click(container.querySelector('button[aria-label="Set 1"]'))
    expect(lastMenu().sections.map(g => g.more ? ['More', menuItemsOf({ sections: g.more }).map(it => it.label)] : g.items.filter(Boolean).map(it => it.label))).toEqual([
      ['Taken to failure', 'Drop set', 'Rest-pause burst', 'Copy this set', 'Film this set', 'Note'],
      ['More', ['Make it a warm-up set', 'Tempo', 'Rest after this set', 'Colour tag']],
      ['Remove this set'],
    ])
  })

  it('shows a thumbnail instead of the animation when animations are Small, and a tap brings it back', async () => {
    await mount([exercise('plain-bench', [false])], 0, { gifSize: 'mini' })
    const thumb = container.querySelector('.wthumb')
    expect(thumb).toBeTruthy()
    await click(thumb)
    expect(mocks.S.gifSize).toBe('full')
  })

  it('has no thumbnail with full animations', async () => {
    await mount([exercise('plain-bench', [false])], 0, { gifSize: 'full' })
    expect(container.querySelector('.wthumb')).toBeNull()
  })

  // Discord 11-02: the compact layout showed no picture at all. Now a small still, unless off.
  it('keeps a small still in the compact layout, and none with animations off', async () => {
    await mount([exercise('plain-bench', [false])], 0, { gifSize: 'full', active: { workoutView: 'compact' } })
    expect(container.querySelector('.wthumb')).toBeTruthy()
    await click(container.querySelector('.wthumb'))
    expect(mocks.S.gifSize).toBe('full')
    await unmount()
    await mount([exercise('plain-bench', [false])], 0, { gifSize: 'off', active: { workoutView: 'compact' } })
    expect(container.querySelector('.wthumb')).toBeNull()
  })
})

describe('the Lock Screen\'s Done (Live Activity)', () => {
  it('ticks the set through the same toggle, with the tap\'s time, and the rest counts from the tap', async () => {
    mocks.startRest.mockImplementation(sec => { mocks.timer = { left: sec, total: sec, endsAt: Date.now() + sec * 1000 } })
    await mount([exercise('live-bench', [false, false])])
    expect(mocks.live).toBeTruthy()
    const at = Date.now() - 30000
    await act(async () => { mocks.live.setDone(0, 0, { at }) })
    const set = mocks.S.active.entries[0].sets[0]
    expect(set.done).toBe(true)
    expect(set.at).toBe(at)
    expect(mocks.startRest).toHaveBeenCalledTimes(1)
    // 30 s of it already went by on the Lock Screen
    expect(mocks.addRest).toHaveBeenCalledTimes(1)
    expect(mocks.addRest.mock.calls[0][0]).toBeLessThanOrEqual(-29)
    mocks.startRest.mockReset()
  })

  it('Log set on a per-side row ticks its open sides, so the row and the notification agree (QA66)', async () => {
    const half = l => ({ w: 20, r: 8, done: false, sides: { L: { w: 20, r: 4, done: l }, R: { w: 20, r: 4, done: false } } })
    await mount([exercise('split-squat', [false], { target: { mode: 'reps', reps: 8, weight: 20, side: true }, sets: [half(true), half(false)] })])
    await act(async () => { mocks.live.setDone(0, 0, { at: Date.now() }) })
    let sets = mocks.S.active.entries[0].sets
    expect(sets[0].sides.R.done).toBe(true)
    expect(sets[0].done).toBe(true)
    await act(async () => { mocks.live.setDone(0, 1, { at: Date.now() }) })
    sets = mocks.S.active.entries[0].sets
    expect([sets[1].sides.L.done, sets[1].sides.R.done, sets[1].done]).toEqual([true, true, true])
  })

  it('leaves a set already ticked alone, and a saved workout being edited', async () => {
    await mount([exercise('live-bench', [true, false])])
    await act(async () => { mocks.live.setDone(0, 0, { at: Date.now() }) })
    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)
    expect(mocks.startRest).not.toHaveBeenCalled()
    await unmount()
    await mount([exercise('live-bench', [false])], 0, { active: { editingWorkoutId: 'w1' } })
    await act(async () => { mocks.live.setDone(0, 0, { at: Date.now() }) })
    expect(mocks.S.active.entries[0].sets[0].done).toBe(false)
  })

  it('Next exercise moves the current exercise without ticking, Skip rest stops the rest', async () => {
    await mount([exercise('live-bench', [false, false]), exercise('live-row', [false])])
    await act(async () => { mocks.live.next(1) })
    expect(mocks.S.active.cur).toBe(1)
    expect(mocks.S.active.entries.flatMap(e => e.sets).some(s => s.done)).toBe(false)
    mocks.timer = { left: 60, total: 90, endsAt: Date.now() + 60000 }
    expect(mocks.live.timer()).toBe(mocks.timer)
    const before = mocks.stopRest.mock.calls.length
    await act(async () => { mocks.live.restSkip() })
    expect(mocks.stopRest.mock.calls.length).toBe(before + 1)
    expect(mocks.timer).toBeNull()
  })
})

describe('a set\'s own form video (v1.4.4)', () => {
  const lastMenuOf = () => mocks.menuSheet.mock.calls.at(-1)[0]
  const label = (txt) => menuItemsOf(lastMenuOf()).find(it => it.label === txt)
  const HASH = 'ab'.repeat(32)
  const ref = { kind: 'video', hash: HASH, mime: 'video/mp4', size: 3000000, width: 720, height: 1280, dur: 7.2, at: 1 }
  afterEach(() => { filmMocks.filmSetSheet.mockClear() })

  it('the set menu films the set, from the visible rows', async () => {
    await mount([exercise('plain-bench', [true, false])])
    await click(container.querySelector('button[aria-label="Set 2"]'))
    const film = label('Film this set')
    expect(film.sub).toBe('Check your form later')
    expect(lastMenuOf().sections[0].items.filter(Boolean).map(it => it.label)).toContain('Film this set')
    film.onClick()
    expect(filmMocks.filmSetSheet).toHaveBeenCalledWith({ entry: 0, set: 1 }, 'Film Set 2')
  })

  it('the exercise menu films the next open set, under More', async () => {
    await mount([exercise('plain-bench', [true, false, false])])
    await click(container.querySelector('button[aria-label="More options"]'))
    const film = label('Film a set')
    expect(film.sub).toBe('Set 2')
    film.onClick()
    expect(filmMocks.filmSetSheet).toHaveBeenCalledWith({ entry: 0, set: 1 }, 'Film Set 2')
  })

  it('a filmed set wears a badge that opens its player right there, and its menu plays it', async () => {
    const bench = exercise('plain-bench', [true, false])
    bench.sets[0].media = [ref]
    await mount([bench])
    const badges = container.querySelectorAll('.fv-badge')
    expect(badges).toHaveLength(1)
    expect(container.querySelector('.fv-inline')).toBeNull()
    await click(badges[0])
    expect(container.querySelector('.fv-inline').getAttribute('data-at')).toBe('0:0')
    await click(container.querySelector('.fv-badge'))
    expect(container.querySelector('.fv-inline')).toBeNull()
    await click(container.querySelector('button[aria-label="Set 1"]'))
    expect(label('Film this set')).toBeUndefined()
    const watch = label('Watch your video')
    expect(watch.sub).toBe('0:07')
    await act(async () => { watch.onClick() })
    expect(container.querySelector('.fv-inline').getAttribute('data-hash')).toBe(HASH)
  })
})


// #1347: the Start screen's other routines sit under their folders, as on Plan.
describe('Start workout: other routines by folder', () => {
  const start = async routines => {
    mocks.S = { ...workout([], 0, { routines }), active: null, week: {}, dayPlan: {} }
    installDom()
    await act(async () => { root.render(React.createElement(Workout)) })
  }
  const r = (id, name, folder) => ({ id, name, ex: [], ...(folder ? { folder } : {}) })

  it('lists loose routines first, then each folder with its own header', async () => {
    try { localStorage.clear() } catch (e) { /* none in this env */ }
    await start([r('a', 'Leg Day', 'Block 1'), r('b', 'Cardio'), r('c', 'Leg Day', 'Block 2'), r('d', 'Old', 'Archive')])
    const heads = [...container.querySelectorAll('.plan-folder')].map(b => b.querySelector('.grow').textContent)
    expect(heads).toEqual(['Block 1', 'Block 2', 'Archive'])
    const names = sel => [...container.querySelectorAll(sel + ' .tt')].map(x => x.textContent)
    expect(names('[data-folder="Block 1"]')).toEqual(['Leg Day'])
    expect(names('[data-folder="Block 2"]')).toEqual(['Leg Day'])
    // The archive starts folded, the way Plan shows it.
    expect(names('[data-folder="Archive"]')).toEqual([])
    expect(container.querySelector('.list .tt').textContent).toBe('Cardio')
    const blk = container.querySelector('[data-folder="Block 1"] .plan-folder')
    await act(async () => { blk.dispatchEvent(new dom.Event('click', { bubbles: true })) })
    expect(names('[data-folder="Block 1"]')).toEqual([])
  })

  it('shows no folder headers when no routine has a folder', async () => {
    await start([r('a', 'Push'), r('b', 'Pull')])
    expect(container.querySelectorAll('.plan-folder').length).toBe(0)
    expect([...container.querySelectorAll('.list .tt')].map(x => x.textContent)).toEqual(['Push', 'Pull'])
  })

  // QA 1.4.7 #7: the Start sheet put starred routines first, the Start tab did not.
  it('lists the starred routines first, out of their folders, with their star', async () => {
    await start([r('a', 'Push'), { ...r('b', 'Pull'), fav: true }, { ...r('c', 'Legs', 'Block 1'), fav: true }, r('d', 'Arms', 'Block 1')])
    const first = container.querySelector('.list')
    expect([...first.querySelectorAll('.tt')].map(x => x.textContent)).toEqual(['Pull', 'Legs'])
    expect(first.querySelectorAll('.fav-star').length).toBe(2)
    const all = [...container.querySelectorAll('.list .tt')].map(x => x.textContent)
    expect(all.slice(0, 3)).toEqual(['Pull', 'Legs', 'Push'])
  })
})
