// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { editCompletedSession } from '../lib/session-edit.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const SQUAT = '0043'

let root, container, sheetRoot, sheetContainer

function mount(entry, over = {}) {
  const S = clone(DEF)
  S.unit = 'lb'
  Object.assign(S, over)
  S.active = {
    id: 'focus-test', d: '2026-09-28', start: Date.now(), routineId: null,
    name: 'Focus', bw: null, cur: 0, workoutView: 'focus', entries: [entry],
  }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}

// The rarely used rows sit folded under More (MenuSheet's `more`, v1.4.4): open it like a user would.
const unfold = c => { const m = c.querySelector('.menu-more'); if (m) act(() => m.click()); return c }
function openMenu() {
  act(() => container.querySelector('button[aria-label="More options"]').click())
  const sheet = useUI.getState().sheets.at(-1)
  sheetContainer = document.createElement('div')
  document.body.appendChild(sheetContainer)
  sheetRoot = createRoot(sheetContainer)
  act(() => sheetRoot.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return unfold(sheetContainer)
}

beforeEach(() => {
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
})

afterEach(() => {
  if (sheetRoot) act(() => sheetRoot.unmount())
  if (sheetContainer) sheetContainer.remove()
  if (root) act(() => root.unmount())
  if (container) container.remove()
  sheetRoot = sheetContainer = root = container = null
  useUI.getState().stopRest()
})

describe('Focus workout view', () => {
  // TestFlight 11-08: the band chips were on the set list only.
  it('picks the bands of the set on screen, as the list does', () => {
    mount({ id: SQUAT, target: { sets: 1, reps: 10 }, sets: [{ w: 0, r: 10, done: false }] }, {
      bands: [{ id: 'b-red', name: 'Red', color: '#eb5757', level: 'Heavy' }], bandEx: { [SQUAT]: true },
    })
    const chip = [...container.querySelectorAll('.focus-bands .chip.band')].find(b => b.textContent.includes('Red'))
    expect(chip).toBeTruthy()
    expect(chip.textContent).toContain('Heavy')
    act(() => chip.click())
    expect(useStore.getState().S.active.entries[0].sets[0].bands).toEqual(['b-red'])
  })

  // FocusView.css spaces the steppers and greys a finished set's numbers through .focus-set,
  // which the set's wrapper had lost: the label sat closer to the stepper above it than to its own.
  it('gives the set its focus-set class, with complete once it is done', () => {
    mount({ id: SQUAT, target: { sets: 2, reps: 5 }, sets: [{ w: 95, r: 5, done: true }, { w: 95, r: 5, done: false }] })
    const set = container.querySelector('[data-testid="focus-set"]')
    expect(set.classList.contains('focus-set')).toBe(true)
  })

  it('omits a plan that repeats the prescription and keeps plate guidance in the badge row', () => {
    mount({
      id: SQUAT,
      target: { sets: 1, reps: 5, weight: 95 },
      planned: { sets: 1, reps: 5, weight: 95 },
      plan: { kind: 'up' },
      sets: [{ w: 95, r: 5, done: false }],
    })

    const summary = container.querySelector('.focus-prescription')
    expect(summary.textContent).not.toContain('Plan:')
    const plate = summary.querySelector('.focus-badge.plate')
    expect(plate).toBeTruthy()
    expect(plate.textContent).toContain('25 per side')
    expect(container.querySelector('.plateline')).toBeNull()
  })

  it('shows only a changed plan as a badge because the prescription already shows today', () => {
    mount({
      id: SQUAT,
      target: { sets: 4, reps: 8, weight: 95 },
      planned: { sets: 3, reps: 5, weight: 95 },
      plan: { kind: 'up' },
      sets: Array.from({ length: 4 }, () => ({ w: 95, r: 8, done: false })),
    })

    const summary = container.querySelector('.focus-prescription')
    const plan = summary.querySelector('.focus-badge.plan')
    expect(plan).toBeTruthy()
    expect(plan.textContent).toBe('Plan: 3 × 5')
    expect(summary.textContent).toContain('8 Reps')
    expect(summary.textContent).not.toContain('today')
  })

  // Issue #1104: after a weight increase double progression aims at the floor of its range, so
  // target.reps equals target.repsMin. The badge used to print "8–8" instead of the plan's range.
  it('shows the plan\'s whole rep range when today aims at the floor of it', () => {
    mount({
      id: SQUAT,
      target: { sets: 3, reps: 8, repsMin: 8, weight: 95 },
      planned: { sets: 3, reps: 12, repsMin: 8, weight: 95 },
      plan: { kind: 'up' },
      sets: Array.from({ length: 3 }, () => ({ w: 95, r: 8, done: false })),
    })

    const summary = container.querySelector('.focus-prescription')
    expect(summary.textContent).toContain('8–12 Reps')
    expect(summary.textContent).not.toContain('8–8')
  })

  it('keeps a rep range readable when there is no plan to read it from', () => {
    mount({
      id: SQUAT,
      target: { sets: 3, reps: 12, repsMin: 8, weight: 95 },
      sets: Array.from({ length: 3 }, () => ({ w: 95, r: 12, done: false })),
    })

    expect(container.querySelector('.focus-prescription').textContent).toContain('8–12 Reps')
  })

  // QA 1.4.8: "8 Reps, @ 72.5 kg" stood over a warm-up of 35.
  it('says a warm-up is one, with its own rest, and not the work sets\' numbers', () => {
    const warm = done => ({ w: 45, r: 5, phase: 'warmup', done })
    mount({ id: SQUAT, target: { sets: 1, reps: 8, weight: 95, restSec: 180, warmupRestSec: 60 }, sets: [warm(false), warm(false), { w: 95, r: 8, done: false }] })
    const badges = () => [...container.querySelectorAll('.focus-prescription > .focus-badge:not(.plate)')].map(b => b.textContent)
    expect(badges()).toEqual(['1/3', 'Warm-up', expect.stringContaining('60s')])
    act(() => root.unmount()); container.remove()
    mount({ id: SQUAT, target: { sets: 1, reps: 8, weight: 95, restSec: 180 }, sets: [warm(true), { w: 95, r: 8, done: false }] })
    expect(badges().join(' ')).toContain('8 Reps')
    expect(badges().join(' ')).not.toContain('Warm-up')
  })

  it('offers the per-exercise progression switch and marks the current exercise', () => {
    mount({ id: SQUAT, target: { sets: 1, reps: 5, weight: 95 }, sets: [{ w: 95, r: 5, done: false }] })

    const item = [...openMenu().querySelectorAll('.menu-item')]
      .find(el => el.querySelector('.tt')?.textContent === 'Don’t count for progression')
    expect(item).toBeTruthy()
    act(() => item.click())

    expect(useStore.getState().S.active.entries[0].noProg).toBe(true)
    const status = container.querySelector('.focus-prescription .focus-badge.warning')
    expect(status).toBeTruthy()
    expect(status.textContent).toContain('Not counted for progression')
    expect(container.querySelector('.noprog')).toBeNull()
  })

  // Discord: "In Focus mode, how do I add an extra set?" The ⋯ menu has it now, with the warm-up,
  // like the Cards layout's buttons; the new set is the one on screen when the others are done.
  it('adds a set and a warm-up set from the exercise menu', () => {
    mount({ id: SQUAT, target: { sets: 2, reps: 5, weight: 95 }, sets: [{ w: 95, r: 5, done: true }, { w: 95, r: 5, done: true }] })
    const pick = label => {
      const item = [...openMenu().querySelectorAll('.menu-item')].find(el => el.querySelector('.tt')?.textContent === label)
      expect(item, label).toBeTruthy()
      act(() => item.click())
      act(() => sheetRoot.unmount()); sheetContainer.remove(); sheetRoot = sheetContainer = null
    }
    pick('Add set')
    const sets = () => useStore.getState().S.active.entries[0].sets
    expect(sets()).toHaveLength(3)
    expect(sets()[2]).toMatchObject({ w: 95, r: 5, done: false })
    expect(container.querySelectorAll('.focus-dots button')).toHaveLength(3)
    expect(container.querySelector('.focus-dots button.active').getAttribute('aria-label')).toBe('Set 3')
    pick('Add warm-up set')
    expect(sets()).toHaveLength(4)
    expect(sets().filter(row => row.phase === 'warmup' || row.warmup)).toHaveLength(1)
  })

  it('title-cases the exercise menu\'s heading like the Cards layout does', () => {
    mount({ id: SQUAT, target: { sets: 1, reps: 5, weight: 95 }, sets: [{ w: 95, r: 5, done: false }] })
    expect(openMenu().querySelector('h3').className).toBe('capitalize')
  })

  it('uses the exercise rest-pause duration for a new burst', () => {
    mount({
      id: SQUAT,
      target: { sets: 1, reps: 5, weight: 95, intensifier: { type: 'restpause', restSec: 7 } },
      sets: [{ w: 95, r: 5, done: false }],
    })

    act(() => container.querySelector('button[aria-label="Set menu"]').click())
    const sheet = useUI.getState().sheets.at(-1)
    sheetContainer = document.createElement('div')
    document.body.appendChild(sheetContainer)
    sheetRoot = createRoot(sheetContainer)
    act(() => sheetRoot.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
    const item = [...sheetContainer.querySelectorAll('.menu-item')]
      .find(el => el.querySelector('.tt')?.textContent === 'Add burst')
    act(() => item.click())

    expect(useStore.getState().S.active.entries[0].sets[0].clusters[0].restSec).toBe(7)
  })

  it('renders an empty state with Add set when an exercise has zero sets', () => {
    mount({ id: SQUAT, target: { sets: 1, reps: 5, weight: 95 }, sets: [] })
    expect(container.querySelector('[data-testid="focus-view"]')).toBeTruthy()
    expect(container.querySelector('[data-testid="focus-set"]')).toBeNull()
    expect(container.querySelector('.focus-progress')).toBeNull()
    expect(container.querySelector('.focus-pager')).toBeNull()
    expect(container.textContent).toContain('0 sets')

    const add = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Add set')
    expect(add).toBeTruthy()
    act(() => add.click())

    expect(useStore.getState().S.active.entries[0].sets).toHaveLength(1)
    expect(container.querySelector('[data-testid="focus-set"]')).toBeTruthy()
    expect(container.querySelector('.focus-progress').textContent).toBe('1/1')
  })

  it('counts both sides of a timed hold as one set', () => {
    const row = (side, done) => ({ sec: 20, w: 0, done, side })
    mount({ id: '1001', target: { mode: 'time', sets: 3, sec: 20, side: true }, sets: [row('L', true), row('R', true), row('L', false), row('R', false), row('L', false), row('R', false)] })
    expect(container.querySelector('.focus-progress').textContent).toBe('2/3')
  })

  it('survives deleting the sole L/R timed set pair in saved-workout edit mode', () => {
    const S = clone(DEF)
    S.workoutView = 'focus'
    S.workouts = [{
      id: 'saved', d: '2026-09-22', start: 1000, end: 2000, routineIds: [], name: 'Core', prs: [],
      entries: [{
        id: '1002',
        target: { sets: 1, sec: 30, mode: 'time', side: true },
        sets: [{ sec: 30, w: 0, done: true, side: 'L' }, { sec: 30, w: 0, done: true, side: 'R' }],
      }],
    }]
    editCompletedSession(S, 'saved')
    useStore.setState({ S, user: null })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))

    act(() => container.querySelector('button[aria-label="Set menu"]').click())
    const sheet = useUI.getState().sheets.at(-1)
    sheetContainer = document.createElement('div')
    document.body.appendChild(sheetContainer)
    sheetRoot = createRoot(sheetContainer)
    act(() => sheetRoot.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))

    const del = [...sheetContainer.querySelectorAll('.menu-item')].find(el => el.querySelector('.tt')?.textContent === 'Delete set')
    expect(del).toBeTruthy()
    act(() => del.click())

    expect(useStore.getState().S.active.entries[0].sets).toHaveLength(0)
    expect(container.querySelector('[data-testid="focus-set"]')).toBeNull()
    expect(container.textContent).toContain('0 sets')
    expect([...container.querySelectorAll('button')].some(b => b.textContent.trim() === 'Add set')).toBe(true)
  })
})

