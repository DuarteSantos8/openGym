// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout, { deleteActiveSet } from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

vi.mock('../lib/sound.js', () => ({ beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), beacon: vi.fn(), appBase: () => '/' }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, container, refusedKey
const realSet = Storage.prototype.setItem
vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
  if (key === refusedKey) throw new DOMException('quota', 'QuotaExceededError')
  return realSet.call(this, key, value)
})
const saved = () => container.querySelector('.iv-set-saved')
const tick = () => act(() => container.querySelector('[data-tour="tick"]').click())
const row = () => useStore.getState().S.active.entries[0].sets[0]
const disk = () => JSON.parse(localStorage.getItem('gym_state_v1'))
beforeEach(() => {
  refusedKey = null
  localStorage.clear()
  vi.useFakeTimers()
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  useUI.setState({ sheets: [], toastMsg: '', toastAction: null, timer: null, work: null, swipeHint: null, setFlash: null })
  const S = structuredClone(DEF)
  S.hints = { swipeSets: true }
  S.workoutView = 'list'
  S.active = { id: 'saved-feedback', d: '2026-12-21', start: Date.now(), name: 'Feedback', cur: 0, workoutView: 'list',
    entries: [{ id: '0025', target: { mode: 'reps', sets: 3, reps: 8 },
      sets: [{ w: 70, r: 8, done: false }, { w: 60, r: 8, done: false }, { w: 50, r: 8, done: false }] }] }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  vi.clearAllTimers()
  vi.useRealTimers()
  refusedKey = null
})
describe('device-local set feedback', () => {
  it('hides immediately when the completed set is undone', () => {
    tick()
    expect(row().done).toBe(true)
    expect(saved()?.textContent).toBe('Saved')
    expect(useUI.getState().toastAction?.label).toBe('Undo')
    act(() => useUI.getState().runToastAction())
    expect(row().done).toBe(false)
    expect(saved()).toBeNull()
  })
  it('hides immediately when the completed row is deleted', () => {
    tick()
    expect(saved()).not.toBeNull()
    act(() => expect(deleteActiveSet(0, 0)).toBe(true))
    expect(row().w).toBe(60)
    expect(saved()).toBeNull()
  })
  it('keeps Saved while superset advancement clones the active workout', () => {
    act(() => useStore.getState().update(s => {
      s.active.entries[0].sg = 'pair'
      s.active.entries.push({ id: '0005', sg: 'pair', target: { mode: 'reps', sets: 2, reps: 8 },
        sets: [{ w: 10, r: 8, done: false }, { w: 10, r: 8, done: false }] })
    }))
    tick()
    expect(row().done).toBe(true)
    expect(useStore.getState().S.active.cur).toBe(1)
    expect(saved()?.textContent).toBe('Saved')
  })
  it('keeps Saved when collapse-completed advances to the next exercise', () => {
    act(() => useStore.getState().update(s => {
      s.active.collapseCompleted = true
      s.active.entries[0].sets.splice(1)
      s.active.entries.push({ id: '0005', target: { mode: 'reps', sets: 1, reps: 8 },
        sets: [{ w: 10, r: 8, done: false }] })
    }))
    tick()
    expect(row().done).toBe(true)
    expect(useStore.getState().S.active.cur).toBe(1)
    expect(saved()?.textContent).toBe('Saved')
  })
  it('keeps Saved across other edits and a late hold timestamp write', () => {
    tick()
    const before = row()
    act(() => useStore.getState().update(s => {
      s.active.entries[0].sets[1].r = 9
      s.active.entries[0].sets[0].at -= 2000
    }, true))
    expect(row()).not.toBe(before)
    expect(row().at).toBe(before.at - 2000)
    expect(saved()?.textContent).toBe('Saved')
    expect(disk().active.entries[0].sets[0]).toEqual(row())
  })
  it('does not mistake another completed row with the same timestamp for the deleted one', () => {
    act(() => useStore.getState().update(s => {
      Object.assign(s.active.entries[0].sets[1], { done: true, at: Date.now() })
    }))
    tick()
    expect(saved()?.textContent).toBe('Saved')
    act(() => expect(deleteActiveSet(0, 0)).toBe(true))
    expect(row().done).toBe(true)
    expect(saved()).toBeNull()
    act(() => useUI.getState().runToastAction())
    expect(row().w).toBe(70)
    expect(row().done).toBe(true)
    expect(saved()).toBeNull()
  })
  it('keeps the marker with the same row when another row is inserted before it', () => {
    tick()
    act(() => useStore.getState().update(s => {
      s.active.entries[0].sets.unshift({ w: 65, r: 8, done: false })
    }, true))
    expect(saved()?.textContent).toBe('Saved')
    expect(row().done).toBe(false)
    expect(useStore.getState().S.active.entries[0].sets[1].done).toBe(true)
    act(() => expect(deleteActiveSet(0, 1)).toBe(true))
    expect(saved()).toBeNull()
  })
  it('does not revive feedback after an uncheck and later non-UI recheck', () => {
    tick()
    act(() => useStore.getState().update(s => {
      s.active.entries[0].sets[0].done = false
    }, true))
    expect(saved()).toBeNull()
    act(() => useStore.getState().update(s => {
      s.active.entries[0].sets[0].done = true
    }, true))
    expect(saved()).toBeNull()
  })
  it('does not confirm an identical replacement row', () => {
    tick()
    expect(saved()?.textContent).toBe('Saved')
    act(() => useStore.getState().update(s => {
      s.active.entries[0].sets[0] = { ...s.active.entries[0].sets[0] }
    }, true))
    expect(row().done).toBe(true)
    expect(saved()).toBeNull()
  })
  it.each(['gym_state_wid', 'gym_state_owner'])('shows Saved when the body write succeeds but %s fails', async key => {
    refusedKey = key
    tick()
    expect(disk().active.entries[0].sets[0].done).toBe(true)
    expect(saved()?.textContent).toBe('Saved')
    await act(async () => { await vi.dynamicImportSettled() })
    expect(useUI.getState().toastMsg).not.toMatch(/not saved|Could not save/)
  })
  it('does not show Saved when the body write fails', async () => {
    refusedKey = 'gym_state_v1'
    tick()
    expect(row().done).toBe(true)
    expect(disk()?.active?.entries[0]?.sets[0]?.done).not.toBe(true)
    expect(saved()).toBeNull()
    await act(async () => { await vi.dynamicImportSettled() })
    expect(useUI.getState().toastMsg).toContain('not saved')
  })
  it('removes the confirmation at 1400 ms', () => {
    tick()
    expect(saved()).not.toBeNull()
    act(() => vi.advanceTimersByTime(1400))
    expect(saved()).toBeNull()
  })
})
