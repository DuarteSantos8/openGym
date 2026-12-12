// Key lifts (Discord #dev-talk 2026-12-02): the Exercise progress card opens on the lifts you
// picked, lists them first and offers them as chips. Nothing picked keeps the heaviest first.
// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Stats from './Stats.jsx'
import { useStatsPick } from '../lib/stats-pick.ts'
import { useUI } from '../store/useUI.js'
import { pickerOptions } from './stats-pick.test-util.js'
import { exerciseNameText } from '../lib/format.ts'
import { EXIDX } from '../lib/exercises.ts'

const mocks = vi.hoisted(() => ({ S: null }))
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector({ S: mocks.S, isGuest: () => false })
  useStore.getState = () => ({ update: fn => { const next = structuredClone(mocks.S); fn(next); mocks.S = next } })
  return { useStore }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../sheets.jsx', () => ({
  bwSheet: () => {}, goalSheet: () => {}, calendarSheet: () => {}, workoutDetailSheet: () => {}, exerciseHistorySheet: () => {},
  WorkoutRow: () => null, bwDeltaColor: () => 'inherit',
}))
vi.mock('../components/LineChart.jsx', () => ({ default: () => null }))
vi.mock('../components/Heatmap.jsx', () => ({ default: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null, BodyMapLegend: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const HEAVY = '0025', A = '0001', B = '0027'
const name = id => exerciseNameText(EXIDX[id])
const DAY = 86400000
const session = (id, ago, w) => {
  const start = Date.now() - ago * DAY
  return {
    id: id + ago, d: new Date(start).toISOString().slice(0, 10), start, end: start + 3600000, name: 'x',
    entries: [{ id, target: { id, sets: 1, reps: 5 }, sets: [{ w, r: 5, done: true }] }],
  }
}
const workouts = [session(HEAVY, 9, 300), session(HEAVY, 2, 330), session(A, 8, 60), session(A, 1, 65), session(B, 7, 40), session(B, 3, 42)]
let root, host
function mount(extra = {}) {
  mocks.S = { body: 'male', effort: 'none', unit: 'kg', targetW: null, bodyweight: [], routines: [], exWeights: {}, workouts, ...extra }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<Stats />))
}
const rerender = () => act(() => root.render(<Stats />))
const exCard = () => [...host.querySelectorAll('.card')].find(c => c.querySelector('h2')?.textContent === 'Exercise progress')
const rowValue = title => [...exCard().querySelectorAll('button')].find(b => b.querySelector('.lrow-t')?.textContent === title)?.querySelector('.lrow-v')?.textContent
const chips = () => [...exCard().querySelectorAll('.key-lifts .chip')].map(b => [b.textContent, b.classList.contains('on')])

beforeEach(() => { useStatsPick.getState().reset(); useUI.setState({ sheets: [] }) })
afterEach(() => { act(() => root.unmount()); host.remove(); useStatsPick.getState().reset() })

describe('Stats: key lifts', () => {
  it('without any, opens on the heaviest as before, and says so', () => {
    mount()
    expect(rowValue('Exercise')).toMatch(name(HEAVY))
    expect(rowValue('Key lifts')).toBe('Heaviest first')
    expect(chips()).toEqual([])
  })

  it('opens on the first key lift, lists them first in the picked order, and offers them as chips', () => {
    mount({ keyLifts: [B, A, 'never-logged'] })
    expect(rowValue('Exercise')).toMatch(name(B))
    expect(rowValue('Key lifts')).toBe('2')
    const opts = pickerOptions(exCard(), 'Exercise')
    expect(opts.map(o => o.split(' · ')[0])).toEqual([name(B), name(A), name(HEAVY)])
    expect(chips()).toEqual([[name(B), true], [name(A), false]])
    act(() => exCard().querySelector('.key-lifts .chip:not(.on)').click())
    expect(useStatsPick.getState().id).toBe(A)
    expect(chips()).toEqual([[name(B), false], [name(A), true]])
  })

  it('a lift picked in the sheet is saved in the profile, and taking the last one out removes the field', () => {
    mount()
    const open = () => {
      const btn = [...exCard().querySelectorAll('button')].find(b => b.querySelector('.lrow-t')?.textContent === 'Key lifts')
      act(() => btn.click())
      const sheet = useUI.getState().sheets.at(-1)
      const sh = document.createElement('div'); document.body.appendChild(sh)
      const r = createRoot(sh)
      act(() => r.render(sheet.render(() => {})))
      return { sh, done: () => { act(() => r.unmount()); sh.remove(); useUI.setState({ sheets: [] }) } }
    }
    let { sh, done } = open()
    act(() => [...sh.querySelectorAll('.sect-b button')].find(b => b.textContent === name(A)).click())
    done()
    expect(mocks.S.keyLifts).toEqual([A])
    rerender()
    expect(rowValue('Exercise')).toMatch(name(A));
    ({ sh, done } = open())
    act(() => [...sh.querySelectorAll('.sect-b button')].find(b => b.textContent === name(A)).click())
    done()
    expect('keyLifts' in mocks.S).toBe(false)
  })
})
