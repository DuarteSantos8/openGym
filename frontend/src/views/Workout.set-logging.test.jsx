// @vitest-environment happy-dom
// Set logging in 1.4.8: later sets and a changed weight (#2156), the rest-pause row's first part
// and + Burst (#2129, #2071), a distance typed from 0 (Discord), the number wheel (#1722) and
// folding everything but the current exercise (Discord).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { endWeightRun } from '../lib/weight-followers.ts'
import { bindUI } from '../components/ui.jsx'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const BENCH = '0025', SQUAT = '0043', BIKE = '2138'
const clone = v => JSON.parse(JSON.stringify(v))
let root, host, sheetRoots
const set = (w, r = 8, more = {}) => ({ w, r, done: false, ...more })
const entry = (sets, more = {}) => ({ id: BENCH, target: { sets: sets.length, reps: 8, mode: 'reps' }, sets, ...more })

function mount(entries, settings = {}, cur = 0) {
  const S = { ...clone(DEF), workoutView: 'list', ...settings }
  S.active = { id: 'sl', d: '2026-12-22', start: Date.now(), name: 'Logging', bw: null, cur, entries: clone(entries) }
  useStore.setState({ S, user: null })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
beforeEach(() => { endWeightRun(); bindUI(useUI); sheetRoots = []; useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null }) })
afterEach(() => {
  act(() => { root.unmount(); sheetRoots.forEach(r => r.unmount()) })
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})
const sets = (e = 0) => useStore.getState().S.active.entries[e].sets
const click = el => act(() => { el.dispatchEvent(new Event('click', { bubbles: true })) })
const type = (input, value) => act(() => {
  Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})
const cells = (i, col) => host.querySelectorAll('.setrow')[i].querySelector('.stp.' + col)
const minus = (i, col) => click(cells(i, col).querySelectorAll('button')[0])

describe('later sets and a changed weight (#2156)', () => {
  const three = [entry([set(100), set(95), set(85)])]
  it('stepped down past another set, that set stays', () => {
    mount(three)
    for (let n = 0; n < 4; n++) minus(0, 'w')
    expect(sets().map(s => s.w)).toEqual([90, 95, 85])
  })
  it('the same weight still follows, unless the setting is off', () => {
    mount([entry([set(80), set(80)])])
    minus(0, 'w')
    expect(sets().map(s => s.w)).toEqual([77.5, 77.5])
    act(() => root.unmount())
    mount([entry([set(80), set(80)])], { weightFollows: false })
    minus(0, 'w')
    expect(sets().map(s => s.w)).toEqual([77.5, 80])
  })
})

describe('one side in Focus', () => {
  it('takes the later sets of that side along, as the list does', () => {
    const side = () => ({ w: 40, r: 16, done: false, sides: { L: { w: 20, r: 8, done: false }, R: { w: 20, r: 8, done: false } } })
    mount([{ id: BENCH, target: { sets: 2, reps: 16, mode: 'reps', side: true }, sets: [side(), side()] }], { workoutView: 'focus' })
    const plus = [...host.querySelectorAll('[data-focus-side="L"] .stp button')][1]
    click(plus)
    expect(sets().map(s => s.sides.L.w)).toEqual([22.5, 22.5])
    expect(sets().map(s => s.sides.R.w)).toEqual([20, 20])
  })
})

