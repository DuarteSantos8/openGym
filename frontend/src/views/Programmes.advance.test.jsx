// @vitest-environment happy-dom
// Plan → Programmes, R7: weeks counted by sessions done (the choice, and where the count stands)
// and "repeat this week", for either way of moving on. The model is lib/programmes.js.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: null, sheets: [], navs: [], confirm: null, toasts: [], params: {} }
  state.snapshot = () => ({
    S: state.S,
    update: mut => { const next = structuredClone(state.S); mut(next); state.S = next },
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => (selector ? selector(mocks.snapshot()) : mocks.snapshot())
  useStore.getState = mocks.snapshot
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const api = { openSheet: render => { mocks.sheets.push(render) }, toast: m => mocks.toasts.push(m) }
  const useUI = sel => (sel ? sel(api) : api)
  useUI.getState = () => api
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => to => mocks.navs.push(to), useParams: () => mocks.params }))
vi.mock('../sheets.jsx', () => ({ confirmSheet: o => { mocks.confirm = o }, exportProgrammeFile: vi.fn() }))

const { default: Programmes, ProgrammeEdit } = await import('./Programmes.jsx')

// Wednesday 2026-10-28, noon local (only Date is faked).
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 9, 28, 12, 0)) })
afterAll(() => { vi.useRealTimers() })

const workout = (d, rid) => ({ id: d + rid, d, start: new Date(d + 'T10:00:00').getTime(), routineIds: [rid], name: rid, entries: [] })
let host, root
beforeEach(() => {
  mocks.S = {
    unit: 'kg', weekStart: 1, workouts: [], exWeights: {}, dayPlan: {}, programme: null,
    week: { 1: ['r1'] },
    routines: [{ id: 'r1', name: 'Push', ex: [] }, { id: 'r2', name: 'Legs', ex: [] }, { id: 'r3', name: 'Pull', ex: [] }],
    programmes: { P: { id: 'P', name: 'Block', at: 1, days: { 1: ['r1'], 3: ['r2'], 5: ['r3'] }, weeks: [{}, {}, {}, {}, {}, {}] } },
  }
  mocks.sheets = []; mocks.navs = []; mocks.confirm = null; mocks.toasts = []; mocks.params = { id: 'P' }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const render = el => act(() => root.render(el))
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text || b.textContent.includes(text))
const click = el => act(() => el.click())
const start = () => {
  click(button('Start programme'))
  act(() => mocks.confirm.onConfirm())
  render(<ProgrammeEdit />)
}

describe('how the weeks move on', () => {
  it('the calendar by default, sessions when chosen, and the screen says what that means', () => {
    render(<ProgrammeEdit />)
    expect(button('Calendar').getAttribute('aria-pressed')).toBe('true')
    expect(host.textContent).toContain('The week is the calendar week')
    // B10 renamed this option to "Any Scheduled Session", to tell it apart from "Each Scheduled Routine".
    click(button('Any Scheduled Session'))
    expect(mocks.S.programmes.P.advance).toBe('sessions')
    render(<ProgrammeEdit />)
    expect(button('Any Scheduled Session').getAttribute('aria-pressed')).toBe('true')
    expect(host.textContent).toContain('Sessions a week: 3.')
    click(button('Calendar'))
    expect(mocks.S.programmes.P.advance).toBeUndefined()
  })

  it('by sessions, the running programme shows the week and how many of its sessions are done', () => {
    mocks.S.programmes.P.advance = 'sessions'
    render(<ProgrammeEdit />)
    start()
    mocks.S.workouts.push(workout('2026-10-28', 'r1'))
    mocks.S.programme.from.ts = 0
    render(<Programmes />)
    expect(host.querySelector('.prog-run .tag').textContent).toBe('Week 1 of 6')
    expect(host.querySelector('.prog-run').textContent).toContain('Sessions done: 1 of 3')
    // The bar moves with each session, not only each week.
    expect(host.querySelector('.prog-bar span').style.width).toBe(`${(1 / 3 / 6) * 100}%`)
  })

  it('by the calendar, no session count', () => {
    render(<ProgrammeEdit />)
    start()
    render(<Programmes />)
    expect(host.querySelector('.prog-run .tag').textContent).toBe('Week 1 of 6')
    expect(host.querySelector('.prog-run').textContent).not.toContain('Sessions done')
  })
})

describe('repeat this week', () => {
  it('by sessions: the week starts over, with a word to say so', () => {
    mocks.S.programmes.P.advance = 'sessions'
    render(<ProgrammeEdit />)
    start()
    mocks.S.programme.from.ts = 0
    mocks.S.workouts.push(workout('2026-10-28', 'r1'))
    render(<Programmes />)
    click(button('Repeat week 1'))
    expect(mocks.toasts.at(-1)).toBe('Week 1 runs once more.')
    render(<Programmes />)
    expect(host.querySelector('.prog-run').textContent).toContain('Sessions done: 0 of 3')
    // Nothing done in it: nothing to repeat yet.
    expect(button('Repeat week')).toBeUndefined()
  })

  it('by the calendar: next week is this week again', () => {
    mocks.S.programme = { id: 'P', startedOn: '2026-10-19', cycle: 1, bump: 0, saved: { week: { 1: ['r1'] }, scheduleMode: null, rotation: null, pass: false } }
    mocks.S.workouts.push(workout('2026-10-26', 'r1'))
    render(<Programmes />)
    expect(host.querySelector('.prog-run .tag').textContent).toBe('Week 2 of 6')
    click(button('Repeat week 2'))
    render(<Programmes />)
    expect(host.querySelector('.prog-run').textContent).toContain('Next week is week 2 again.')
    expect(mocks.S.programme.from).toEqual({ week: 2, d: '2026-11-02' })
  })

  it('once done, the last week can run once more', () => {
    mocks.S.programme = { id: 'P', startedOn: '2026-09-01', cycle: 1, bump: 0, saved: { week: { 1: ['r1'] }, scheduleMode: null, rotation: null, pass: false } }
    render(<Programmes />)
    expect(host.textContent).toContain('is done')
    click(button('Repeat week 6'))
    render(<Programmes />)
    expect(host.querySelector('.prog-run .tag').textContent).toBe('Week 6 of 6')
  })

  it('not while paused', () => {
    mocks.S.programme = { id: 'P', startedOn: '2026-10-19', pausedOn: '2026-10-27', cycle: 1, bump: 0, saved: { week: {} } }
    mocks.S.workouts.push(workout('2026-10-26', 'r1'))
    render(<Programmes />)
    expect(button('Repeat week')).toBeUndefined()
  })
})
