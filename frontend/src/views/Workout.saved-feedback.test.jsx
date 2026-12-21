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
