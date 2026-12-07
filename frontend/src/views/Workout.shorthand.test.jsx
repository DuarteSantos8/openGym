// @vitest-environment happy-dom
// Typed set shorthand (O3): logging a past workout, an exercise's sets can be typed as "100x5x3".
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { withExUnit } from '../lib/ex-unit.js'
import { readSession } from '../lib/progression.js'

vi.mock('../lib/sound.js', () => ({ beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))

const BENCH = '0025'   // barbell bench press
const PUSHUP = '0662'  // push-up, bodyweight
const work = w => ({ w, r: 5, done: false })
const entry = (id, sets, target = {}) => ({ id, target: { sets: sets.length, reps: 5, mode: 'reps', ...target }, sets })

let root, container
beforeEach(() => { useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null }) })
afterEach(() => {
  if (root) act(() => root.unmount())
  if (container) container.remove()
  root = container = null
})

function mount(entries, { backfill = true, ...patch } = {}) {
  const S = clone(DEF)
  S.unit = 'kg'
  S.workoutView = 'list'
  Object.assign(S, patch)
  S.active = { id: 'u-test', d: '2026-10-09', start: Date.now(), routineId: null, name: 'Past', bw: null, cur: 0, entries, workoutView: S.workoutView,
    ...(backfill ? { backfill: { durationMin: 60, replaceId: null } } : {}) }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
const fields = () => [...container.querySelectorAll('[data-set-shorthand] input')]
const sets = (e = 0) => useStore.getState().S.active.entries[e].sets
function type(input, text) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  act(() => { set.call(input, text); input.dispatchEvent(new Event('input', { bubbles: true })) })
  act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
}

