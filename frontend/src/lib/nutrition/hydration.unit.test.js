// @vitest-environment happy-dom
// The water display unit (IronVane completion, slice 2): mL or US fluid ounces is a synced display
// choice (S.waterUnit). What is stored never changes with it: every amount is whole mL, and so is the
// daily goal (S.waterGoalMl). These tests pin the one conversion, the rounding in both directions,
// the edit that changes nothing, the bounds the input fields carry, and how the setting merges on
// the app's side (lib/sync-merge.js) and the server's (api/sync-stamps.js).
import { describe, expect, it } from 'vitest'
import {
  ML_PER_FL_OZ, WATER_UNITS, waterUnitOf, waterShown, waterFieldText, waterNumber, waterFromInput, waterEdit, waterBounds,
  createWater, addWater, changeWater, deleteWater, undoWater, dailyWater, waterDays,
} from './hydration.js'
import { stampChange, mergeStates } from '../sync-merge.js'
import * as server from '../../../../api/sync-stamps.js'
import { DEF } from '../../store/useStore.js'

const MAX = 100000
const clone = v => JSON.parse(JSON.stringify(v))
const DAY = '2026-11-30'
const water = (ml, day = DAY) => createWater({ day, ml }, { now: new Date('2026-11-30T09:00:00.000Z'), timeZone: 'UTC' })
// The words of every kind of input the field must not turn into an amount, whatever the unit.
const NOT_AMOUNTS = ['', '   ', '0', '0.0', '-0', '-1', '-5', '-0.5', 'abc', '8,5', '1 2', '8.5.1', 'NaN', 'Infinity', '-Infinity',
  '1e999', '-1e999', '0x10', '0b1', '+', '.', 'e5', null, undefined, NaN, Infinity, -Infinity, -5, 0, {}, [], true]

describe('the setting', () => {
  it('has two values, and anything else reads as mL', () => {
    expect(WATER_UNITS).toEqual(['ml', 'floz'])
    expect(waterUnitOf({ waterUnit: 'floz' })).toBe('floz')
    expect(waterUnitOf({ waterUnit: 'ml' })).toBe('ml')
    for (const junk of [undefined, null, '', 'oz', 'FLOZ', 'fl oz', 'imperial', 'gallons', 5, true, {}, []]) expect(waterUnitOf({ waterUnit: junk }), String(junk)).toBe('ml')
    for (const none of [{}, null, undefined]) expect(waterUnitOf(none)).toBe('ml')
  })
  it('is in the defaults as mL, so a profile from before it reads as mL', () => {
    expect(DEF.waterUnit).toBe('ml')
    expect(waterUnitOf(Object.assign(clone(DEF), { waterUnit: undefined }))).toBe('ml')
  })
})

describe('the conversion', () => {
  it('is the US fluid ounce, 29.5735295625 mL', () => {
    expect(ML_PER_FL_OZ).toBe(29.5735295625)
  })
  it('shows mL as they are stored', () => {
    for (const ml of [1, 250, 500, 100000]) { expect(waterShown(ml, 'ml')).toBe(ml); expect(waterFieldText(ml, 'ml')).toBe(String(ml)) }
  })
  it('shows fl oz to one decimal and drops a trailing .0', () => {
    const cases = [[1, '0'], [2, '0.1'], [14, '0.5'], [30, '1'], [237, '8'], [250, '8.5'], [355, '12'], [473, '16'], [500, '16.9'],
      [1000, '33.8'], [2000, '67.6'], [2500, '84.5'], [100000, '3381.4']]
    for (const [ml, text] of cases) expect(waterFieldText(ml, 'floz'), `${ml} mL`).toBe(text)
    expect(waterShown(250, 'floz')).toBe(8.5)
    expect(waterShown(237, 'floz')).toBe(8)
  })
})

