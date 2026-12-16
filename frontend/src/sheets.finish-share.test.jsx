// @vitest-environment happy-dom
// The finish summary's Share (v1.4.5): right next to the way out, which stays right under the
// numbers, and it opens the same picture sheet as History's "Share as image".
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { finishWorkoutSheet } from './sheets.jsx'
import { editCompletedSession } from './lib/session-edit.js'
import { setNav } from './lib/nav.js'

const clone = v => JSON.parse(JSON.stringify(v))
const mounted = []
let host
function renderTopSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
}
const settle = () => act(async () => { await vi.dynamicImportSettled() })
// The way the app finishes a workout: the Finish pill opens the sheet, and "Finish and save"
// saves the session. The test drives that sheet, the same entry the app uses.
function finishAndSave() {
  act(() => finishWorkoutSheet())
  renderTopSheet()
  const item = [...host.querySelectorAll('.menu-item')].find(el => el.textContent.trim() === 'Finish and save')
  expect(item).toBeTruthy()
  act(() => item.click())
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  useUI.setState({ sheets: [], timer: null, work: null })
  const st = clone(DEF)
  st.routines = [{ id: 'r1', name: 'Push A', ex: [{ id: '0025', sets: 1, reps: 5, weight: 60 }] }]
  st.active = { id: 'fin', d: '2026-09-28', start: Date.now() - 20 * 60000, routineIds: ['r1'], routineId: 'r1', name: 'Push A', bw: null, cur: 0,
    entries: [{ id: '0025', rid: 'r1', target: { sets: 1, reps: 5, weight: 60 }, sets: [{ w: 60, r: 5, done: true }] }] }
  useStore.setState({ S: st, user: null })
})
afterEach(() => {
  mounted.splice(0).forEach(r => act(() => r.unmount()))
  document.body.innerHTML = ''
})

describe('finish summary: Share', () => {
  it('sits beside the way out, which still comes right after the numbers', async () => {
    finishAndSave()
    renderTopSheet()
    await settle()
    const row = host.querySelector('.fin-actions')
    expect(row).toBeTruthy()
    const [done, share] = row.querySelectorAll('button')
    expect(done.textContent).toBe('Nice!')
    expect(share.textContent).toBe('Share')
    // Nothing but the numbers and the records list between the title and the way out.
    const tiles = host.querySelector('.tiles.fin')
    expect(tiles.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(host.querySelector('.bodymap, [data-keep-in-routine]')?.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
  })

  it('opens the picture sheet for the saved workout: four templates, three sizes, three looks', async () => {
    finishAndSave()
    renderTopSheet()
    await settle()
    const before = useUI.getState().sheets.length
    act(() => host.querySelector('[data-fin-share]').click())
    expect(useUI.getState().sheets.length).toBe(before + 1)
    renderTopSheet()
    expect(host.querySelector('[role="status"]')).toBeTruthy()
    // Await the lazy import once inside act. Polling async act can outlive a timed-out
    // waitFor and leave the next test inside an unfinished React update.
    await settle()
    expect(host.querySelectorAll('.sharew-tpl button')).toHaveLength(4)
    expect(host.querySelector('h3').textContent).toBe('Share workout')
    expect([...host.querySelectorAll('.sharew-tpl button')].map(b => b.textContent)).toEqual(['Classic', 'Photo', 'Lifts', 'Sticker'])
    const labels = [...host.querySelectorAll('.share-opts button')].map(b => b.textContent)
    expect(labels).toEqual(['Story 9:16', 'Portrait 4:5', 'Square 1:1', 'Dark', 'Light', 'Accent'])
  })
})

describe('finish summary: newly completed exercise goals', () => {
  beforeEach(() => useStore.setState(({ S }) => ({ S: { ...S, unit: 'kg', exGoals: { '0025': { w: 60, r: 5, _ts: 1 } } } })))
  const achievement = () => host.querySelector('.training-goal')
  async function complete() {
    finishAndSave()
    renderTopSheet()
    await settle()
  }

  it('shows one goal even on the first saved workout, including duplicate entries', async () => {
    useStore.getState().update(s => { s.active.entries.push(clone(s.active.entries[0])) })
    await complete()
    expect(host.querySelectorAll('.training-goal')).toHaveLength(1)
    expect(host.textContent.match(/New PR:/g) || []).toHaveLength(1)
    expect(achievement().textContent).toContain('Goal 60 kg × 5 · reached!')
    expect(host.querySelector('.fin-actions button').textContent).toBe('Nice!')
  })

  it.each([
    ['prior achievement', s => { s.workouts = [{ id: 'yesterday', d: '2026-09-27', entries: clone(s.active.entries) }] }],
    ['estimated potential only', s => { Object.assign(s.active.entries[0].sets[0], { w: 72, r: 4 }) }],
    ['corrected before saving', s => { s.active.entries[0].sets[0].w = 55 }],
    ['unchecked', s => { s.active.entries[0].sets[0].done = false }],
    ['warmup', s => { s.active.entries[0].sets[0].phase = 'warmup' }],
    ['cooldown', s => { s.active.entries[0].block = 'cooldown' }],
    ['excluded lift', s => { s.exStatsOff = { '0025': { off: true, _ts: 1 } } }],
    ['live trophies disabled', s => { s.liveRecords = false }],
    ['motivation disabled', s => { s.modules = { motivation: false } }],
    ['backfill', s => { s.active.backfill = true }],
  ])('no new goal for %s', async (_, change) => {
    useStore.getState().update(change)
    await complete()
    expect(achievement()).toBeNull()
  })

  it('the edit path never replays a celebration', () => {
    setNav(() => {})
    useStore.getState().update(s => {
      s.workouts = [{ id: 'old', d: '2026-09-27', start: Date.now() - 120000, end: Date.now() - 60000, entries: clone(s.active.entries) }]
      s.active = null
      editCompletedSession(s, 'old')
      s.active.entries[0].sets[0].w = 65
    })
    act(() => finishWorkoutSheet())
    expect(useStore.getState().S.active).toBeNull()
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  it('discarding cannot show a goal or save a workout', () => {
    act(() => finishWorkoutSheet({ onDiscard: () => useStore.getState().update(s => { s.active = null }) }))
    renderTopSheet()
    const item = [...host.querySelectorAll('.menu-item')].find(el => el.textContent.trim() === 'Discard workout')
    act(() => item.click())
    expect(useStore.getState().S.workouts).toHaveLength(0)
    expect(useUI.getState().sheets).toHaveLength(0)
  })
})