describe('a rest-pause set (#2129, #2071)', () => {
  const rp = (r, bursts) => set(80, r, { type: 'restpause', clusters: bursts.map(x => ({ r: x, restSec: 15 })) })
  it('says its first part and the total, and an edit of the part moves the total', () => {
    mount([entry([rp(15, [3, 2])])])
    const first = host.querySelector('.rp-first')
    expect(first.querySelector('input').value).toBe('10')
    expect(first.textContent).toContain('Total 15')
    type(first.querySelector('input'), '12')
    expect(sets()[0]).toMatchObject({ r: 17, clusters: [{ r: 3 }, { r: 2 }] })
  })
  it('warns when the bursts alone are more than the total', () => {
    mount([entry([rp(4, [3, 2])])])
    expect(host.querySelector('.rp-note.warn').textContent).toContain('The bursts alone make 5')
  })
  it('has + Burst under the set you are on with the shortcuts off', () => {
    mount([entry([{ ...rp(10, []), done: true }, rp(10, [])])])
    const chips = [...host.querySelectorAll('.chip.add')].filter(b => b.textContent.includes('Burst'))
    expect(chips).toHaveLength(1)
    click(chips[0])
    expect(sets()[1]).toMatchObject({ r: 15, clusters: [{ r: 5 }] })
    expect(sets()[0].clusters || []).toEqual([])
  })
})

describe('+ Burst in Focus (#2071)', () => {
  it('is on the card of a rest-pause set only', () => {
    mount([entry([set(80, 10, { type: 'restpause', clusters: [] })])], { workoutView: 'focus' })
    click(host.querySelector('.focus-burst'))
    expect(sets()[0]).toMatchObject({ r: 15, clusters: [{ r: 5 }] })
    act(() => root.unmount())
    mount([entry([set(80)])], { workoutView: 'focus' })
    expect(host.querySelector('.focus-burst')).toBeNull()
  })
})

describe('a distance typed from 0', () => {
  it('takes 0.5 digit by digit, and clears', () => {
    mount([{ id: BIKE, target: { sets: 1, min: 30, speed: 8 }, sets: [{ min: 30, speed: 8, done: false }] }], { cardioBy: { [BIKE]: 'distance' } })
    const input = () => host.querySelector('.setrow').querySelectorAll('.stp')[1].querySelector('input')
    for (const v of ['', '0', '0.', '0.5']) { type(input(), v); expect(input().value).toBe(v) }
    expect(sets()[0]).toMatchObject({ km: 0.5, speed: 1 })
    type(input(), '')
    expect(input().value).toBe('')
    expect(Number(sets()[0].km) || 0).toBe(0)
    expect(sets()[0].speed).toBe(0)
  })
})

