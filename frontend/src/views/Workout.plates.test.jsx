// @vitest-environment happy-dom
// The plate line under a set row (lib/plates.js via Workout.jsx loadLine): which plates make
// this row's weight, shown where the stack changes and once for a run of equal weights.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { barDefaultsSheet } from '../sheets.jsx'
import Modals from '../components/Modals.jsx'
import { withExUnit } from '../lib/ex-unit.js'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { EXIDX } from '../lib/exercises.ts'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
// The rarely used rows sit folded under More (MenuSheet's `more`, v1.4.4): open it like a user would.
const unfold = c => { const m = c.querySelector('.menu-more'); if (m) act(() => m.click()); return c }
const clone = value => JSON.parse(JSON.stringify(value))

const SQUAT = '0043'      // barbell full squat
const DB_BENCH = '0289'   // dumbbell bench press
const COCOONS = '0260'    // body weight, done here with +25
const LUNGE = '0054'      // barbell lunge — the coach runs it per side
const BAND_PULL = '0993'  // band pull-apart (band)
// One pair of each — the home gym the coach plans for.
const HOME = { 45: 1, 35: 1, 25: 1, 15: 1, 10: 1, 5: 1, 2.5: 1 }

const warm = w => ({ w, r: 6, done: false, phase: 'warmup' })
const work = w => ({ w, r: 6, done: false })
const entry = (id, sets, target = {}) => ({ id, target: { sets: sets.length, reps: 6, ...target }, sets })

let root, container

beforeEach(() => {
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
})
afterEach(() => {
  if (root) act(() => root.unmount())
  if (container) container.remove()
  root = container = null
})

function mount(entries, patch = {}) {
  const S = clone(DEF)
  S.unit = 'lb'
  S.plates = { lb: HOME }
  S.workoutView = 'list'
  Object.assign(S, patch)
  S.active = { id: 'plates-test', d: '2026-09-14', start: Date.now(), routineId: null, name: 'Plates', bw: null, cur: 0, entries, workoutView: S.workoutView }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /><Modals /></MemoryRouter>))
}

const lines = () => [...container.querySelectorAll('.plateline')].map(el => ({
  text: el.querySelector('span').textContent,
  moves: el.querySelector('.moves')?.textContent ?? null,
}))

