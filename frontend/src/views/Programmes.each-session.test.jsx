// @vitest-environment happy-dom
// Plan → Programmes, B10: weeks counted by EACH scheduled routine (the choice, what the week
// still owes, and the word for a finished block). The model is lib/programmes.js.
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

describe('weeks counted by each scheduled routine', () => {
  it('offers the three ways a week moves on, and says what the new one means', () => {
    render(<ProgrammeEdit />)
    expect(button('Calendar').getAttribute('aria-pressed')).toBe('true')
    click(button('Each Scheduled Routine'))
    expect(mocks.S.programmes.P.advance).toBe('sessions_each')
    render(<ProgrammeEdit />)
    expect(button('Each Scheduled Routine').getAttribute('aria-pressed')).toBe('true')
    expect(host.textContent).toContain('every scheduled routine')
    click(button('Any Scheduled Session'))
    expect(mocks.S.programmes.P.advance).toBe('sessions')
    render(<ProgrammeEdit />)
    expect(button('Any Scheduled Session').getAttribute('aria-pressed')).toBe('true')
    expect(host.textContent).toContain('Sessions a week: 3.')
  })

  it('the running programme names what this week still owes, per routine', () => {
    // Push twice a week and Pull once: the week asks for three sessions of two routines.
    mocks.S.programmes.P.days = { 1: ['r1'], 3: ['r1'], 5: ['r3'] }
    mocks.S.programmes.P.advance = 'sessions_each'
    render(<ProgrammeEdit />)
    start()
    mocks.S.programme.from.ts = 0
    render(<Programmes />)
    let card = host.querySelector('.prog-run').textContent
    expect(card).toContain('Push ×2 remaining')
    expect(card).toContain('Pull ×1 remaining')
    expect(card).toContain('Sessions done: 0 of 3')
    mocks.S.workouts.push(workout('2026-10-28', 'r1'))
    render(<Programmes />)
    card = host.querySelector('.prog-run').textContent
    expect(card).toContain('Sessions done: 1 of 3')
    expect(card).toContain('Push ×1 remaining')
    expect(card).not.toContain('Push ×2 remaining')
  })

  it('a finished block says every scheduled routine was completed', () => {
    mocks.S.programmes.P.advance = 'sessions_each'
    mocks.S.programme = { id: 'P', startedOn: '2026-10-19', cycle: 1, bump: 0, saved: { week: {}, scheduleMode: null, rotation: null, pass: false }, from: { week: 7, n: 0, r: {}, d: '2026-10-19', ts: 0 } }
    render(<Programmes />)
    expect(host.querySelector('.prog-run').textContent).toContain('All scheduled routines completed')
  })
})
