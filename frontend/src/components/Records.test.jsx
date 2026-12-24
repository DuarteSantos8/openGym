// @vitest-environment happy-dom
// Stats → Lifts → Records: five lifts on the card, all in the sheet, a tap opens the history.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useUI } from '../store/useUI.js'

const opened = vi.hoisted(() => [])
vi.mock('../sheets.jsx', () => ({ exerciseHistorySheet: id => opened.push(id) }))
import RecordsCard, { RECORD_ROWS } from './Records.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
beforeEach(() => { opened.length = 0; useUI.setState({ sheets: [] }); host = document.body.appendChild(document.createElement('div')); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove() })
const rec = (i, over) => ({ id: 'x' + i, unit: 'kg', weight: 100 + i, reps: 5, d: '2026-10-08', e1rm: { est: 120, w: 100, r: 6, d: '2026-11-15' }, sessions: 9, ...over })
const card = records => act(() => root.render(<RecordsCard records={records} nameOf={id => 'Lift ' + id} match={(id, q) => id === q} />))
const rows = () => [...host.querySelectorAll('.rec-row')]
const plain = s => s.replace(/[\u2066-\u2069]/g, '')

it('says the set and the estimate, each with its date', () => {
  card([rec(1), rec(2, { weight: 0, reps: 12, e1rm: null }), rec(3, { reps: null, e1rm: null })])
  const lines = rows().map(r => [...r.querySelectorAll('.rec-l')].map(l => plain(l.textContent)))
  expect(lines[0]).toEqual(['101 kg × 5 · 8 Oct 2026', 'Est. 1RM 120 kg · 15 Nov 2026'])
  expect(lines[1]).toEqual(['12 reps · 8 Oct 2026'])
  expect(lines[2]).toEqual(['103 kg · 8 Oct 2026'])
  expect(host.querySelector('.btn')).toBeNull()
  act(() => rows()[1].click())
  expect(opened).toEqual(['x2'])
})
it('has all of them, with a search, in the sheet', () => {
  card(Array.from({ length: 14 }, (_, i) => rec(i)))
  expect(rows()).toHaveLength(RECORD_ROWS)
  act(() => host.querySelector('.stats-list-h button').click())
  const sheet = useUI.getState().sheets.at(-1)
  act(() => root.render(sheet.render(() => {})))
  expect(rows()).toHaveLength(14)
  const input = host.querySelector('input')
  const type = v => act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, v); input.dispatchEvent(new Event('input', { bubbles: true })) })
  type('x7')
  expect(rows().map(r => r.querySelector('.lrow-t').textContent)).toEqual(['Lift x7'])
  type('nothing')
  expect(host.querySelector('[role=status]').textContent).toBe('No match')
})
it('is not there without a lift', () => { card([]); expect(host.innerHTML).toBe('') })
