import { expect, test } from 'vitest'
import { createEntry } from './entry.js'
import { sourceFingerprint } from './food-source.js'
import { addEntry, changeEntry, copyEntry, deleteEntry, undoEntry, diaryDays, dailyTotals, mealTotals, optionalTotals, weekTotals, foodSuggestions } from './diary.js'
import { stampChange, mergeStates, visibleOptionalEntries } from '../sync-merge.js'
const ctx = { now: new Date('2026-11-14T10:00:00Z'), timeZone: 'UTC' }
const food = (patch = {}) => createEntry({ label: 'Oats', day: '2026-11-14', meal: 'breakfast', ...patch }, ctx)
const change = (prev, fn, at = 100) => { const s = structuredClone(prev); fn(s); s._ts = stampChange(prev, s, at); return s }
test('totals sum only supported known numbers and count missing per nutrient', () => {
  const S = { nutritionEntries: [food({ energyKcal: 0, proteinG: 1.234 }), food({ energyKcal: 100, proteinG: 2.345 }), food(), { id: 'future', schemaVersion: 99, day: '2026-11-14', energyKcal: 999 }] }
  expect(dailyTotals(S, '2026-11-14')).toMatchObject({ energyKcal: { value: 100, unknown: 2 }, proteinG: { value: 3.579, unknown: 2 }, fatG: { value: 0, unknown: 4 } })
  expect(diaryDays(S)['2026-11-14']).toHaveLength(4)
})
test('delete retains payload by id; totals and suggestions never use hidden rows; undo keeps field clocks', () => {
  const a = food({ energyKcal: 80 }), b = food({ label: 'Pear', energyKcal: 30 })
  const start = change({}, s => { addEntry(s, a); addEntry(s, b) })
  const removed = change(start, s => deleteEntry(s, a.id), 200)
  expect(removed.nutritionEntries).toHaveLength(2)
  expect(dailyTotals(removed, a.day).energyKcal.value).toBe(30)
  expect(foodSuggestions(removed).map(x => x.label)).toEqual(['Pear'])
  const other = change(start, s => changeEntry(s, a.id, { proteinG: 7 }), 300)
  const joined = mergeStates(removed, other)
  const restored = change(joined, s => undoEntry(s, a.id, [other]), 400)
  expect(visibleOptionalEntries(restored, 'nutritionEntries')).toHaveLength(2)
  expect(restored.nutritionEntries.find(e => e.id === a.id)).toMatchObject({ proteinG: 7, _f: joined.nutritionEntries.find(e => e.id === a.id)._f })
  expect(restored.deleted.nutritionEntries[a.id]).toBeLessThan(0)
})
test('recent/frequent are derived, deterministic, bounded and exclude future records', () => {
  const S = { nutritionEntries: [food(), food(), food({ label: 'Pear' }), { id: 'future', schemaVersion: 99, label: 'Future' }] }
  expect(foodSuggestions(S, { order: 'frequent', query: 'oa' }).map(x => x.label)).toEqual(['Oats'])
  expect(foodSuggestions(S, { limit: 1 })).toHaveLength(1)
})
test('no-op actions do not materialize the collection in a legacy profile', () => {
  const S = { workouts: [] }; const before = JSON.stringify(S)
  deleteEntry(S, 'missing'); undoEntry(S, 'missing'); changeEntry(S, 'missing', { label: 'x' })
  expect(JSON.stringify(S)).toBe(before)
})
test('invalid or missing days are visible as undated, without refiling records or inflating daily unknowns', () => {
  const rows = [
    { ...food(), schemaVersion: 2, day: '2026-99-99' },
    { ...food(), day: undefined },
    { ...food(), schemaVersion: 2, day: '2026-11-14' },
  ]
  const S = { nutritionEntries: rows }, before = JSON.stringify(S)
  expect(diaryDays(S)['']).toEqual(rows.slice(0, 2))
  expect(diaryDays(S)['2026-11-14']).toEqual([rows[2]])
  expect(dailyTotals(S, '2026-11-14').energyKcal.unknown).toBe(1)
  expect(dailyTotals(S, '2026-11-15').energyKcal.unknown).toBe(0)
  expect(JSON.stringify(S)).toBe(before)
})
test('invalid persisted serving stays opaque, unknown in totals and absent from suggestions', () => {
  const row = { ...food({ proteinG: 0.024 }), serving: { label: 'portion', size: -10, unit: 'oz' } }
  const S = { nutritionEntries: [row] }, before = JSON.stringify(S)
  expect(dailyTotals(S, row.day).proteinG).toEqual({ value: 0, unknown: 1 })
  expect(foodSuggestions(S)).toEqual([])
  expect(JSON.stringify(S)).toBe(before)
})
test('meal totals are the day rows of one meal, with the same unknown counts', () => {
  const S = { nutritionEntries: [
    food({ meal: 'breakfast', energyKcal: 100, proteinG: 5 }),
    food({ meal: 'breakfast', energyKcal: 50 }),
    food({ meal: 'lunch', energyKcal: 200, proteinG: 7 }),
    food({ meal: 'snack', energyKcal: 10 }),
    { ...food({ energyKcal: 5 }), meal: undefined },
  ] }
  expect(mealTotals(S, '2026-11-14', 'breakfast')).toEqual({
    energyKcal: { value: 150, unknown: 0 },
    proteinG: { value: 5, unknown: 1 },
    carbohydrateG: { value: 0, unknown: 2 },
    fatG: { value: 0, unknown: 2 },
  })
  expect(mealTotals(S, '2026-11-14', 'lunch')).toMatchObject({ energyKcal: { value: 200, unknown: 0 }, proteinG: { value: 7, unknown: 0 } })
  // A meal nobody logged is zero known intake, not an unknown one.
  expect(mealTotals(S, '2026-11-14', 'dinner')).toEqual({ energyKcal: { value: 0, unknown: 0 }, proteinG: { value: 0, unknown: 0 }, carbohydrateG: { value: 0, unknown: 0 }, fatG: { value: 0, unknown: 0 } })
  // An entry that names no meal is filed as a snack, like the diary list files it.
  expect(mealTotals(S, '2026-11-14', 'snack').energyKcal).toEqual({ value: 15, unknown: 0 })
  expect(dailyTotals(S, '2026-11-14').energyKcal).toEqual({ value: 365, unknown: 0 })
})
test('the week averages over the logged days only and never calls an empty day zero', () => {
  const S = { nutritionEntries: [
    food({ day: '2026-11-16', energyKcal: 100, proteinG: 10 }),
    food({ day: '2026-11-18', energyKcal: 300 }),
  ] }
  const week = weekTotals(S, '2026-11-18')
  expect(week.weekStart).toBe('2026-11-16')
  expect(week.days.map(d => d.day)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'])
  expect(week.days.map(d => d.logged)).toEqual([true, false, true, false, false, false, false])
  expect(week.days[1].totals).toBeNull()
  expect(week.days[1].entries).toBe(0)
  expect(week.loggedDays).toBe(2)
  // 100 + 300 over the two logged days, not over the seven days of the week.
  expect(week.averages.energyKcal).toEqual({ value: 200, unknown: 0 })
  // The entry without a protein value is still missing, and is counted once. The day that knows
  // no protein at all is left out of the protein average: it is not a day of zero protein.
  expect(week.averages.proteinG).toEqual({ value: 10, unknown: 1 })
})
test('a nutrient is averaged over the logged days that know it', () => {
  const S = { nutritionEntries: [
    food({ day: '2026-11-16', energyKcal: 100, proteinG: 10 }),
    food({ day: '2026-11-18', energyKcal: 300 }),
  ] }
  const week = weekTotals(S, '2026-11-18')
  // Both days know the energy: 100 and 300 over two days.
  expect(week.averages.energyKcal).toEqual({ value: 200, unknown: 0 })
  // Only the first day knows the protein, so the average is that day's protein, not half of it.
  expect(week.averages.proteinG).toEqual({ value: 10, unknown: 1 })
  // A nutrient no logged day knows has no average, only the count of what is missing.
  expect(week.averages.fatG).toEqual({ value: 0, unknown: 2 })
})
test('the optional totals of a day show only what an entry knows, and count those that do not', () => {
  const S = { nutritionEntries: [
    food({ meal: 'breakfast', fiberG: 5, sodiumMg: 100 }),
    food({ meal: 'lunch', sugarsG: 2 }),
  ] }
  expect(optionalTotals(S, '2026-11-14')).toEqual({
    fiberG: { value: 5, unknown: 1 }, sodiumMg: { value: 100, unknown: 1 }, sugarsG: { value: 2, unknown: 1 },
  })
  // A day where no entry knows one keeps it out of the totals.
  expect(optionalTotals(S, '2026-11-15')).toEqual({})
  // One meal of a day: the meal's own entries.
  expect(optionalTotals(S, '2026-11-14', 'lunch')).toEqual({ sugarsG: { value: 2, unknown: 0 } })
  expect(optionalTotals(S, '2026-11-14', 'dinner')).toEqual({})
})
test('the week starts on the profile weekday, or on the day it is given', () => {
  const S = { weekStart: 0, nutritionEntries: [food({ day: '2026-11-18', energyKcal: 100 })] }
  expect(weekTotals(S, '2026-11-18').weekStart).toBe('2026-11-15')
  expect(weekTotals(S, '2026-11-18', '2026-11-14').weekStart).toBe('2026-11-14')
  expect(weekTotals(S, '2026-11-18', 1).weekStart).toBe('2026-11-16')
  expect(weekTotals(S, 'nonsense').days).toEqual([])
  expect(weekTotals(S, 'nonsense').averages).toBeNull()
  expect(weekTotals({ nutritionEntries: [] }, '2026-11-18').loggedDays).toBe(0)
  expect(weekTotals({ nutritionEntries: [] }, '2026-11-18').averages).toBeNull()
})
const snapshot = () => ({ source: 'open-food-facts', externalId: '012345678905', label: 'Oats', per100: { basis: 'g', energyKcal: 200, proteinG: 10 }, fetchedAt: '2026-11-14T10:00:00Z', attribution: { text: 'Contains information from Open Food Facts, available under the Open Database License (ODbL).', license: 'ODbL-1.0' } })
const sourced = (patch = {}) => {
  const p = snapshot()
  return createEntry({ label: 'Oats', day: '2026-11-14', meal: 'breakfast', amount: 100, unit: 'g', energyKcal: 200, proteinG: 10, ...patch }, { ...ctx, source: p.source, externalId: p.externalId, contentFingerprint: sourceFingerprint(p), sourceSnapshot: p })
}
test('a copy is a new entry of its own: same nutrients, same source, another day and meal', () => {
  const entry = sourced()
  const S = { nutritionEntries: [entry] }
  const copy = copyEntry(S, entry.id, { day: '2026-11-15', meal: 'dinner' })
  expect(copy.id).not.toBe(entry.id)
  expect(copy).toMatchObject({ day: '2026-11-15', meal: 'dinner', label: 'Oats', amountG: 100, energyKcal: 200, proteinG: 10, source: 'open-food-facts', externalId: '012345678905', contentFingerprint: entry.contentFingerprint, timeZone: entry.timeZone })
  // The source is kept as it was, and the copy owns its own copy of it.
  expect(copy.sourceSnapshot).toEqual(entry.sourceSnapshot)
  expect(copy.sourceSnapshot).not.toBe(entry.sourceSnapshot)
  // Nothing was written: the copy is made, not filed.
  expect(S.nutritionEntries).toEqual([entry])
})
test('a copy keeps what it does not know unknown, and a serving stays a serving', () => {
  const plain = food({ amount: 100, unit: 'g', energyKcal: 200 })
  const copy = copyEntry({ nutritionEntries: [plain] }, plain.id, { day: '2026-11-15', meal: 'snack' })
  expect(copy).not.toHaveProperty('proteinG')
  expect(copy.amountG).toBe(100)
  const serving = food({ amount: 1.5, unit: 'serving', servingLabel: 'bowl', servingSize: 200, servingUnit: 'g', energyKcal: 300 })
  const served = copyEntry({ nutritionEntries: [serving] }, serving.id, { day: '2026-11-15', meal: 'snack' })
  expect(served).toMatchObject({ amountG: 300, serving: { label: 'bowl', count: 1.5, size: 200, unit: 'g' }, energyKcal: 300 })
})
test('a copy keeps the optional nutrients too: fiber, sugars and sodium', () => {
  const entry = food({ amount: 100, unit: 'g', energyKcal: 200, fiberG: 10, sugarsG: 1, sodiumMg: 5 })
  const copy = copyEntry({ nutritionEntries: [entry] }, entry.id, { day: '2026-11-15', meal: 'snack' })
  expect(copy).toMatchObject({ energyKcal: 200, fiberG: 10, sugarsG: 1, sodiumMg: 5 })
  // A nutrient the entry does not know stays unknown, never a zero.
  const plain = food({ amount: 100, unit: 'g', energyKcal: 200 })
  const thin = copyEntry({ nutritionEntries: [plain] }, plain.id, { day: '2026-11-15', meal: 'snack' })
  expect(thin).not.toHaveProperty('fiberG')
})

test('a copy needs a real day, a real meal and an entry that is there', () => {
  const entry = food({ energyKcal: 200 })
  const S = { nutritionEntries: [entry] }
  expect(() => copyEntry(S, entry.id, { day: '2026-02-30', meal: 'dinner' })).toThrow()
  expect(() => copyEntry(S, entry.id, { day: '', meal: 'dinner' })).toThrow()
  expect(() => copyEntry(S, entry.id, { day: '2026-11-15', meal: 'brunch' })).toThrow()
  expect(() => copyEntry(S, 'missing', { day: '2026-11-15', meal: 'dinner' })).toThrow()
  // A removed entry is not there to copy.
  const removed = { nutritionEntries: [entry], deleted: { nutritionEntries: { [entry.id]: 5 } } }
  expect(() => copyEntry(removed, entry.id, { day: '2026-11-15', meal: 'dinner' })).toThrow()
})
test('the user-edited flag travels with the entry through a merge and the saved copy', () => {
  const entry = sourced()
  const start = change({}, s => { addEntry(s, entry) })
  const edited = change(start, s => changeEntry(s, entry.id, { energyKcal: 250 }), 200)
  expect(edited.nutritionEntries[0].editedFromSource).toBe(true)
  const other = change(start, s => changeEntry(s, entry.id, { label: 'Oats (bought)' }), 300)
  const merged = mergeStates(edited, other)
  const row = visibleOptionalEntries(merged, 'nutritionEntries')[0]
  expect(row.editedFromSource).toBe(true)
  expect(row.sourceSnapshot).toEqual(entry.sourceSnapshot)
  // The saved copy keeps it too.
  expect(JSON.parse(JSON.stringify(edited)).nutritionEntries[0].editedFromSource).toBe(true)
})
