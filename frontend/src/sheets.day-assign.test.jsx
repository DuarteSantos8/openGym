// @vitest-environment happy-dom
// Plan → Schedule → a weekday (v1.3.11): one picker for the whole day. Tapping a routine puts it
// on the day or takes it off again, so two make a combined day (in the order tapped); "Rest day"
// clears the day and closes; the sheet stays open for a second pick until Done. The weekday key
// is dropped rather than left as an empty list.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { dayAssignSheet } from './sheets.jsx'

const clone = v => JSON.parse(JSON.stringify(v))
let host, root

const renderTop = () => {
  const sheet = useUI.getState().sheets.at(-1)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
}
const row = name => [...host.querySelectorAll('.item')].find(el => el.querySelector('.tt')?.textContent === name)
const tap = el => { act(() => el.click()); if (useUI.getState().sheets.length) renderTop() }
const week = () => useStore.getState().S.week

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [], toastMsg: '' })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  const S = clone(useStore.getState().S)
  S.routines = [
    { id: 'push', name: 'Push', emoji: null, ex: [{ id: '0025' }] },
    { id: 'core', name: 'Core', emoji: null, ex: [] },
  ]
  S.week = { 1: ['push'] }
  useStore.setState({ S, user: null })
})
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('the weekday picker', () => {
  it('ticks what is on the day and adds a second routine for a combined day, staying open', () => {
    dayAssignSheet(1)
    renderTop()
    expect(host.querySelector('h3').textContent).toBe('Monday')
    expect(row('Push').getAttribute('aria-pressed')).toBe('true')
    expect(row('Core').getAttribute('aria-pressed')).toBe('false')
    tap(row('Core'))
    expect(week()[1]).toEqual(['push', 'core'])
    expect(useUI.getState().sheets.length).toBe(1)
    expect(row('Core').getAttribute('aria-pressed')).toBe('true')
  })

  it('takes a routine off again, and drops the day once nothing is left', () => {
    dayAssignSheet(1)
    renderTop()
    tap(row('Push'))
    expect(week()).not.toHaveProperty('1')
    expect(row('Rest day').querySelector('.menu-on').className).toContain('is-on')
  })

  it('Rest day clears a combined day and closes', () => {
    useStore.getState().update(s => { s.week[1] = ['push', 'core'] })
    dayAssignSheet(1)
    renderTop()
    tap(row('Rest day'))
    expect(week()).not.toHaveProperty('1')
    expect(useUI.getState().sheets.length).toBe(0)
  })

  it('plans an empty day and closes on Done', () => {
    dayAssignSheet(3)
    renderTop()
    tap(row('Core'))
    expect(week()[3]).toEqual(['core'])
    const done = [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Done')
    act(() => done.click())
    expect(useUI.getState().sheets.length).toBe(0)
  })
})

describe('a day trained separately (#908)', () => {
  it('offers Together or Separately once two routines share the day', () => {
    dayAssignSheet(1)
    renderTop()
    expect(host.textContent).not.toContain('Train them')
    tap(row('Core'))
    expect(host.textContent).toContain('Train them')
    act(() => [...host.querySelectorAll('.seg button')].find(b => b.textContent === 'Separately').click()); renderTop()
    expect(useStore.getState().S.weekApart).toEqual({ 1: true })
    act(() => [...host.querySelectorAll('.seg button')].find(b => b.textContent === 'Together').click()); renderTop()
    expect(useStore.getState().S.weekApart).toEqual({})
  })
})

// #1973: the routines under their folders, as Plan shows them; the archive folded at the end.
describe('the weekday picker keeps the folders', () => {
  const withFolders = () => useStore.setState(s => ({ S: { ...s.S, routines: [
    { id: 'old', name: 'Old legs', folder: 'Archive', emoji: null, ex: [] },
    { id: 'push', name: 'Push', emoji: null, ex: [] },
    { id: 'pull', name: 'Pull', folder: 'Block 2', emoji: null, ex: [] },
  ] } }))
  const heads = () => [...host.querySelectorAll('.menu-sec')].map(e => e.textContent.trim())

  it('loose routines first, then each folder under its name, the archive folded until opened', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] })
    withFolders()
    dayAssignSheet(1)
    renderTop()
    // folded, the archive is its one row, named, with what is in it
    expect(heads()).toEqual(['Block 2'])
    expect(row('Pull')).toBeTruthy()
    expect(row('Old legs')).toBeUndefined()
    expect(row('Archive').querySelector('.ss').textContent).toBe('Old legs')
    tap(host.querySelector('.menu-more'))
    expect(heads()).toEqual(['Block 2', 'Archive'])
    // focus follows into the archive rather than falling back to the top of the sheet
    act(() => vi.runAllTimers())
    expect(document.activeElement).toBe(row('Old legs'))
    tap(row('Old legs'))
    expect(week()[1]).toEqual(['push', 'old'])
    vi.useRealTimers()
  })

  it('a day that already has an archived routine opens with it showing', () => {
    withFolders()
    useStore.setState(s => ({ S: { ...s.S, week: { 3: ['old'] } } }))
    dayAssignSheet(3)
    renderTop()
    expect(row('Old legs').getAttribute('aria-pressed')).toBe('true')
  })
})
