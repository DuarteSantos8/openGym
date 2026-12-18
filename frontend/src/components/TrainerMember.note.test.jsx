// @vitest-environment happy-dom
// A member's workout note reaches the trainer with its formatting (a list is a block, not a <p> child).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it } from 'vitest'
import TrainerMember from './TrainerMember.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
afterEach(() => { act(() => root.unmount()); host.remove() })

it('shows bold and a list in the member workout note', () => {
  const w = { id: 1, d: '2026-09-15', name: 'Push', sets: 1, prs: [], note: 'Shoulder **tight**\n- warm up', entries: [] }
  const d = { member: { id: 'm', name: 'Ana' }, shared: ['workouts'], workouts: { list: [w] }, comments: [] }
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  act(() => root.render(<TrainerMember d={d} />))
  act(() => { [...host.querySelectorAll('button')].find(b => b.textContent === 'Workouts').click() })
  act(() => { host.querySelector('.tr-wo-h').click() })
  const notes = [...host.querySelectorAll('div.tr-note')]
  expect(notes.map(n => n.tagName + ' ' + n.innerHTML)).toEqual([
    'DIV Shoulder <strong class="note-b">tight</strong><ul class="note-ul"><li>warm up</li></ul>',
  ])
})

it('shows bold in the day notes tab', () => {
  const d = { member: { id: 'm', name: 'Ana' }, shared: ['workouts', 'notes'], workouts: { list: [] }, comments: [], notes: { days: { '2026-09-15': { text: 'Slept **badly**' }, '2026-09-14': { tag: 'sick' } } } }
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  act(() => root.render(<TrainerMember d={d} />))
  act(() => { [...host.querySelectorAll('button')].find(b => b.textContent === 'Notes').click() })
  expect([...host.querySelectorAll('.tr-line-v')].map(v => v.innerHTML)).toEqual(['Slept <strong class="note-b">badly</strong>', 'sick'])
})
