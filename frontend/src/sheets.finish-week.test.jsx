// @vitest-environment happy-dom
// The finish screen after the last planned workout of the week: its dots and one line, once, and never
// on top of a record (lib/week-left.js weekDoneBy).
import React, { act } from 'react'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { finishWorkoutNow } from './sheets.jsx'

let root, host
const WED = '2026-10-28'
const lift = (w, r = 5) => [{ id: '0025', rid: 'r1', target: { sets: 1, reps: 5, weight: w }, sets: [{ w, r, done: true }] }]
const finish = (over = {}, w = 60, r) => {
  const st = JSON.parse(JSON.stringify(DEF))
  st.routines = [{ id: 'r1', name: 'Push A', ex: [{ id: '0025', sets: 1, reps: 5, weight: 60 }] }]
  st.week = { 1: ['r1'], 3: ['r1'] }
  st.workouts = [{ id: 'w0', d: '2026-10-26', start: 1, end: 2, name: 'Push A', routineIds: ['r1'], entries: lift(80), prs: [] }]
  st.active = { id: 'fin', d: WED, start: Date.now() - 20 * 60000, routineIds: ['r1'], routineId: 'r1', name: 'Push A', bw: null, cur: 0, entries: lift(w, r) }
  useStore.setState({ S: { ...st, ...over }, user: null })
  act(() => finishWorkoutNow())
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(useUI.getState().sheets.at(-1).render(() => {})))
}
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(WED + 'T18:00:00') })
  localStorage.clear(); useUI.setState({ sheets: [], timer: null, work: null })
})
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.useRealTimers() })
const week = () => host.querySelector('.fin-week')

it('fills a dot for each planned day and says one line', () => {
  finish()
  expect(week().querySelectorAll('i')).toHaveLength(2)
  expect(week().querySelector('.fin-dots').getAttribute('aria-hidden')).toBe('true')
  expect(week().textContent).toBe('Week done. The couch is yours.')
})
it('says nothing while a planned day is left, on a record, or with Motivation off', () => {
  finish({ week: { 1: ['r1'], 3: ['r1'], 5: ['r1'] } })
  expect(week()).toBeNull()
  act(() => root.unmount()); useUI.setState({ sheets: [] })
  finish({}, 100)
  expect(host.textContent).toContain('New PR')
  expect(week()).toBeNull()
  act(() => root.unmount()); useUI.setState({ sheets: [] })
  finish({}, 75, 10)
  expect(host.textContent).toContain('Best estimated 1RM')
  expect(host.textContent).not.toContain('New PR')
  expect(week()).toBeNull()
  act(() => root.unmount()); useUI.setState({ sheets: [] })
  finish({ modules: { motivation: false } })
  expect(week()).toBeNull()
})
it('is over in under a second for seven days, and simply filled without motion', () => {
  const css = readFileSync('src/index.css', 'utf8')
  const [, dur, wait, step] = css.match(/fin-dot (\.\d+)s cubic-bezier\([^)]*\) calc\((\.\d+)s \+ var\(--i\)\*(\.\d+)s\) backwards/).map(Number)
  expect(wait + 6 * step + dur).toBeLessThan(1)
  expect(css).toContain('.reduce-motion .fin-dots i::after{animation:none}')
  expect(css).toContain('@media (prefers-reduced-motion:reduce){.fin-dots i::after{animation:none}}')
})
