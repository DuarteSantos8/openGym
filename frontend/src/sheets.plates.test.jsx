// @vitest-environment happy-dom
// The plate-loading editor (barWeightSheet) and the plate inventory sheet write S.loadKind,
// S.barWeights and S.plates the way lib/plates.js reads them: a load kind and a unit's plate list
// are stamped with the time they were set, the way back to the default included, so the last
// change wins a sync (lib/sync-merge.js).
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore, DEF } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { barWeightSheet, plateInventorySheet, barDefaultsSheet } from './sheets.jsx'
import { exerciseHistory } from './lib/exercise-history.js'
import { buildCompletedWorkout } from './lib/finish-workout.ts'
import { EXIDX } from './lib/exercises.ts'
import { loadKindFor, baseWeightFor } from './lib/plates.ts'
import { barWeightFor } from './lib/bar.ts'

const SQUAT = '0043'      // barbell
const COCOONS = '0260'    // body weight
const LEG_PRESS = EXIDX['0585'] ? '0585' : Object.values(EXIDX).find(e => e.eq === 'leverage machine').id
const DUMBBELL = Object.values(EXIDX).find(e => e.eq === 'dumbbell').id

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
const S = () => useStore.getState().S
const stamped = kind => ({ kind, _ts: expect.any(Number) })
const segButton = (host, text) => [...host.querySelectorAll('.seg button')].find(b => b.textContent.trim() === text)
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
// A labelled Stepper is .stp-w > .stp-l (label) + .stp (Decrease, value input, Increase).
const stepperOf = (host, label) => [...host.querySelectorAll('.stp-w')].find(el => el.querySelector('.stp-l')?.textContent.trim() === label)
const valueOf = st => st.querySelector('input').value
const dec = st => st.querySelector('[aria-label*=": Decrease"]')
const inc = st => st.querySelector('[aria-label*=": Increase"]')