describe('plate line under set rows', () => {
  it('the exercises used here are what the test assumes', () => {
    expect(EXIDX[SQUAT].eq).toBe('barbell')
    expect(EXIDX[DB_BENCH].eq).toBe('dumbbell')
    expect(EXIDX[COCOONS].eq).toBe('body weight')
    expect(EXIDX[LUNGE].eq).toBe('barbell')
    expect(EXIDX[BAND_PULL].eq).toBe('band')
  })

  it('a per-side bar exercise (barbell lunge): the work rows load from the sides\' shared bar', () => {
    const side = (L, R) => ({ w: Math.max(L, R), r: 16, done: false, sides: { L: { w: L, r: 8, done: false }, R: { w: R, r: 8, done: false } } })
    mount([entry(LUNGE, [warm(45), side(65, 65), side(65, 65), side(65, 0)], { w: 65, side: true })])
    expect(lines()).toEqual([
      { text: 'Bar only', moves: null },
      { text: '10 per side', moves: '+10' },
    ])
    expect(container.querySelectorAll('.setrow-side').length).toBe(3)
  })

  it('sides carrying different weights get no line', () => {
    const side = (L, R) => ({ w: Math.max(L, R), r: 16, done: false, sides: { L: { w: L, r: 8, done: false }, R: { w: R, r: 8, done: false } } })
    mount([entry(LUNGE, [side(65, 75)], { w: 65, side: true })])
    expect(lines()).toEqual([])
  })

  it('a band has no plates: no line even with a "weight" logged', () => {
    mount([entry(BAND_PULL, [work(10), work(10)], { w: 10 })])
    expect(lines()).toEqual([])
  })

  it("Monday's squat ramp: a line where the stack changes, once for the three work sets", () => {
    mount([entry(SQUAT, [warm(70), warm(100), warm(120), work(145), work(145), work(145)], { w: 145 })])
    expect(lines()).toEqual([
      { text: '10 + 2.5 per side on a 45 lb bar', moves: null },
      { text: '25 + 2.5 per side', moves: '−10 +25' },
      { text: '35 + 2.5 per side', moves: '−25 +35' },
      { text: '45 + 5 per side', moves: '−35 −2.5 +45 +5' },
    ])
    // The line sits under its own row: six set rows, four lines, the last two rows bare.
    expect(container.querySelectorAll('.setrow').length).toBe(6)
  })

  it('the empty bar is "Bar only"; the first plates after it are all adds', () => {
    mount([entry(SQUAT, [warm(45), work(95), work(95)], { w: 95 })])
    expect(lines()).toEqual([
      { text: 'Bar only', moves: null },
      { text: '25 per side', moves: '+25' },
    ])
  })

  it('what the inventory cannot make says how much is short', () => {
    mount([entry(SQUAT, [work(70)], { w: 70 })], { plates: { lb: { 45: 1, 10: 1 } } })
    expect(lines()).toEqual([{ text: '10 per side on a 45 lb bar · 2.5 lb short', moves: null }])
    expect(container.querySelector('.plateline .short').textContent).toBe('2.5 lb short')
  })

  it('"no bar" (an explicit 0) loads the whole total', () => {
    mount([entry(SQUAT, [work(90)], { w: 90 })], { barWeights: { [SQUAT]: 0 } })
    expect(lines()).toEqual([{ text: '45 per side', moves: null }])
  })

  it('a body-weight exercise with added weight is one stack; a dumbbell gets no line', () => {
    mount([
      entry(COCOONS, [work(25), work(25)], { w: 25 }),
      entry(DB_BENCH, [work(25), work(25)], { w: 25 }),
    ])
    expect(lines()).toEqual([{ text: 'Load 25', moves: null }])
  })

  it('a body-weight exercise without added weight has no line at all', () => {
    mount([entry(COCOONS, [work(0), work(0)])])
    expect(lines()).toEqual([])
  })

  it('a drop set is a weight change too: its line sits under the drop row and the next set restacks', () => {
    const dropped = { w: 145, r: 6, done: false, type: 'dropset', drops: [{ w: 115, r: 8 }] }
    mount([entry(SQUAT, [dropped, work(145)], { w: 145 })])
    expect(lines()).toEqual([
      { text: '45 + 5 per side on a 45 lb bar', moves: null },
      { text: '35 per side', moves: '−45 −5 +35' },
      { text: '45 + 5 per side', moves: '−35 +45 +5' },
    ])
    // The drop's line follows its sub-row, not the main row.
    const sub = container.querySelector('.subrow')
    expect(sub.nextElementSibling.classList.contains('plateline')).toBe(true)
  })

  it('a single stack the inventory cannot make says how much is short', () => {
    mount([entry(COCOONS, [work(30)], { w: 30 })], { plates: { lb: { 25: 1 } } })
    expect(lines()).toEqual([{ text: 'Load 25 · 5 lb short', moves: null }])
  })

  it('the compact view keeps the stacks and drops the strip/add moves', () => {
    mount([entry(SQUAT, [warm(70), warm(100), work(145)], { w: 145 })], { workoutView: 'compact' })
    expect(lines()).toEqual([
      { text: '10 + 2.5 per side on a 45 lb bar', moves: null },
      { text: '25 + 2.5 per side', moves: null },
      { text: '45 + 5 per side', moves: null },
    ])
  })

  it('the ⋯ menu offers Plate loading with the bar as its summary', () => {
    mount([entry(SQUAT, [work(145)], { w: 145 })])
    const more = [...container.querySelectorAll('button')].find(b => /^More(, |$)/.test(b.getAttribute('aria-label') || b.title || '') && !b.classList.contains('n'))
    expect(more).toBeTruthy()
    act(() => more.click())
    const sheet = useUI.getState().sheets.at(-1)
    expect(sheet).toBeTruthy()
    const sc = document.createElement('div')
    document.body.appendChild(sc)
    const sr = createRoot(sc)
    act(() => sr.render(sheet.render(() => {})))
    unfold(sc)
    const item = [...sc.querySelectorAll('.menu-item')].find(b => b.textContent.includes('Plate loading'))
    expect(item).toBeTruthy()
    expect(item.textContent).toContain('Bar 45 lb')
    act(() => sr.unmount()); sc.remove()
  })

  it('the ⋯ menu names a bar only for a bar: a machine loaded per side with its own weight reads Per side', () => {
    const MACHINE = Object.values(EXIDX).find(e => e.eq === 'leverage machine').id
    mount([entry(MACHINE, [work(145)], { w: 145 })], {
      loadKind: { [MACHINE]: { kind: 'pairs', _ts: 1 } }, barWeights: { [MACHINE]: 50 },
    })
    expect(lines()).toEqual([{ text: '45 + 2.5 per side', moves: null }])
    const more = [...container.querySelectorAll('button')].find(b => /^More(, |$)/.test(b.getAttribute('aria-label') || b.title || '') && !b.classList.contains('n'))
    act(() => more.click())
    const sc = document.createElement('div')
    document.body.appendChild(sc)
    const sr = createRoot(sc)
    act(() => sr.render(useUI.getState().sheets.at(-1).render(() => {})))
    unfold(sc)
    const item = [...sc.querySelectorAll('.menu-item')].find(b => b.textContent.includes('Plate loading'))
    expect(item.textContent).toContain('Per side')
    expect(item.textContent).not.toContain('Bar')
    act(() => sr.unmount()); sc.remove()
  })

  it('a saved workout being corrected (#203) has no plate line and no Plate loading in its menu', () => {
    mount([entry(SQUAT, [warm(95), work(145)], { w: 145 })])
    expect(lines().length).toBe(2)
    act(() => useStore.setState(s => ({ S: { ...s.S, active: { ...s.S.active, editingWorkoutId: 'saved' } } })))
    expect(container.textContent).toContain('Editing a saved workout')
    expect(lines()).toEqual([])
    const more = [...container.querySelectorAll('button')].find(b => /^More(, |$)/.test(b.getAttribute('aria-label') || b.title || '') && !b.classList.contains('n'))
    act(() => more.click())
    const sc = document.createElement('div')
    document.body.appendChild(sc)
    const sr = createRoot(sc)
    act(() => sr.render(useUI.getState().sheets.at(-1).render(() => {})))
    unfold(sc)
    expect(sc.textContent).toContain('How to do it')
    expect(sc.textContent).not.toContain('Plate loading')
    act(() => sr.unmount()); sc.remove()
  })
})

