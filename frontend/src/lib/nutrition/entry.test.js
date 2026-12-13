import { describe, expect, test } from 'vitest'
import { createEntry, editEntry, servingAmount, normalizeEntry, rescaledNutrients, nutrientChanged, OPTIONAL_NUTRIENTS } from './entry.js'
import { sourceFingerprint } from './food-source.js'
import { dailyTotals } from './diary.js'
import oldEntry from '../__fixtures__/contracts/nutrition-entry.json'

const context = { now: new Date('2026-11-14T10:00:00Z'), timeZone: 'Europe/Lisbon' }
const input = { label: ' Oats ', day: '2026-11-14', meal: 'breakfast', energyKcal: '0' }
test('creates a bounded snapshot with a fresh UUID, explicit zero and missing unknowns', () => {
  const e = createEntry(input, context)
  expect(e.id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i)
  expect(e).toMatchObject({ schemaVersion: 1, label: 'Oats', source: 'manual', createdBy: 'manual', day: '2026-11-14', timeZone: 'Europe/Lisbon', energyKcal: 0 })
  expect(e).not.toHaveProperty('proteinG')
  expect(createEntry(input, context).id).not.toBe(e.id)
})
describe('units never invent density', () => {
  test.each([
    [{ amount: 12.34567, unit: 'g' }, { amountG: 12.346 }],
    [{ amount: 250, unit: 'mL' }, { amountMl: 250 }],
    [{ amount: 1.5, unit: 'serving', servingLabel: 'cup', servingSize: 200, servingUnit: 'mL' }, { amountMl: 300, serving: { label: 'cup', count: 1.5, size: 200, unit: 'mL' } }],
    [{ amount: 2, unit: 'serving', servingLabel: 'slice', servingSize: 30, servingUnit: 'g' }, { amountG: 60, serving: { label: 'slice', count: 2, size: 30, unit: 'g' } }],
    [{ amount: '', unit: 'g' }, {}],
  ])('%j', (given, want) => expect(servingAmount(given)).toEqual(want))
})
test.each([-1, NaN, Infinity, 'no', 1e12, true])('rejects invalid nutrient %s', energyKcal => {
  expect(() => createEntry({ ...input, energyKcal }, context)).toThrow()
})
test.each([
  { label: '' }, { day: '2026-02-30' }, { meal: 'anything' }, { amount: -1 },
  { amount: 3, unit: 'oz' }, { amount: 1e6, unit: 'serving', servingSize: 1e6, servingUnit: 'g', servingLabel: 'x' },
])('rejects invalid entry %j', patch => expect(() => createEntry({ ...input, ...patch }, context)).toThrow())
test('edit preserves provenance, identity, filing and opaque fields; nutrient amounts do not scale', () => {
  const e = { ...createEntry({ ...input, amount: 100, unit: 'g' }, { ...context, source: 'open-food-facts', externalId: 'off:123', contentFingerprint: 'sha256:' + 'a'.repeat(64) }), future: 9 }
  const next = editEntry(e, { label: 'Corrected', amount: 200, unit: 'g', proteinG: '', source: 'manual', day: '2027-01-01' })
  expect(next).toMatchObject({ id: e.id, source: 'open-food-facts', externalId: 'off:123', contentFingerprint: e.contentFingerprint, day: e.day, timeZone: e.timeZone, createdAt: e.createdAt, amountG: 200, energyKcal: 0, future: 9 })
  expect(next).not.toHaveProperty('proteinG')
  expect(e.label).toBe('Oats')
})
test('future versions stay opaque on read and cannot be edited', () => {
  const e = { id: 'opaque', schemaVersion: 99, label: { future: true }, energyKcal: 'future' }
  expect(normalizeEntry(e)).toEqual({ supported: false, entry: e })
  expect(() => editEntry(e, { label: 'x' })).toThrow()
})
test('canonical validation rejects invalid UUID, version and timezone without rewriting reads', () => {
  const e = createEntry(input, context)
  expect(normalizeEntry(e)).toEqual({ supported: true, entry: e })
  for (const patch of [{ id: 'bad' }, { schemaVersion: 0 }, { timeZone: 'Invalid/Zone' }, { proteinG: -1 }]) {
    expect(normalizeEntry({ ...e, ...patch }).supported).toBe(false)
  }
})
test('date-only entry has no fabricated instant', () => {
  expect(createEntry({ ...input, day: '2026-11-12' }, context)).not.toHaveProperty('occurredAt')
})
test.each([
  { serving: { label: 'portion', size: -10, unit: 'oz' } },
  { serving: { label: 'portion', count: null, size: 100, unit: 'g' } },
  { serving: { label: 'portion', count: '1', size: 100, unit: 'g' }, amountG: 100 },
  { serving: { label: 'portion', count: 1, size: '100', unit: 'g' }, amountG: 100 },
  { serving: { label: 'portion', count: 1, size: 0, unit: 'g' }, amountG: 0 },
  { serving: { label: '', count: 1, size: 100, unit: 'g' }, amountG: 100 },
  { serving: { label: 'portion', count: 1, size: 100, unit: 'oz' } },
  { serving: { label: 'portion', count: 1, size: 100, unit: 'g' } },
  { serving: { label: 'portion', count: 1, size: 100, unit: 'g' }, amountG: 99 },
  { serving: null }, { serving: false }, { serving: [] },
])('persisted malformed serving is unsupported without rewriting: %j', patch => {
  const e = { ...createEntry(input, context), ...patch }
  const before = structuredClone(e)
  expect(normalizeEntry(e)).toEqual({ supported: false, entry: before })
  expect(e).toEqual(before)
})
test.each([
  { createdAt: 123 }, { createdAt: '2026-02-30T10:00:00.000Z' }, { createdAt: 'yesterday' },
  { occurredAt: null }, { occurredAt: '2026-11-14' }, { occurredAt: '2026-11-14T25:00:00Z' },
  { createdBy: {} }, { createdBy: 'unknown-kind' }, { source: [] }, { source: '' },
  { externalId: 123 }, { contentFingerprint: 'sha256:no' }, { idempotencyKey: {} },
])('present malformed provenance is unsupported: %j', patch => {
  const e = { ...createEntry(input, context), ...patch }, before = structuredClone(e)
  expect(normalizeEntry(e)).toEqual({ supported: false, entry: before })
  expect(e).toEqual(before)
})
test('legacy missing creation/provenance stays unknown, never invented on read or edit', () => {
  const e = createEntry(input, context)
  for (const k of ['createdAt', 'createdBy', 'source', 'occurredAt']) delete e[k]
  expect(normalizeEntry(e)).toEqual({ supported: true, entry: e })
  const edited = editEntry(e, { proteinG: 0.024 })
  for (const k of ['createdAt', 'createdBy', 'source', 'occurredAt']) expect(edited).not.toHaveProperty(k)
})
const source = () => ({ source: 'open-food-facts', externalId: '012345678905', label: 'Oats', per100: { basis: 'g', energyKcal: 200, proteinG: 10 }, fetchedAt: '2026-11-14T10:00:00Z', attribution: { text: 'Contains information from Open Food Facts, available under the Open Database License (ODbL).', license: 'ODbL-1.0' } })
const sourced = () => {
  const p = source()
  return createEntry({ ...input, amount: 100, unit: 'g', energyKcal: 200 }, { ...context, source: p.source, externalId: p.externalId, contentFingerprint: sourceFingerprint(p), sourceSnapshot: p })
}
test('changing the totals of a sourced entry marks it as the person\'s, and leaves the source alone', () => {
  const e = sourced()
  const before = structuredClone(e.sourceSnapshot)
  const edited = editEntry(e, { energyKcal: 250 })
  expect(edited.editedFromSource).toBe(true)
  expect(edited.sourceSnapshot).toEqual(e.sourceSnapshot)
  expect(normalizeEntry(edited).supported).toBe(true)
  // The entry that was edited is untouched: the source stays as it was saved.
  expect(e.editedFromSource).toBeUndefined()
  expect(e.energyKcal).toBe(200)
  expect(e.sourceSnapshot).toEqual(before)
  // A name, an amount or the same number again is not a change of the totals.
  expect(editEntry(e, { label: 'Oats (bought)' }).editedFromSource).toBeUndefined()
  expect(editEntry(e, { amount: 200, unit: 'g' }).editedFromSource).toBeUndefined()
  expect(editEntry(e, { energyKcal: 200 }).editedFromSource).toBeUndefined()
  // An entry without a source has nothing to drift from.
  const plain = createEntry({ ...input, energyKcal: 200 }, context)
  expect(editEntry(plain, { energyKcal: 250 }).editedFromSource).toBeUndefined()
})
test('reused food scales its totals with the amount, in the unit it was measured in', () => {
  const e = createEntry({ ...input, amount: 100, unit: 'g', energyKcal: 350, proteinG: 10 }, context)
  expect(rescaledNutrients(e, { amount: 200, unit: 'g' })).toEqual({ energyKcal: 700, proteinG: 20 })
  expect(rescaledNutrients(e, { amount: '50', unit: 'g' })).toEqual({ energyKcal: 175, proteinG: 5 })
  // Another unit has no density to scale with: nothing is scaled.
  expect(rescaledNutrients(e, { amount: 200, unit: 'mL' })).toBeNull()
  // Nothing to scale from.
  expect(rescaledNutrients(createEntry({ ...input, energyKcal: 200 }, context), { amount: 200, unit: 'g' })).toBeNull()
  // A value the entry does not know stays unknown: it never becomes a zero.
  const partial = createEntry({ ...input, amount: 100, unit: 'g', energyKcal: 200 }, context)
  expect(rescaledNutrients(partial, { amount: 200, unit: 'g' })).toEqual({ energyKcal: 400 })
  // Nothing to scale to.
  expect(rescaledNutrients(e, { amount: '', unit: 'g' })).toBeNull()
  expect(rescaledNutrients(e, { amount: -5, unit: 'g' })).toBeNull()
  // An amount of zero is an amount.
  expect(rescaledNutrients(e, { amount: 0, unit: 'g' })).toEqual({ energyKcal: 0, proteinG: 0 })
})
test('a serving scales with its count and with its size', () => {
  const serving = createEntry({ ...input, amount: 1, unit: 'serving', servingLabel: 'bowl', servingSize: 50, servingUnit: 'g', energyKcal: 200 }, context)
  expect(rescaledNutrients(serving, { amount: 2, unit: 'serving', servingSize: 50, servingUnit: 'g' })).toEqual({ energyKcal: 400 })
  expect(rescaledNutrients(serving, { amount: 1, unit: 'serving', servingSize: 100, servingUnit: 'g' })).toEqual({ energyKcal: 400 })
  expect(rescaledNutrients(serving, { amount: 1, unit: 'g' })).toBeNull()
  expect(rescaledNutrients(serving, { amount: 1, unit: 'serving', servingSize: '', servingUnit: 'g' })).toBeNull()
})
test('a serving measured in another unit scales nothing: grams and millilitres have no density between them', () => {
  const serving = createEntry({ ...input, amount: 1, unit: 'serving', servingLabel: 'bowl', servingSize: 50, servingUnit: 'g', energyKcal: 200 }, context)
  expect(rescaledNutrients(serving, { amount: 2, unit: 'serving', servingSize: 50, servingUnit: 'mL' })).toBeNull()
  expect(rescaledNutrients(serving, { amount: 1, unit: 'serving', servingSize: 100, servingUnit: 'mL' })).toBeNull()
  // A serving whose unit is not said is not known to be the same serving.
  expect(rescaledNutrients(serving, { amount: 2, unit: 'serving', servingSize: 50 })).toBeNull()
})
describe('the optional nutrients', () => {
  test('are kept when they are given, and stay unknown when they are not', () => {
    const e = createEntry({ ...input, fiberG: 5.5, sugarsG: 0, sodiumMg: 120 }, context)
    expect(e).toMatchObject({ fiberG: 5.5, sugarsG: 0, sodiumMg: 120 })
    const plain = createEntry(input, context)
    for (const k of OPTIONAL_NUTRIENTS) expect(plain).not.toHaveProperty(k)
    // A blank field is not a zero: the label did not say it.
    const blank = createEntry({ ...input, fiberG: '' }, context)
    expect(blank).not.toHaveProperty('fiberG')
  })
  test.each([-1, NaN, Infinity, 'no', 1e12])('rejects an impossible value %s', value => {
    expect(() => createEntry({ ...input, fiberG: value }, context)).toThrow()
    expect(() => createEntry({ ...input, sodiumMg: value }, context)).toThrow()
  })
  test('are edited like the other totals, and say the totals are the person own', () => {
    const e = createEntry({ ...input, fiberG: 5, sugarsG: 2 }, context)
    expect(editEntry(e, { fiberG: 6 })).toMatchObject({ fiberG: 6, sugarsG: 2 })
    expect(editEntry(e, { fiberG: 6 }).editedFromSource).toBeUndefined()
    const p = source()
    const sourced = createEntry({ ...input, fiberG: 5 }, { ...context, source: p.source, externalId: p.externalId, contentFingerprint: sourceFingerprint(p), sourceSnapshot: p })
    expect(editEntry(sourced, { fiberG: 6 }).editedFromSource).toBe(true)
    expect(editEntry(sourced, { label: 'Oats (bought)' }).editedFromSource).toBeUndefined()
  })
  test('scale with the amount when a food is reused', () => {
    const e = createEntry({ ...input, amount: 100, unit: 'g', energyKcal: 350, fiberG: 5, sugarsG: 2, sodiumMg: 100 }, context)
    expect(rescaledNutrients(e, { amount: 200, unit: 'g' })).toEqual({ energyKcal: 700, fiberG: 10, sugarsG: 4, sodiumMg: 200 })
    // A value the entry does not know stays unknown.
    const partial = createEntry({ ...input, amount: 100, unit: 'g', energyKcal: 200 }, context)
    expect(rescaledNutrients(partial, { amount: 200, unit: 'g' })).toEqual({ energyKcal: 400 })
  })
  test('leave an old entry, and its totals, exactly as they were', () => {
    expect(normalizeEntry(oldEntry)).toEqual({ supported: true, entry: oldEntry })
    const totals = dailyTotals({ nutritionEntries: [oldEntry] }, oldEntry.day)
    expect(totals).toEqual({
      energyKcal: { value: 228, unknown: 0 }, proteinG: { value: 8, unknown: 0 },
      carbohydrateG: { value: 40, unknown: 0 }, fatG: { value: 4, unknown: 0 },
    })
    for (const k of OPTIONAL_NUTRIENTS) expect(totals).not.toHaveProperty(k)
  })
  test('a reused food says which of its numbers the person changed', () => {
    const values = { energyKcal: '250', proteinG: '8', carbohydrateG: '', fatG: '' }
    // A number the person typed that is not the source's is theirs.
    expect(nutrientChanged({ energyKcal: 200, proteinG: 8 }, values, new Set(['energyKcal']))).toBe(true)
    // A number they typed the same as the source's is still the source's.
    expect(nutrientChanged({ energyKcal: 200, proteinG: 8 }, values, new Set(['proteinG']))).toBe(false)
    // A number they did not touch is the source's, whatever the form holds.
    expect(nutrientChanged({ energyKcal: 200, proteinG: 8 }, values, new Set())).toBe(false)
    // Clearing a number the source gave is a change: the total is no longer the source's.
    expect(nutrientChanged({ energyKcal: 200 }, { energyKcal: '' }, new Set(['energyKcal']))).toBe(true)
    // A nutrient the source never knew, typed in now, is a change too.
    expect(nutrientChanged({ energyKcal: 200 }, { energyKcal: '200', fiberG: '5' }, new Set(['fiberG']))).toBe(true)
  })
})
