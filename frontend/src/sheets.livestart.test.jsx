// @vitest-environment happy-dom
// Adjust start time on a running workout (PR #2117): the sheet is bound to the workout it opened
// for, Start now goes once anything is ticked, and Save moves the start the wheels show.
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { liveStartSheet } from './sheets.jsx'

const MIN = 60_000
const NOW = new Date(2026, 11, 17, 18, 30, 0).getTime()
const live = (id, over = {}) => ({ id, d: '2026-12-17', start: NOW - 20 * MIN, entries: [{ id: 'bench', sets: [{ w: 60, r: 8 }] }], ...over })
const setActive = active => useStore.setState(s => ({ S: { ...s.S, active } }))
const active = () => useStore.getState().S.active

const mounted = []
function open() {
  liveStartSheet()
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  const draw = () => act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  draw()
  return { host, draw, sheet }
}
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)

describe('Adjust start time sheet', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    useUI.setState({ sheets: [], toasts: [], toast: vi.fn() })
    document.body.innerHTML = ''
  })
  afterEach(() => {
    act(() => { mounted.splice(0).forEach(r => r.unmount()) })
    vi.useRealTimers()
  })

  it('opens on the start, offers Start now before any tick, and Start now puts the clock at 0:00', () => {
    setActive(live('a'))
    const { host } = open()
    expect(host.querySelector('.dw-read').textContent).toBe('18:10:00')
    expect(host.querySelector('.dw-foot').textContent).toBe('20:00 so far')
    act(() => { button(host, 'Start now').click() })
    expect(active().start).toBe(NOW)
    expect(useUI.getState().toast).toHaveBeenCalledWith('Start time changed')
  })

  it('has no Start now once a set is ticked, one side or all of them at once', () => {
    setActive(live('a', { entries: [{ id: 'row', sets: [{ w: 20, r: 10, done: false, sides: { L: { w: 20, r: 10, done: true }, R: { w: 20, r: 10, done: false } } }] }] }))
    expect(button(open().host, 'Start now')).toBeUndefined()
    setActive(live('b', { entries: [{ id: 'bench', sets: [{ w: 60, r: 8, done: true }] }] }))     // "Mark all sets done": no `at`
    expect(button(open().host, 'Start now')).toBeUndefined()
  })

  it('closes when its workout goes, and never moves the one that took its place', () => {
    setActive(live('a'))
    const { draw, sheet } = open()
    setActive(null)                              // discarded on the watch
    draw()
    expect(useUI.getState().sheets.some(s => s.id === sheet.id)).toBe(false)

    setActive(live('a'))
    const again = open()
    const startB = NOW - 5 * MIN
    setActive(live('b', { start: startB }))      // and a new one started while the sheet was open
    again.draw()
    expect(useUI.getState().sheets.some(s => s.id === again.sheet.id)).toBe(false)
    expect(active().start).toBe(startB)
  })

  it('saves the time the wheels show, and an untouched Save changes nothing', () => {
    setActive(live('a'))
    const { host } = open()
    act(() => { button(host, 'Save').click() })
    expect(active().start).toBe(NOW - 20 * MIN)
    const second = open()
    const minutes = second.host.querySelectorAll('[role="spinbutton"]')[1]
    act(() => { minutes.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })) })
    expect(second.host.querySelector('.dw-read').textContent).toBe('18:11:00')
    act(() => { button(second.host, 'Save').click() })
    expect(active().start).toBe(NOW - 19 * MIN)
  })
})
