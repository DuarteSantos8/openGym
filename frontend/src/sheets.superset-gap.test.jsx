// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { supersetSheet } from './sheets.jsx'
import { useUI } from './store/useUI.js'

const mounted = []
function renderTop() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const saveButton = host => [...host.querySelectorAll('button')].find(b => b.textContent === 'Save')

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [] })
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

describe('the superset sheet\'s rest between exercises (#1656)', () => {
  it('is off by default and saved as 0', () => {
    const onSave = vi.fn()
    supersetSheet({ name: '', rest: 0 }, onSave)
    const host = renderTop()
    expect(host.textContent).toContain('Rest between exercises')
    expect(host.textContent).toContain('Off')
    act(() => saveButton(host).click())
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ gap: 0, rest: 0, circuit: null }))
  })
  it('keeps a gap the group has', () => {
    const onSave = vi.fn()
    supersetSheet({ name: 'Arms', rest: 90, gap: 15 }, onSave)
    const host = renderTop()
    act(() => saveButton(host).click())
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'Arms', rest: 90, gap: 15 }))
  })
  it('a circuit has no such row, and saving one drops the gap', () => {
    const onSave = vi.fn()
    supersetSheet({ name: '', rest: 0, gap: 15, circuit: { mode: 'circuit', rounds: 3, gap: 10 } }, onSave)
    const host = renderTop()
    expect(host.textContent).not.toContain('Rest between exercises')
    act(() => saveButton(host).click())
    expect(onSave.mock.calls[0][0].gap).toBe(0)
  })
  it.each([
    { mode: 'amrap', cap: 60 },
    { mode: 'circuit', rounds: 3, gap: 10 },
  ])('turns on complexes for %j in the group settings', circuit => {
    const onSave = vi.fn()
    supersetSheet({ name: '', rest: 30, circuit }, onSave)
    const host = renderTop()
    const toggle = host.querySelector('[aria-label="All exercises"]')
    expect(toggle).not.toBeNull()
    act(() => toggle.click())
    if (circuit.mode === 'circuit') {
      expect(host.textContent).not.toContain('Rest between stations')
      expect(host.textContent).toContain('Rest after each round')
    }
    act(() => saveButton(host).click())
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ rest: 30, circuit: { ...circuit, complex: true } }))
  })
  // QA 1.4.7: the default round rest as the row's value left its title a word wide at 390.
  it('says the default round rest under the title, not beside it', () => {
    supersetSheet({ name: '', rest: 0 }, vi.fn())
    const host = renderTop()
    const row = [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === 'Rest after each round')
    expect(row.querySelector('.lrow-s').textContent).toBe('Longest exercise rest')
    expect(row.querySelector('.lrow-v')).toBeNull()
  })
  it('a round rest of its own is the row\'s value', () => {
    supersetSheet({ name: '', rest: 90 }, vi.fn())
    const host = renderTop()
    const row = [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === 'Rest after each round')
    expect(row.querySelector('.lrow-s')).toBeNull()
    expect(row.querySelector('.lrow-v').textContent).toBe('1:30')
  })
})