describe('typing sets while logging a past workout', () => {
  it('the typed sets replace the plan\'s rows, done', () => {
    mount([entry(BENCH, [work(100), work(100)])])
    const [field] = fields()
    expect(field).toBeTruthy()
    type(field, '102.5x5x3')
    expect(sets().map(s => [s.w, s.r, s.done])).toEqual([[102.5, 5, true], [102.5, 5, true], [102.5, 5, true]])
    expect(field.value).toBe('')
  })

  it('keeps text it cannot read, and says what it takes', () => {
    mount([entry(BENCH, [work(100)])])
    const [field] = fields()
    type(field, '100 by 5')
    expect(sets()).toEqual([work(100)])
    expect(field.value).toBe('100 by 5')
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(container.querySelector('[data-set-shorthand]').textContent).toContain('Not understood. Try 100x5 or 100x5x3.')
  })

  it('a bodyweight exercise takes bare reps', () => {
    mount([entry(PUSHUP, [work(0)])])
    type(fields()[0], '15')
    expect(sets().map(s => [s.w, s.r, s.done])).toEqual([[0, 15, true]])
  })

  it('an exercise pinned to lb reads lb and stores kg', () => {
    mount([entry(BENCH, [work(100)])], { exUnit: withExUnit({}, BENCH, 'lb', 1) })
    type(fields()[0], '225x5')
    expect(sets()[0]).toMatchObject({ w: 102.0583, r: 5, done: true })
  })

  it('is not offered in a live session', () => {
    mount([entry(BENCH, [work(100)])], { backfill: false })
    expect(fields()).toEqual([])
  })

  it('is not offered on a timed exercise', () => {
    mount([entry(BENCH, [{ sec: 30, done: false }], { mode: 'time', sec: 30 })])
    expect(fields()).toEqual([])
  })

  it('clears an unsubmitted draft when switching cards with Up next', () => {
    const SQUAT = '0043'
    mount([entry(BENCH, [work(100)]), entry(SQUAT, [work(140)])], { workoutView: 'cards' })
    const input = fields()[0]
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    act(() => { set.call(input, '100x5x3'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    expect(fields()[0].value).toBe('100x5x3')
    const upNext = container.querySelector('.upnext')
    expect(upNext).toBeTruthy()
    act(() => upNext.click())
    expect(fields()[0].value).toBe('')
  })

  it('recomputes target.backoffWeights when editing the top weight of a plate-snapped layoff session', () => {
    const e = {
      id: BENCH,
      target: { sets: 3, reps: 5, mode: 'reps', inc: 2.5, backoff: true, backoffStep: 2.5, backoffFloor: 20, backoffWeights: [40, 20, 20] },
      sets: [40, 20, 20].map(w => ({ w, r: 5, done: false })),
    }
    mount([e], { backfill: false, workoutView: 'list', plates: { kg: { 10: 2, _ts: 1 } } })
    const weightInput = container.querySelector('.val input')
    expect(weightInput).toBeTruthy()
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    act(() => { set.call(weightInput, '60'); weightInput.dispatchEvent(new Event('input', { bubbles: true })); weightInput.dispatchEvent(new Event('blur', { bubbles: true })) })
    const updated = useStore.getState().S.active.entries[0]
    expect(updated.sets.map(s => s.w)).toEqual([60, 40, 40])
    expect(updated.target.backoffWeights).toEqual([60, 40, 40])
    expect(readSession({ ...updated, sets: updated.sets.map(s => ({ ...s, done: true })) }).ok).toBe(true)
  })

  it('uses the workout\'s recorded gym inventory rather than the currently active gym when cascading backoff', () => {
    const e = {
      id: BENCH,
      target: { sets: 3, reps: 5, mode: 'reps', inc: 2.5, backoff: true, backoffStep: 2.5, backoffFloor: 20, backoffWeights: [40, 20, 20] },
      sets: [40, 20, 20].map(w => ({ w, r: 5, done: false })),
    }
    const S = clone(DEF)
    S.unit = 'kg'
    S.workoutView = 'list'
    S.invGym = 'g2'
    S.plates = { kg: { 20: 2, 10: 2, 5: 2, 2.5: 2, _ts: 2 } }
    S.equipProfiles = [
      { id: 'g1', name: 'Sparse', equipment: [], plates: { kg: { 10: 2, _ts: 1 } }, dumbbells: {}, barDefaults: {}, stackWeights: {} },
      { id: 'g2', name: 'Full', equipment: [], plates: { kg: { 20: 2, 10: 2, 5: 2, 2.5: 2, _ts: 2 } }, dumbbells: {}, barDefaults: {}, stackWeights: {} },
    ]
    S.active = { id: 'u-gym', editingWorkoutId: 'w1', d: '2026-10-09', start: Date.now(), routineId: null, name: 'Saved', bw: null, cur: 0, gym: { id: 'g1', name: 'Sparse' }, entries: [e], workoutView: 'list' }
    useStore.setState({ S, user: null })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
    const weightInput = container.querySelector('.val input')
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    act(() => { set.call(weightInput, '60'); weightInput.dispatchEvent(new Event('input', { bubbles: true })); weightInput.dispatchEvent(new Event('blur', { bubbles: true })) })
    const updated = useStore.getState().S.active.entries[0]
    expect(updated.sets.map(s => s.w)).toEqual([60, 40, 40])
    expect(updated.target.backoffWeights).toEqual([60, 40, 40])
  })

  it('re-aims the open warm-up on the workout\'s recorded gym too', () => {
    const e = { id: BENCH, target: { sets: 1, reps: 5, mode: 'reps', inc: 2.5 }, sets: [{ w: 20, r: 5, done: false, phase: 'warmup' }, { w: 40, r: 5, done: false }] }
    const S = clone(DEF)
    S.unit = 'kg'
    S.workoutView = 'list'
    S.plates = { kg: { 20: 2, 10: 2, 5: 2, 2.5: 2, _ts: 2 } }
    S.equipProfiles = [
      { id: 'g1', name: 'Sparse', equipment: [], plates: { kg: { 10: 2, _ts: 1 } }, dumbbells: {}, barDefaults: {}, stackWeights: {} },
      { id: 'g2', name: 'Full', equipment: [], plates: { kg: { 20: 2, 10: 2, 5: 2, 2.5: 2, _ts: 2 } }, dumbbells: {}, barDefaults: {}, stackWeights: {} },
    ]
    S.activeEquipId = 'g2'
    S.active = { id: 'u-gym', editingWorkoutId: 'w1', d: '2026-10-09', start: Date.now(), routineId: null, name: 'Saved', bw: null, cur: 0, gym: { id: 'g1', name: 'Sparse' }, entries: [e], workoutView: 'list' }
    useStore.setState({ S, user: null })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
    const work = container.querySelectorAll('.val input')[2] // warm-up w, r, then the work set's w
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    act(() => { set.call(work, '60'); work.dispatchEvent(new Event('input', { bubbles: true })); work.dispatchEvent(new Event('blur', { bubbles: true })) })
    // Half of 60 is 30, which the full gym loads; the sparse one's 10s make 20 or 40, so 20.
    expect(useStore.getState().S.active.entries[0].sets.map(s => s.w)).toEqual([20, 60])
  })

  it('one edited wave set leaves the other sets at their own percentages', () => {
    const e = { id: BENCH, target: { sets: 3, reps: 5, mode: 'reps', inc: 2.5, rowReps: [5, 5, 5], waveAt: { week: 0, tm: 100, base: 100 } }, sets: [65, 75, 85].map(w => ({ w, r: 5, done: false })) }
    mount([e], { backfill: false, workoutView: 'list' })
    const input = container.querySelector('.val input')
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    act(() => { set.call(input, '62.5'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('blur', { bubbles: true })) })
    expect(useStore.getState().S.active.entries[0].sets.map(s => s.w)).toEqual([62.5, 75, 85])
  })
})
