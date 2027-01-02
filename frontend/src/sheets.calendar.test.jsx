// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { todayISO, isoOf } from './lib/format.ts'
import { withDayNote } from './lib/day-notes.js'
import { setNav } from './lib/nav.js'
import { EXDB } from './lib/exercises.ts'
import { calendarSheet } from './sheets.jsx'

const mounted = []

function renderTop() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}

describe('Calendar canonical workout days', () => {
  let original, navigated
  const [A] = EXDB.filter(e => e.bp !== 'cardio').slice(0, 1).map(e => e.id)
  const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return isoOf(d) }
  const logged = day => {
    const start = new Date(day + 'T09:00:00').getTime()
    return { id: 'w1', d: day, start, end: start + 15 * 60000, name: 'Bench', vol: 100,
      entries: [{ id: A, target: { mode: 'reps', reps: 8 }, sets: [{ w: 45, r: 8, done: true }] }] }
  }

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    original = useStore.getState().S
    navigated = []
    setNav(to => { navigated.push(to) })
    useUI.setState({ sheets: [] })
    document.body.innerHTML = ''
  })

  afterEach(() => {
    act(() => { mounted.splice(0).forEach(root => root.unmount()) })
    useStore.setState({ S: original })
  })

  it('keeps multiple legacy sessions on the heatmap fallback day clickable in Calendar', () => {
    const day = todayISO()
    const start = new Date(day + 'T09:00:00').getTime()
    useStore.setState({ S: {
      ...original,
      workouts: [
        { id: 'legacy-a', d: '', start, end: start + 15 * 60000, name: 'Legacy A', vol: 100, entries: [] },
        { id: 'legacy-b', d: 'not-a-day', start: start + 30 * 60000, end: start + 45 * 60000, name: 'Legacy B', vol: 200, entries: [] },
      ],
    } })

    calendarSheet(day)
    const host = renderTop()
    expect(host.textContent).toContain('2 workouts')
    const trainedDay = host.querySelector('button.cal-d.has')
    expect(trainedDay).toBeTruthy()

    act(() => trainedDay.click())
    const sessions = renderTop()
    expect(sessions.textContent).toContain('Legacy A')
    expect(sessions.textContent).toContain('Legacy B')
  })

  it('opens the day sheet on top of the calendar, and back returns to the calendar', () => {
    useStore.setState({ S: { ...original, workouts: [] } })
    calendarSheet(todayISO())
    const cal = renderTop()
    const emptyDay = cal.querySelector('button.cal-d:not(.has)')
    expect(emptyDay).toBeTruthy()

    act(() => emptyDay.click())
    expect(useUI.getState().sheets).toHaveLength(2)
    expect(renderTop().textContent).toContain('Weekly plan:')

    act(() => useUI.getState().closeSheet(useUI.getState().sheets.at(-1).id))
    expect(useUI.getState().sheets).toHaveLength(1)
    expect(renderTop().querySelector('.cal-grid')).toBeTruthy()
  })

  it('keeps the calendar under the workout detail of a trained day', () => {
    const day = todayISO()
    const start = new Date(day + 'T09:00:00').getTime()
    useStore.setState({ S: { ...original, workouts: [
      { id: 'w1', d: day, start, end: start + 15 * 60000, name: 'Bench', vol: 100, entries: [] },
    ] } })

    calendarSheet(day)
    const cal = renderTop()
    act(() => cal.querySelector('button.cal-d.has').click())
    expect(useUI.getState().sheets).toHaveLength(2)
    expect(renderTop().textContent).toContain('Bench')

    act(() => useUI.getState().closeSheet(useUI.getState().sheets.at(-1).id))
    expect(useUI.getState().sheets).toHaveLength(1)
    expect(renderTop().querySelector('.cal-grid')).toBeTruthy()
  })

  it('a day with several workouts: the chooser stacks, and picking one still leaves the calendar under it', () => {
    const day = todayISO()
    const start = new Date(day + 'T09:00:00').getTime()
    useStore.setState({ S: { ...original, workouts: [
      { id: 'a1', d: day, start, end: start + 15 * 60000, name: 'Bench A', vol: 100, entries: [] },
      { id: 'a2', d: day, start: start + 30 * 60000, end: start + 45 * 60000, name: 'Row B', vol: 100, entries: [] },
    ] } })

    calendarSheet(day)
    const cal = renderTop()
    act(() => cal.querySelector('button.cal-d.has').click())
    expect(useUI.getState().sheets).toHaveLength(2)
    const chooser = renderTop()
    expect(chooser.textContent).toContain('Bench A')
    expect(chooser.textContent).toContain('Row B')

    const row = [...chooser.querySelectorAll('.item')].find(el => el.textContent.includes('Bench A'))
    expect(row).toBeTruthy()
    act(() => row.click())
    expect(useUI.getState().sheets).toHaveLength(2)
    expect(renderTop().textContent).toContain('Bench A')

    act(() => useUI.getState().closeSheet(useUI.getState().sheets.at(-1).id))
    expect(renderTop().querySelector('.cal-grid')).toBeTruthy()
  })

  it('Edit workout from a detail over the calendar leaves nothing covering the workout screen', () => {
    const day = todayISO()
    useStore.setState({ S: { ...original, active: null, workouts: [logged(day)] } })
    calendarSheet(day)
    const cal = renderTop()
    act(() => cal.querySelector('button.cal-d.has').click())
    const detail = renderTop()
    act(() => detail.querySelector('[data-tour="wd-edit"]').click())
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(navigated).toEqual(['/workout'])
  })

  it('Repeat today from a detail over the calendar lands on the workout screen alone', () => {
    const day = todayISO()
    useStore.setState({ S: { ...original, active: null, weighIn: false, workouts: [logged(day)] } })
    calendarSheet(day)
    const cal = renderTop()
    act(() => cal.querySelector('button.cal-d.has').click())
    const detail = renderTop()
    const again = [...detail.querySelectorAll('button')].find(b => b.textContent.trim() === 'Repeat today')
    act(() => again.click())
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(navigated).toEqual(['/workout'])
    expect(useStore.getState().S.active).toBeTruthy()
  })

  it('Save as routine opens the plan page with the calendar gone', () => {
    const day = todayISO()
    useStore.setState({ S: { ...original, active: null, workouts: [logged(day)] } })
    calendarSheet(day)
    const cal = renderTop()
    act(() => cal.querySelector('button.cal-d.has').click())
    const detail = renderTop()
    act(() => detail.querySelector('[data-tour="wd-options"]').click())
    const menu = renderTop()
    const saveItem = [...menu.querySelectorAll('.item')].find(el => el.textContent.includes('Save as routine'))
    act(() => saveItem.click())
    const confirm = renderTop()
    const save = [...confirm.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save')
    act(() => save.click())
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(navigated[0].startsWith('/plan/r/')).toBe(true)
  })

  it('logging a past workout from a day sheet lands on the workout screen with the calendar gone', () => {
    const yday = daysAgo(1)
    useStore.setState({ S: { ...original, active: null, workouts: [] } })
    calendarSheet(yday)
    const cal = renderTop()
    const cell = [...cal.querySelectorAll('button.cal-d:not(.has)')].find(b => Number(b.textContent.trim()) === Number(yday.slice(8)))
    expect(cell).toBeTruthy()
    act(() => cell.click())
    expect(useUI.getState().sheets).toHaveLength(2)
    const daySheet = renderTop()
    act(() => daySheet.querySelector('.day-past-row').click())
    const logSheet = renderTop()
    const go = [...logSheet.querySelectorAll('button')].find(b => b.textContent.trim() === 'Continue')
    act(() => go.click())
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(navigated).toEqual(['/workout'])
  })

  it('a picked missed day that becomes a rest day drops its note line and highlight', () => {
    const past = daysAgo(7)
    useStore.setState({ S: { ...original, active: null, workouts: [
      { id: 'w0', d: daysAgo(14), start: 0, end: 15 * 60000, name: 'Push', vol: 100, entries: [] },
    ], routines: [{ id: 'r1', name: 'Push', ex: [{ id: A, target: { mode: 'reps', reps: 8 }, sets: [] }] }], dayPlan: { [past]: 'r1' } } })
    calendarSheet(past)
    const cal = renderTop()
    const missedCell = cal.querySelector('button.cal-d.missed')
    expect(missedCell).toBeTruthy()
    act(() => missedCell.click())
    expect(useUI.getState().sheets).toHaveLength(1)
    const openDay = cal.querySelector('.wk-note-a')
    expect(openDay).toBeTruthy()
    act(() => openDay.click())
    expect(useUI.getState().sheets).toHaveLength(2)
    const daySheet = renderTop()
    const rest = [...daySheet.querySelectorAll('.item')].find(el => el.textContent.includes('Rest / skip this day'))
    act(() => rest.click())
    expect(useUI.getState().sheets).toHaveLength(1)
    expect(cal.querySelector('button.cal-d.missed')).toBeNull()
    expect(cal.querySelector('.wk-note-a')).toBeNull()
    expect(cal.querySelector('button.cal-d.sel-day')).toBeNull()
  })

  it('a day note saved from the day sheet re-marks the week on the live calendar', () => {
    const noted = daysAgo(7)
    useStore.setState({ S: { ...original, active: null, workouts: [
      { id: 'w0', d: daysAgo(14), start: 0, end: 15 * 60000, name: 'Push', vol: 100, entries: [] },
    ] } })
    calendarSheet(noted)
    const cal = renderTop()
    expect(cal.querySelector('.cal-wk.is-broke')).toBeTruthy()
    act(() => { useStore.setState(s => ({ S: { ...s.S, dayNotes: withDayNote({}, noted, { tag: 'sick' }) } })) })
    expect(cal.querySelector('.cal-wk.is-broke')).toBeNull()
    expect(cal.querySelector('.cal-wk.is-excused')).toBeTruthy()
  })
})
