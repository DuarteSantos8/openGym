// @vitest-environment happy-dom
// N3: an exercise's history sheet shows its goal and how far along it is, and opens an editor to
// set, change or remove it. Weights are typed and shown in the exercise's own unit.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exerciseDetailSheet, exerciseHistorySheet } from './sheets.jsx'
import { EXDB } from './lib/exercises-data.js'
import { withExGoal } from './lib/ex-goals.js'
import { withExUnit } from './lib/ex-unit.js'

const lift = EXDB.find(e => e.bp !== 'cardio' && e.eq === 'barbell').id
const clone = v => JSON.parse(JSON.stringify(v))
const mounted = []
function mountTopSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const done = (w, r) => ({ w, r, done: true })
const workout = (id, d, sets) => ({
  id, d, start: new Date(d + 'T17:00:00').getTime(), end: new Date(d + 'T18:00:00').getTime(), name: 'Legs',
  prs: [], routineIds: [], entries: [{ id: lift, target: { mode: 'reps' }, sets }],
})
const setState = extra => useStore.setState(st => ({ S: { ...st.S, ...extra } }))
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.includes(text))

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [], toast: vi.fn() })
  const S = clone(DEF)
  Object.assign(S, { unit: 'kg', routines: [], workouts: [workout('w1', '2026-11-01', [done(90, 5)])], active: null })
  useStore.setState({ S, user: null })
  document.body.innerHTML = ''
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

describe('a goal in the exercise history sheet (N3)', () => {
  it('drafts a goal from a chosen rep record without saving on selection', () => {
    exerciseHistorySheet(lift)
    const host = mountTopSheet()
    act(() => button(host, 'Set a goal').click())
    const editor = mountTopSheet()
    act(() => editor.querySelector('summary').click())
    act(() => editor.querySelector('[data-goal-reps="3"]').click())
    expect(useStore.getState().S.exGoals?.[lift]).toBeUndefined()
    act(() => button(editor, 'Save goal').click())
    expect(useStore.getState().S.exGoals[lift]).toMatchObject({ w: 92.5, r: 3 })
  })

  it('shows the plate breakdown for the chosen percentage inside a lift', () => {
    exerciseDetailSheet(EXDB.find(ex => ex.id === lift))
    const host = mountTopSheet()
    act(() => host.querySelector('.ex-num[aria-expanded]').click())
    const calc = host.querySelector('[data-percent-load]')
    expect(calc.textContent).toContain('Per side')
    act(() => button(calc, '80%').click())
    expect(button(calc, '80%').getAttribute('aria-pressed')).toBe('true')
    expect(calc.textContent).toContain('84 kg')
    expect(calc.querySelector('.accent').textContent).toBe('82.5 kg')
    expect(calc.textContent).toContain('Per side · 25 + 5 + 1.25 kg')
    expect(useStore.getState().S.workouts[0].entries[0].sets[0].w).toBe(90)
  })

  it('uses the pinned unit’s bar and inventory, leaving the kg rack alone', () => {
    setState({ exUnit: withExUnit({}, lift, 'lb', 1), plates: { kg: { 20: 2 }, lb: { 37: 1 } } })
    exerciseDetailSheet(EXDB.find(ex => ex.id === lift))
    const host = mountTopSheet()
    act(() => host.querySelector('.ex-num[aria-expanded]').click())
    const calc = host.querySelector('[data-percent-load]')
    expect(calc.textContent).toContain('119 lb')
    expect(calc.textContent).toContain('Per side · 37 lb')
    expect(calc.textContent).not.toContain('kg')
  })

  it('accounts for the starting weight of a single-stack machine', () => {
    setState({ loadKind: { [lift]: 'single' }, barWeights: { [lift]: 20 }, plates: { kg: { 15: 1 } } })
    exerciseDetailSheet(EXDB.find(ex => ex.id === lift))
    const host = mountTopSheet()
    act(() => host.querySelector('.ex-num[aria-expanded]').click())
    const calc = host.querySelector('[data-percent-load]')
    expect(calc.textContent).toContain('50 kg')
    expect(calc.textContent).toContain('Single stack · 15 + 15 kg')
    expect(calc.textContent).toContain('Base weight (kg) · 20')
  })

  it('offers to set one, and saves what the editor shows', () => {
    exerciseHistorySheet(lift)
    const host = mountTopSheet()
    act(() => button(host, 'Set a goal').click())
    const editor = mountTopSheet()
    act(() => button(editor, 'Save goal').click())
    // The best for 5 reps, one step up.
    expect(useStore.getState().S.exGoals[lift]).toMatchObject({ w: 92.5, r: 5 })
  })

  it('shows how far along the goal is, and the date it is for', () => {
    setState({ exGoals: withExGoal({}, lift, { w: 100, r: 5, by: '2099-03-01' }, 1) })
    exerciseHistorySheet(lift)
    const text = mountTopSheet().querySelector('.ex-goal-line').textContent
    expect(text).toContain('Goal 100 kg × 5')
    expect(text).toContain('90% there')
    expect(text).toContain('by ')
  })

  it('says when it is reached, and when its date has passed', () => {
    setState({ exGoals: withExGoal({}, lift, { w: 90, r: 5 }, 1) })
    exerciseHistorySheet(lift)
    expect(mountTopSheet().querySelector('.ex-goal-line').textContent).toContain('reached!')
    setState({ exGoals: withExGoal({}, lift, { w: 100, r: 5, by: '2020-01-01' }, 2) })
    exerciseHistorySheet(lift)
    expect(mountTopSheet().querySelector('.ex-goal-line').textContent).toContain('was due')
  })

  it('shows and keeps a goal in the unit the exercise is pinned to', () => {
    setState({ exUnit: withExUnit({}, lift, 'lb', 1), exGoals: withExGoal({}, lift, { w: 100, r: 5 }, 1) })
    exerciseHistorySheet(lift)
    const host = mountTopSheet()
    expect(host.querySelector('.ex-goal-line').textContent).toContain('Goal 220.5 lb × 5')
    act(() => host.querySelector('.ex-goal-line').click())
    const editor = mountTopSheet()
    act(() => button(editor, 'Save goal').click())
    expect(useStore.getState().S.exGoals[lift]).toMatchObject({ w: 100, r: 5 })
  })

  it('keeps the dumbbell meaning an existing goal was set in when it is edited', () => {
    // Set as 30 each; the exercise has since switched to logging the total. Saving must not turn
    // the goal into 30 total (half the target).
    setState({ dbLoad: { [lift]: 'total' }, exGoals: withExGoal({}, lift, { w: 30, r: 5, as: 'each' }, 1) })
    exerciseHistorySheet(lift)
    const host = mountTopSheet()
    act(() => host.querySelector('.ex-goal-line').click())
    const editor = mountTopSheet()
    act(() => button(editor, 'Save goal').click())
    expect(useStore.getState().S.exGoals[lift]).toMatchObject({ w: 30, r: 5, as: 'each' })
  })

  it('removes it', () => {
    setState({ exGoals: withExGoal({}, lift, { w: 100, r: 5 }, 1) })
    exerciseHistorySheet(lift)
    const host = mountTopSheet()
    act(() => host.querySelector('.ex-goal-line').click())
    const editor = mountTopSheet()
    act(() => button(editor, 'Remove goal').click())
    expect(useStore.getState().S.exGoals[lift]).toMatchObject({ w: null })
  })
})
