// @vitest-environment happy-dom
// Stretching and mobility routines (1.4.8, Discord daviron26): their own section in Plan, after the
// loose routines; one in a folder stays in its folder.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Plan, { PLAN_VIEW_KEY as KEY } from './Plan.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: null }
  state.snapshot = () => ({
    S: state.S,
    user: null,
    update: mut => {
      const next = structuredClone(state.S)
      mut(next)
      state.S = next
    },
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => (selector ? selector(mocks.snapshot()) : mocks.snapshot())
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../lib/mobile.js', () => ({ MOBILE: false, isAndroid: () => Promise.resolve(false), shareExport: vi.fn(), syncReminder: vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), dayAssignSheet: vi.fn(),
}))

let host, root
beforeEach(() => {
  mocks.S = {
    unit: 'kg', workouts: [], exWeights: {}, week: {}, dayPlan: {},
    routines: [
      { id: 'r1', name: 'Push', emoji: null, ex: [] },
      { id: 'r2', name: 'Hips', emoji: null, ex: [], stretch: true },
      { id: 'r3', name: 'Legs', emoji: null, ex: [] },
      { id: 'r4', name: 'Neck', emoji: null, ex: [], stretch: true, folder: 'Rehab' },
    ],
  }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const mount = () => { localStorage.setItem(KEY, 'routines'); act(() => root.render(<Plan />)) }

describe('Plan: stretching and mobility', () => {
  it('lists a loose stretching routine under its own heading, once, after the others', () => {
    mount()
    const sect = host.querySelector('[data-stretch]')
    expect(sect).toBeTruthy()
    expect(sect.textContent).toContain('Hips')
    expect(sect.textContent).not.toContain('Neck')
    expect(host.textContent).toContain('Stretching & mobility')
    const names = [...host.querySelectorAll('.plan-routine .tt')].map(n => n.textContent)
    expect(names.filter(n => n === 'Hips')).toHaveLength(1)
    expect(names.indexOf('Hips')).toBeGreaterThan(names.indexOf('Legs'))
  })

  it('no stretching routine, no heading', () => {
    mocks.S.routines = mocks.S.routines.map(({ stretch, ...r }) => r)
    mount()
    expect(host.querySelector('[data-stretch]')).toBeNull()
    expect(host.textContent).not.toContain('Stretching & mobility')
  })
})
