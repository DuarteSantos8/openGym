// @vitest-environment happy-dom
// "Log a past workout" from any past day (starraider, captainkeyes on Discord): the day sheet
// offers it on every past day, not only on a missed planned one, and opens the History sheet
// on that date. A missed day keeps its own "Log this workout" button instead.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { dayOverrideSheet } from './sheets.jsx'

const clone = v => JSON.parse(JSON.stringify(v))
const S = () => useStore.getState().S
const mounted = []

function mountTopSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const pastRow = host => host.querySelector('.day-past-row')

function install(extra = {}) {
  const st = clone(DEF)
  Object.assign(st, {
    routines: [{ id: 'A', name: 'Push', emoji: 'dumbbell', ex: [] }],
    week: { 1: ['A'] }, dayPlan: {}, active: null, workouts: [], weighIn: false,
  }, extra)
  useStore.setState({ S: st, user: null })
}

beforeEach(() => {
  // Wednesday 16 September 2026, midday.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-16T12:00:00'))
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  useUI.setState({ sheets: [], toasts: [] })
  document.body.innerHTML = ''
  install()
})
afterEach(() => {
  act(() => { mounted.splice(0).forEach(root => root.unmount()) })
  vi.useRealTimers()
})

describe('log a past workout from the day sheet', () => {
  const offered = iso => {
    useUI.setState({ sheets: [] })
    dayOverrideSheet(iso)
    return !!pastRow(mountTopSheet())
  }

  it('shows on any past day that is not a missed planned one', () => {
    expect(offered('2026-09-15')).toBe(true)     // Tuesday, a rest day
    expect(offered('2026-09-14')).toBe(false)    // Monday, missed: "Log this workout" instead
    expect(offered('2026-09-16')).toBe(false)    // today: that is still a Start
    expect(offered('2026-09-18')).toBe(false)    // the future
    install({ workouts: [{ id: 'w', d: '2026-09-14', start: 1, end: 2, name: 'Push', entries: [], prs: [] }] })
    expect(offered('2026-09-14')).toBe(true)     // Monday, logged: a second session
  })

  it('opens the log sheet on that date, freestyle, in place of the day sheet', () => {
    dayOverrideSheet('2026-09-15')
    const row = pastRow(mountTopSheet())
    expect(row.textContent).toContain('Log a past workout')
    act(() => { row.click() })
    expect(useUI.getState().sheets).toHaveLength(1)
    const host = mountTopSheet()
    expect(host.querySelector('h3').textContent).toBe('Log a past workout')
    expect(host.querySelector('[data-datefield]').value).toBe('2026-09-15')
    const cont = [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Continue')
    act(() => { cont.click() })
    expect(S().active).toMatchObject({ d: '2026-09-15', backfill: { durationMin: 60 } })
    expect(S().active.routineIds || []).toEqual([])
  })

  it('keeps the activity and recovery rows', () => {
    dayOverrideSheet('2026-09-15')
    const host = mountTopSheet()
    expect(host.querySelector('.act-row')).toBeTruthy()
    expect(host.querySelector('.rec-row')).toBeTruthy()
  })
})