describe('plate loading editor', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [], toasts: [] })
    useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), unit: 'lb' }, user: null })
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

  it('the exercises used here are what the test assumes', () => {
    expect(EXIDX[SQUAT].eq).toBe('barbell')
    expect(EXIDX[LEG_PRESS].eq).toBe('leverage machine')
    expect(EXIDX[COCOONS].eq).toBe('body weight')
    expect(EXIDX[DUMBBELL].eq).toBe('dumbbell')
  })

  it('switches between distinct exercise histories and reuses the saved variant and its weights', () => {
    const id = '0576'
    const cfg = { id, mode: 'reps', sets: 1, weight: 20, reps: 8, bodyweight: false }
    const active = { id: 'one', d: '2026-10-10', cur: 0, entries: [{ id, target: cfg, sets: [{ w: 20, r: 8, done: false }] }] }
    const old = { id: 'old', d: '2026-10-09', entries: [{ id, target: cfg, sets: [{ w: 80, r: 8, done: true }] }] }
    useStore.setState({ S: { ...S(), active, workouts: [old] } })
    const current = () => S().active.entries[0]
    const open = () => {
      act(() => barWeightSheet(current().id, current().target, 0))
      return mountTopSheet()
    }
    const toggle = host => act(() => host.querySelector('[aria-label="Loading points"]').click())
    const done = host => act(() => button(host, 'Done').click())
    const host = open()
    toggle(host)
    const name = (n, value) => act(() => {
      const field = host.querySelector('[aria-label="Loading point ' + n + '"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    name(1, 'Upper')
    name(2, 'upper')
    expect(button(host, 'Done').disabled).toBe(true)
    name(2, 'Lower')
    done(host)
    const variant = current().id
    expect(variant).not.toBe(id)
    expect(EXIDX[variant]).toMatchObject({ loadingPointSource: id, custom: true })
    expect(EXIDX[id]).toBeDefined()
    expect(S().loadKind?.[id]?.points).toBeUndefined()
    expect(current().sets[0].points.map(p => p.label)).toEqual(['Upper', 'Lower'])
    expect(exerciseHistory(S(), variant).total).toBe(0)

    act(() => useStore.getState().update(s => {
      const row = s.active.entries[0].sets[0]
      row.points[0].w = 25
      row.points[1].w = 10
      row.w = 35
      row.done = true
      s.workouts.push(buildCompletedWorkout(s.active))
      s.active = { ...s.active, id: 'two', d: '2026-10-11', entries: [{ ...s.active.entries[0], sets: [{ ...row, done: false }] }] }
    }))
    const back = open()
    toggle(back)
    done(back)
    expect(current().id).toBe(id)
    expect(current().sets[0].points).toBeUndefined()
    expect(exerciseHistory(S(), id)).toMatchObject({ best: 80, total: 1 })
    expect(exerciseHistory(S(), variant)).toMatchObject({ best: 35, total: 1 })

    const again = open()
    toggle(again)
    expect(again.querySelector('[aria-label="Loading point 2"]').value).toBe('Lower')
    done(again)
    expect(current().id).toBe(variant)
    expect(S().customEx).toHaveLength(1)
    expect(current().sets[0].points.map(p => p.w)).toEqual([25, 10])

    // Switching after a tick requires confirmation and leaves the logged set on the variant.
    act(() => useStore.getState().update(s => { s.active.entries[0].sets[0].done = true }))
    const logged = open()
    toggle(logged)
    done(logged)
    expect(S().active.entries).toHaveLength(1)
    const confirm = mountTopSheet()
    act(() => button(confirm, 'Continue').click())
    expect(S().active.entries.map(e => e.id)).toEqual([variant, id])
    expect(current().sets[0]).toMatchObject({ w: 35, done: true, points: [{ w: 25 }, { w: 10 }] })
  })

  it('the editor derives its default from the same config the workout rows use', () => {
    // A body-weight exercise a routine runs as a weighted lift (bodyweight: false): the rows
    // show no line, so the editor must show Off — and picking Single stack must stick.
    act(() => barWeightSheet(COCOONS, { id: COCOONS, bodyweight: false }))
    const host = mountTopSheet()
    expect(segButton(host, 'Off').classList.contains('on')).toBe(true)
    act(() => segButton(host, 'Single stack').click())
    expect(S().loadKind[COCOONS]).toEqual(stamped('single'))
    // Without a config the equipment decides: body weight → single stack by default.
    useStore.setState(s => ({ S: { ...s.S, loadKind: {} } }))
    act(() => barWeightSheet(COCOONS))
    const host2 = mountTopSheet()
    expect(segButton(host2, 'Single stack').classList.contains('on')).toBe(true)
  })

  it('a pick the equipment alone cannot settle is stored, not read back as the default', () => {
    // The exercise-detail sheet has no routine config, so it cannot know whether the routine logs
    // this body-weight exercise as added weight ('single') or as a plain total ('none') — the two
    // readings of the bodyweight flag disagree. The segment shows the body-weight default, and
    // tapping it used to match the cfg-less default and delete the key: the pick stored nothing
    // and the rows of a bodyweight:false routine went on showing no plate line at all.
    act(() => barWeightSheet(COCOONS))
    const host = mountTopSheet()
    expect(segButton(host, 'Single stack').classList.contains('on')).toBe(true)
    act(() => segButton(host, 'Single stack').click())
    expect(S().loadKind[COCOONS]).toEqual(stamped('single'))
    expect(loadKindFor(S(), { id: COCOONS, bodyweight: false })).toBe('single')
    // 'Off' is the other reading's default and is stored just the same.
    act(() => segButton(host, 'Off').click())
    expect(S().loadKind[COCOONS]).toEqual(stamped('none'))
  })

  it('a dumbbell still stores no kind of its own for the one its equipment already implies', () => {
    // The two readings of the bodyweight flag differ for a dumbbell too ('single' as added
    // weight, 'none' as a plain loaded lift), but the cfg-less default — 'none' — is what a
    // dumbbell row derives, so the segment and the rows already agree and the pick is only
    // restating it. Storing it would freeze 'none' onto the exercise everywhere and override the
    // 'single' an entry with bodyweight: true derives, with no way left to take it off: the pick
    // puts the exercise back on its equipment's (a stamped null) instead.
    act(() => barWeightSheet(DUMBBELL))
    const host = mountTopSheet()
    expect(segButton(host, 'Off').classList.contains('on')).toBe(true)
    act(() => segButton(host, 'Off').click())
    expect(S().loadKind[DUMBBELL]).toEqual(stamped(null))
    expect(loadKindFor(S(), { id: DUMBBELL, bodyweight: true })).toBe('single')
  })

  it('a barbell defaults to per side and stores nothing until you pick something else', () => {
    act(() => barWeightSheet(SQUAT))
    const host = mountTopSheet()
    expect(host.querySelector('h3').textContent).toBe('Plate loading')
    expect(segButton(host, 'Per side').classList.contains('on')).toBe(true)
    expect(S().loadKind).toEqual({})
    act(() => segButton(host, 'Single stack').click())
    expect(S().loadKind[SQUAT]).toEqual(stamped('single'))
    act(() => segButton(host, 'Per side').click())
    // Back to what the equipment implies: a stamped null, not a dropped key, so the way back
    // wins a sync against the other device's older 'single' instead of losing to it.
    expect(S().loadKind[SQUAT]).toEqual(stamped(null))
    expect(segButton(host, 'Per side').classList.contains('on')).toBe(true)
    act(() => segButton(host, 'Off').click())
    expect(S().loadKind[SQUAT]).toEqual(stamped('none'))
    expect(host.textContent).toContain('No plate line under the sets.')
  })

  it('"No bar" is an explicit 0 in barWeights; off again deletes it', () => {
    act(() => barWeightSheet(SQUAT))
    const host = mountTopSheet()
    const sw = host.querySelector('.switch, [role="switch"], input[type="checkbox"]')
    expect(sw).toBeTruthy()
    act(() => sw.click())
    expect(S().barWeights[SQUAT]).toBe(0)
    expect(host.textContent).toContain('Plates are counted from 0')
    expect(host.textContent).not.toContain('Bar (lb)')   // the stepper is gone while there is no bar
    act(() => host.querySelector('.switch, [role="switch"], input[type="checkbox"]').click())
    expect(S().barWeights[SQUAT]).toBeUndefined()
  })

  it('the bar stepper writes the override; stepping to 0 falls back to the default', () => {
    act(() => barWeightSheet(SQUAT))
    const host = mountTopSheet()
    const st = stepperOf(host, 'Bar (lb)')
    expect(st).toBeTruthy()
    expect(valueOf(st)).toBe('45')
    act(() => inc(st).click())
    expect(S().barWeights[SQUAT]).toBe(47.5)
    for (let i = 0; i < 19; i++) act(() => dec(stepperOf(host, 'Bar (lb)')).click())
    expect(S().barWeights[SQUAT]).toBeUndefined()
    expect(valueOf(stepperOf(host, 'Bar (lb)'))).toBe('45')
    expect(host.textContent).toContain('Default for this bar type.')
  })

  it('a machine can be made a single stack with its own base weight', () => {
    act(() => barWeightSheet(LEG_PRESS))
    const host = mountTopSheet()
    expect(segButton(host, 'Off').classList.contains('on')).toBe(true)
    act(() => segButton(host, 'Single stack').click())
    expect(S().loadKind[LEG_PRESS]).toEqual(stamped('single'))
    const st = stepperOf(host, 'Base weight (lb)')
    expect(st).toBeTruthy()
    expect(host.textContent).not.toContain('No bar')
    expect(valueOf(st)).toBe('0')
    act(() => inc(st).click())
    expect(S().barWeights[LEG_PRESS]).toBe(2.5)
  })
})

describe('plate inventory sheet', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [], toasts: [] })
    useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), unit: 'lb' }, user: null })
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

  it('lists every lb size with the standard count; the first edit copies the set and changes one count', () => {
    act(() => plateInventorySheet())
    const host = mountTopSheet()
    expect(host.querySelector('h3').textContent).toBe('Plates')
    for (const w of ['45 lb', '35 lb', '25 lb', '15 lb', '10 lb', '5 lb', '2.5 lb', '1.25 lb']) expect(stepperOf(host, w), w).toBeTruthy()
    expect(valueOf(stepperOf(host, '45 lb'))).toBe('6')
    expect(valueOf(stepperOf(host, '15 lb'))).toBe('0')   // not in the standard set
    expect(stepperOf(host, '45 lb').textContent).toContain('pairs')
    expect(S().plates).toEqual({})
    for (let i = 0; i < 5; i++) act(() => dec(stepperOf(host, '45 lb')).click())
    expect(S().plates.lb[45]).toBe(1)
    expect(S().plates.lb[35]).toBe(6)     // the rest of the standard set came along
    expect(S().plates.lb[15]).toBeUndefined()
    expect(S().plates.lb._ts).toEqual(expect.any(Number))
    act(() => inc(stepperOf(host, '15 lb')).click())
    expect(S().plates.lb[15]).toBe(1)
    expect(valueOf(stepperOf(host, '45 lb'))).toBe('1')
    expect(S().plates.kg).toBeUndefined()   // the other unit is untouched
    expect(host.textContent).toContain('Your own list for lb.')
  })

  it('takes a size of the gym\'s own and takes it out again (#886)', () => {
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    act(() => plateInventorySheet())
    const host = mountTopSheet()
    const input = host.querySelector('input[aria-label="Another size (kg)"]')
    act(() => {
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      set.call(input, '3')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => button(host, 'Add').click())
    expect(S().plates.kg[3]).toBe(6)
    expect(valueOf(stepperOf(host, '3 kg'))).toBe('6')
    expect(host.querySelector('[aria-label="Remove 20 kg"]')).toBeNull()   // a usual size is counted down, not removed
    act(() => host.querySelector('[aria-label="Remove 3 kg"]').click())
    expect(S().plates.kg[3]).toBeUndefined()
    expect(stepperOf(host, '3 kg')).toBeUndefined()
  })

  it('"Back to the standard set" empties the unit\'s own list, stamped', () => {
    useStore.setState(s => ({ S: { ...s.S, plates: { lb: { 45: 1, _ts: 5 }, kg: { 20: 2 } } } }))
    act(() => plateInventorySheet())
    const host = mountTopSheet()
    expect(valueOf(stepperOf(host, '45 lb'))).toBe('1')
    act(() => button(host, 'Back to the standard set').click())
    // A list with no sizes, not a deleted unit: the reset has to win a sync against the other
    // device's older list rather than get it back.
    expect(S().plates).toEqual({ lb: { _ts: expect.any(Number) }, kg: { 20: 2 } })
    expect(S().plates.lb._ts).toBeGreaterThan(5)
    expect(button(host, 'Back to the standard set')).toBeUndefined()
    expect(valueOf(stepperOf(host, '45 lb'))).toBe('6')
    expect(host.textContent).toContain('The standard set, plenty of each')
    // …and the next change starts from the standard set again.
    act(() => dec(stepperOf(host, '45 lb')).click())
    expect(S().plates.lb[45]).toBe(5)
    expect(S().plates.lb[35]).toBe(6)
  })
})

