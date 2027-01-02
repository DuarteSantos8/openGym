// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { todayISO } from './lib/format.ts'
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
  let original

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    original = useStore.getState().S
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

  // #1713
  it('shows the names on their days when asked, says the day in full, and stays that way', () => {
    localStorage.clear()
    const w = (id, d, name, vol, min) => ({ id, d, name, start: new Date(d + 'T09:00:00').getTime(), end: new Date(d + 'T09:00:00').getTime() + min * 60000, entries: vol ? [{ id: '0025', sets: [{ w: vol / 10, r: 10, done: true }] }] : [] })
    useStore.setState({ S: { ...original, unit: 'kg', workouts: [
      w('a', '2026-12-01', 'Push', 1000, 60), w('b', '2026-12-02', 'Legs', 1000, 60), w('c', '2026-12-02', 'Run', 0, 32),
      w('d', '2026-12-03', 'Push', 0, 5), w('e', '2026-12-03', 'Core', 0, 5), w('f', '2026-12-03', 'Swim', 0, 5),
    ] } })
    calendarSheet('2026-12-01')
    let host = renderTop()
    const day = n => [...host.querySelectorAll('.cal-d')].find(b => b.querySelector('span').textContent === String(n))
    const names = n => [...day(n).querySelectorAll('.cal-n')].map(x => x.textContent)
    expect(names(1)).toEqual([])
    expect(day(1).querySelector('i.done')).toBeTruthy()
    act(() => [...host.querySelectorAll('.cal-style button')].find(b => b.textContent === 'Names').click())
    expect(names(1)).toEqual(['Push'])
    expect(names(2)).toEqual(['Legs', 'Run'])
    expect(names(3)).toEqual(['Push', '+2'])
    expect(day(1).querySelector('i')).toBeNull()
    expect(day(2).getAttribute('aria-label')).toMatch(/Legs · 1,000 kg, Run · 32 ?m/)
    expect(day(4).querySelector('i')).toBeTruthy()              // a day without a workout keeps its dot's place
    calendarSheet('2026-12-01')
    host = renderTop()
    expect(names(1)).toEqual(['Push'])
    act(() => day(1).click())                                  // one workout still opens it
    expect(renderTop().textContent).toContain('Push')
    localStorage.clear()
  })
})
