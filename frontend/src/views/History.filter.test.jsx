// @vitest-environment happy-dom
// The history narrowed to one exercise, some days, or both (#2024).
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { bindUI } from '../components/ui.jsx'
import { datesLabel } from '../components/DatesSheet.jsx'
import History from './History.jsx'

const roots = []
const mount = el => {
  const host = document.createElement('div'); document.body.appendChild(host)
  const r = createRoot(host); roots.push(r)
  act(() => r.render(<MemoryRouter>{el}</MemoryRouter>))
  return host
}
const sheet = () => mount(useUI.getState().sheets.at(-1).render(() => {}))
const button = (el, text) => [...el.querySelectorAll('button')].find(b => b.textContent.toLowerCase().includes(text.toLowerCase()))
const rows = host => host.querySelectorAll('.list .item').length

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  bindUI(useUI)
  const day = i => `2025-01-0${i + 1}`
  const workouts = ['0025', '0043', '0025'].map((id, i) => ({ id: 'w' + i, d: day(i), start: Date.parse(day(i) + 'T10:00:00Z'), end: Date.parse(day(i) + 'T11:00:00Z'), name: 'Push ' + i, entries: [{ id, sets: [] }], prs: [] }))
  useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), workouts, dayNotes: { '2025-01-05': { text: 'Knee' } } }, user: null })
})
afterEach(() => { for (const r of roots.splice(0)) act(() => r.unmount()); document.body.innerHTML = ''; useUI.getState().closeAll() })

it('names picked days in order, and one day once', () => {
  expect(datesLabel({ from: '2025-01-14', to: '2025-01-07' })).toBe(datesLabel({ from: '2025-01-07', to: '2025-01-14' }))
  expect(datesLabel({ from: '2025-01-07', to: '2025-01-07' })).not.toContain(' to ')
})

it('narrows to an exercise and to dates, counts what is left, and clears again', () => {
  const host = mount(<History />)
  const before = rows(host)
  act(() => button(host, 'Any exercise').click())
  const picker = sheet()
  act(() => button(picker, 'bench press').click())
  expect(rows(host)).toBe(2)
  expect(host.querySelector('.hdr .sub').textContent).toBe('2 workouts')
  act(() => button(host, 'Any day').click())
  const dates = sheet()
  act(() => button(dates, 'Last 30 days').click())           // the workouts are from January 2025
  expect(rows(host)).toBe(0)
  expect(host.querySelector('.empty-state').textContent).toContain('No match')
  expect(button(host, 'Log a past workout')).toBeDefined()
  act(() => button(host.querySelector('.empty-state'), 'Clear filters').click())
  expect(rows(host)).toBe(before)
  expect(button(host, 'Clear filters')).toBeUndefined()
})

it('finds a workout by its name and by its notes, after the exercises, one pick at a time', () => {
  const st = useStore.getState().S
  useStore.setState({ S: { ...st, workouts: st.workouts.map((w, i) => (i === 1 ? { ...w, name: 'Bench focus', note: 'bench felt light' } : w)) } })
  const host = mount(<History />)
  const search = q => {
    const picker = sheet()
    const input = picker.querySelector('input')
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, q); input.dispatchEvent(new Event('input', { bubbles: true })) })
    return picker
  }
  act(() => button(host, 'Any exercise').click())
  let picker = search('bench')
  expect([...picker.querySelectorAll('.lrow-t')].map(x => x.textContent.toLowerCase())).toEqual(['barbell bench press', 'bench focus', 'notes with “bench”'])
  act(() => button(picker, 'Bench focus').click())
  expect(rows(host)).toBe(1)
  act(() => button(host.querySelector('.jn-filters'), 'Bench focus').click())
  picker = search('knee')
  act(() => button(picker, 'Notes with').click())
  expect(rows(host)).toBe(1)                                  // the day note, no workout
  expect(host.querySelector('.hdr .sub').textContent).toBe('0 workouts')
  act(() => button(host.querySelector('.jn-filters'), 'Notes with “knee”').click())
  picker = sheet()
  act(() => button(picker, 'Any exercise').click())
  expect(rows(host)).toBe(4)
})

it('has one menu with words in the header: recovery and the report', () => {
  const host = mount(<History />)
  const icons = [...host.querySelectorAll('.hdr-actions .iconbtn')]
  expect(icons.map(b => b.getAttribute('aria-label'))).toEqual(['More options'])
  act(() => icons[0].click())
  const items = [...sheet().querySelectorAll('.menu-item')]
  expect(items.map(i => i.querySelector('.tt').textContent)).toEqual(['Log recovery', 'Performance report'])
  act(() => items[0].click())
  expect(sheet().querySelector('h3').textContent).toBe('Log recovery')
})