describe('typing an amount', () => {
  it('rounds fl oz once to whole mL', () => {
    const cases = [['8', 237], ['8.5', 251], ['12', 355], ['16', 473], ['0.5', 15], ['0.017', 1], ['3381.4', MAX], [' 8 ', 237], [' 8.5', 251]]
    for (const [text, ml] of cases) expect(waterFromInput(text, 'floz'), text).toBe(ml)
    expect(waterFromInput(8, 'floz')).toBe(237)   // a number, as well as text
  })
  it('takes whole mL as they are, and nothing finer', () => {
    for (const ml of [1, 250, 500, MAX]) expect(waterFromInput(String(ml), 'ml')).toBe(ml)
    expect(waterFromInput('250.0', 'ml')).toBe(250)
    expect(waterFromInput('1e2', 'ml')).toBe(100)
    for (const text of ['1.5', '250.4', '0.5']) expect(waterFromInput(text, 'ml'), text).toBeNull()
  })
  for (const unit of WATER_UNITS) it(`refuses empty, zero, negative, NaN, infinite and not-a-number input in ${unit}`, () => {
    for (const v of NOT_AMOUNTS) expect(waterFromInput(v, unit), `${String(v)} in ${unit}`).toBeNull()
  })
  it('refuses what is over the limit in both units, and the first amount past it', () => {
    expect(waterFromInput('100000', 'ml')).toBe(MAX)
    expect(waterFromInput('100001', 'ml')).toBeNull()
    expect(waterFromInput('3381.4', 'floz')).toBe(MAX)
    expect(waterFromInput('3381.5', 'floz')).toBeNull()   // 100003 mL
    for (const text of ['3382', '5000', '1e9', '1e300']) expect(waterFromInput(text, 'floz'), text).toBeNull()
  })
  it('refuses a fraction of a mL that rounds away to nothing', () => {
    for (const text of ['0.016', '0.01', '0.0000001']) expect(waterFromInput(text, 'floz'), text).toBeNull()
  })
  it('only ever gives an amount the model will store', () => {
    for (const unit of WATER_UNITS) for (const text of ['1', '2', '7', '8.5', '250', '500', '9999', '100000', '3381.4', '0.017', '0.5', '1.5']) {
      const ml = waterFromInput(text, unit)
      if (ml !== null) expect(() => water(ml), `${text} in ${unit}`).not.toThrow()
    }
  })
  it('waterNumber is the finite number a text is, and null for anything else', () => {
    expect(waterNumber('0')).toBe(0)
    expect(waterNumber(' 8.5 ')).toBe(8.5)
    expect(waterNumber(12)).toBe(12)
    for (const text of ['', 'abc', 'Infinity', '1e999', null, undefined]) expect(waterNumber(text), String(text)).toBeNull()
  })
})

describe('round trips over every amount the model can hold', () => {
  it('the text shown for a stored amount is a fixed point: typing it back shows the same text', () => {
    const bad = []
    for (let ml = 2; ml <= MAX; ml++) {   // 1 mL shows as 0, which is not an amount to type
      const text = waterFieldText(ml, 'floz')
      if (waterFieldText(waterFromInput(text, 'floz'), 'floz') !== text) bad.push(ml)
    }
    expect(bad).toEqual([])
  })
  it('the exact fl oz of any amount types back to that same whole mL', () => {
    const bad = []
    for (let ml = 1; ml <= MAX; ml++) if (waterFromInput(String(ml / ML_PER_FL_OZ), 'floz') !== ml) bad.push(ml)
    expect(bad).toEqual([])
  })
  it('an edit that changes nothing keeps the stored mL, for every amount, in both units', () => {
    for (const unit of WATER_UNITS) {
      const bad = []
      for (let ml = 1; ml <= MAX; ml++) if (waterEdit(ml, waterFieldText(ml, unit), unit) !== ml) bad.push(ml)
      expect(bad, unit).toEqual([])
    }
  })
  it('typing the shown text back as a new amount would have moved most amounts, which is why edits are compared', () => {
    let moved = 0
    for (let ml = 1; ml <= MAX; ml++) if (waterFromInput(waterFieldText(ml, 'floz'), 'floz') !== ml) moved++
    expect(moved).toBeGreaterThan(MAX / 2)
  })
})

