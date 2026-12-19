// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RestTimer from './RestTimer.jsx'
import { bindAuto, useUI } from '../store/useUI.js'
import { useStore } from '../store/useStore.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn() }))

let host, root, originalS

beforeEach(() => {
  vi.useFakeTimers()
  originalS = useStore.getState().S
  useStore.setState({ S: { ...originalS, sound: false, timedSetOvertime: true } })
  useUI.setState({ timer: null, work: null, countIn: null, timerFlashId: 0 })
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
  it('keeps Ready and its Dismiss action across a remount', () => {
    act(() => useUI.getState().startRest(1, 4))
    act(() => vi.advanceTimersByTime(1000))
    mount()

    expect(host.querySelector('#timer .t').textContent).toBe('+0:00')
    expect(host.querySelector('#timer .lbl').textContent).toBe('Ready')
    expect(host.querySelector('#timer .lbl').getAttribute('role')).toBe('status')
    expect(host.querySelector('#timer .skip .on').textContent).toBe('Dismiss')
    expect(useUI.getState().timer.forIdx).toBe(4)

    act(() => root.render(null))
    expect(host.querySelector('#timer')).toBeNull()
    mount()
    expect(host.querySelector('#timer .lbl').textContent).toBe('Ready')
    act(() => host.querySelector('#timer .skip').click())
    expect(useUI.getState().timer).toBeNull()
  })

  // #1979: a rest that ran out counts on from its end instead of standing still at Ready.
  it('counts a finished rest on from its end, with Ready under the clock', () => {
    act(() => useUI.getState().startRest(1, 0))
    mount()
    act(() => vi.advanceTimersByTime(1000))
    expect(host.querySelector('#timer.ready .t').textContent).toBe('+0:00')
    act(() => vi.advanceTimersByTime(23_000))
    expect(host.querySelector('#timer .t').textContent).toBe('+0:23')
    expect(host.querySelector('#timer .tclock').getAttribute('aria-label')).toBe('Ready. Change the time left')
    act(() => vi.advanceTimersByTime(60_000))
    expect(host.querySelector('#timer .t').textContent).toBe('+1:23')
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
    expect(host.querySelector('#timer .lbl').textContent).toBe('Ready')
    expect(pause()).toBeNull()

    act(() => useUI.getState().startWork(30, 'Hold', vi.fn()))
    expect(host.querySelector('#timer.working')).not.toBeNull()
    expect(pause()).toBeNull()
  })
})

describe('RestTimer count-in of another length', () => {
  it('counts a 10 second count-in down on the bar, and drops it when the hold starts', () => {
    const started = vi.fn()
    useStore.setState({ S: { ...useStore.getState().S, countInSec: 10 } })
    const unbind = bindAuto({ startHold: started })
    act(() => useUI.getState().startCountIn({ idx: 0, i: 0, id: 'plank', plan: 30, label: 'Plank' }, { manual: true }))
    mount()
    expect(host.querySelector('#timer.countin .t').textContent).toBe('10')
    act(() => vi.advanceTimersByTime(4000))
    expect(host.querySelector('#timer.countin .t').textContent).toBe('6')
    expect(started).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(6000))
    expect(started).toHaveBeenCalledOnce()
    expect(host.querySelector('#timer')).toBeNull()
    unbind()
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
