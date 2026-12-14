// @vitest-environment happy-dom
// The Weight stepper on the exercise settings moves the way a set row does in a workout: bell to
// bell over the dumbbells you own (#376) and along a machine's own stack (#688). It used to add
// 2.5 whatever the exercise was. With nothing listed it still moves 2.5 at most, so a squat's
// 5 kg default skips nothing (#1284), and a finer step of the exercise or the profile is kept.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXIDX } from './lib/exercises.ts'
import { useStore, DEF } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'
import { applyProfileSteps } from './lib/weight-step.js'
import { withExUnit } from './lib/ex-unit.js'

const BENCH = '0289'    // dumbbell bench press
const FLY = '0596'      // lever seated fly
const SQUAT = '0043'    // barbell full squat
const PRESS = '0025'    // barbell bench press
const PUSHUP = '0662'   // push-up
const DIP = '0009'      // assisted chest dip, a machine whose weight is help

const RACK = [10, 12, 14, 16, 20]
const rack = { dumbbells: { kg: { weights: RACK, _ts: 1 } } }

const mounted = []
function open(id, cfg = {}, patch = {}) {
  useStore.setState(s => ({ S: { ...s.S, ...patch } }))
  const onSave = vi.fn()
  exConfigSheet(EXIDX[id], { sets: 3, reps: 10, weight: 0, mode: 'reps', ...cfg }, onSave)
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return { host, onSave }
}
// A stepper by the name its buttons carry: "Weight (kg)", or "Set 2: Weight (kg)" in a pyramid.
const tap = (host, name, dir) => act(() => host.querySelector(`button[aria-label="${name}: ${dir > 0 ? 'Increase' : 'Decrease'}"]`).click())
const field = (host, name) => host.querySelector(`input[aria-label="${name}"]`)
const shown = (host, name) => field(host, name).value
function type(el, value) {
  act(() => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => { el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
}
const seg = (host, text) => [...host.querySelectorAll('.seg button')].find(b => b.textContent.trim() === text)
const toggle = (host, title) => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title).querySelector('[role="switch"], input, button')
const save = host => act(() => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click())

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [], toasts: [] })
  useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), unit: 'kg' }, user: null })
  document.body.innerHTML = ''
})
afterEach(() => {
  act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) })
  // The profile's step lives in lib/exercises.js, outside the store.
  applyProfileSteps({})
})

