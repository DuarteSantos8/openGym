// @vitest-environment happy-dom
// Sixty more rows, or a filter opened, used to draw every row of the history again (1.4.9). The rows
// already there are left alone, and still follow the workout, the settings, the words and the day.
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

const drawn = vi.hoisted(() => ({ n: 0 }))
vi.mock('../components/Icon.jsx', async orig => { const m = await orig(); return { ...m, default: p => { if (p.name === 'chevronRight') drawn.n++; return m.default.type(p) } } })
import { DEF, useStore } from '../store/useStore.js'
import { setLang } from '../lib/i18n.js'
import History, { HISTORY_PAGE as PAGE } from './History.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
vi.setConfig({ testTimeout: 60000 })
let observers = [], root, host
class FakeIO {
  constructor(cb) { this.cb = cb; this.els = []; observers.push(this) }
  observe(el) { this.els.push(el) }
  disconnect() { observers = observers.filter(o => o !== this) }
}
const reachEnd = () => act(() => { for (const o of [...observers]) o.cb(o.els.map(target => ({ target, isIntersecting: true }))) })
const day = i => new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10)
const W = (i, w = 60) => ({ id: 'w' + i, d: day(i), start: Date.parse(day(i) + 'T10:00:00Z'), end: Date.parse(day(i) + 'T11:00:00Z'), name: 'Push ' + i, prs: [], entries: [{ id: '0025', target: { reps: 5 }, sets: [{ w, r: 5, done: true }] }] })
const first = () => host.querySelector('.list .item').textContent
const update = fn => act(() => useStore.getState().update(fn))

beforeEach(async () => {
  window.IntersectionObserver = FakeIO
  await setLang('en')
  useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), workouts: Array.from({ length: 150 }, (_, i) => W(i)) }, user: null })
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host)
  act(() => root.render(<MemoryRouter><History /></MemoryRouter>))
})
afterEach(() => { act(() => root.unmount()); host.remove(); observers = [] })

it('draws only the new rows when the list grows', () => {
  expect(host.querySelectorAll('.list .item')).toHaveLength(PAGE)
  drawn.n = 0
  reachEnd()
  expect(host.querySelectorAll('.list .item')).toHaveLength(2 * PAGE)
  expect(drawn.n).toBe(PAGE)
})
it('follows a corrected workout, a deleted one, a new one, a note, the unit and the language', async () => {
  update(s => { s.workouts = s.workouts.map((w, i) => (i === 149 ? { ...W(149, 100), name: 'Pull' } : w)) })
  expect(first()).toContain('Pull')
  expect(first()).toContain('500 kg')
  update(s => { s.unit = 'lb' })
  expect(first()).toContain('500 lb')
  update(s => { s.workouts = [...s.workouts, W(152)] })
  expect(first()).toContain('Push 152')
  const english = first()
  await act(async () => { await setLang('de') })
  expect(first()).not.toBe(english)
  update(s => { s.workouts = s.workouts.slice(0, 10) })
  expect(first()).toContain('Push 9')
  update(s => { s.dayNotes = { [day(20)]: { text: 'Knee', tag: null } } })
  expect(first()).toContain('Knee')
})
it('says nothing about weight when none was moved', () => {
  update(s => { s.workouts = [...s.workouts, { ...W(152), name: 'Run', entries: [{ id: '3666', target: { mode: 'cardio', min: 20 }, sets: [{ min: 20, speed: 9, done: true }] }] }] })
  expect(first()).toContain('Run')
  expect(first()).not.toContain('kg')
})
