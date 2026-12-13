import { expect, test } from 'vitest'
import { validateBarcode, sourceSnapshot, sourceFingerprint, lookupInput, addonProduct } from './food-source.js'
import { createEntry, editEntry } from './entry.js'

const product = () => ({ source: 'open-food-facts', externalId: '3017620422003', label: 'Synthetic oats', brand: 'Fixture', quantityText: '330 ml', per100: { basis: 'g', energyKcal: 200, proteinG: 8, fatG: 0 }, serving: { label: '30 g', grams: 30 }, fetchedAt: '2026-11-14T10:00:00.000Z', attribution: { text: 'Contains information from Open Food Facts, available under the Open Database License (ODbL).', url: 'https://world.openfoodfacts.org/product/3017620422003', license: 'ODbL-1.0', licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/' } })
const addonFood = () => ({ name: 'Nutella', brand: 'Ferrero', quantity: '400 g', barcode: '3017620422003', serving: '50 g', grade: 'B', basis: '100g', per100: { kcal: 539, proteinG: 6.3, carbohydrateG: 57.5, fatG: 30.9, sugarG: 56.3 }, allergens: ['milk'], source: 'Open Food Facts' })
test('the add-on lookup answer becomes the source shape the diary keeps', () => {
  const mapped = addonProduct(addonFood(), { fetchedAt: '2026-11-14T10:00:00Z' })
  expect(mapped).toMatchObject({ source: 'open-food-facts', externalId: '3017620422003', label: 'Nutella', brand: 'Ferrero', quantityText: '400 g',
    per100: { basis: 'g', energyKcal: 539, proteinG: 6.3, carbohydrateG: 57.5, fatG: 30.9 },
    serving: { label: '50 g', grams: 50 }, fetchedAt: '2026-11-14T10:00:00Z' })
  // The snapshot the diary keeps takes it as it is: both lookups save the same record.
  expect(sourceSnapshot(mapped)).toMatchObject({ source: 'open-food-facts', externalId: '3017620422003', per100: { basis: 'g', energyKcal: 539 } })
  expect(lookupInput(sourceSnapshot(mapped), 15, 'g')).toMatchObject({ label: 'Nutella', amount: 15, unit: 'g', energyKcal: 80.85, proteinG: 0.945 })
})
test('the add-on answer keeps what the label does not say unknown, and never a zero', () => {
  const food = addonFood(); food.per100 = { kcal: 100, proteinG: null, fatG: 0 }
  const mapped = addonProduct(food, { fetchedAt: '2026-11-14T10:00:00Z' })
  expect(mapped.per100).not.toHaveProperty('proteinG')
  expect(mapped.per100).not.toHaveProperty('carbohydrateG')
  expect(mapped.per100.fatG).toBe(0)
  expect(lookupInput(sourceSnapshot(mapped), 100, 'g')).not.toHaveProperty('proteinG')
})
test('a volume product keeps its basis, and a legacy record without one is read as grams', () => {
  const food = addonFood(); food.basis = '100ml'
  expect(addonProduct(food, { fetchedAt: '2026-11-14T10:00:00Z' }).per100.basis).toBe('ml')
  food.basis = null
  expect(addonProduct(food, { fetchedAt: '2026-11-14T10:00:00Z' }).per100.basis).toBe('g')
})
test('an add-on answer without a usable barcode or with an impossible value is refused', () => {
  const food = addonFood(); food.barcode = '3017620422004'
  expect(() => addonProduct(food)).toThrow()
  food.barcode = '3017620422003'; food.per100 = { kcal: 5000 }
  expect(() => addonProduct(food)).toThrow()
  food.per100 = { kcal: 100 }; food.name = ''
  expect(addonProduct(food).label).toBe('3017620422003')
})
test('a serving the provider states in another way is left out', () => {
  const food = addonFood(); food.serving = 'one jar'
  expect(addonProduct(food)).not.toHaveProperty('serving')
  food.serving = '1 pot (250 g)'
  expect(addonProduct(food).serving).toEqual({ label: '250 g', grams: 250 })
  food.serving = '125 ml'
  expect(addonProduct(food).serving).toEqual({ label: '125 ml', millilitres: 125 })
})
test('the add-on answer keeps the sugars the label gives', () => {
  expect(addonProduct(addonFood()).per100.sugarsG).toBe(56.3)
  const food = addonFood(); food.per100 = { kcal: 100 }
  expect(addonProduct(food).per100).not.toHaveProperty('sugarsG')
})
test('the source keeps the optional nutrients the label gives, and scales them like the others', () => {
  const p = product(); p.per100 = { basis: 'g', energyKcal: 200, proteinG: 8, fiberG: 10, sugarsG: 3, sodiumMg: 50 }
  expect(sourceSnapshot(p).per100).toEqual({ basis: 'g', energyKcal: 200, proteinG: 8, fiberG: 10, sugarsG: 3, sodiumMg: 50 })
  expect(lookupInput(p, 25, 'g')).toEqual({ label: 'Synthetic oats', amount: 25, unit: 'g',
    energyKcal: 50, proteinG: 2, fiberG: 2.5, sugarsG: 0.75, sodiumMg: 12.5 })
})
test('an optional nutrient no food has is refused', () => {
  const p = product(); p.per100.fiberG = 101
  expect(() => sourceSnapshot(p)).toThrow()
  p.per100.fiberG = 10; p.per100.sodiumMg = 20000
  expect(() => sourceSnapshot(p)).toThrow()
  p.per100.sodiumMg = -1
  expect(() => sourceSnapshot(p)).toThrow()
})
test('GTIN preserves leading zeros and rejects non-ASCII, newline and check digit errors', () => {
  for (const value of ['96385074', '012345678905', '3017620422003', '03017620422003']) expect(validateBarcode(value)).toBe(true)
  for (const value of ['3017620422004', '3017620422003\n', '１２３４５６７８', '123', 3017620422003]) expect(validateBarcode(value)).toBe(false)
})
test('grams scale known values, keep zero and omit unknowns regardless of package volume', () => {
  expect(lookupInput(product(), '25', 'g')).toEqual({ label: 'Synthetic oats', amount: 25, unit: 'g', energyKcal: 50, proteinG: 2, fatG: 0 })
  expect(lookupInput(product(), 0, 'g').energyKcal).toBe(0)
})
test('explicit servings use producer arithmetic', () => {
  expect(lookupInput(product(), 2, 'serving')).toMatchObject({ amount: 2, unit: 'serving', servingSize: 30, servingUnit: 'g', energyKcal: 120, proteinG: 4.8 })
})
test('ml remains volume; only matching explicit servings are usable', () => {
  const p = product(); p.per100 = { basis: 'ml', energyKcal: 40, proteinG: 0 }; p.serving = { label: '125 ml', millilitres: 125 }
  expect(lookupInput(p, 2, 'serving')).toMatchObject({ servingUnit: 'mL', energyKcal: 100, proteinG: 0 })
  expect(lookupInput(p, 250, 'mL')).toMatchObject({ unit: 'mL', amount: 250, energyKcal: 100 })
  expect(() => lookupInput(p, 100, 'g')).toThrow()
  p.serving = { label: '30 g', grams: 30 }
  expect(() => lookupInput(p, 1, 'serving')).toThrow()
})
for (const value of ['', null, undefined, -1, Infinity, NaN, 'no', 1000001]) test(`invalid amount ${String(value)} cannot save`, () => {
  expect(() => lookupInput(product(), value, 'g')).toThrow()
})
test('calculated totals and serving products must remain bounded, with three decimals', () => {
  expect(() => lookupInput(product(), 1000000, 'g')).toThrow()
  expect(() => lookupInput(product(), 1000000, 'serving')).toThrow()
  expect(lookupInput(product(), 0.003, 'g').proteinG).toBe(0)
  expect(lookupInput(product(), 0.3, 'g').proteinG).toBe(0.024)
})
for (const value of [null, '8', -1, Infinity, 101]) test(`invalid source nutrient ${String(value)} rejected`, () => {
  const p = product(); p.per100.proteinG = value
  expect(() => sourceSnapshot(p)).toThrow()
})
test('snapshot selects bounded data and constructs safe links without retaining raw payloads', () => {
  const p = product(); p.image = 'https://bad/image'; p.attribution.url = 'javascript:alert(1)'; p.attribution.licenseUrl = 'data:text/html,evil'
  const copy = sourceSnapshot(p)
  expect(copy).not.toHaveProperty('image')
  expect(copy.attribution).toEqual(product().attribution)
  expect(copy.per100).not.toBe(p.per100)
  p.label = '<img src=x>'; expect(() => sourceSnapshot(p)).toThrow()
  p.label = 'x'.repeat(161); expect(() => sourceSnapshot(p)).toThrow()
})
test('source fingerprint is canonical, excludes fetch time/user edits, changes with source nutrients', async () => {
  const p = product(), h = await sourceFingerprint(p)
  expect(h).toMatch(/^sha256:[a-f0-9]{64}$/)
  const reordered = Object.fromEntries(Object.entries(p).reverse()); reordered.fetchedAt = '2026-11-15T00:00:00Z'; reordered.amount = 999
  expect(await sourceFingerprint(reordered)).toBe(h)
  reordered.per100 = { ...p.per100, proteinG: 7 }
  expect(await sourceFingerprint(reordered)).not.toBe(h)
})
test('confirmed events have distinct UUIDs, immutable provenance and deep source snapshots', async () => {
  const p = product(), contentFingerprint = await sourceFingerprint(p)
  const context = { source: p.source, externalId: p.externalId, contentFingerprint, sourceSnapshot: p }
  const input = { ...lookupInput(p, 25, 'g'), day: '2026-11-14', meal: 'snack' }
  const a = createEntry(input, context), b = createEntry(input, context)
  expect(a.id).not.toBe(b.id)
  expect(a.sourceSnapshot).toEqual(p)
  p.per100.energyKcal = 999
  expect(a.sourceSnapshot.per100.energyKcal).toBe(200)
  const edited = editEntry(a, { label: 'My correction', energyKcal: 1, source: 'bad', sourceSnapshot: {}, contentFingerprint: 'bad' })
  expect(edited).toMatchObject({ source: a.source, contentFingerprint, sourceSnapshot: a.sourceSnapshot, energyKcal: 1 })
})