describe('editing an amount', () => {
  it('a text that is the amount as shown changes nothing, however it is written', () => {
    expect(waterEdit(250, '8.5', 'floz')).toBe(250)
    expect(waterEdit(250, '8.50', 'floz')).toBe(250)
    expect(waterEdit(250, ' 8.5 ', 'floz')).toBe(250)
    expect(waterEdit(2000, '67.6', 'floz')).toBe(2000)   // 67.6 fl oz alone would be 1999 mL
    expect(waterEdit(250, '250', 'ml')).toBe(250)
    expect(waterEdit(250, '250.0', 'ml')).toBe(250)
    expect(waterEdit(1, '0', 'floz')).toBe(1)   // 1 mL shows as 0
  })
  it('a different text is the amount it says', () => {
    expect(waterEdit(250, '9', 'floz')).toBe(266)
    expect(waterEdit(250, '8.4', 'floz')).toBe(248)
    expect(waterEdit(250, '8.49', 'floz')).toBe(251)
    expect(waterEdit(250, '300', 'ml')).toBe(300)
    expect(waterEdit(undefined, '8', 'floz')).toBe(237)   // no amount before it
    expect(waterEdit(null, '300', 'ml')).toBe(300)
  })
  for (const unit of WATER_UNITS) it(`a text that is no amount is refused in ${unit}, whatever the amount was`, () => {
    for (const v of NOT_AMOUNTS) expect(waterEdit(250, v, unit), `${String(v)} in ${unit}`).toBeNull()
    expect(waterEdit(250, String(MAX + 1), 'ml')).toBeNull()
  })
  it('goes through the model as a plain mL change, and a no-op edit leaves the entry byte for byte', () => {
    for (const ml of [1, 2, 14, 237, 250, 251, 252, 355, 473, 500, 750, 1000, 1500, 2000, 2500, 3000, 99999, MAX]) {
      const S = {}
      const entry = water(ml)
      addWater(S, entry)
      const before = JSON.stringify(S)
      const next = waterEdit(ml, waterFieldText(ml, 'floz'), 'floz')
      if (next !== ml) changeWater(S, entry.id, { ml: next })
      expect(JSON.stringify(S), `${ml} mL`).toBe(before)
    }
    const S = {}
    const entry = water(250)
    addWater(S, entry)
    changeWater(S, entry.id, { ml: waterEdit(250, '9', 'floz') })
    expect(S.hydrationEntries[0]).toEqual({ ...entry, ml: 266 })
  })
})

describe('what the input fields accept', () => {
  it('whole mL from 1 in an mL field, any decimal from 0.02 to 3381.4 in a fl oz field', () => {
    expect(waterBounds('ml')).toEqual({ min: 1, max: MAX, step: 1, inputMode: 'numeric' })
    expect(waterBounds('floz')).toEqual({ min: 0.02, max: 3381.4, step: 'any', inputMode: 'decimal' })
    expect(waterBounds('anything else')).toEqual(waterBounds('ml'))
  })
  it('lies outside them for everything the model refuses, so the field can say why', () => {
    const inside = (v, b) => v >= b.min && v <= b.max && (b.step === 'any' || Number.isInteger(v))
    for (const unit of WATER_UNITS) {
      const b = waterBounds(unit)
      const samples = [-5, -0.01, 0, 0.001, 0.0169, 0.016, 0.0199, 0.02, 0.5, 1, 1.5, 2, 99999.5, 100000, 100000.5, 100001, 3381.4, 3381.41, 3381.5, 3382, 1e6]
      for (let v = 0; v < 120; v += 0.0137) samples.push(v)
      for (let v = 3300; v < 3500; v += 0.0173) samples.push(v)
      for (let v = 99900; v < 100100; v += 0.37) samples.push(v)
      const silent = samples.filter(v => waterFromInput(String(v), unit) === null && inside(v, b))
      expect(silent, unit).toEqual([])
    }
  })
})

describe('the unit and the stored amounts stay apart', () => {
  it('a day, its total and an undo read the same in either unit: only the display changes', () => {
    const S = {}
    const a = water(250), b = water(500), other = water(330, '2026-11-29')
    for (const e of [a, b, other]) addWater(S, e)
    deleteWater(S, b.id)
    undoWater(S, b.id)
    const before = JSON.stringify(S)
    for (const unit of WATER_UNITS) {
      expect(dailyWater(S, DAY).ml).toBe(750)
      expect(dailyWater(S, '2026-11-29').ml).toBe(330)
      expect(waterFieldText(dailyWater(S, DAY).ml, unit)).toBe(unit === 'floz' ? '25.4' : '750')
      expect(Object.keys(waterDays(S)).sort()).toEqual(['2026-11-29', DAY])
    }
    expect(JSON.stringify(S)).toBe(before)
  })
})

