// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

vi.mock('../lib/sound.js', () => ({ beep: vi.fn(), vibrate: vi.fn(), unlock: vi.fn() }))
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
  act(() => container.querySelector('button[aria-label="More"]').click())
  const sheet = useUI.getState().sheets.at(-1)
  sheetContainer = document.createElement('div')
  document.body.appendChild(sheetContainer)
  sheetRoot = createRoot(sheetContainer)
  act(() => sheetRoot.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return unfold(sheetContainer)
}

beforeEach(() => {
  useUI.setState({ sheets: [], toastMsg: '', toastAction: null, timer: null, work: null })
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
  const twoSets = () => mount({ id: SQUAT, target: { sets: 2, reps: 5 }, sets: [{ w: 95, r: 5, done: false }, { w: 105, r: 5, done: false }] }, { restSec: 90 })
  const complete = () => act(() => container.querySelector('[data-tour="tick"]').click())
  const currentLoad = () => container.querySelector('.focus-set input[aria-label="load"]').value
  it('undo after auto-advance returns to the logged row and lets a correction advance again', () => {
    twoSets()
    complete()
    expect(currentLoad()).toBe('105')
    expect(useUI.getState().timer).toMatchObject({ forIdx: 0, forSet: 0 })
    expect(useUI.getState().toastAction?.label).toBe('Undo')
    act(() => useUI.getState().toastAction.run())
    expect(useStore.getState().S.active.entries[0].sets[0]).toEqual({ w: 95, r: 5, done: false })
    expect(currentLoad()).toBe('95')
    expect(useUI.getState().timer).toBeNull()
    complete()
    expect(currentLoad()).toBe('105')
  })

  it.each([false, true])('undo restores an interrupted pause unless the clock changed later (%s)', later => {
    twoSets()
    const pausedAt = Date.now() - 5000
    act(() => useStore.getState().update(s => { s.active.start = pausedAt - 8000; s.active.pausedAt = pausedAt }))
    complete()
    const undo = useUI.getState().toastAction.run
    expect(useStore.getState().S.active.pausedAt).toBeUndefined()
    if (later) act(() => useStore.getState().update(s => { s.active.pausedAt = pausedAt + 5000 }))
    act(() => undo())
    const session = useStore.getState().S.active
    expect(session.pausedAt).toBe(later ? pausedAt + 5000 : pausedAt)
    expect(session.entries[0].sets[0].done).toBe(false)
    if (!later) {
      expect(session.start).toBe(pausedAt - 8000)
      expect(session.pauses).toBeUndefined()
      expect(session.pausedMs).toBeUndefined()
    }
  })

  it('undo in a past workout leaves an existing rest for the same row alone', () => {
    twoSets()
    act(() => useStore.getState().update(s => { s.active.backfill = true }))
    act(() => useUI.getState().startRest(45, 0, { forSet: 0 }))
    const original = useUI.getState().timer.id
    complete()
    act(() => useUI.getState().toastAction.run())
    expect(useStore.getState().S.active.entries[0].sets[0].done).toBe(false)
    expect(useUI.getState().timer?.id).toBe(original)
  })

  it('undo keeps a newer rest started for the same row in the same turn', async () => {
    twoSets()
    complete()
    const undo = useUI.getState().toastAction.run
    act(() => useUI.getState().startRest(45, 0, { forSet: 0 }))
    const replacement = useUI.getState().timer.id
    await Promise.resolve()
    act(() => undo())
    expect(useStore.getState().S.active.entries[0].sets[0].done).toBe(false)
    expect(useUI.getState().timer?.id).toBe(replacement)
  })

  it('undo cannot revert a set changed since the tap or interrupt a newer timer', () => {
    twoSets()
    complete()
    const undo = useUI.getState().toastAction?.run
    act(() => useStore.getState().update(s => { s.active.entries[0].sets[0].r = 6 }))
    act(() => useUI.getState().startRest(45, 1, { forSet: 0 }))
    act(() => undo())
    expect(useStore.getState().S.active.entries[0].sets[0]).toMatchObject({ r: 6, done: true })
    expect(useUI.getState().timer.forIdx).toBe(1)
  })

  it.each(['load', 'reps'])('discards a %s drag if the next set has the same values', field => {
    mount({ id: SQUAT, target: { sets: 2, reps: 5 }, sets: [{ w: 95, r: 5, done: false }, { w: 95, r: 5, done: false }] })
    const input = () => container.querySelector(`.focus-set input[aria-label="${field}"]`)
    const pointer = (type, x) => act(() => input().dispatchEvent(new PointerEvent('pointer' + type, {
      bubbles: true, pointerId: 1, button: 0, clientX: x, clientY: 100, isPrimary: true, pointerType: 'touch',
    })))
    const initial = input().value
    pointer('down', 100)
    pointer('move', 140)
    expect(input().value).not.toBe(initial)
    act(() => useStore.getState().update(s => { s.active.entries[0].sets[0].done = true }))
    pointer('up', 140)
    expect(input().value).toBe(initial)
    expect(useStore.getState().S.active.entries[0].sets[1]).toMatchObject({ w: 95, r: 5 })
  })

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

  it('writes the last set of an AMRAP slot as "5+ Reps", and only that set', () => {
    const target = { sets: 3, reps: 5, weight: 95, lastToFailure: true }
    mount({
      id: SQUAT, target,
      sets: [{ w: 95, r: 5, done: true }, { w: 95, r: 5, done: true }, { w: 95, r: 5, done: false, failure: true }],
    })
    expect(container.querySelector('.focus-prescription').textContent).toContain('5+ Reps')
    act(() => root.unmount()); container.remove()
    mount({ id: SQUAT, target, sets: [{ w: 95, r: 5, done: false }, { w: 95, r: 5, done: false }, { w: 95, r: 5, done: false, failure: true }] })
    const text = container.querySelector('.focus-prescription').textContent
    expect(text).toContain('5 Reps')
    expect(text).not.toContain('5+')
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
