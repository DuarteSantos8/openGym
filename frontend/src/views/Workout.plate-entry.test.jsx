// @vitest-environment happy-dom
// A weight entered by tapping plates (components/PlateEntry.jsx) is the weight typed: the same
// total, stored the same way, in the exercise's own unit. And "Weight means" in the editor of a
// saved workout.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { weightMeansSheet } from '../sheets.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { withExUnit } from '../lib/ex-unit.js'
import { withLoadKind } from '../lib/plates.ts'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const SQUAT = '0043', LUNGE = '0054', DB_BENCH = '0289', BELT = '1755'
const work = (w, r = 6) => ({ w, r, done: false })
const entry = (id, sets, target = {}) => ({ id, target: { sets: sets.length, reps: 6, ...target }, sets })
let roots = []
const render = node => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  act(() => root.render(node))
  return host
}
const active = () => useStore.getState().S.active
const strip = () => active().entries.map(e => e.sets.map(({ sid: _, ...s }) => s))   // set ids are random
let page
function mount(entries, patch = {}) {
  act(() => { roots.splice(0).forEach(r => r.unmount()) })
  document.body.innerHTML = ''
  const S = { ...structuredClone(DEF), unit: 'kg', workoutView: 'list', ...patch }
  S.active = { id: 'p', d: '2026-12-14', start: Date.now(), routineId: null, name: 'P', bw: null, cur: 0, entries: structuredClone(entries), workoutView: S.workoutView, ...(patch.active || {}) }
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
  useStore.setState({ S, user: null })
  page = render(<MemoryRouter><Workout /></MemoryRouter>)
}
const sheet = () => {
  const top = useUI.getState().sheets.at(-1)
  return render(top.render(() => useUI.getState().closeSheet(top.id)))
}
const tap = (host, name) => {
  const b = [...host.querySelectorAll('button,[role=button],.lrow')].find(x => x.getAttribute('aria-label') === name || x.textContent.trim() === name)
  if (!b) throw new Error('no button ' + name + ' in ' + [...host.querySelectorAll('button')].map(x => x.getAttribute('aria-label') || x.textContent).join('|'))
  act(() => b.click())
}
const openLine = (n = 0) => { act(() => page.querySelectorAll('.plateline')[n].click()); return sheet() }
const type = (label, v) => {
  const input = page.querySelector(`input[aria-label^="${label}"]`)
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, v)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
beforeEach(() => { roots = [] })
afterEach(() => { act(() => { roots.splice(0).forEach(r => r.unmount()) }) })

describe('entering a weight by plates', () => {
  it('opens on the plates the line shows, and writes what typing the total writes, the following sets included', () => {
    const rows = [entry(SQUAT, [work(60), work(60), work(60)])]
    mount(rows)
    const s = openLine()
    expect(s.querySelector('.pe-total').textContent).toBe('60 kg')
    tap(s, 'Add 2.5 kg')
    tap(s, 'Add 1.25 kg')
    expect(s.querySelector('.pe-total').textContent).toBe('67.5 kg')
    expect(s.querySelector('.pe-line').textContent).toBe('20 + 2.5 + 1.25 per side on a 20 kg bar')
    expect(active().entries[0].sets[0].w).toBe(60)   // nothing before Done
    tap(s, 'Done')
    const byPlates = strip()
    expect(byPlates[0].map(x => x.w)).toEqual([67.5, 67.5, 67.5])
    mount(rows)
    type('Set 1: Weight (kg)', '67.5')
    expect(byPlates).toEqual(strip())
  })

  it('takes a plate off, clears down to the bar, and closing without Done changes nothing', () => {
    mount([entry(SQUAT, [work(65)])])
    let s = openLine()
    tap(s, 'Remove 2.5 kg')
    expect(s.querySelector('.pe-total').textContent).toBe('60 kg')
    act(() => useUI.getState().closeSheet(useUI.getState().sheets.at(-1).id))
    expect(active().entries[0].sets[0].w).toBe(65)
    s = openLine()
    tap(s, 'Clear')
    expect(s.querySelector('.pe-line').textContent).toBe('Bar only')
    tap(s, 'Done')
    expect(active().entries[0].sets[0].w).toBe(20)
  })

  it('keeps a weight no plates make until a plate moves', () => {
    mount([entry(SQUAT, [work(61)])])
    const s = openLine()
    expect(s.querySelector('.pe-total').textContent).toBe('61 kg')
    expect(s.querySelector('.short').textContent).toBe('0.5 kg short')
    const before = strip()
    tap(s, 'Done')
    expect(strip()).toEqual(before)
  })

  it('clears a weight no plate is on for down to the bar: one under the bar, one just over it', () => {
    for (const w of [10, 21]) {
      mount([entry(SQUAT, [work(w)])])
      const s = openLine()
      expect(s.querySelector('.pe-total').textContent).toBe(w + ' kg')
      tap(s, 'Clear')
      expect(s.querySelector('.pe-total').textContent).toBe('20 kg')
      tap(s, 'Done')
      expect(active().entries[0].sets[0].w).toBe(20)
    }
  })

  it('counts one stack once, with its own base weight, and only the plates you own', () => {
    mount([entry(BELT, [work(30)])], { loadKind: withLoadKind({}, BELT, 'single', 1), barWeights: { [BELT]: 10 }, plates: { kg: { 20: 1, 5: 1, _ts: 1 } } })
    const s = openLine()
    tap(s, 'Add 20 kg')
    expect(s.querySelector('[aria-label="Add 20 kg"]').disabled).toBe(true)   // a pair is two on a stack
    tap(s, 'Add 5 kg')
    tap(s, 'Done')
    expect(active().entries[0].sets[0].w).toBe(55)
  })

  it('works in the exercise’s own unit and stores the profile’s, like typing', () => {
    const rows = [entry(SQUAT, [work(61.235)])], patch = { exUnit: withExUnit({}, SQUAT, 'lb', 1) }
    mount(rows, patch)
    const s = openLine()
    expect(s.querySelector('.pe-line').textContent).toContain('45 lb bar')
    tap(s, 'Add 5 lb')
    expect(s.querySelector('.pe-total').textContent).toBe('145 lb')
    tap(s, 'Done')
    const byPlates = strip()
    mount(rows, patch)
    type('Set 1: Weight (lb)', '145')
    expect(byPlates).toEqual(strip())
  })

  it('puts a per-side set’s bar on the sides still to do', () => {
    const side = (w, done) => ({ w, r: 6, done })
    const row = (L, R) => ({ w: 40, r: 12, done: false, sides: { L, R } })
    mount([entry(LUNGE, [row(side(40, true), side(40, false)), row(side(40, false), side(40, false))], { side: true })])
    const s = openLine()
    tap(s, 'Add 5 kg')
    tap(s, 'Done')
    const [a, b] = active().entries[0].sets
    expect([a.sides.L.w, a.sides.R.w]).toEqual([40, 50])
    // The set after it follows as it does for a typed side.
    expect(b.sides.R.w).toBe(50)
  })

  it('reaches a drop, and a set without a line through its menu', () => {
    mount([entry(SQUAT, [{ ...work(60), type: 'dropset', drops: [{ w: 50, r: 5 }] }, work(0)])])
    let s = openLine(1)
    expect(s.querySelector('h3').textContent).toContain('Drop 1')
    tap(s, 'Remove 15 kg')
    tap(s, 'Add 10 kg')
    tap(s, 'Done')
    expect(active().entries[0].sets[0].drops[0].w).toBe(40)
    expect(active().entries[0].sets[0].w).toBe(60)
    act(() => page.querySelectorAll('.setrow .n')[1].click())
    const menu = sheet()
    act(() => menu.querySelector('.menu-more').click())
    tap(menu, 'Enter by plates')
    s = sheet()
    expect(s.querySelector('.pe-total').textContent).toBe('20 kg')
    tap(s, 'Done')
    expect(active().entries[0].sets[1].w).toBe(20)
  })

  it('is not there for dumbbells, or while a saved workout is corrected', () => {
    mount([entry(DB_BENCH, [work(20)])])
    expect(page.querySelector('.plateline')).toBe(null)
    mount([entry(SQUAT, [work(60)])], { active: { editingWorkoutId: 'p' } })
    expect(page.querySelector('.plateline')).toBe(null)
  })

  it('opens from the badge in Focus too', () => {
    mount([entry(SQUAT, [work(60)])], { workoutView: 'focus' })
    act(() => page.querySelector('button.focus-badge.plate').click())
    const s = sheet()
    tap(s, 'Add 5 kg')
    tap(s, 'Done')
    expect(active().entries[0].sets[0].w).toBe(70)
  })
})

