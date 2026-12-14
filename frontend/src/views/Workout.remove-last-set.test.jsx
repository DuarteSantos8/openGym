// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout, { deleteActiveSet } from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

// Removing the last set that was still open finishes the exercise, as ticking it would have:
// the marker moves on to what is left, or the workout is complete when that was the last
// exercise. Before, you had to un-tick and re-tick the previous set to get the same.

vi.mock('../lib/sound.js', () => ({ beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), prepareAudio: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), beacon: vi.fn(), appBase: () => '/' }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const row = (w, done = false) => ({ w, r: 8, done })
const entry = (id, sets, extra = {}) => ({ id, target: { sets: sets.length, reps: 8 }, sets, ...extra })

let root, container
function setActive(entries, { view = 'list', collapse = true, cur = 0, editing = false } = {}) {
  const S = clone(DEF)
  S.workoutView = view
  S.collapseCompleted = collapse
  S.wc = { ...S.wc, setShortcuts: true }   // the Add warm-up / Remove set / Add set row
  S.active = { id: 'rm-last', d: '2026-12-02', start: Date.now(), routineId: null, name: 'Remove', bw: null, cur, entries, workoutView: view, ...(editing ? { editingWorkoutId: 'w1' } : {}) }
  useStore.setState({ S, user: null })
}
const active = () => useStore.getState().S.active
function render() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
const buttonByLabel = label => [...container.querySelectorAll('button')].find(b => b.textContent.trim() === label || b.getAttribute('aria-label') === label)

