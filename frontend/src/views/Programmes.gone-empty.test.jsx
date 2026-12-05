// @vitest-environment happy-dom
// FE-4: a programme that no longer exists shows the shared empty state, with the way back.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

const { ProgrammeEdit } = await import('./Programmes.jsx')

let host, root
beforeEach(() => {
  mocks.S = {
    unit: 'kg', weekStart: 1, workouts: [], exWeights: {}, dayPlan: {}, programmes: {}, programme: null,
    week: {}, routines: [{ id: 'r1', name: 'Push', ex: [] }],
  }
  mocks.sheets = []; mocks.navs = []; mocks.confirm = null; mocks.toasts = []
  mocks.params = { id: 'ghost' }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const click = el => act(() => el.click())

describe('ProgrammeEdit — a programme that is gone', () => {
  it('says so and leads back to the programmes list', () => {
    act(() => root.render(<ProgrammeEdit />))
    const empty = host.querySelector('.empty-state')
    expect(empty).toBeTruthy()
    expect(empty.textContent).toContain('This programme is gone.')
    const back = [...empty.querySelectorAll('button')].find(b => b.textContent.trim() === 'Back to programmes')
    expect(back).toBeTruthy()
    click(back)
    expect(mocks.navs.at(-1)).toBe('/plan/programmes')
  })
})