describe('syncing the setting', () => {
  // What the store's update() does to a copy: the producer changes it, then every change is stamped.
  const edit = (S, fn, wall) => { const next = clone(S); fn(next); next._ts = stampChange(S, next, wall); return next }
  // A profile with a 250 mL entry the way the store holds one, stamped when it was added, and a goal.
  const sip = water(250)
  const initial = { _ts: 500, unit: 'kg', workouts: [], routines: [], waterUnit: 'ml', waterGoalMl: 2000 }
  const base = () => edit(initial, s => { s.hydrationEntries = [clone(sip)] }, 900)

  it('is stamped like any setting: only the unit lands in `edited`, never the goal or the entries', () => {
    const prev = base()
    const next = edit(prev, s => { s.waterUnit = 'floz' }, 5000)
    expect(next.edited).toEqual({ waterUnit: 5000 })
    expect(next.waterGoalMl).toBe(2000)
    expect(next.hydrationEntries).toEqual(prev.hydrationEntries)
  })
  it('two devices, the unit on one and a rest time on the other: both hold, in either order', () => {
    const phone = edit(base(), s => { s.waterUnit = 'floz' }, 5000)
    const desk = edit(base(), s => { s.restSec = 120 }, 6000)
    for (const merged of [mergeStates(phone, desk), mergeStates(desk, phone)]) {
      expect(merged.waterUnit).toBe('floz')
      expect(merged.restSec).toBe(120)
      expect(merged.waterGoalMl).toBe(2000)
      expect(merged.hydrationEntries).toEqual(base().hydrationEntries)
    }
  })
  it('when both devices chose, the choice made last wins, in either order', () => {
    const early = edit(base(), s => { s.waterUnit = 'floz' }, 5000)
    const back = edit(edit(base(), s => { s.waterUnit = 'floz' }, 3000), s => { s.waterUnit = 'ml' }, 7000)
    for (const merged of [mergeStates(early, back), mergeStates(back, early)]) expect(merged.waterUnit).toBe('ml')
    const late = edit(base(), s => { s.waterUnit = 'floz' }, 9000)
    for (const merged of [mergeStates(late, back), mergeStates(back, late)]) expect(merged.waterUnit).toBe('floz')
  })
  it('a copy that never knew the setting does not undo it, even when it is the newer copy', () => {
    const phone = edit(base(), s => { s.waterUnit = 'floz' }, 5000)
    const old = clone(base())
    delete old.waterUnit
    old.restSec = 100
    old._ts = 8000
    for (const merged of [mergeStates(phone, old), mergeStates(old, phone)]) {
      expect(merged.waterUnit).toBe('floz')
      expect(merged.restSec).toBe(100)
    }
  })

  it('the server stamps it for a writer that does not stamp, as the app stamps its own change', () => {
    const cur = { ...base(), _rev: 3 }
    const sent = clone(cur)
    sent.waterUnit = 'floz'
    const stored = server.stampPut(clone(cur), sent, { overRead: true, now: 5000 })
    expect(stored.waterUnit).toBe('floz')
    expect(Object.keys(stored.edited)).toEqual(['waterUnit'])
    expect(stored.waterGoalMl).toBe(2000)
    expect(stored.hydrationEntries).toEqual(cur.hydrationEntries)
    const app = edit(cur, s => { s.waterUnit = 'floz' }, 5000)
    expect(Object.keys(app.edited)).toEqual(Object.keys(stored.edited))
  })
  it('the server keeps the unit for a writer from before the setting, and for a copy that missed the change', () => {
    const cur = { ...edit(base(), s => { s.waterUnit = 'floz' }, 5000), _rev: 4 }
    const older = clone(base())
    delete older.waterUnit
    older.restSec = 91
    const unaware = server.stampPut(clone(cur), older, { overRead: true, now: 9000 })
    expect(unaware.waterUnit).toBe('floz')
    expect(unaware.restSec).toBe(91)
    // A phone back from a dead spot sends the unit it last read, with the record of stamps it last read.
    const stale = clone(base())
    stale.edited = { restSec: 10 }
    stale.restSec = 92
    const kept = server.stampPut(clone(cur), stale, { overRead: true, now: 9000 })
    expect(kept.waterUnit).toBe('floz')
    expect(kept.restSec).toBe(92)
  })
  it('what the server stamped holds in the app\'s merge', () => {
    const cur = { ...base(), _rev: 3 }
    const sent = clone(cur)
    sent.waterUnit = 'floz'
    const stored = server.stampPut(clone(cur), sent, { overRead: true, now: 5000 })
    const other = edit(base(), s => { s.restSec = 150 }, 4000)
    for (const merged of [mergeStates(stored, other), mergeStates(other, stored)]) {
      expect(merged.waterUnit).toBe('floz')
      expect(merged.restSec).toBe(150)
    }
  })
})
