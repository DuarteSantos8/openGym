// @vitest-environment happy-dom
// Q11 (Discord, D#858): routines in folders. Loose ones on top, each folder a header that folds
// its routines away, Archive folded to begin with, the choice remembered on the device.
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

const routine = (id, name, folder) => ({ id, name, emoji: null, ex: [{ id: '0025' }], ...(folder ? { folder } : {}) })
let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  localStorage.setItem('gym_plan_view', 'routines')
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  useStore.setState(s => ({ S: { ...s.S, routines: [routine('a', 'Push A', 'Block 2'), routine('b', 'Mobility'), routine('c', 'Old legs', 'Archive'), routine('d', 'Pull A', 'Block 2')], week: {}, dayPlan: {} }, user: null }))
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mount = () => act(() => root.render(<Plan />))
const names = () => [...host.querySelectorAll('.plan-routines .plan-routine .tt')].map(e => e.textContent)
const folder = name => [...host.querySelectorAll('.plan-folder')].find(b => b.textContent.includes(name))
const click = el => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

describe('routine folders in Plan', () => {
  it('lists loose routines first, then each folder; Archive starts folded', () => {
    mount()
    expect(names()).toEqual(['Mobility', 'Push A', 'Pull A'])
    expect(folder('Block 2').getAttribute('aria-expanded')).toBe('true')
    expect(folder('Archive').getAttribute('aria-expanded')).toBe('false')
  })

  it('folds and unfolds a folder, and remembers it', () => {
    mount()
    click(folder('Block 2'))
    expect(names()).toEqual(['Mobility'])
    click(folder('Archive'))
    expect(names()).toEqual(['Mobility', 'Old legs'])
    act(() => root.unmount())
    root = createRoot(host)
    mount()
    expect(names()).toEqual(['Mobility', 'Old legs'])
  })

  // #1534: Edit used to flatten the list, so you could not tell which folder a routine was in.
  it('keeps the folder headers in Edit, every folder open, and moves within a folder', () => {
    mount()
    click([...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Edit'))
    const heads = [...host.querySelectorAll('.plan-folder')]
    expect(heads.map(h => h.querySelector('.grow').textContent)).toEqual(['Block 2', 'Archive'])
    // Not a fold switch while editing: the folded Archive shows its routine to delete too.
    expect(heads.every(h => h.tagName !== 'BUTTON')).toBe(true)
    expect(names()).toEqual(['Mobility', 'Push A', 'Pull A', 'Old legs'])
    const inBlock = [...host.querySelectorAll('[data-folder="Block 2"] [data-reorder-handle]')]
    expect(inBlock.map(b => b.getAttribute('aria-label'))).toEqual(['Move Push A', 'Move Pull A'])
    act(() => { inBlock[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })) })
    expect(useStore.getState().S.routines.map(r => r.name)).toEqual(['Mobility', 'Old legs', 'Pull A', 'Push A'])
    expect(host.querySelectorAll('.plan-minus').length).toBe(4)
  })

  // #2108: from six routines on, a search over all of them, the folded Archive included.
  it('searches by name, folder and exercise from six routines on, and steps aside in Edit', () => {
    mount()
    expect(host.querySelector('.rg-search')).toBeNull()
    act(() => root.unmount()); root = createRoot(host)
    useStore.setState(s => ({ S: { ...s.S, routines: [...s.S.routines, routine('e', 'Arms'), { ...routine('f', 'Leg day'), ex: [{ id: '0043' }] }] } }))
    mount()
    const type = v => act(() => {
      const input = host.querySelector('.rg-search input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, v)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    type('legs')
    // The word as typed comes first, its singular after it (search-words.ts).
    expect(names()).toEqual(['Old legs', 'Leg day'])
    expect(host.querySelector('.plan-routine .ss').textContent).toContain('Archive')
    type('squat')
    expect(names()).toEqual(['Leg day'])
    type('zzz')
    expect(host.textContent).toContain('Nothing matches that.')
    click([...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Edit'))
    expect(host.querySelector('.rg-search')).toBeNull()
    expect(names()).toHaveLength(6)
  })
})

describe('the Archive and the stars in Plan', () => {
  it('lists the Archive last wherever its first routine sits, in Edit too', () => {
    useStore.setState(s => ({ S: { ...s.S, routines: [routine('c', 'Old legs', 'Archive'), routine('a', 'Push A', 'Block 2'), routine('b', 'Mobility')] } }))
    mount()
    const heads = () => [...host.querySelectorAll('.plan-folder .grow')].map(h => h.textContent)
    expect(heads()).toEqual(['Block 2', 'Archive'])
    click([...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Edit'))
    expect(heads()).toEqual(['Block 2', 'Archive'])
  })
})
