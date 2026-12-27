// @vitest-environment happy-dom
// The way from no plan to a plan: the chooser, the preview with its days, the one button that
// writes, and the Undo. It can quietly do the wrong thing: overwrite a weekday without asking, ask
// when there was nothing to overwrite, or take back more than it added.
import { readFileSync } from 'node:fs'
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { effectiveRoutineIds } from './lib/history.ts'
import { mergeStates } from './lib/sync-merge.ts'
import { beginWorkout, starterPlanSheet } from './sheets.jsx'

const mounted = []
const S = () => useStore.getState().S
const patch = p => useStore.setState(s => ({ S: { ...s.S, ...p } }))
const nameOn = day => S().routines.find(r => r.id === [].concat(S().week[day] ?? [])[0])?.name
const plan = () => Object.fromEntries(Object.keys(S().week).map(d => [d, nameOn(d)]))

// Renders whatever sheet is on top and returns its host element.
function renderTop() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const buttonFor = (host, label) => [...host.querySelectorAll('button')].find(b => b.textContent === label)
const press = (host, label) => act(() => { buttonFor(host, label).click() })
const row = (host, id) => host.querySelector(`[data-plan="${id}"]`)
const headed = host => [...host.querySelectorAll('.list')].map(l => [l.previousElementSibling?.matches('h4') ? l.previousElementSibling.textContent : '', [...l.querySelectorAll('[data-plan]')].map(x => x.dataset.plan)])
const picked = host => [...host.querySelectorAll('.sp-days .on')].map(b => Number(b.dataset.day)).sort()
const day = (host, d) => act(() => { host.querySelector(`.sp-days [data-day="${d}"]`).click() })
const undo = () => act(() => { useUI.getState().runToastAction() })

function chooser() { starterPlanSheet(); return renderTop() }
/** Opens the chooser and one plan's preview. */
function open(id, chip) {
  const host = chooser()
  if (chip) press(host, chip)
  act(() => { row(host, id).click() })
  return renderTop()
}
const use = host => press(host, 'Use this plan')

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-23T10:00:00'))   // a Wednesday
  useUI.setState({ sheets: [], toastMsg: '', toastAction: null })
  patch({ routines: [{ id: 'mine', name: 'My routine', emoji: 'star', ex: [] }], week: {}, weekFrom: undefined, dayPlan: {}, workouts: [], active: null, equipProfiles: [], activeEquipId: null, equipFilterOn: false, edited: {}, undone: undefined, deleted: {} })
  document.body.innerHTML = ''
})
afterEach(() => {
  act(() => { mounted.splice(0).forEach(root => root.unmount()) })
  vi.useRealTimers()
})

describe('the chooser', () => {
  it('lists every plan with its day count, and asks what you have', () => {
    const host = chooser()
    expect([...host.querySelectorAll('.item .tt')].map(el => el.textContent))
      .toEqual(['Full BodyGood first plan', 'Push / Pull / Legs', 'Upper / Lower', '5×5', 'No equipment', 'Dumbbells only', 'Resistance bands', 'Hotel room'])
    expect(row(host, 'upper-lower').querySelector('.ss').textContent).toContain('4 days per week')
    expect(host.textContent).toContain('What do you have?')
    expect([...host.querySelectorAll('.chip')].map(c => c.textContent)).toEqual(['Gym', 'Dumbbells', 'Bands', 'Nothing'])
    expect(headed(host).map(x => x[0])).toEqual(['', 'Away from the gym'])
  })

  it('points out a first plan only until there is a workout, and only where it fits', () => {
    const host = chooser()
    press(host, 'Dumbbells')
    expect(host.querySelector('.sp-first')).toBeNull()
    press(host, 'Gym')
    expect(row(host, 'full-body').querySelector('.sp-first').textContent).toBe('Good first plan')
    patch({ workouts: [{ id: 'w', d: '2026-12-01', start: 1, end: 2, entries: [] }] })
    const later = chooser()
    expect(later.querySelector('.sp-first')).toBeNull()
    expect(later.querySelector('[data-plan]').dataset.plan).toBe('ppl')
  })

  it.each([
    ['Dumbbells', ['dumbbells', 'home-bw', 'hotel']],
    ['Bands', ['bands', 'home-bw', 'hotel']],
    ['Nothing', ['home-bw', 'hotel']],
  ])('%s puts the plans that need nothing else on top', (chip, top) => {
    const host = chooser()
    press(host, chip)
    const [fits, rest] = headed(host)
    expect(fits).toEqual(['Fits what you have', top])
    expect(rest[0]).toBe('Needs other equipment')
    expect(rest[1]).toHaveLength(8 - top.length)
    press(host, chip)   // a second tap takes the answer back
    expect(headed(host)[0][0]).toBe('')
  })
})

