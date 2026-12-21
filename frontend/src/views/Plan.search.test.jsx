// @vitest-environment happy-dom
// #2108: a search field on Plan once the list is long. The matches replace the folders, flat, the
// folded Archive included; a short list and Edit have no field. Harness from Plan.folders.test.jsx.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store/useStore.js'
import Plan from './Plan.jsx'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  dayAssignSheet: vi.fn(), starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), menuSheet: vi.fn(),
  planHasRoutines: () => true, exportPlanFile: vi.fn(), printWholePlan: vi.fn(), importPlanFile: vi.fn(),
}))

const routine = (id, name, folder, ex = '0025') => ({ id, name, emoji: null, ex: [{ id: ex }], ...(folder ? { folder } : {}) })
let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  localStorage.setItem('gym_plan_view', 'routines')
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  useStore.setState(s => ({ S: { ...s.S, routines: [routine('a', 'Push A', 'Block 2'), routine('b', 'Mobility'), routine('c', 'Old legs', 'Archive'), routine('d', 'Pull A', 'Block 2'), routine('e', 'Core'), routine('f', 'Arms', 'Block 2')], week: {}, dayPlan: {} }, user: null }))
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mount = () => act(() => root.render(<Plan />))
const names = () => [...host.querySelectorAll('.plan-routines .plan-routine .tt')].map(e => e.textContent)
const folder = name => [...host.querySelectorAll('.plan-folder')].find(b => b.textContent.includes(name))
const click = el => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

const field = () => host.querySelector('.plan-search input')
const type = v => act(() => {
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  set.call(field(), v)
  field().dispatchEvent(new Event('input', { bubbles: true }))
})
const found = () => [...host.querySelectorAll('.plan-found .plan-routine .tt')].map(e => e.textContent)

describe('searching routines in Plan', () => {
  it('finds by name or folder, flat, the folded Archive too, and clears back to the folders', () => {
    mount()
    expect(field()).toBeTruthy()
    type('old')
    expect(found()).toEqual(['Old legs'])
    expect(host.querySelector('.plan-found .ss').textContent).toMatch(/^Archive · /)
    expect(host.querySelector('.plan-folder')).toBeNull()
    type('block 2')
    expect(found()).toEqual(['Push A', 'Pull A', 'Arms'])
    type('nothing like this')
    expect(found()).toEqual([])
    expect(host.textContent).toContain('Nothing matches that. Try fewer words.')
    act(() => host.querySelector('.plan-search .clear').click())
    expect(host.querySelector('.plan-folder')).toBeTruthy()
  })

  it('a short list has no field', () => {
    useStore.setState(s => ({ S: { ...s.S, routines: s.S.routines.slice(0, 5) } }))
    mount()
    expect(field()).toBeNull()
  })
})