describe('the Best chip of a dumbbell exercise', () => {
  it('leaves the kept weight out when it was logged in another meaning, and keeps it otherwise', () => {
    const past = dbLoad => ({ id: 'old', d: '2026-12-01', start: 1, end: 2, name: 'P', entries: [entry(DB_BENCH, [{ ...work(40), done: true }], { dbLoad })] })
    const best = dbLoad => {
      mount([entry(DB_BENCH, [work(20)], { dbLoad: 'each' })], { workouts: [past(dbLoad)], exWeights: { [DB_BENCH]: { w: 40, d: '2026-12-01' } } })
      return page.textContent.match(/Best: ([\d.]+) kg/)?.[1]
    }
    expect(best('total')).toBe('20')   // 40 for both is 20 in each hand
    expect(best('each')).toBe('40')
  })
})

describe('Weight means, in the editor of a saved workout', () => {
  const editing = { active: { editingWorkoutId: 'p' } }
  const done = [{ ...work(20, 10), done: true }]
  const menuHas = () => {
    act(() => page.querySelector('.exhd [aria-label^="More options"], .focus-card-header [aria-label="More options"]').click())
    return sheet().textContent.includes('Weight means')
  }
  it('is a row of the exercise’s menu for bells in the editor, in the list and in Focus, and nowhere else', () => {
    mount([entry(DB_BENCH, done)], editing)
    expect(menuHas()).toBe(true)
    mount([entry(DB_BENCH, done)], { ...editing, workoutView: 'focus' })
    expect(menuHas()).toBe(true)
    mount([entry(SQUAT, done)], editing)
    expect(menuHas()).toBe(false)
    mount([entry(DB_BENCH, [work(20)])])
    expect(menuHas()).toBe(false)
  })

  it('shows the volume it makes, keeps the numbers, and Cancel and Undo leave it as it was', () => {
    mount([entry(DB_BENCH, done)], editing)
    const before = structuredClone(active())
    act(() => weightMeansSheet(0))
    let s = sheet()
    tap(s, 'Each')
    expect(s.textContent).toContain('200 kg → 400 kg')
    tap(s, 'Cancel')
    expect(active()).toEqual(before)
    act(() => weightMeansSheet(0))
    s = sheet()
    tap(s, 'Each')
    tap(s, 'Done')
    expect(active().entries[0].target.dbLoad).toBe('each')
    expect(active().entries[0].sets).toEqual(before.entries[0].sets)
    expect(page.querySelector('.sethead').textContent).toContain('Each (kg)')
    act(() => useUI.getState().toastAction.run())
    expect(active()).toEqual(before)
  })
})