// A profile with a long name ran 30 px out of the sheet at 320 px (measured in Chrome).
it('a long profile name wraps inside the sheet', () => {
  patch({ equipProfiles: [{ id: 'p', name: 'My basement gym with a very long name', equipment: ['dumbbell'] }] })
  expect(buttonFor(chooser(), 'My basement gym with a very long name').closest('.chips.fit')).not.toBeNull()
  expect(readFileSync('src/index.css', 'utf8')).toMatch(/\.chips\.fit \.chip\{max-width:100%;overflow-wrap:anywhere\}/)
})

describe('the preview', () => {
  it('opening a plan writes nothing, and shows every routine with its exercises', () => {
    const before = structuredClone(S())
    const host = open('full-body')
    expect(S()).toEqual(before)
    expect([...host.querySelectorAll('.sp-routine')].map(h => h.querySelector('span').textContent)).toEqual(['Full Body A', 'Full Body B', 'Full Body C'])
    expect(host.querySelectorAll('.preview-list li')).toHaveLength(18)
    expect(host.querySelector('.preview-list .lrow-s').textContent).toContain('3 × 8')
    expect([...host.querySelectorAll('.mk-foot button')].map(b => b.textContent)).toEqual(['Use this plan'])
  })

  it('begins today with the first routine, in the plan’s own rhythm', () => {
    const host = open('full-body')
    expect(picked(host)).toEqual([0, 3, 5])
    expect(host.textContent).toContain('First up: Today, Full Body A')
    use(host)
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(plan()).toEqual({ 3: 'Full Body A', 5: 'Full Body B', 0: 'Full Body C' })
    expect(useUI.getState().toastMsg).toBe('Full Body loaded')
  })

  it('begins tomorrow once today is trained, or late in the evening', () => {
    patch({ workouts: [{ id: 'w', d: '2026-12-23', start: 1, end: 2, entries: [] }] })
    expect(picked(open('full-body'))).toEqual([1, 4, 6])
    patch({ workouts: [] })
    vi.setSystemTime(new Date('2026-12-23T21:30:00'))
    const host = open('full-body')
    expect(picked(host)).toEqual([1, 4, 6])
    expect(host.textContent).toContain('First up: Thursday, Full Body A')
  })

  it('late in the evening, today tapped by hand means today, not next week', () => {
    vi.setSystemTime(new Date('2026-12-23T21:30:00'))
    const host = open('full-body')
    day(host, 1); day(host, 3)
    expect(host.textContent).toContain('First up: Today, Full Body A')
    day(host, 3)
    expect(host.textContent).toContain('First up: Thursday, Full Body A')
    day(host, 3)
    use(host)
    expect(plan()).toEqual({ 3: 'Full Body A', 4: 'Full Body B', 6: 'Full Body C' })
    expect(effectiveRoutineIds(S(), '2026-12-23')).toHaveLength(1)
  })

  it('today trained already stays next week’s, even when tapped', () => {
    patch({ workouts: [{ id: 'w', d: '2026-12-23', start: 1, end: 2, entries: [] }] })
    const host = open('full-body')
    day(host, 1); day(host, 3)
    expect(host.textContent).toContain('First up: Thursday, Full Body A')
    use(host)
    expect(S().weekFrom[3]).toBe('2026-12-24')
  })

  it('goes on the days you pick, in order from today', () => {
    const host = open('full-body')
    day(host, 0); day(host, 1)
    use(host)
    expect(plan()).toEqual({ 3: 'Full Body A', 5: 'Full Body B', 1: 'Full Body C' })
  })

  it('says what is left without a day, repeats on more days, and needs at least one', () => {
    const host = open('full-body')
    day(host, 0)
    expect(host.textContent).toContain('No day left for Full Body C')
    day(host, 5); day(host, 3)
    expect(host.textContent).toContain('Pick at least one day.')
    expect(buttonFor(host, 'Use this plan').disabled).toBe(true)
    for (const d of [3, 4, 5, 6]) day(host, d)
    use(host)
    expect(plan()).toEqual({ 3: 'Full Body A', 4: 'Full Body B', 5: 'Full Body C', 6: 'Full Body A' })
  })

  it('keeps the training days you already have when there are as many', () => {
    patch({ week: { 1: ['mine'], 2: ['mine'], 6: ['mine'] } })
    const host = open('full-body')
    expect(picked(host)).toEqual([1, 2, 6])
    expect(host.textContent).toContain('First up: Saturday, Full Body A')
  })
})

