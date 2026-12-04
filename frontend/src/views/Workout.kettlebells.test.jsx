// @vitest-environment happy-dom
// Kettlebells on the workout screen: with the ones you own listed (lib/kettlebells.ts), + and −
// walk the sizes for one bell and the totals a pair makes for two logged together, and the row
// names the pair behind a total.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { EXIDX } from '../lib/exercises.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))

const PRESS = '0553'   // kettlebell two arm military press
const SWING = '0549'   // kettlebell swing
const THREE_PAIRS = { kg: { bells: [{ w: 16, n: 2 }, { w: 20, n: 2 }, { w: 24, n: 2 }], _ts: 1 } }

const work = w => ({ w, r: 8, done: false })
const entry = (id, sets, target = {}) => ({ id, target: { sets: sets.length, reps: 8, mode: 'reps', ...target }, sets })

let root, container
beforeEach(() => { useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null }) })
afterEach(() => {
  if (root) act(() => root.unmount())
  if (container) container.remove()
  root = container = null
})

function mount(entries, patch = {}) {
  const S = clone(DEF)
  S.unit = 'kg'
  S.workoutView = 'list'
  Object.assign(S, patch)
  S.active = { id: 'kb-test', d: '2026-12-04', start: Date.now(), routineId: null, name: 'Kettlebells', bw: null, cur: 0, entries, workoutView: S.workoutView }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
const weight = (i = 0) => useStore.getState().S.active.entries[0].sets[i].w
const tap = label => act(() => container.querySelector('.stp [aria-label*=": ' + label + '"]').click())
const pairLines = () => [...container.querySelectorAll('.bellline')].map(el => el.textContent.trim())

describe('stepper over owned kettlebells', () => {
  it('the exercises used here are what the test assumes', () => {
    expect(EXIDX[PRESS].eq).toBe('kettlebell')
    expect(EXIDX[SWING].eq).toBe('kettlebell')
  })

  it('one bell walks the sizes you own', () => {
    mount([entry(SWING, [work(16)], { inc: 2 })], { kettlebells: THREE_PAIRS })
    tap('Increase')
    expect(weight()).toBe(20)
    tap('Increase')
    expect(weight()).toBe(24)
    tap('Increase')
    expect(weight()).toBe(24)
    tap('Decrease')
    expect(weight()).toBe(20)
    // One bell has no pair to name.
    expect(pairLines()).toEqual([])
  })

  it('two bells logged together walk the totals, and the row names the pair', () => {
    mount([entry(PRESS, [work(32)], { inc: 2, dbLoad: 'total' })], { kettlebells: THREE_PAIRS })
    expect(pairLines()).toEqual(['2 × 16 kg'])
    tap('Increase')
    expect(weight()).toBe(36)
    expect(pairLines()).toEqual(['16 + 20 kg'])
    tap('Increase')
    expect(weight()).toBe(40)
    expect(pairLines()).toEqual(['2 × 20 kg'])
    tap('Increase')
    tap('Increase')
    tap('Increase')
    expect(weight()).toBe(48)
    expect(pairLines()).toEqual(['2 × 24 kg'])
  })

  it('names a pair once for a run of equal rows, and again when it changes', () => {
    mount([entry(PRESS, [work(36), work(36), work(44)], { dbLoad: 'total' })], { kettlebells: THREE_PAIRS })
    expect(pairLines()).toEqual(['16 + 20 kg', '20 + 24 kg'])
  })

  it('skips a pair of sizes that are not neighbours on the list', () => {
    // 16 + 32 would make 48, with a 24 between them: the next total up from 40 is 24 + 32.
    const list = { kg: { bells: [{ w: 16, n: 2 }, { w: 24, n: 1 }, { w: 32, n: 2 }], _ts: 1 } }
    mount([entry(PRESS, [work(40)], { dbLoad: 'total' })], { kettlebells: list })
    expect(pairLines()).toEqual(['16 + 24 kg'])
    tap('Increase')
    expect(weight()).toBe(56)
    expect(pairLines()).toEqual(['24 + 32 kg'])
    tap('Decrease')
    tap('Decrease')
    expect(weight()).toBe(32)
    expect(pairLines()).toEqual(['2 × 16 kg'])
  })

  it('keeps the increment without a list', () => {
    mount([entry(SWING, [work(16)], { inc: 2 })], {})
    tap('Increase')
    expect(weight()).toBe(18)
    expect(pairLines()).toEqual([])
  })

  it('a drop added in Focus view lands on a bell you own', () => {
    // 20% off a 24 is 19 kg; the bell under that is the 16, as in the list view.
    mount([entry(SWING, [work(24)], { inc: 2 })], { kettlebells: { kg: { bells: [{ w: 16, n: 1 }, { w: 24, n: 1 }, { w: 32, n: 1 }], _ts: 1 } }, workoutView: 'focus' })
    act(() => container.querySelector('button[aria-label="Set menu"]').click())
    const sheet = useUI.getState().sheets.at(-1)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const sheetRoot = createRoot(host)
    act(() => sheetRoot.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
    const more = host.querySelector('.menu-more')
    if (more) act(() => more.click())
    act(() => [...host.querySelectorAll('.menu-item')].find(el => el.textContent.includes('Add drop set')).click())
    expect(useStore.getState().S.active.entries[0].sets[0].drops).toEqual([{ w: 16, r: 8 }])
    act(() => sheetRoot.unmount())
    host.remove()
  })
})
