// @vitest-environment happy-dom
// "Reps from" without a rule that climbs a range (#2125, #2119): optional with progression off,
// and a range the slot already has is shown under any rule and can be taken out.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'
import { bindUI } from './components/ui.jsx'

const ex = EXDB.find(e => e.id === '0025')
let root, host, save
const open = cfg => {
  save = vi.fn()
  exConfigSheet(ex, { sets: 3, reps: 12, weight: 60, mode: 'reps', ...cfg }, save, null, { id: 'r', exercises: [] })
  const sheet = useUI.getState().sheets.at(-1)
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
}
const btn = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const click = el => act(() => { el.dispatchEvent(new Event('click', { bubbles: true })) })
const saved = () => { click(btn('Save') || [...host.querySelectorAll('button.primary, .btn.primary')].at(-1)); return save.mock.calls.at(-1)[0] }

beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; bindUI(useUI); useUI.setState({ sheets: [] }); useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } })) })
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = '' })

describe('an optional rep range', () => {
  it('with progression off: add one, save it, and the reps stay', () => {
    open({ prog: 'off' })
    expect(host.textContent).not.toContain('Reps from')
    click(btn('Add a rep range'))
    expect(host.textContent).toContain('Reps from')
    expect(saved()).toMatchObject({ prog: 'off', reps: 12, repsMin: 10 })
  })
  it('left alone, a plan keeps its shape', () => {
    open({ prog: 'off' })
    expect(saved()).not.toHaveProperty('repsMin')
  })
  it('a range kept under a linear rule is shown, saved as it was, and removable', () => {
    open({ prog: 'linear', repsMin: 8 })
    expect(host.textContent).toContain('Reps from')
    expect(host.textContent).toContain('Progression goes by the top number.')
    expect(saved()).toMatchObject({ reps: 12, repsMin: 8 })
    act(() => root.unmount())
    open({ prog: 'linear', repsMin: 8 })
    click(btn('Remove the rep range'))
    expect(host.textContent).not.toContain('Reps from')
    expect(saved()).not.toHaveProperty('repsMin')
  })
  it('a linear rule offers none, and a floor at the reps or above is no range', () => {
    open({ prog: 'linear' })
    expect(btn('Add a rep range')).toBeUndefined()
    act(() => root.unmount())
    open({ prog: 'off', repsMin: 12 })
    expect(saved()).not.toHaveProperty('repsMin')
  })
})
