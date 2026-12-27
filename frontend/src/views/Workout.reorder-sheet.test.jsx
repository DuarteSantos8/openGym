// @vitest-environment happy-dom
// "Reorder exercises" from the header's options (#1957): the whole workout as a short list, from
// the Cards layout too, against the real store and sheets.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const [BENCH, ROW, SQUAT, CURL] = ['0025', '0027', '0043', '0031']
const entry = (id, extra = {}) => ({ id, rid: 'main', target: { sets: 1, reps: 5 }, sets: [{ w: 50, r: 5, done: false }], ...extra })
let mounted
const render = node => {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  act(() => root.render(node))
  mounted.push(() => { act(() => root.unmount()); el.remove() })
  return el
}
const active = () => useStore.getState().S.active
const order = () => active().entries.map(e => e.id)
const topSheet = () => { const s = useUI.getState().sheets.at(-1); return render(s.render(() => useUI.getState().closeSheet(s.id))) }

function openMenu(entries, cur = 0) {
  const S = JSON.parse(JSON.stringify(DEF))
  S.routines = [{ id: 'main', name: 'Main', ex: [] }]
  S.active = { id: 's', d: '2026-12-26', start: Date.now(), routineIds: ['main'], routineId: 'main', name: 'Main', bw: null, cur, workoutView: 'cards', entries }
  useStore.setState({ S, user: null })
  const page = render(<MemoryRouter><Workout /></MemoryRouter>)
  act(() => page.querySelector('button[aria-label="Workout options"]').click())
  return [...topSheet().querySelectorAll('.menu-item')].find(x => x.querySelector('.tt')?.textContent === 'Reorder exercises')
}
const openSheet = (...a) => { const item = openMenu(...a); expect(item).toBeTruthy(); act(() => item.click()); return topSheet() }
const names = el => [...el.querySelectorAll('.lay-name')].map(x => x.textContent)
const button = (el, label) => [...el.querySelectorAll('button')].find(b => label.test(b.getAttribute('aria-label') || ''))

beforeEach(() => { mounted = []; localStorage.clear(); useUI.setState({ sheets: [], timer: null, work: null }) })
afterEach(() => { mounted.reverse().forEach(f => f()); useUI.getState().stopRest() })

it('moves one exercise after the other while the sheet stays open, and the current one stays current', () => {
  const el = openSheet([entry(BENCH), entry(ROW), entry(SQUAT)], 1)
  const before = names(el)
  expect(before).toHaveLength(3)
  // Twice in a row: the second move goes by the order the first one left.
  act(() => button(el, /^Move .* down$/).click())
  expect(order()).toEqual([ROW, BENCH, SQUAT])
  expect(names(el)).toEqual([before[1], before[0], before[2]])
  act(() => [...el.querySelectorAll('button')].filter(b => /^Move .* down$/.test(b.getAttribute('aria-label')))[1].click())
  expect(order()).toEqual([ROW, SQUAT, BENCH])
  expect(active().entries[active().cur].id).toBe(ROW)
  expect(el.querySelector('.lay-row .tag').closest('.lay-row').textContent).toContain(before[1])
})

it('a superset is one row and moves as a block', () => {
  const el = openSheet([entry(BENCH, { sg: 'g' }), entry(ROW, { sg: 'g' }), entry(SQUAT), entry(CURL)])
  expect(names(el)).toHaveLength(3)
  const grip = el.querySelector('.lay-grip')
  act(() => { grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })) })
  expect(order()).toEqual([SQUAT, BENCH, ROW, CURL])
})

it('is not offered with a single exercise', () => {
  expect(openMenu([entry(BENCH)])).toBeUndefined()
})