describe('exercise settings: the Weight stepper over what you own', () => {
  it('the exercises used here are what the test assumes', () => {
    expect(EXIDX[BENCH].eq).toBe('dumbbell')
    expect(EXIDX[FLY].eq).toBe('leverage machine')
    expect(EXIDX[SQUAT].bp).toBe('upper legs')
    expect(EXIDX[PRESS].eq).toBe('barbell')
    expect(EXIDX[DIP].n).toMatch(/assisted/)
  })

  it('walks the dumbbells you own, bell to bell, and stops at either end of the rack', () => {
    const { host, onSave } = open(BENCH, { weight: 12 }, rack)
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('14')
    tap(host, 'Weight (kg)', 1)
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('20')
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('20')
    tap(host, 'Weight (kg)', -1)
    expect(shown(host, 'Weight (kg)')).toBe('16')
    for (let i = 0; i < 5; i++) tap(host, 'Weight (kg)', -1)
    expect(shown(host, 'Weight (kg)')).toBe('10')
    save(host)
    expect(onSave.mock.calls[0][0].weight).toBe(10)
  })

  it('an exercise pinned to lb walks the lb rack, in the unit on screen', () => {
    // 20.4117 kg is the 45 lb bell as it is stored in a kg profile (lib/ex-unit.js).
    const { host } = open(BENCH, { weight: 20.4117 }, {
      exUnit: withExUnit({}, BENCH, 'lb', 1),
      dumbbells: { kg: { weights: RACK, _ts: 1 }, lb: { weights: [35, 40, 45, 55], _ts: 1 } },
    })
    expect(shown(host, 'Weight (lb)')).toBe('45')
    tap(host, 'Weight (lb)', 1)
    expect(shown(host, 'Weight (lb)')).toBe('55')
    tap(host, 'Weight (lb)', -1)
    tap(host, 'Weight (lb)', -1)
    expect(shown(host, 'Weight (lb)')).toBe('40')
  })

  it('moves in pairs once the sheet says the weight is both bells together, and back to one bell per side', () => {
    const { host } = open(BENCH, { weight: 24 }, rack)
    act(() => seg(host, 'Both').click())
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('28')
    tap(host, 'Weight (kg)', 1)
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('40')
    tap(host, 'Weight (kg)', -1)
    expect(shown(host, 'Weight (kg)')).toBe('32')
    // One side at a time holds one bell, so both together is that bell again.
    act(() => toggle(host, 'Per side').click())
    tap(host, 'Weight (kg)', -1)
    expect(shown(host, 'Weight (kg)')).toBe('20')
    tap(host, 'Weight (kg)', -1)
    expect(shown(host, 'Weight (kg)')).toBe('16')
  })

  it('leaves a typed weight that is not on the rack as typed, and steps from it to the nearest bell', () => {
    // Typing never snapped; this half only guards that it still does not.
    const { host, onSave } = open(BENCH, { weight: 12 }, rack)
    type(field(host, 'Weight (kg)'), '13')
    expect(shown(host, 'Weight (kg)')).toBe('13')
    save(host)
    expect(onSave.mock.calls[0][0].weight).toBe(13)

    const again = open(BENCH, { weight: 13 }, rack)
    tap(again.host, 'Weight (kg)', 1)
    expect(shown(again.host, 'Weight (kg)')).toBe('14')
    tap(again.host, 'Weight (kg)', -1)
    tap(again.host, 'Weight (kg)', -1)
    expect(shown(again.host, 'Weight (kg)')).toBe('10')
  })

  it('gets past a listed weight the field shows rounded: 12.345 reads 12.35', () => {
    // The field holds two places, so the bell comes back as 12.35 and minus used to land on it again.
    const { host } = open(BENCH, { weight: 14 }, { dumbbells: { kg: { weights: [10, 12.345, 14], _ts: 1 } } })
    tap(host, 'Weight (kg)', -1)
    expect(shown(host, 'Weight (kg)')).toBe('12.35')
    tap(host, 'Weight (kg)', -1)
    expect(shown(host, 'Weight (kg)')).toBe('10')
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('12.35')
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('14')
    // A plan that already holds the bell to the last place steps the same way.
    const exact = open(BENCH, { weight: 12.345 }, { dumbbells: { kg: { weights: [10, 12.345, 14], _ts: 1 } } })
    tap(exact.host, 'Weight (kg)', -1)
    expect(shown(exact.host, 'Weight (kg)')).toBe('10')
  })

  it('walks lb bells listed in kg, down and up', () => {
    // 10, 15, 20 and 25 lb, typed in kg to the gram.
    const { host } = open(BENCH, { weight: 11.34 }, { dumbbells: { kg: { weights: [4.536, 6.804, 9.072, 11.34], _ts: 1 } } })
    const seen = []
    for (let i = 0; i < 4; i++) { tap(host, 'Weight (kg)', -1); seen.push(shown(host, 'Weight (kg)')) }
    for (let i = 0; i < 4; i++) { tap(host, 'Weight (kg)', 1); seen.push(shown(host, 'Weight (kg)')) }
    expect(seen).toEqual(['9.07', '6.8', '4.54', '4.54', '6.8', '9.07', '11.34', '11.34'])
  })

  it('gets past a listed weight the field shows as the half next to it: 4.99 reads 5', () => {
    const { host } = open(BENCH, { weight: 7.5 }, { dumbbells: { kg: { weights: [2.5, 4.99, 7.5], _ts: 1 } } })
    tap(host, 'Weight (kg)', -1)
    expect(shown(host, 'Weight (kg)')).toBe('5')
    tap(host, 'Weight (kg)', -1)
    expect(shown(host, 'Weight (kg)')).toBe('2.5')
    tap(host, 'Weight (kg)', 1)
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('7.5')
  })

  it('walks a machine’s own stack', () => {
    const { host, onSave } = open(FLY, { weight: 5 }, { stackWeights: { [FLY]: { unit: 'kg', weights: [5, 11.3, 18.1, 25], _ts: 1 } } })
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('11.3')
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('18.1')
    tap(host, 'Weight (kg)', -1)
    expect(shown(host, 'Weight (kg)')).toBe('11.3')
    save(host)
    expect(onSave.mock.calls[0][0].weight).toBe(11.3)
  })

  it('walks a stack typed in the other unit, converted the way the workout reads it', () => {
    const { host } = open(FLY, { weight: 4.5 }, { stackWeights: { [FLY]: { unit: 'lb', weights: [10, 20, 30], _ts: 1 } } })
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('9.1')
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('13.6')
  })

  it('an assistance machine’s stack is help, not load: it is not walked', () => {
    const { host } = open(DIP, { weight: 20 }, { stackWeights: { [DIP]: { unit: 'kg', weights: [7, 14, 21, 28], _ts: 1 } } })
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('22.5')
  })

  it('walks the rack on each set of a pyramid, from 0 to the lightest bell', () => {
    const { host, onSave } = open(BENCH, { pyramid: [12, 10, 8], pyramidWeight: [12, 0, 16] }, rack)
    tap(host, 'Set 1: Weight (kg)', 1)
    tap(host, 'Set 2: Weight (kg)', 1)
    tap(host, 'Set 3: Weight (kg)', 1)
    save(host)
    expect(onSave.mock.calls[0][0].pyramidWeight).toEqual([14, 10, 20])
  })

  it('Bodyweight switched on the sheet leaves the rack, and comes back to it when switched off', () => {
    const { host } = open(BENCH, { weight: 12 }, rack)
    act(() => toggle(host, 'Bodyweight').click())
    // The switch clears the weight; the added load is not a bell.
    expect(shown(host, 'Added (kg)')).toBe('0')
    tap(host, 'Added (kg)', 1)
    expect(shown(host, 'Added (kg)')).toBe('2.5')
    act(() => toggle(host, 'Bodyweight').click())
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('10')
  })

  it('added weight on a bodyweight exercise is not a bell: it follows the step', () => {
    const { host } = open(BENCH, { weight: 12, bodyweight: true, inc: 1 }, rack)
    tap(host, 'Added (kg)', 1)
    expect(shown(host, 'Added (kg)')).toBe('13')
  })
})