describe('plate calculator', () => {
  const BENCH = '0025'
  const key = () => document.querySelector('.plate-key button')
  const sheet = () => document.querySelector('.plate-calc')
  const weights = () => useStore.getState().S.active.entries[0].sets.map(s => s.w)
  const open = (input = container.querySelector('.setrow input')) => {
    act(() => input.focus())
    expect(key()?.textContent).toBe('Calculator')
    act(() => key().click())
    expect(sheet()).toBeTruthy()
  }
  const type = (input, value) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value))
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const apply = () => act(() => sheet().querySelector('.primary').click())

  const barButton = label => [...sheet().querySelectorAll('.bar-options button')].find(b => b.textContent === label)
  const chooseBar = label => act(() => barButton(label).click())
  const selectedBars = () => [...sheet().querySelectorAll('.bar-options [aria-pressed="true"]')].map(b => b.textContent)

  it('switches named bars without losing the target or confusing two bars of the same weight', () => {
    mount([entry(BENCH, [work(110), work(110)])])
    open()
    expect(selectedBars()).toEqual(['Barbell 45 lb'])
    expect(barButton('Short bar 33 lb')).toBeTruthy()
    expect(barButton('Trap bar 55 lb')).toBeTruthy()
    chooseBar('EZ bar 20 lb')
    expect(selectedBars()).toEqual(['EZ bar 20 lb'])
    expect(sheet().querySelector('.plate-bar svg')).toBeTruthy()
    expect(sheet().querySelector('input').value).toBe('110')
    expect(sheet().querySelectorAll('input')[1].value).toBe('20')
    expect(sheet().textContent).toContain('45 per side')
    chooseBar('Smith machine 20 lb')
    expect(selectedBars()).toEqual(['Smith machine 20 lb'])
    expect(sheet().querySelector('.plate-bar svg')).toBeNull()
    chooseBar('Olympic bar 45 lb')
    expect(sheet().textContent).toContain('25 + 5 + 2.5 per side')
    expect(weights()).toEqual([110, 110])
  })

  it('keeps a custom starting bar available alongside metric presets and the editable weight', () => {
    mount([entry(BENCH, [work(50)])], {
      unit: 'kg', barWeights: { [BENCH]: 17.5 }, barDefaults: { kg: { barbell: 15 } },
    })
    open()
    expect(selectedBars()).toEqual(['Custom 17.5 kg'])
    expect(barButton('Barbell 15 kg')).toBeTruthy()
    expect(barButton('Barbell 20 kg')).toBeUndefined()
    chooseBar('Olympic bar 20 kg')
    expect(sheet().textContent).toContain('15 per side')
    chooseBar('EZ bar 10 kg')
    expect(sheet().textContent).toContain('20 per side')
    chooseBar('No bar 0 kg')
    expect(sheet().textContent).toContain('25 per side')
    type(sheet().querySelectorAll('input')[1], 12.5)
    expect(selectedBars()).toEqual([])
    chooseBar('Custom 17.5 kg')
    expect(sheet().querySelectorAll('input')[1].value).toBe('17.5')
    chooseBar('Short bar 15 kg')
    apply()
    expect(useStore.getState().S.barWeights[BENCH]).toBe(17.5)
  })

  it('starts EZ exercises with the same 20 lb bar shown in settings', () => {
    const ez = Object.values(EXIDX).find(ex => ex.eq === 'ez barbell').id
    mount([entry(ez, [work(70)])])
    open()
    expect(selectedBars()).toEqual(['EZ bar 20 lb'])
    expect(sheet().textContent).toContain('25 per side')
  })

  it('uses each weight entered in Your bars exactly once and resets only the current unit', () => {
    mount([entry(BENCH, [work(125)])], { barDefaults: { kg: { 'short bar': 12 } } })
    act(() => barDefaultsSheet())
    const bars = { Barbell: 35, 'Olympic bar': 50, 'EZ bar': 15, 'Short bar': 25.25, 'Trap bar': 65, 'Smith machine': 10 }
    for (const [name, w] of Object.entries(bars)) {
      const row = [...document.querySelectorAll('.stp-w')].find(el => el.querySelector('.stp-l')?.textContent === name + ' (lb)')
      type(row.querySelector('input'), w)
      expect(row.querySelector('input').value).toBe(String(w))
    }
    const press = label => act(() => [...document.querySelectorAll('button')].find(b => b.textContent === label).click())
    press('Done')
    open()
    expect(selectedBars()).toEqual(['Barbell 35 lb'])
    expect(sheet().textContent).toContain('45 per side')
    expect(sheet().querySelectorAll('.bar-options button')).toHaveLength(7)
    for (const [name, w] of Object.entries(bars)) {
      chooseBar(name + ' ' + w + ' lb')
      expect(sheet().querySelectorAll('input')[1].value).toBe(String(w))
    }
    chooseBar('Short bar 25.25 lb')
    expect(sheet().querySelector('.plate-shaft.short')).toBeTruthy()
    press('Cancel')
    act(() => barDefaultsSheet())
    press('Back to the standard bars')
    expect(useStore.getState().S.barDefaults).toEqual({ kg: { 'short bar': 12 } })
    press('Done')
    open()
    expect(selectedBars()).toEqual(['Barbell 45 lb'])
    expect(barButton('Short bar 33 lb')).toBeTruthy()
    expect(barButton('Short bar 25.25 lb')).toBeUndefined()
  })

  it('loads the gym’s bars in the exercise unit and blocks a bar heavier than the target', () => {
    mount([entry(BENCH, [work(22.6796)])], { unit: 'kg', exUnit: withExUnit({}, BENCH, 'lb', 1),
      barDefaults: { lb: { 'trap bar': 65, 'ez barbell': 15 } } })
    open()
    expect(barButton('EZ bar 15 lb')).toBeTruthy()
    chooseBar('Trap bar 65 lb')
    expect(sheet().querySelector('.primary').disabled).toBe(true)
    expect(barButton('EZ bar 20 lb')).toBeUndefined()
    chooseBar('EZ bar 15 lb')
    expect(sheet().querySelector('.primary').disabled).toBe(false)
  })

  it('previews the loaded bar and applies only to the selected row', () => {
    mount([entry(BENCH, [work(95), work(95)])])
    open()
    expect(sheet().textContent).toContain('25 per side')
    type(sheet().querySelector('input'), 145)
    expect(sheet().textContent).toContain('45 + 5 per side')
    expect(sheet().querySelectorAll('.plate-disc')).toHaveLength(4)
    expect(weights()).toEqual([95, 95])
    apply()
    expect(weights()).toEqual([145, 95])
    expect(sheet()).toBeNull()
  })

  it('respects pair counts, toggles and the temporary bar without changing saved equipment', () => {
    mount([entry(BENCH, [work(80)])], { unit: 'kg', plates: { kg: { 20: 1, 10: 1 } } })
    open()
    expect(sheet().textContent).toContain('20 + 10 per side')
    act(() => sheet().querySelector('.plate-options [aria-pressed="true"]').click())
    expect(sheet().textContent).toContain('40 kg short')
    expect(sheet().querySelector('.primary').textContent).toContain('40 kg')
    type(sheet().querySelectorAll('input')[1], 15)
    expect(sheet().querySelector('.primary').textContent).toContain('35 kg')
    apply()
    expect(weights()).toEqual([35])
    expect(useStore.getState().S.plates.kg).toEqual({ 20: 1, 10: 1 })
    expect(useStore.getState().S.barWeights?.[BENCH]).toBeUndefined()
  })

  it('handles empty weights, under-bar targets and cancelling', () => {
    mount([entry(BENCH, [work(0)])])
    open()
    const input = sheet().querySelector('input')
    type(input, 35)
    expect(sheet().textContent).toContain('Lighter than the 45 lb bar')
    expect(sheet().querySelector('.primary').disabled).toBe(true)
    type(input, 45)
    expect(sheet().textContent).toContain('Bar only')
    type(input, '')
    expect(sheet().querySelector('.primary').disabled).toBe(true)
    act(() => [...sheet().querySelectorAll('button')].find(b => b.textContent === 'Cancel').click())
    expect(weights()).toEqual([0])
  })

  it('uses a pinned unit in focus view and writes back in the profile unit', () => {
    mount([entry(BENCH, [work(61.235)])], { workoutView: 'focus', unit: 'kg', exUnit: withExUnit({}, BENCH, 'lb', 1) })
    open(container.querySelector('input[aria-label="load"]'))
    expect(sheet().textContent).toContain('45 per side')
    type(sheet().querySelector('input'), 140)
    apply()
    expect(weights()).toEqual([63.5029])
  })

  it('supports the keyboard shortcut, tracks the keyboard inset and guards against a changed set', () => {
    mount([entry(BENCH, [work(135)])])
    const input = container.querySelector('.setrow input')
    act(() => input.focus())
    document.documentElement.style.setProperty('--native-kb', '286px')
    try {
      act(() => window.dispatchEvent(new Event('opengym:native-keyboard')))
      expect(key().parentElement.style.bottom).toBe('286px')
    } finally {
      document.documentElement.style.removeProperty('--native-kb')
    }
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true })))
    expect(sheet()).toBeTruthy()
    act(() => useStore.getState().update(s => { s.active.entries[0].sets[0].w = 100 }))
    apply()
    expect(weights()).toEqual([100])
  })

  it('edits a drop without changing the main load in compact view', () => {
    mount([entry(BENCH, [{ ...work(135), type: 'dropset', drops: [{ w: 115, r: 5 }] }])], { workoutView: 'compact' })
    open(container.querySelector('.subrow input'))
    expect(sheet().querySelector('input').value).toBe('115')
    type(sheet().querySelector('input'), 95)
    apply()
    const set = useStore.getState().S.active.entries[0].sets[0]
    expect(set).toMatchObject({ w: 135, drops: [{ w: 95, r: 5 }] })
  })

  it('updates one side and its aggregate, keeping the other side intact', () => {
    mount([entry(LUNGE, [{ ...work(95), sides: { L: work(95), R: work(95) } }], { side: true })])
    open(container.querySelector('.setrow-side input'))
    type(sheet().querySelector('input'), 135)
    apply()
    expect(useStore.getState().S.active.entries[0].sets[0]).toMatchObject({
      w: 135, sides: { L: { w: 135, weightOrigin: 'manual' }, R: { w: 95 } },
    })
  })

  it.each(['Cancel', 'Apply'])('preserves a newer saved set on %s before its storage event arrives', action => {
    mount([entry(BENCH, [work(95)])])
    const newer = clone(useStore.getState().S)
    newer.active.entries[0].sets[0].done = true
    const saved = ['gym_state_v1', 'gym_state_wid'].map(key => [key, localStorage.getItem(key)])
    try {
      localStorage.setItem('gym_state_v1', JSON.stringify(newer))
      localStorage.setItem('gym_state_wid', 'another-tab-' + action)
      open()
      type(sheet().querySelector('input'), 135)
      if (action === 'Apply') apply()
      else act(() => [...sheet().querySelectorAll('button')].find(b => b.textContent === 'Cancel').click())
      expect(localStorage.getItem('gym_state_wid')).toBe('another-tab-' + action)
      expect(JSON.parse(localStorage.getItem('gym_state_v1')).active).toEqual(newer.active)
    } finally {
      for (const [key, value] of saved) {
        if (value == null) localStorage.removeItem(key)
        else localStorage.setItem(key, value)
      }
    }
  })

  it('keeps an expanded form video mounted when cancelling the calculator', () => {
    const video = { kind: 'video', hash: 'ab'.repeat(32), mime: 'video/mp4', size: 3000000, width: 720, height: 1280, dur: 7.2, at: 1 }
    mount([entry(BENCH, [{ ...work(95), done: true, media: [video] }, work(95)])])
    act(() => container.querySelector('.fv-badge').click())
    const player = container.querySelector('.fv-inline')
    expect(player).toBeTruthy()
    open(container.querySelectorAll('.setrow')[1].querySelector('input'))
    act(() => [...sheet().querySelectorAll('button')].find(b => b.textContent === 'Cancel').click())
    expect(container.querySelector('.fv-inline')).toBe(player)
  })

  it('keeps the selected duplicate when another tab syncs without reordering', () => {
    mount([entry(BENCH, [work(95)])])
    act(() => useStore.getState().update(s => { s.active.entries.push(entry(BENCH, [work(95)])) }))
    const ids = useStore.getState().S.active.entries.map(e => e.calculatorEntryId)
    expect(ids.every(Boolean)).toBe(true)
    expect(new Set(ids).size).toBe(2)
    open(container.querySelectorAll('.setrow')[1].querySelector('input'))
    type(sheet().querySelector('input'), 135)
    act(() => useStore.setState({ S: clone(useStore.getState().S) }))
    apply()
    expect(useStore.getState().S.active.entries.map(e => e.sets[0].w)).toEqual([95, 135])
  })

  it.each([true, false])('rejects a swap of identical bench entries (legacy workout: %s)', legacy => {
    mount([entry(BENCH, [work(95)]), entry(BENCH, [work(95)])])
    if (!legacy) {
      act(() => useStore.getState().update(s => { s.active.id = 'new-session' }))
      expect(useStore.getState().S.active.entries[0].calculatorEntryId).toBeTruthy()
    }
    open()
    type(sheet().querySelector('input'), 135)
    const synced = clone(useStore.getState().S)
    synced.active.entries.reverse()
    act(() => useStore.setState({ S: synced }))
    apply()
    expect(useStore.getState().S.active.entries.map(e => e.sets[0].w)).toEqual([95, 95])
  })

  it('never rounds the two halves up above the requested load', () => {
    mount([entry(BENCH, [work(134.99)])])
    expect(container.querySelector('.setrow input').value).toBe('134.99')
    open()
    expect(sheet().querySelector('input').value).toBe('134.99')
    expect(sheet().querySelector('.primary').textContent).toContain('130 lb')
    expect(sheet().textContent).toContain('4.99 lb short')
  })

  it('does not open on completed sets or while correcting history', () => {
    mount([entry(BENCH, [{ ...work(95), done: true }, work(100)])])
    act(() => container.querySelector('.setrow input').focus())
    expect(key()).toBeNull()
    act(() => useStore.getState().update(s => { s.active.editingWorkoutId = 'history' }))
    act(() => container.querySelectorAll('.setrow')[1].querySelector('input').focus())
    expect(key()).toBeNull()
  })

  it('keeps the calculator off reps, dumbbells, and disabled plate loading', () => {
    mount([entry(BENCH, [work(95)]), entry(DB_BENCH, [work(20)])])
    const inputs = container.querySelectorAll('.setrow input')
    act(() => inputs[1].focus())
    expect(key()).toBeNull()
    act(() => inputs[2].focus())
    expect(key()).toBeNull()
    act(() => useStore.setState(s => ({ S: { ...s.S, modules: { plates: false } } })))
    act(() => inputs[0].focus())
    expect(key()).toBeNull()
  })
})
