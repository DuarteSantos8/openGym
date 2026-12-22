// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'
import { bindUI } from './components/ui.jsx'

// "Add time, then weight" (#1621) on the exercise's settings: the range takes the Seconds' place.
const ex = EXDB.find(e => e.id === '0025')
const mounted = []
function render(sheet) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const open = (cfg, onSave = vi.fn(), what = ex) => {
  exConfigSheet(what, { sets: 3, sec: 40, weight: 10, mode: 'time', ...cfg }, onSave)
  return render(useUI.getState().sheets.at(-1))
}
const labels = host => [...host.querySelectorAll('.stp-l')].map(l => l.textContent)
const value = (host, label) => [...host.querySelectorAll('.stp-w')].find(w => w.querySelector('.stp-l')?.textContent === label)?.querySelector('input')?.value
const save = host => act(() => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click())
const pickRule = (host, name) => {
  act(() => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === 'Rule').click())
  const picker = render(useUI.getState().sheets.at(-1))
  const rows = [...picker.querySelectorAll('button.lrow')]
  const el = rows.find(b => b.querySelector('.lrow-t')?.textContent === name)
  if (el) act(() => el.click())
  return rows.map(b => b.querySelector('.lrow-t')?.textContent)
}

describe('exercise settings: add time, then weight', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    bindUI(useUI)
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

  it('picked, it shows the range instead of the seconds and saves both ends', () => {
    const onSave = vi.fn()
    const host = open({}, onSave)
    expect(labels(host)).toContain('Seconds')
    pickRule(host, 'Add time, then weight')
    expect(labels(host)).toEqual(expect.arrayContaining(['Seconds from', 'Seconds up to', 'Step (seconds)']))
    expect(labels(host)).not.toContain('Seconds')
    expect(value(host, 'Seconds from')).toBe('30')
    save(host)
    expect(onSave.mock.calls[0][0]).toMatchObject({ mode: 'time', prog: 'timeDouble', sec: 40, secMin: 30, weight: 10 })
  })
  it('back on "Add time" there is no bottom left in the plan', () => {
    const onSave = vi.fn()
    const host = open({ prog: 'timeDouble', secMin: 20 }, onSave)
    expect(value(host, 'Seconds from')).toBe('20')
    pickRule(host, 'Add time')
    save(host)
    expect(onSave.mock.calls[0][0]).toMatchObject({ prog: 'time', sec: 40 })
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('secMin')
  })
  it('is not offered for a bodyweight hold with nothing added', () => {
    expect(pickRule(open({ bodyweight: true, weight: 0 }), '-')).not.toContain('Add time, then weight')
  })
  it('is not offered on an assistance machine', () => {
    expect(pickRule(open({}, vi.fn(), EXDB.find(e => e.id === '0009')), '-')).not.toContain('Add time, then weight')
  })
})
