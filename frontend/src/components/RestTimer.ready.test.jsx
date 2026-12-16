// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RestTimer from './RestTimer.jsx'
import { useUI } from '../store/useUI.js'
import { useStore } from '../store/useStore.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../lib/sound.js', () => ({ beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn() }))

let host, root, originalS

beforeEach(() => {
  vi.useFakeTimers()
  originalS = useStore.getState().S
  useStore.setState({ S: { ...originalS, sound: false, timedSetOvertime: true } })
  useUI.setState({ timer: null, work: null, timerFlashId: 0 })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.render(null))
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  useStore.setState({ S: originalS })
  host.remove()
  vi.useRealTimers()
})

const mount = () => act(() => root.render(<RestTimer />))

describe('RestTimer Ready and overtime display', () => {
  it('plays one smooth countdown to the real deadline and stops it on pause', () => {
    const cancel = vi.fn()
    const animate = vi.fn(() => ({ cancel }))
    const prior = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })
    try {
      useUI.setState({ timer: { left: 15, total: 30, endsAt: Date.now() + 14_800 } })
      mount()
      expect(animate).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ duration: 14_800 }))
      act(() => useUI.setState(s => ({ timer: { ...s.timer, left: 14 } })))
      expect(animate).toHaveBeenCalledTimes(1)
      act(() => useUI.getState().pauseRest())
      expect(cancel).toHaveBeenCalledOnce()
    } finally {
      if (prior) Object.defineProperty(HTMLElement.prototype, 'animate', prior)
      else delete HTMLElement.prototype.animate
    }
  })

  it('keeps Ready and its Dismiss action across a remount', () => {
    act(() => useUI.getState().startRest(1, 4))
    act(() => vi.advanceTimersByTime(1000))
    mount()

    expect(host.querySelector('#timer .t').textContent).toBe('Ready')
    expect(host.querySelector('#timer .t').getAttribute('role')).toBe('status')
    expect(host.querySelector('#timer .skip .on').textContent).toBe('Dismiss')
    expect(useUI.getState().timer.forIdx).toBe(4)

    act(() => root.render(null))
    expect(host.querySelector('#timer')).toBeNull()
    mount()
    expect(host.querySelector('#timer .t').textContent).toBe('Ready')
    act(() => host.querySelector('#timer .skip').click())
    expect(useUI.getState().timer).toBeNull()
  })

  it('shows a plus clock and an empty bar during opted-in overtime', () => {
    act(() => useUI.getState().startWork(2, 'Hold', vi.fn()))
    mount()
    act(() => vi.advanceTimersByTime(5000))

    expect(host.querySelector('#timer .t').textContent).toBe('+0:03')
    expect(host.querySelector('#timer .bar i').style.transform).toBe('scaleX(0)')
  })
})

// Pause sits between +15 and Skip (#193): it holds the rest where it is and says so, and the
// same button carries on from there. A rest that is over has nothing left to hold.
describe('RestTimer pause and resume', () => {
  const pause = () => host.querySelector('#timer .pause')

  it('pauses the countdown, shows it held, and resumes from the same second', () => {
    act(() => useUI.getState().startRest(90, 0))
    mount()
    act(() => vi.advanceTimersByTime(10000))
    expect(host.querySelector('#timer .t').textContent).toBe('1:20')
    expect(pause().getAttribute('aria-label')).toBe('Pause')

    act(() => pause().click())
    expect(host.querySelector('#timer').classList.contains('paused')).toBe(true)
    expect(pause().getAttribute('aria-label')).toBe('Resume')
    expect(pause().getAttribute('aria-pressed')).toBe('true')
    act(() => vi.advanceTimersByTime(60000))
    expect(host.querySelector('#timer .t').textContent).toBe('1:20')

    act(() => pause().click())
    expect(host.querySelector('#timer').classList.contains('paused')).toBe(false)
    act(() => vi.advanceTimersByTime(20000))
    expect(host.querySelector('#timer .t').textContent).toBe('1:00')
  })

  it('offers no pause once the rest is Ready, and none on the timed hold', () => {
    act(() => useUI.getState().startRest(1))
    mount()
    act(() => vi.advanceTimersByTime(1000))
    expect(host.querySelector('#timer .t').textContent).toBe('Ready')
    expect(pause()).toBeNull()

    act(() => useUI.getState().startWork(30, 'Hold', vi.fn()))
    expect(host.querySelector('#timer.working')).not.toBeNull()
    expect(pause()).toBeNull()
  })
})

describe('RestTimer switch-sides pause', () => {
  it('names the pause, counts it down, and goes without a Ready or a toast', () => {
    useUI.setState({ toastMsg: '' })
    act(() => useUI.getState().startRest(10, 0, { kind: 'switch' }))
    mount()
    expect(host.querySelector('#timer.switch .lbl')?.textContent).toBe('Switch sides')
    expect(host.querySelector('#timer .t').textContent).toBe('0:10')
    act(() => vi.advanceTimersByTime(10_000))
    expect(useUI.getState().timer).toBeNull()
    expect(useUI.getState().toastMsg).toBe('')
    expect(host.querySelector('#timer')).toBeNull()
  })
})

describe('rest dial', () => {
  function open() {
    mount()
    act(() => host.querySelector('#timer .tclock').click())
    const sheet = useUI.getState().sheets.at(-1)
    act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
    return () => act(() => host.querySelector('.iv-rest-reset').click())
  }
  it('resets without unpausing or losing the owning set', () => {
    act(() => useUI.getState().startRest(60, 3, { forSet: 4 }))
    act(() => vi.advanceTimersByTime(10_000))
    act(() => useUI.getState().pauseRest())
    const reset = open()
    reset()
    expect(useUI.getState().timer).toMatchObject({ paused: true, left: 60, forIdx: 3, forSet: 4 })
    act(() => useUI.getState().resumeRest())
    act(() => vi.advanceTimersByTime(1_000))
    expect(useUI.getState().timer.left).toBe(59)
  })
  it('resets a running countdown to its start after the sheet has been open', () => {
    act(() => useUI.getState().startRest(60, 3, { forSet: 4 }))
    const reset = open()
    act(() => vi.advanceTimersByTime(10_000))
    reset()
    expect(useUI.getState().timer).toMatchObject({ left: 60, endsAt: Date.now() + 60_000, forIdx: 3, forSet: 4 })
  })

  it('never resets a different rest or restarts one during a hold', () => {
    act(() => useUI.getState().startRest(60, 3))
    const reset = open()
    act(() => useUI.getState().startRest(30, 4))
    reset()
    expect(useUI.getState().timer).toMatchObject({ left: 30, forIdx: 4 })
    const resetAgain = open()
    act(() => useUI.getState().startWork(12, 'Hold', vi.fn()))
    resetAgain()
    expect(useUI.getState().timer).toBeNull()
    expect(useUI.getState().work).toBeTruthy()
  })
})
