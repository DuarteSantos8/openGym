import { expect, test } from 'vitest'
import { createEntry } from './entry.js'
import { dailyTotals, mealTotals, optionalTotals, weekTotals } from './diary.js'
import { dayRows, dayTotalsFor, nutrientsOf, removeFood, restoreFood } from '../nutrition-diary.js'
import { nutritionOf } from '../../../../api/coach/core/context.js'

const now = new Date('2026-11-18T12:00:00Z')
const day = '2026-11-18'
const canonical = patch => createEntry({ label: 'Oats', day, meal: 'breakfast', ...patch }, { now, timeZone: 'UTC' })
const legacy = (patch = {}) => ({ d: day, meal: 'breakfast', name: 'Oats', amount: 25, basis: 'g',
  per100: { kcal: 10, proteinG: 0.4, carbohydrateG: 0.2, fatG: null }, _ts: 1, ...patch })
const values = totals => Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v.value]))

test('all nutrition surfaces count both diaries at the same precision without changing saved records', () => {
  const first = canonical({ energyKcal: 100.125, proteinG: 1.024, carbohydrateG: 2.111, fatG: 0, fiberG: 1.25 })
  const second = canonical({ meal: 'snack', energyKcal: 0.125, proteinG: 0.024, fatG: 0.5 })
  // IDs from different collections, and identical labels, are independent entries.
  const S = { nutritionEntries: [first, second], foodLog: { [first.id]: legacy() } }
  const before = structuredClone(S)
  expect(dailyTotals(S, day)).toEqual({
    energyKcal: { value: 102.75, unknown: 0 }, proteinG: { value: 1.148, unknown: 0 },
    carbohydrateG: { value: 2.161, unknown: 1 }, fatG: { value: 0.5, unknown: 1 },
  })
  expect(dayTotalsFor(S, day)).toEqual({ kcal: 102.75, proteinG: 1.148, carbohydrateG: 2.161, fatG: 0.5,
    entries: 3, missing: { kcal: 0, proteinG: 0, carbohydrateG: 1, fatG: 1 } })
  expect(nutritionOf(S, +now)).toEqual([{ d: day, kcal: 102.75, proteinG: 1.148, carbohydrateG: 2.161, fatG: 0.5, entries: 3, unknown: 2 }])
  expect(dayRows(S, day)).toHaveLength(3)
  expect(nutrientsOf(dayRows(S, day)[0]).kcal).toBe(100.125)
  expect(mealTotals(S, day, 'breakfast').energyKcal).toEqual({ value: 102.625, unknown: 0 })
  expect(optionalTotals(S, day)).toEqual({ fiberG: { value: 1.25, unknown: 2 } })
  expect(S).toEqual(before)
})

test('the week includes legacy-only days and averages only days that know each nutrient', () => {
  const S = { nutritionEntries: [canonical({ energyKcal: 200, proteinG: 20 })], foodLog: {
    monday: legacy({ d: '2026-11-16', amount: 100, per100: { kcal: 100, proteinG: null } }),
    tuesday: legacy({ d: '2026-11-17', per100: null }),
  } }
  const week = weekTotals(S, day)
  expect(week.loggedDays).toBe(3)
  expect(week.days.map(d => d.entries)).toEqual([1, 1, 1, 0, 0, 0, 0])
  expect(week.averages).toMatchObject({ energyKcal: { value: 150, unknown: 1 }, proteinG: { value: 20, unknown: 2 } })
  expect(week.days[3].totals).toBeNull()
})

test('unreadable canonical rows and legacy rows without labels of nutrients stay unknown everywhere', () => {
  const S = { nutritionEntries: [
    canonical({ energyKcal: 100, proteinG: 10, carbohydrateG: 20, fatG: 2 }),
    { id: 'future-row', schemaVersion: 99, day, label: { opaque: true }, energyKcal: 999 },
    { id: 'undated-row', schemaVersion: 99, day: '2026-99-99', energyKcal: 999 },
  ], foodLog: {
    noNumbers: legacy({ per100: null }),
    whitespace: legacy({ per100: { kcal: ' ', proteinG: '', carbohydrateG: null, fatG: undefined } }),
    invalid: legacy({ per100: { kcal: 9999 } }),
    removed: { _ts: 10 },
    badBasis: legacy({ basis: 'oz' }),
    noName: legacy({ name: '' }),
  } }
  const before = structuredClone(S)
  expect(dailyTotals(S, day)).toEqual({
    energyKcal: { value: 100, unknown: 3 }, proteinG: { value: 10, unknown: 3 },
    carbohydrateG: { value: 20, unknown: 3 }, fatG: { value: 2, unknown: 3 },
  })
  const card = dayTotalsFor(S, day)
  expect(card).toEqual({ kcal: 100, proteinG: 10, carbohydrateG: 20, fatG: 2, entries: 4,
    missing: { kcal: 3, proteinG: 3, carbohydrateG: 3, fatG: 3 } })
  expect(nutritionOf(S, +now)).toEqual([{ d: day, kcal: 100, proteinG: 10, carbohydrateG: 20, fatG: 2, entries: 4, unknown: 3 }])
  expect(dayRows(S, day)).toHaveLength(4)
  expect(S).toEqual(before)
})

test('canonical tombstones and legacy stamped removals change the same totals, and Undo restores them', () => {
  const a = canonical({ energyKcal: 10 }), b = canonical({ energyKcal: 20 })
  const old = legacy({ amount: 100, per100: { kcal: 30 } })
  const S = { nutritionEntries: [a, b], deleted: { nutritionEntries: { [a.id]: 10, [b.id]: -10 } }, foodLog: { old } }
  expect(values(dailyTotals(S, day)).energyKcal).toBe(50)
  removeFood(S, 'old', 20)
  expect(dayTotalsFor(S, day).kcal).toBe(20)
  expect(nutritionOf(S, +now)[0].kcal).toBe(20)
  restoreFood(S, 'old', old, 30)
  expect(dayTotalsFor(S, day).kcal).toBe(50)
  expect(nutritionOf(S, +now)[0].kcal).toBe(50)
  expect(S.nutritionEntries).toEqual([a, b])
})
