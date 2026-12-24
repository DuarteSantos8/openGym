// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useUI } from '../store/useUI.js'
import { applyDisplay } from '../lib/display-prefs.js'
import { finishRitual, ironFor, startRitual } from './ritual.js'
import Rack from './Rack.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const sets = w => [{ w, r: 8, done: true }]
const bench = { id: '0025', target: { id: '0025' }, sets: sets(80) }
const base = { unit: 'kg', workouts: [], routines: [], active: { id: 'a', name: 'Push day', entries: [bench] } }

describe('what to lift', () => {
  it('loads the bar with the plates that make the weight', () => {
    const iron = ironFor(base, bench)
    expect(iron.kind).toBe('pairs')
    expect(20 + 2 * iron.plates.reduce((a, b) => a + b, 0)).toBe(80)
  })
  it('gives an exercise without iron the blank plate', () => {
    expect(ironFor(base, { id: '0652', target: { id: '0652' }, sets: sets(0) })).toEqual({ kind: 'blank' })
    expect(ironFor(base, undefined)).toEqual({ kind: 'blank' })
  })
  it('still gives a bar when every owned plate is set to none', () => {
    const iron = ironFor({ ...base, plates: { kg: { 20: 0 } } }, bench)
    expect(iron.kind).toBe('pairs')
    expect(iron.max).toBeGreaterThan(0)
  })
  it('reads the weight in the unit the exercise is pinned to', () => {
    const iron = ironFor({ ...base, exUnit: { '0025': 'lb' } }, bench)
    // 80 kg is about 176 lb: some 65 lb a side on a 45 lb bar, not the 17.5 a side that 80 lb takes.
    expect(iron.plates.reduce((a, b) => a + b, 0)).toBeGreaterThan(60)
  })
})

describe('when it opens', () => {
  beforeEach(() => {
    vi.stubGlobal('WebGL2RenderingContext', class {})
    HTMLDialogElement.prototype.showModal ||= () => {}
    localStorage.removeItem('gym_ritual')
    useUI.setState({ ritual: null })
  })
  afterEach(() => { applyDisplay({ motion: 'system', text: 'default' }); vi.unstubAllGlobals() })
  const opened = () => useUI.getState().ritual

  it('opens for a workout with exercises, not for an empty one', () => {
    startRitual({ ...base, active: { ...base.active, entries: [] } })
    expect(opened()).toBeNull()
    startRitual(base)
    expect(opened()).toMatchObject({ at: 'start', name: 'Push day' })
  })
  it.each(['calm', 'less'])('stays away with motion %s', motion => {
    applyDisplay({ motion, text: 'default' })
    startRitual(base)
    expect(opened()).toBeNull()
  })
  it('does not celebrate a workout with nothing done', () => {
    finishRitual(base, [{ ...bench, sets: [{ w: 80, r: 8, done: false }] }], { id: 'w', name: 'x' })
    expect(opened()).toBeNull()
  })
})

it('hangs one plate per workout, by month, with a notch per record', () => {
  const w = (d, prs) => ({ id: d, d, name: 'Push day', start: 1, end: 2, prs, entries: [bench] })
  const host = document.createElement('div')
  const root = createRoot(host)
  const open = vi.fn()
  act(() => root.render(<Rack S={{ ...base, workouts: [w('2026-11-20', []), w('2026-12-02', ['0025', '0043'])] }} onOpen={open} />))
  // Records come first: the standing best of each exercise, its weight on the plate.
  expect(host.querySelectorAll('h3')).toHaveLength(3)
  const record = host.querySelector('.records li button')
  expect(record.textContent).toContain('80')
  act(() => record.click())
  expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ d: '2026-12-02' }))
  const first = host.querySelector('ul:not(.records) li button')
  expect(first.querySelectorAll('path:not(.light)')).toHaveLength(2)
  act(() => first.click())
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ d: '2026-12-02' }))
  act(() => root.unmount())
})

it('opens the workout a record plate came from, of two on one day without ids', () => {
  // Two older workouts with no id: a lookup by id and day alone would always take the first.
  const morning = { d: '2026-12-02', start: 1, end: 2, prs: [], entries: [{ ...bench, sets: sets(60) }] }
  const evening = { d: '2026-12-02', start: 9, end: 10, prs: ['0025'], entries: [bench] }
  const host = document.createElement('div')
  const root = createRoot(host)
  const open = vi.fn()
  act(() => root.render(<Rack S={{ ...base, workouts: [morning, evening] }} onOpen={open} />))
  const record = host.querySelector('.records li button')
  expect(record.textContent).toContain('80')
  act(() => record.click())
  expect(open).toHaveBeenLastCalledWith(evening)
  act(() => root.unmount())
})
