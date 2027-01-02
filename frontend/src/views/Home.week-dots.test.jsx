// @vitest-environment happy-dom
// Home week strip reflects logged activities (blue) and recovery sessions (teal), matching the month calendar.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { useStore } from '../store/useStore.js'
import { isoOf, weekDayOffset } from '../lib/format.ts'
import Home from './Home.jsx'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', weighInsSheet: vi.fn(),
}))

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const weekDates = () => {
  const today = new Date()
  const start = new Date(today)
  start.setDate(today.getDate() - weekDayOffset(today.getDay(), 1))
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    return isoOf(d)
  })
}

const routines = [{ id: 'A', name: 'Push', ex: [] }]
const mountWith = patch => {
  useStore.setState(s => ({
    S: {
      ...s.S,
      routines,
      workouts: [],
      activities: {},
      recoverySessions: {},
      dayNotes: {},
      bodyweight: [],
      dayPlan: {},
      week: {},
      active: null,
      queue: null,
      rotation: null,
      scheduleMode: null,
      weekStart: 1,
      ...patch,
    },
    user: null,
  }))
  act(() => root.render(<Home />))
}

const dotClassAt = idx => host.querySelectorAll('.week .wday .dot')[idx]?.className || ''

describe('Home week strip dots for activities and recovery sessions', () => {
  it('shows sport (blue) and recov (teal) dots and respects calendar priority', () => {
    const [mon, tue, wed, thu, fri, sat, sun] = weekDates()
    mountWith({
      week: { 1: ['A'], 2: ['A'], 5: ['A'] }, // Mon, Tue, Fri planned
      workouts: [{ id: 'w1', d: mon, start: Date.now(), name: 'Push', routineIds: ['A'], entries: [] }],
      activities: {
        a1: { d: wed, sport: 'ruck', min: 65, packKg: 10.886, _ts: 1 },
        // Lifting workout on Mon still takes priority over an activity on the same day.
        a2: { d: mon, sport: 'ruck', min: 30, _ts: 1 },
      },
      recoverySessions: {
        r1: { d: fri, kind: 'walk', min: 40, _ts: 1 },
        // Activity on Wed takes priority over a recovery session on the same day.
        r2: { d: wed, kind: 'walk', min: 20, _ts: 1 },
        r3: { d: sat, kind: 'walk', min: 30, _ts: 1 },
      },
      dayNotes: { [thu]: { tag: 'rest', _ts: 1 } },
    })

    expect(dotClassAt(0)).toBe('dot done')   // Mon: strength workout wins
    expect(dotClassAt(1)).toBe('dot plan')   // Tue: planned lifting day, nothing logged
    expect(dotClassAt(2)).toBe('dot sport')  // Wed: rucking activity logged
    expect(dotClassAt(3)).toBe('dot noted')  // Thu: day note
    expect(dotClassAt(4)).toBe('dot recov')  // Fri: walk logged on planned day
    expect(dotClassAt(5)).toBe('dot recov')  // Sat: walk logged on rest day
    expect(dotClassAt(6)).toBe('dot')        // Sun: nothing planned or logged
    void sun
  })

  it('defines matching CSS dot colors for sport and recov', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../index.css'), 'utf8')
    expect(css).toMatch(/\.wday \.dot\.sport\{background:var\(--blue\)\}/)
    expect(css).toMatch(/\.wday \.dot\.recov\{background:var\(--teal\)\}/)
  })
})

// QA 1.4.8: "edited for today" sat behind the name, whose two-line clamp cut it off.
it('says a day was edited on a line of its own, not inside the clamped name', () => {
  const ex = [{ id: '0025', sets: 3, reps: 8, weight: 60 }]
  const long = [{ id: 'A', name: 'Upper Body Strength A with a very long name', ex }]
  const today = isoOf(new Date())
  mountWith({ routines: long, week: { [new Date().getDay()]: ['A'] }, dayEdits: { [today]: { A: { ex: [{ ...ex[0], weight: 40 }] } } } })
  const row = host.querySelector('.today-row')
  const mark = row.querySelector('.day-edited')
  expect(mark.textContent).toBe('edited for today')
  expect(mark.closest('.ttl')).toBeNull()
  expect(row.querySelector('.ttl').textContent).toBe(long[0].name)
})
