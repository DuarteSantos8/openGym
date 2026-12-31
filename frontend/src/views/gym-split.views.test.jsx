// @vitest-environment happy-dom
// An exercise kept per gym (#2014) on the screens: the workout card and the history sheet show the
// numbers of the gym you are at, and "All gyms" is one tap away.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import Tools from './Tools.jsx'
import { exerciseHistorySheet } from '../sheets.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const EX = '0160'
let root, host
const wk = (id, d, gym, w) => ({ id, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'), name: 'Pull', gym: { id: gym, name: 'Gym ' + gym.toUpperCase() },
  entries: [{ id: EX, target: { sets: 1, reps: 10 }, sets: [{ w, r: 10, done: true }] }] })
const show = el => act(() => root.render(<MemoryRouter>{el}</MemoryRouter>))
const on = () => host.querySelector('.chip.on').textContent

beforeEach(() => {
  useUI.setState({ sheets: [] })
  useStore.setState({ user: null, S: { ...JSON.parse(JSON.stringify(DEF)), unit: 'kg', lang: 'en', activeEquipId: 'a', exGym: { [EX]: { split: true } },
    equipProfiles: [{ id: 'a', name: 'Gym A' }, { id: 'b', name: 'Gym B' }], exWeights: { [EX]: { w: 90, d: '2026-10-05' } },
    workouts: [wk('1', '2026-10-01', 'a', 50), wk('2', '2026-10-03', 'a', 55), wk('3', '2026-10-05', 'b', 90)] } })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

it('the workout card’s best is this gym’s, not the weight kept from the other', () => {
  useStore.getState().update(s => { s.active = { id: 'w', d: '2026-10-09', start: Date.now(), name: 'Pull', cur: 0, workoutView: 'cards', gym: { id: 'a', name: 'Gym A' },
    entries: [{ id: EX, target: { sets: 1, reps: 10 }, sets: [{ w: 55, r: 10, done: false }] }] } })
  show(<Workout />)
  expect(host.textContent).toMatch(/Best\D*55/)
  expect(host.textContent).not.toMatch(/Best\D*90/)
})
it('the history opens on this gym, and All gyms shows every session', () => {
  exerciseHistorySheet(EX)
  show(useUI.getState().sheets.at(-1).render(() => {}))
  expect(on()).toBe('Gym A')
  expect(host.textContent).toContain('2 sessions')
  const chip = name => [...host.querySelectorAll('.chip')].find(b => b.textContent === name)
  act(() => chip('All gyms').click())
  expect(on()).toBe('All gyms')
  expect(host.textContent).toContain('3 sessions')
  act(() => chip('Gym B').click())
  expect(host.textContent).toContain('1 session')
})
it('the calculators start from this gym’s best', () => {
  show(<Tools />)
  const one = gym => { act(() => useStore.getState().update(s => { s.activeEquipId = gym })); return host.textContent }
  expect(one('a')).toContain('from 55 kg × 10')
  expect(one('b')).toContain('from 90 kg × 10')
})
