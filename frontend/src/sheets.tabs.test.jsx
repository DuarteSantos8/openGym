// @vitest-environment happy-dom
// The exercise sheet in three tabs (Target, Progression, Options): what is in each, the keyboard,
// the plan as it reads now beside Save, and the actions behind ⋯.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'
import { bindUI } from './components/ui.jsx'

const ex = id => EXDB.find(e => e.id === id)
const mounted = []
function top() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host), sheet = useUI.getState().sheets.at(-1)
  mounted.push([root, host])
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const ROUTINE = { id: 'A', name: 'A', prog: 'linear', ex: [] }
const open = (cfg = {}, id = '0025', { onSave = vi.fn(), onDelete, onReplace } = {}) => {
  exConfigSheet(ex(id), { sets: 3, mode: 'reps', reps: 5, weight: 60, ...cfg }, onSave, onDelete, ROUTINE, null, onReplace, undefined, { backups: true })
  return top()
}
const tabs = host => [...host.querySelectorAll('[role=tab]')]
const shown = host => [...host.querySelectorAll('[role=tabpanel]')].filter(p => !p.hidden)
const click = el => act(() => el.click())
const texts = panel => [...panel.querySelectorAll('.stp-l, .lrow-t, h4')].map(x => x.textContent)
const field = (host, label) => [...host.querySelectorAll('.stp-w')].find(w => w.querySelector('.stp-l')?.textContent === label).querySelector('input.num')
const type = (el, value) => act(() => {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  bindUI(useUI)
  useUI.setState({ sheets: [] })
  useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exUnit: {}, workouts: [] } }))
  document.body.innerHTML = ''
})
afterEach(() => { act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

describe('the exercise sheet in tabs', () => {
  it('opens on Target, one panel at a time', () => {
    const host = open()
    expect(tabs(host).map(b => [b.textContent, b.getAttribute('aria-selected')])).toEqual([['Target', 'true'], ['Progression', 'false'], ['Options', 'false']])
    expect(texts(shown(host)[0])).toEqual(expect.arrayContaining(['Sets', 'Reps', 'Weight (kg)', 'Initial load', 'Target load', 'Sets to failure', 'Pyramid sets', 'Warm-ups']))
    click(tabs(host)[1])
    expect(shown(host)).toHaveLength(1)
    expect(texts(shown(host)[0])).toEqual(expect.arrayContaining(['Rule', 'Raise by', 'Step (kg)']))
    click(tabs(host)[2])
    expect(texts(shown(host)[0])).toEqual(expect.arrayContaining(['Rest for this exercise', 'Backups', 'Bodyweight', 'Per side', 'Tempo', 'Intensifier', 'Weight unit', 'Plate loading']))
  })

  it('moves with the arrow keys, and only the open tab is a tab stop', () => {
    const host = open()
    act(() => tabs(host)[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })))
    expect(tabs(host).map(b => b.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true'])
    expect(document.activeElement).toBe(tabs(host)[2])
    expect(tabs(host).map(b => b.tabIndex)).toEqual([-1, -1, 0])
  })

  it('keeps what was typed on another tab, and reads the plan beside Save', () => {
    const onSave = vi.fn()
    const host = open({}, '0025', { onSave })
    expect(host.querySelector('.xc-sum').textContent).toBe('3 × 5 · 60 kg')
    type(field(host, 'Reps'), '8')
    expect(host.querySelector('.xc-sum').textContent).toBe('3 × 8 · 60 kg')
    click(tabs(host)[1]); type(field(host, 'Step (kg)'), '5')
    click([...host.querySelectorAll('button')].find(b => b.textContent === 'Save'))
    expect(onSave.mock.calls[0][0]).toEqual({ sets: 3, mode: 'reps', reps: 8, weight: 60, inc: 5 })
  })

  it('reads only the loads Save writes: no target under a rule that never adds weight', () => {
    const loadGoal = { w: 100, u: 'kg' }
    expect(open({ loadGoal }).querySelector('.xc-sum').textContent).toBe('3 × 5 · 60 kg · Target 100 kg')
    expect(open({ loadGoal, prog: 'off' }).querySelector('.xc-sum').textContent).toBe('3 × 5 · 60 kg')
  })

  it('marks the tab whose step keeps Save off', () => {
    const host = open()
    type(field(host, 'Step (kg)'), '0')
    expect([...host.querySelectorAll('button')].find(b => b.textContent === 'Save').disabled).toBe(true)
    expect(tabs(host).map(b => !!b.querySelector('svg'))).toEqual([false, true, false])
  })

  it('says so where there is no progression to set, instead of an empty tab', () => {
    for (const cfg of [{ pyramid: [8, 6, 4] }, { mode: 'distance', m: 20 }]) expect(shown((() => { const h = open(cfg); click(tabs(h)[1]); return h })())[0].textContent.trim()).not.toBe('')
  })

  it('has Replace and Remove behind ⋯, and no ⋯ without them', () => {
    const onDelete = vi.fn(), onReplace = vi.fn()
    const host = open({}, '0025', { onDelete, onReplace })
    click(host.querySelector('button[aria-label=More]'))
    const items = [...top().querySelectorAll('.menu-item')]
    expect(items.map(i => i.querySelector('.tt').textContent)).toEqual(['Replace exercise', 'Remove from routine'])
    click(items[1])
    expect(onDelete).toHaveBeenCalledOnce()
    expect(open().querySelector('button[aria-label=More]')).toBeNull()
  })
})
