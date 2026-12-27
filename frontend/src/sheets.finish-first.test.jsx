// @vitest-environment happy-dom
// The finish summary after the very first workout, and its "Next up" line (1.4.9).
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { todayISO, weekdayInText } from './lib/format.ts'
import { finishWorkoutNow } from './sheets.jsx'

let root, host
const start = (workouts = [], over = {}) => {
  const st = JSON.parse(JSON.stringify(DEF))
  st.routines = [{ id: 'r1', name: 'Push A', ex: [{ id: '0025', sets: 1, reps: 5, weight: 60 }] }]
  st.workouts = workouts
  st.active = { id: 'fin', d: todayISO(), start: Date.now() - 20 * 60000, routineIds: ['r1'], routineId: 'r1', name: 'Push A', bw: null, cur: 0,
    entries: [{ id: '0025', rid: 'r1', target: { sets: 1, reps: 5, weight: 60 }, sets: [{ w: 60, r: 5, done: true }] }] }
  useStore.setState({ S: { ...st, ...over }, user: null })
  act(() => finishWorkoutNow())
  const sheet = useUI.getState().sheets.at(-1)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(sheet.render(() => {})))
}
beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; localStorage.clear(); useUI.setState({ sheets: [], timer: null, work: null }) })
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = '' })

const older = () => [{ id: 'w0', d: '2026-01-02', start: 1, end: 2, name: 'Push A', entries: [{ id: '0025', sets: [{ w: 50, r: 5, done: true }] }], prs: [] }]

it('the first workout says so instead of listing records', () => {
  start()
  expect(host.textContent).toContain('First one done. These are your starting numbers.')
  expect(host.querySelector('.tile.narrow')).toBeNull()
  expect(host.textContent).not.toContain('PRs')
  expect(host.querySelector('.tile.wide').textContent).toBe('Sets1 set')
})

it('the second one shows its records as before', () => {
  start(older())
  expect(host.textContent).not.toContain('First one done.')
  expect(host.querySelector('.tile.narrow').textContent).toBe('PRs1')
})

it('says what is next and on which day', () => {
  const day = (new Date().getDay() + 2) % 7
  start(older(), { week: { [day]: ['r1'] } })
  expect(host.querySelector('.fin-next').textContent).toBe(`Next up: Push A on ${weekdayInText(day)}`)
})

it('and nothing without a plan', () => {
  start(older())
  expect(host.querySelector('.fin-next')).toBeNull()
})

it('leaves the volume tile out when no weight was moved', () => {
  const tiles = () => [...host.querySelectorAll('.tiles.fin .l')].map(e => e.textContent)
  start()
  expect(tiles()).toEqual(['Duration', 'Volume', 'Sets'])
  act(() => root.unmount()); document.body.innerHTML = ''
  const run = { id: '3666', target: { mode: 'cardio', min: 20 }, sets: [{ min: 20, speed: 9, done: true }] }
  start([], { active: { id: 'run', d: todayISO(), start: Date.now() - 20 * 60000, routineIds: [], routineId: null, name: 'Run', bw: null, cur: 0, entries: [run] } })
  expect(tiles()).toEqual(['Duration', 'Sets'])
  act(() => root.unmount()); document.body.innerHTML = ''
  start(older(), { active: { id: 'run2', d: todayISO(), start: Date.now() - 20 * 60000, routineIds: [], routineId: null, name: 'Run', bw: null, cur: 0, entries: [run] } })
  expect(tiles()).toEqual(['Duration', 'Sets'])   // and no empty records tile either
})