describe('the number wheel (#1722)', () => {
  const touch = coarse => vi.stubGlobal('matchMedia', q => ({ matches: coarse && q.includes('coarse'), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  const openSheet = () => {
    const sheet = useUI.getState().sheets.at(-1)
    const el = document.createElement('div'); document.body.appendChild(el)
    const r = createRoot(el); sheetRoots.push(r)
    act(() => r.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
    return el
  }
  const done = el => click([...el.querySelectorAll('button')].find(b => b.textContent === 'Done'))

  it('is off by default, and off for a mouse', () => {
    touch(true); mount([entry([set(80)])])
    expect(host.querySelector('.num-tap')).toBeNull()
    act(() => root.unmount())
    touch(false); mount([entry([set(80)])], { numberWheel: true })
    expect(host.querySelector('.num-tap')).toBeNull()
  })
  it('opens on a tap, shows the numbers around, and saves on Done, later sets included', () => {
    touch(true); mount([entry([set(80), set(80)])], { numberWheel: true })
    click(cells(0, 'w').querySelector('.num-tap'))
    const el = openSheet()
    const rows = [...el.querySelectorAll('.dw-it')]
    expect(rows.find(r => r.classList.contains('on')).textContent).toBe('80')
    type(el.querySelector('.nw-read input'), '92.5')
    expect(sets()[0].w).toBe(80)
    done(el)
    expect(sets().map(s => s.w)).toEqual([92.5, 92.5])
  })
  it('writes to the set it was opened on when rows moved, and to none when it is gone', () => {
    touch(true); mount([entry([set(60), set(70), set(80)])], { numberWheel: true })
    click(cells(1, 'r').querySelector('.num-tap'))
    let el = openSheet()
    act(() => useStore.getState().update(s => { s.active.entries[0].sets.splice(0, 1) }))
    type(el.querySelector('.nw-read input'), '11')
    done(el)
    expect(sets().map(s => s.r)).toEqual([11, 8])
    click(cells(0, 'r').querySelector('.num-tap'))
    el = openSheet()
    act(() => useStore.getState().update(s => { s.active.entries[0].sets.splice(0, 1) }))
    type(el.querySelector('.nw-read input'), '5')
    done(el)
    expect(sets().map(s => s.r)).toEqual([8])
    expect(useUI.getState().toastMsg).toMatch(/gone/)
  })
  it('opens from the line under a set ticked without a weight, on the side it is about', () => {
    const one = w => ({ w, r: 8, done: true })
    touch(true); mount([{ id: BENCH, target: { sets: 1, reps: 16, mode: 'reps', weight: 0, side: true }, sets: [{ w: 20, r: 16, done: true, sides: { L: one(20), R: one(0) } }] }], { numberWheel: true })
    click(host.querySelector('.no-w'))
    const el = openSheet()
    type(el.querySelector('.nw-read input'), '22.5')
    done(el)
    expect([sets()[0].sides.L.w, sets()[0].sides.R.w]).toEqual([20, 22.5])
    expect(host.querySelector('.no-w')).toBeNull()
  })
  it('in Focus the same line names the side, and asks for the other one next', () => {
    const one = () => ({ w: 0, r: 8, done: true })
    touch(true); mount([{ id: BENCH, target: { sets: 1, reps: 16, mode: 'reps', weight: 0, side: true }, sets: [{ w: 0, r: 16, done: true, sides: { L: one(), R: one() } }] }], { workoutView: 'focus' })
    expect(host.querySelector('.no-w').textContent).toBe('Set 1 (Left): No weight yet. Tap to add it.')
    click(host.querySelector('.no-w'))
    const el = openSheet()
    expect(el.textContent).toContain('Set 1 (Left): Load (kg)')
    type(el.querySelector('.nw-read input'), '15')
    done(el)
    expect([sets()[0].sides.L.w, sets()[0].sides.R.w]).toEqual([15, 0])
    expect(host.querySelector('.no-w').textContent).toBe('Set 1 (Right): No weight yet. Tap to add it.')
  })
  it('works in Focus too', () => {
    touch(true); mount([entry([set(80)])], { numberWheel: true, workoutView: 'focus' })
    const taps = host.querySelectorAll('.num-tap')
    expect(taps.length).toBe(2)
    click(taps[1])
    const el = openSheet()
    type(el.querySelector('.nw-read input'), '9')
    done(el)
    expect(sets()[0].r).toBe(9)
  })
})

describe('collapse all but the current one', () => {
  const day = () => [entry([set(80, 8, { done: true })]), { ...entry([set(100)]), id: SQUAT }, { ...entry([set(50, 8, { done: true }), set(50)]), id: '0033' }]
  it('is off by default, folds what is still to come with its target and count, and a tap opens it', () => {
    mount(day(), {}, 1)
    expect(host.querySelectorAll('.wl-summary')).toHaveLength(0)
    act(() => root.unmount())
    mount(day(), { collapseOthers: true }, 1)
    const folded = [...host.querySelectorAll('.wl-summary')]
    expect(folded).toHaveLength(2)
    expect(folded[1].textContent).toContain('2 × 8')
    expect(folded[1].textContent).toContain('1/2')
    expect(host.querySelectorAll('.setrow')).toHaveLength(1)
    click(folded[1].closest('button') || folded[1])
    expect(host.querySelectorAll('.setrow').length).toBeGreaterThan(1)
  })
  it('the workout’s own choice goes over the setting', () => {
    mount(day(), { collapseOthers: true }, 1)
    act(() => useStore.getState().update(s => { s.active.collapseOthers = false }))
    expect(host.querySelectorAll('.wl-summary')).toHaveLength(0)
  })
})