describe('occupied days', () => {
  it('free days load without a question, and the other days and routines stay', () => {
    patch({ week: { 1: ['mine'], 2: ['mine'] } })
    use(open('full-body'))
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(S().week[1]).toEqual(['mine'])
    expect(S().week[2]).toEqual(['mine'])
    expect(S().routines[0]).toMatchObject({ id: 'mine', name: 'My routine' })
  })

  it('asks before a taken day is replaced; Cancel changes nothing and leaves the preview open', () => {
    patch({ week: { 3: ['mine'] } })
    const before = structuredClone(S())
    const host = open('full-body')
    use(host)
    const confirm = renderTop()
    expect(confirm.querySelector('h3').textContent).toBe('Load Full Body?')
    expect(confirm.textContent).toContain('Wednesday, Friday and Sunday')
    expect(S()).toEqual(before)
    press(confirm, 'Cancel')
    expect(S()).toEqual(before)
    expect(useUI.getState().sheets).toHaveLength(2)
    use(host)
    press(renderTop(), 'Load plan')
    expect(nameOn(3)).toBe('Full Body A')
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  it('a weekday that only points at a deleted routine is free', () => {
    patch({ week: { 3: ['gone'] } })
    use(open('full-body'))
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(nameOn(3)).toBe('Full Body A')
  })
})

describe('an equipment profile', () => {
  const home = { id: 'home', name: 'Home', equipment: ['dumbbell'] }
  const exIds = () => S().routines.slice(1).flatMap(r => r.ex.map(e => e.id))

  it('starts on the one you filter by, fits the plan to it and says so before you take it', () => {
    patch({ equipProfiles: [home], activeEquipId: 'home', equipFilterOn: true })
    const host = open('ppl')
    expect(host.querySelector('[data-fit]').textContent).toMatch(/^Fitted to “Home”: \d+ swapped, 0 left out\.$/)
    use(host)
    expect(exIds()).not.toContain('0025')
  })

  it('without one picked the plan is loaded as written', () => {
    patch({ equipProfiles: [home], activeEquipId: 'home', equipFilterOn: false })
    const host = open('ppl')
    expect(host.querySelector('[data-fit]')).toBeNull()
    use(host)
    expect(exIds()).toContain('0025')
  })

  it('can be picked by hand, and hides the general answer of the same name', () => {
    patch({ equipProfiles: [home, { id: 'g', name: 'gym', equipment: ['barbell'] }] })
    const host = open('5x5', 'Home')
    use(host)
    expect(exIds()).not.toContain('0043')
    expect([...chooser().querySelectorAll('.chip')].map(c => c.textContent)).toEqual(['Home', 'gym', 'Dumbbells', 'Bands', 'Nothing'])
  })
})

describe('days before the plan', () => {
  it('are no missed sessions: this week’s Monday has no plan, next week’s does', () => {
    const host = open('full-body')
    day(host, 0); day(host, 1)
    use(host)
    expect(effectiveRoutineIds(S(), '2026-12-21')).toEqual([])
    expect(effectiveRoutineIds(S(), '2026-12-23')).toHaveLength(1)
    expect(effectiveRoutineIds(S(), '2026-12-28')).toHaveLength(1)
  })
})

describe('Undo', () => {
  it('takes back the routines it added and the weekdays it changed, and nothing else', () => {
    patch({ week: { 3: ['mine'], 6: ['mine'] }, weekFrom: { 6: '2026-01-01' } })
    use(open('full-body'))
    press(renderTop(), 'Load plan')
    expect(useUI.getState().toastAction.label).toBe('Undo')
    act(() => { useStore.getState().update(s => { s.routines.push({ id: 'later', name: 'Later', emoji: 'star', ex: [] }); s.week[2] = ['later'] }) })
    undo()
    expect(S().routines.map(r => r.id)).toEqual(['mine', 'later'])
    expect(S().week).toEqual({ 2: ['later'], 3: ['mine'], 6: ['mine'] })
    expect(S().weekFrom).toEqual({ 6: '2026-01-01' })
  })

  it('keeps a routine that is in use by now, with its day, and names it', () => {
    use(open('full-body'))
    const a = S().week[3][0]
    act(() => { useStore.getState().update(s => { s.active = { id: 'x', d: '2026-12-23', start: 1, routineIds: [a], entries: [] } }) })
    undo()
    expect(plan()).toEqual({ 3: 'Full Body A' })
    expect(S().routines.map(r => r.name)).toEqual(['My routine', 'Full Body A'])
    expect(useUI.getState().toastMsg).toContain('Full Body A stays')
  })

  it('keeps a routine edited since, and a weekday planned again since', () => {
    use(open('full-body'))
    const [a] = S().week[3]
    act(() => { useStore.getState().update(s => { s.routines.find(r => r.id === a).ex[0].sets = 5; s.week[5] = ['mine'] }) })
    undo()
    expect(plan()).toEqual({ 3: 'Full Body A', 5: 'My routine' })
  })

  it('loading the same plan again adds no copies, and its Undo leaves the first load alone', () => {
    use(open('full-body'))
    const first = structuredClone({ r: S().routines, w: S().week })
    const host = open('full-body')
    expect(picked(host)).toEqual([0, 3, 5])
    day(host, 0); day(host, 1)
    use(host)
    press(renderTop(), 'Load plan')
    expect(S().routines).toHaveLength(4)
    undo()
    expect(S().routines).toEqual(first.r)
    expect(S().week).toEqual(first.w)
  })
})

describe('sync', () => {
  // Another device holds the copy from before the load.
  it('the load reaches the other device, and so does its Undo', () => {
    patch({ week: { 3: ['mine'] } })
    act(() => { useStore.getState().update(s => { s.restSec = 91 }) })
    let other = structuredClone(S())
    vi.setSystemTime(new Date('2026-12-23T10:01:00'))
    use(open('full-body')); press(renderTop(), 'Load plan')
    other = mergeStates(other, S())
    expect(other.week).toEqual(S().week)
    expect(other.weekFrom).toEqual({ 0: '2026-12-23', 3: '2026-12-23', 5: '2026-12-23' })
    expect(other.routines).toHaveLength(4)
    vi.setSystemTime(new Date('2026-12-23T10:02:00'))
    undo()
    other = mergeStates(other, S())
    expect(other.routines.map(r => r.id)).toEqual(['mine'])
    expect(other.week).toEqual({ 3: ['mine'] })
    expect(Object.keys(other.weekFrom || {})).toEqual([])
  })

  it('a weekday planned on the other device meanwhile survives the load and the Undo', () => {
    const base = structuredClone(S())
    vi.setSystemTime(new Date('2026-12-23T10:01:00'))
    use(open('full-body'))
    const other = structuredClone(base)
    other.week = { 2: ['mine'] }
    other.edited = { ...other.edited, 'week.2': Date.now() - 1000 }
    const both = mergeStates(S(), other)
    expect(both.week[2]).toEqual(['mine'])
    expect(both.week[3]).toEqual(S().week[3])
    vi.setSystemTime(new Date('2026-12-23T10:02:00'))
    undo()
    expect(mergeStates(both, S()).week).toEqual({ 2: ['mine'] })
  })
})

it('starting a workout puts the Undo away: it would lie over the first set and take the plan with it', () => {
  use(open('full-body'))
  expect(useUI.getState().toastAction?.label).toBe('Undo')
  act(() => beginWorkout([S().routines.find(r => r.name === 'Full Body A').id], null))
  expect(useUI.getState().toastAction).toBeNull()
  expect(S().active.name).toBe('Full Body A')
})