describe('exercise settings: the Weight stepper over the kettlebells you own', () => {
  const SWING = '0549'      // kettlebell swing
  const KB_PRESS = '0553'   // kettlebell two arm military press
  const bells = { kettlebells: { kg: { bells: [{ w: 16, n: 2 }, { w: 20, n: 2 }, { w: 24, n: 2 }], _ts: 1 } } }

  it('the exercises used here are what the test assumes', () => {
    expect(EXIDX[SWING].eq).toBe('kettlebell')
    expect(EXIDX[KB_PRESS].eq).toBe('kettlebell')
    expect(EXIDX[KB_PRESS].n).toMatch(/two arm/)
  })

  it('walks the sizes you own for one bell', () => {
    const { host } = open(SWING, { weight: 16 }, bells)
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('20')
    tap(host, 'Weight (kg)', 1)
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('24')
  })

  it('walks the totals the pairs make once the weight is both bells together', () => {
    const { host, onSave } = open(KB_PRESS, { weight: 32 }, bells)
    act(() => seg(host, 'Both').click())
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('36')
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('40')
    save(host)
    expect(onSave.mock.calls[0][0].weight).toBe(40)
  })
})

describe('exercise settings: the Weight stepper with nothing listed', () => {
  it('moves 2.5 as before, on a squat too, whose own step is 5 kg (#1284)', () => {
    const press = open(PRESS, { weight: 60 })
    tap(press.host, 'Weight (kg)', 1)
    expect(shown(press.host, 'Weight (kg)')).toBe('62.5')
    const squat = open(SQUAT, { weight: 60 })
    tap(squat.host, 'Weight (kg)', 1)
    expect(shown(squat.host, 'Weight (kg)')).toBe('62.5')
    // No rack listed: a dumbbell lift is on the same grid as everything else.
    const bench = open(BENCH, { weight: 10 })
    tap(bench.host, 'Weight (kg)', 1)
    expect(shown(bench.host, 'Weight (kg)')).toBe('12.5')
  })

  it('adds it plainly, so a weight on 1.25 plates keeps its hundredths', () => {
    const { host, onSave } = open(SQUAT, { weight: 61.25 })
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('63.75')
    tap(host, 'Weight (kg)', -1)
    expect(shown(host, 'Weight (kg)')).toBe('61.25')
    save(host)
    expect(onSave.mock.calls[0][0].weight).toBe(61.25)
  })

  it('moves 2.5 in a lb profile as before, on a squat too, whose own step is 10 lb', () => {
    const press = open(PRESS, { weight: 135 }, { unit: 'lb' })
    tap(press.host, 'Weight (lb)', 1)
    expect(shown(press.host, 'Weight (lb)')).toBe('137.5')
    const squat = open(SQUAT, { weight: 225 }, { unit: 'lb' })
    tap(squat.host, 'Weight (lb)', 1)
    expect(shown(squat.host, 'Weight (lb)')).toBe('227.5')
  })

  it('keeps a finer Step of the exercise’s own', () => {
    const { host } = open(PRESS, { weight: 60, inc: 1.25 })
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('61.25')
    tap(host, 'Weight (kg)', -1)
    tap(host, 'Weight (kg)', -1)
    expect(shown(host, 'Weight (kg)')).toBe('58.75')
  })

  it('keeps a finer step of the profile’s (Settings > Weight step)', () => {
    applyProfileSteps({ wstep: { kg: 1 } })
    const { host } = open(PRESS, { weight: 60 })
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('61')
  })

  it('does not follow a coarser Step, such as the seconds a hold left behind', () => {
    const { host } = open(PRESS, { weight: 60, inc: 30 })
    tap(host, 'Weight (kg)', 1)
    expect(shown(host, 'Weight (kg)')).toBe('62.5')
  })

  it('a push-up’s added weight follows the same rule', () => {
    const plain = open(PUSHUP, { weight: 10 })
    tap(plain.host, 'Added (kg)', 1)
    expect(shown(plain.host, 'Added (kg)')).toBe('12.5')
    const fine = open(PUSHUP, { weight: 10, inc: 1 })
    tap(fine.host, 'Added (kg)', 1)
    expect(shown(fine.host, 'Added (kg)')).toBe('11')
  })

  it('a hold and a carry keep the plain 2.5 their rows have in a workout, rack or not', () => {
    const hold = open(BENCH, { mode: 'time', sec: 30, weight: 12 }, rack)
    tap(hold.host, 'Weight (kg)', 1)
    expect(shown(hold.host, 'Weight (kg)')).toBe('14.5')
    const carry = open(BENCH, { mode: 'distance', m: 20, weight: 12 }, rack)
    tap(carry.host, 'Weight (kg)', 1)
    expect(shown(carry.host, 'Weight (kg)')).toBe('14.5')
  })
})