// Discord: "Add short olympic bar (15kg)". Quick picks in the editor, and one bar per type for the
// whole profile (S.barDefaults) that every exercise without its own bar follows.
describe('your bars', () => {
  const OLY = Object.values(EXIDX).find(e => e.eq === 'olympic barbell').id
  const chip = (root, text) => [...root.querySelectorAll('.chip')].find(b => b.textContent.trim() === text)
  const block = (host, label) => stepperOf(host, label).closest('.cfgrow').parentElement
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [], toasts: [] })
    useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), unit: 'lb' }, user: null })
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

  it('the editor has quick picks; the type\'s own weight takes the override off again', () => {
    act(() => barWeightSheet(SQUAT))
    const host = mountTopSheet()
    expect(['45 lb', '35 lb', '25 lb', '15 lb'].every(t => chip(host, t))).toBe(true)
    expect(chip(host, '45 lb').classList.contains('on')).toBe(true)
    act(() => chip(host, '35 lb').click())
    expect(S().barWeights[SQUAT]).toBe(35)
    expect(valueOf(stepperOf(host, 'Bar (lb)'))).toBe('35')
    act(() => chip(host, '45 lb').click())
    expect(S().barWeights[SQUAT]).toBeUndefined()
  })

  it('the editor opens Your bars', () => {
    act(() => barWeightSheet(SQUAT))
    const host = mountTopSheet()
    const row = [...host.querySelectorAll('.lrow')].find(r => r.textContent.includes('Your bars'))
    expect(row).toBeTruthy()
    act(() => row.click())
    expect(useUI.getState().sheets).toHaveLength(2)
    expect(mountTopSheet().querySelector('h3').textContent).toBe('Your bars')
  })

  it('a bar set once in Your bars is what every exercise of the type starts from', () => {
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    act(() => barDefaultsSheet())
    const host = mountTopSheet()
    expect(host.textContent).not.toContain('Back to the standard bars')
    act(() => chip(block(host, 'Olympic barbell (kg)'), '15 kg').click())
    expect(S().barDefaults).toEqual({ kg: { 'olympic barbell': 15 } })
    expect(barWeightFor(S(), OLY)).toBe(15)
    expect(baseWeightFor(S(), OLY)).toBe(15)
    expect(barWeightFor(S(), SQUAT)).toBe(20)          // a plain "barbell" is its own type
    expect(valueOf(stepperOf(host, 'Olympic barbell (kg)'))).toBe('15')

    act(() => barWeightSheet(OLY))
    const ed = mountTopSheet()
    expect(valueOf(stepperOf(ed, 'Bar (kg)'))).toBe('15')
    expect(chip(ed, '15 kg').classList.contains('on')).toBe(true)
    expect(ed.textContent).toContain('Your bar for this type, set in Your bars.')
    act(() => chip(ed, '20 kg').click())              // this one exercise on a full bar
    expect(S().barWeights[OLY]).toBe(20)
    expect(ed.textContent).toContain('Set to 0 to go back to the default (15 kg).')

    act(() => button(host, 'Back to the standard bars').click())
    expect(S().barDefaults).toBeUndefined()
    expect(barWeightFor({ ...S(), barWeights: {} }, OLY)).toBe(20)
  })
})