// The speed stepper follows the profile's speed unit like the set row does (lib/speed.js): shown,
// stepped and typed in mph, stored in km/h. It used to say km/h whatever the setting.
describe('Focus view cardio speed', () => {
  const BIKE = '2138'   // stationary bike, cardio
  const bike = () => ({ id: BIKE, target: { sets: 1, min: 20, speed: 8 }, sets: [{ min: 20, speed: 8, done: false }] })
  const cell = () => container.querySelector('button[aria-label="Increase speed"]').closest('.stp-w')
  const stored = () => useStore.getState().S.active.entries[0].sets[0].speed
  const type = value => {
    const input = cell().querySelector('input')
    act(() => {
      Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  it('reads, steps and takes typing in mph for a profile in pounds, and stores km/h', () => {
    mount(bike())
    expect(cell().querySelector('.stp-l').textContent).toBe('Speed (mph)')
    expect(cell().querySelector('input').value).toBe('4.97')   // 8 km/h
    act(() => container.querySelector('button[aria-label="Increase speed"]').click())
    expect(stored()).toBe(8.8)
    type('6')
    expect(stored()).toBe(9.66)
  })

  it('follows a chosen unit over the weight unit, and leaves km/h as it was', () => {
    mount(bike(), { unit: 'kg', speedUnit: 'mph' })
    expect(cell().querySelector('.stp-l').textContent).toBe('Speed (mph)')
    act(() => root.unmount()); container.remove()
    mount(bike(), { speedUnit: 'kmh' })
    expect(cell().querySelector('.stp-l').textContent).toBe('Speed (km/h)')
    expect(cell().querySelector('input').value).toBe('8')
    act(() => container.querySelector('button[aria-label="Increase speed"]').click())
    expect(stored()).toBe(8.5)
  })
})

describe('Focus: rest-pause rows, sides and a saved workout (QA 1.4.8)', () => {
  const PLANK = '0463'
  const set0 = () => useStore.getState().S.active.entries[0].sets[0]
  it('takes a burst off, its reps off the total', () => {
    mount({ id: SQUAT, target: { sets: 1, reps: 8 }, sets: [{ w: 100, r: 14, type: 'restpause', done: false, clusters: [{ r: 4, restSec: 15 }, { r: 2, restSec: 15 }] }] })
    const x = container.querySelectorAll('.focus-extra-x')
    expect([...x].map(b => b.getAttribute('aria-label'))).toEqual(['Burst 1: Remove', 'Burst 2: Remove'])
    act(() => x[0].click())
    expect(set0().r).toBe(10)
    expect(set0().clusters.map(c => c.r)).toEqual([2])
  })
  it('takes a drop off', () => {
    mount({ id: SQUAT, target: { sets: 1, reps: 8 }, sets: [{ w: 100, r: 8, done: false, drops: [{ w: 80, r: 8 }, { w: 60, r: 8 }] }] })
    act(() => container.querySelector('.focus-extra-x').click())
    expect(set0().drops.map(d => d.w)).toEqual([60])
    expect(set0().r).toBe(8)
  })
  it('says which side of a per-side hold is up', () => {
    mount({ id: PLANK, target: { sets: 1, sec: 30, mode: 'time', side: true }, sets: [{ sec: 30, side: 'L', done: true }, { sec: 30, side: 'R', done: false }] })
    expect(container.querySelector('.focus-timed strong').textContent).toBe('Right · 30s hold')
    expect(container.querySelector('.focus-tags').textContent).toContain('Per side')
  })
  it('opens the numbers of a saved workout for correcting, done as they are', () => {
    mount({ id: SQUAT, target: { sets: 1, reps: 8 }, sets: [{ w: 100, r: 8, done: true }] })
    const load = () => container.querySelector('[data-testid="focus-set"] button[aria-label="Increase load"]')
    expect(load().disabled).toBe(true)
    act(() => useStore.setState(s => ({ S: { ...s.S, active: { ...s.S.active, editingWorkoutId: 'w1' } } })))
    expect(load().disabled).toBe(false)
    act(() => useStore.setState(s => ({ S: { ...s.S, active: { ...s.S.active, entries: [{ id: PLANK, target: { sets: 1, sec: 30, mode: 'time' }, sets: [{ sec: 30, done: true }] }] } } })))
    expect(container.querySelector('[data-testid="focus-set"] button[aria-label="Increase seconds"]').disabled).toBe(false)
  })
  it('names the session the list names: the routine’s own, not the newest anywhere', () => {
    const past = (id, d, rid) => ({ id, d, start: new Date(d + 'T10:00').getTime(), routineIds: [rid], entries: [{ id: SQUAT, rid, target: { reps: 8 }, sets: [{ w: 100, r: 8, done: true }] }] })
    mount({ id: SQUAT, rid: 'a', target: { sets: 1, reps: 8 }, sets: [{ w: 100, r: 8, done: false }] }, {
      workouts: [past('w2', '2026-09-20', 'b'), past('w1', '2026-09-12', 'a')],
      routines: [{ id: 'a', name: 'A', ex: [{ id: SQUAT }] }, { id: 'b', name: 'B', ex: [{ id: SQUAT }] }],
    })
    expect(container.querySelector('.focus-last').textContent).toContain('12')
  })
})
