// @vitest-environment happy-dom
// The bar over the tab bar is drawn for what it shows (1.4.9), not for every toast, sheet and digit
// typed in the workout behind it, and still names the side a hold is on when that changes.
import React, { act, Profiler } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn() }))
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import RestTimer from './RestTimer.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host, draws
const active = side => ({ start: 1, entries: [{ id: '0025', sets: [{ sec: 30, side, w: 0 }] }] })
const setActive = a => act(() => useStore.setState(s => ({ S: { ...s.S, active: a } })))
beforeEach(() => {
  vi.useFakeTimers()
  useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), active: active('L') } })
  draws = 0
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host)
  act(() => root.render(<Profiler id="bar" onRender={() => { draws++ }}><RestTimer /></Profiler>))
})
afterEach(() => { act(() => { useUI.getState().stopWork(); useUI.getState().stopRest() }); act(() => root.unmount()); host.remove(); vi.useRealTimers() })

it('is not drawn for a toast or a number typed in the workout', () => {
  act(() => useUI.getState().startRest(90, 0))
  draws = 0
  act(() => useUI.getState().toast('Saved'))
  setActive({ ...active('L'), entries: [{ id: '0025', sets: [{ sec: 30, side: 'L', w: 20 }] }] })
  expect(draws).toBe(0)
  act(() => vi.advanceTimersByTime(2000))
  expect(draws).toBeGreaterThan(0)
})
it('names the side of the hold, and follows it', () => {
  act(() => useUI.getState().startWork(30, 'Side plank', () => {}, { idx: 0, i: 0, id: '0025' }))
  expect(host.textContent).toContain('Left · Side plank')
  setActive(active('R'))
  expect(host.textContent).toContain('Right · Side plank')
  setActive(active(undefined))
  expect(host.textContent).not.toMatch(/Left|Right/)
})