beforeEach(() => {
  vi.useFakeTimers()
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  useUI.setState({ sheets: [], toastMsg: '', toastAction: null, timer: null, work: null })
  useStore.setState({ S: clone(DEF), user: null })
  root = container = null
})
afterEach(() => {
  if (root) act(() => root.unmount())
  if (container) container.remove()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('deleteActiveSet reports a finished exercise', () => {
  it('calls back when the removed set was the last open one', () => {
    setActive([entry('1001', [row(80, true), row(80, true), row(80)])])
    const done = vi.fn()
    expect(deleteActiveSet(0, 2, { onExerciseDone: done })).toBe(true)
    expect(done).toHaveBeenCalledWith(0)
  })

  it('stays quiet while another set is still open', () => {
    setActive([entry('1001', [row(80, true), row(80), row(80)])])
    const done = vi.fn()
    deleteActiveSet(0, 2, { onExerciseDone: done })
    expect(done).not.toHaveBeenCalled()
  })

  it('stays quiet for a ticked set, which finishes nothing new', () => {
    setActive([entry('1001', [row(80, true), row(80, true)])])
    const done = vi.fn()
    deleteActiveSet(0, 1, { onExerciseDone: done })
    expect(done).not.toHaveBeenCalled()
  })

  it('stays quiet when editing a saved workout', () => {
    setActive([entry('1001', [row(80, true), row(80)])], { editing: true })
    const done = vi.fn()
    deleteActiveSet(0, 1, { editing: true, onExerciseDone: done })
    expect(done).not.toHaveBeenCalled()
  })

  it('stays quiet when the set could not be removed', () => {
    setActive([entry('1001', [row(80)])])
    const done = vi.fn()
    expect(deleteActiveSet(0, 0, { onExerciseDone: done })).toBe(false)
    expect(done).not.toHaveBeenCalled()
  })

  it('counts a timed per-side pair as one set', () => {
    const pair = done => [{ sec: 30, w: 0, done, side: 'L' }, { sec: 30, w: 0, done, side: 'R' }]
    setActive([entry('1002', [...pair(true), ...pair(false)], { target: { sets: 2, sec: 30, mode: 'time', side: true } })])
    const cb = vi.fn()
    deleteActiveSet(0, 2, { onExerciseDone: cb })
    expect(cb).toHaveBeenCalledWith(0)
  })
})

describe('the workout moves on when the last open set is removed', () => {
  it('moves the marker to the next exercise in a folding list', () => {
    setActive([entry('1001', [row(80, true), row(80, true), row(80)]), entry('1002', [row(60), row(60)])])
    render()
    act(() => { buttonByLabel('Remove set').click() })
    expect(active().entries[0].sets).toHaveLength(2)
    expect(active().cur).toBe(1)
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  it('leaves the marker where it is while the exercise still has an open set', () => {
    setActive([entry('1001', [row(80, true), row(80), row(80)]), entry('1002', [row(60), row(60)])])
    render()
    act(() => { buttonByLabel('Remove set').click() })
    expect(active().entries[0].sets).toHaveLength(2)
    expect(active().cur).toBe(0)
  })

  it('offers to finish the workout when that was the last exercise', () => {
    setActive([entry('1001', [row(80, true), row(80, true), row(80)])])
    render()
    act(() => { buttonByLabel('Remove set').click() })
    expect(active().entries[0].sets).toHaveLength(2)
    expect(useUI.getState().sheets).toHaveLength(1)
  })

  it('does nothing extra for an exercise that was not finished by the removal', () => {
    setActive([entry('1001', [row(80), row(80), row(80)])])
    render()
    act(() => { buttonByLabel('Remove set').click() })
    expect(active().cur).toBe(0)
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  it('moves to the superset partner that still has sets to do, as a tick would', () => {
    setActive([
      entry('1001', [row(80, true), row(80)], { sg: 'pair' }),
      entry('1002', [row(60), row(60)], { sg: 'pair' }),
    ])
    render()
    act(() => { buttonByLabel('Remove set').click() })
    expect(active().entries[0].sets).toHaveLength(1)
    expect(active().cur).toBe(1)
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  it('treats a timed per-side pair as one set: an open left hold counts', () => {
    const half = (done, side) => ({ sec: 30, w: 0, done, side })
    setActive([entry('1003', [half(true, 'L'), half(true, 'R'), half(false, 'L'), half(true, 'R')], { target: { sets: 2, sec: 30, mode: 'time', side: true } })])
    render()
    act(() => { buttonByLabel('Remove set').click() })
    expect(active().entries[0].sets).toHaveLength(2)
    expect(useUI.getState().sheets).toHaveLength(1)
  })

  describe('by swipe, which keeps its Undo', () => {
    const pointer = (target, type, x) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.assign(event, { pointerId: 7, pointerType: 'touch', clientX: x, clientY: 300 })
      act(() => { target.dispatchEvent(event) })
    }
    const swipeLeft = target => {
      pointer(target, 'pointerdown', 330); pointer(target, 'pointermove', 200); pointer(target, 'pointermove', 60); pointer(target, 'pointerup', 60)
      act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
    }
    let widthSpy
    beforeEach(() => {
      widthSpy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360)
      // happy-dom animates on its own clock; end each animation on the faked one.
      vi.spyOn(Element.prototype, 'animate').mockImplementation(function (_, o) {
        const a = { onfinish: null, cancel: () => clearTimeout(t) }
        const t = setTimeout(() => a.onfinish?.(), o?.duration || 0)
        return a
      })
    })
    afterEach(() => { widthSpy.mockRestore(); vi.mocked(Element.prototype.animate).mockRestore?.() })

    it('a timed exercise gets no "Hold logged" toast over the removal\u2019s Undo', () => {
      setActive([entry('1004', [{ sec: 30, w: 0, done: true }, { sec: 30, w: 0 }], { target: { sets: 2, sec: 30, mode: 'time' } }), entry('1002', [row(60)])])
      useStore.setState({ S: { ...useStore.getState().S, hints: { swipeSets: true } } })
      render()
      swipeLeft(container.querySelectorAll('.swrow')[1])
      act(() => vi.advanceTimersByTime(800))
      expect(active().entries[0].sets).toHaveLength(1)
      expect(active().cur).toBe(1)                       // it did move on
      expect(useUI.getState().toastMsg).toBe('Set 2 gone.')
      expect(useUI.getState().toastAction.label).toBe('Undo')
    })
  })
})
