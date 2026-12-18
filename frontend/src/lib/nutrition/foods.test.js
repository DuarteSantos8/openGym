import { describe, expect, test } from 'vitest'
import { createEntry, normalizeEntry } from './entry.js'
import { sourceFingerprint } from './food-source.js'
import { addEntry, deleteEntry, nutritionDays } from './diary.js'
import {
  FOODS_KEY, favouriteFrom, favouriteKey, isFavourite, saveFavourite, removeFavourite, visibleFavourites,
  unsupportedFoods, ingredientFrom, rescaleIngredient, createRecipe, editRecipe, recipeSupported, favouriteSupported,
  addRecipe, changeRecipe, deleteFood, undoFood, canUndoFood, visibleRecipes, recipeTotals, recipeEntry, recipePortion, LIMITS, handIngredient,
} from './foods.js'
import { mergeStates, stampChange, visibleOptionalEntries, resetIdsOf } from '../sync-merge.js'

const ctx = { now: new Date('2026-11-14T10:00:00Z'), timeZone: 'UTC' }
const food = (patch = {}) => createEntry({ label: 'Oats', day: '2026-11-14', meal: 'breakfast', amount: 50, unit: 'g', energyKcal: 190, proteinG: 6.5, ...patch }, ctx)
const change = (prev, fn, at = 100) => { const s = structuredClone(prev); fn(s); s._ts = stampChange(prev, s, at); return s }
const product = () => ({ source: 'open-food-facts', externalId: '012345678905', label: 'Synthetic oats', per100: { basis: 'g', energyKcal: 200, proteinG: 8 }, fetchedAt: '2026-11-14T10:00:00Z', attribution: { text: 'Contains information from Open Food Facts, available under the Open Database License (ODbL).', license: 'ODbL-1.0' } })
const ing = (label, amount, unit, nutrients = {}) => ingredientFrom({ label, ...(unit === 'g' ? { amountG: amount } : { amountMl: amount }), ...nutrients })
const recipe = (patch = {}) => createRecipe({ label: 'Porridge', servings: 2, ingredients: [ing('Oats', 100, 'g', { energyKcal: 380, proteinG: 13, fatG: 7 }), ing('Banana', 120, 'g', { energyKcal: 107, proteinG: 1.3 })], ...patch }, ctx)

describe('favourites', () => {
  test('a favourite is a portion snapshot of an entry, without day, meal or identity', () => {
    const p = product()
    const entry = createEntry({ label: 'Oats', day: '2026-11-14', meal: 'breakfast', amount: 1.5, unit: 'serving', servingLabel: 'bowl', servingSize: 40, servingUnit: 'g', energyKcal: 120, fiberG: 3 }, { ...ctx, source: p.source, externalId: p.externalId, contentFingerprint: sourceFingerprint(p), sourceSnapshot: p })
    entry.editedFromSource = true
    const fav = favouriteFrom(entry, ctx)
    expect(fav).toMatchObject({ schemaVersion: 1, kind: 'favorite', label: 'Oats', amountG: 60, serving: { label: 'bowl', count: 1.5, size: 40, unit: 'g' }, energyKcal: 120, fiberG: 3,
      source: 'open-food-facts', externalId: p.externalId, contentFingerprint: entry.contentFingerprint, editedFromSource: true, createdAt: '2026-11-14T10:00:00.000Z' })
    expect(fav.sourceSnapshot).toEqual(entry.sourceSnapshot)
    for (const k of ['day', 'meal', 'timeZone', 'occurredAt', 'createdBy']) expect(fav).not.toHaveProperty(k)
    expect(fav.id).not.toBe(entry.id)
    expect(favouriteSupported(fav)).toBe(true)
  })
  test('saving the same content twice writes one record; the saved state is visible', () => {
    const S = {}
    const a = food(), b = food({ day: '2026-11-15', meal: 'dinner' })
    expect(isFavourite(S, a)).toBe(false)
    saveFavourite(S, a, ctx)
    saveFavourite(S, b, ctx)
    expect(S[FOODS_KEY]).toHaveLength(1)
    expect(isFavourite(S, b)).toBe(true)
    expect(isFavourite(S, food({ energyKcal: 191 }))).toBe(false)
    // Case and spacing of the name do not make another food.
    expect(favouriteKey(food({ label: '  oats ' }))).toBe(favouriteKey(a))
  })
  test('two offline devices that saved the same food show it once, and removal removes every copy', () => {
    const base = change({}, () => {}, 10)
    const one = change(base, s => saveFavourite(s, food(), ctx), 20)
    const two = change(base, s => saveFavourite(s, food({ day: '2026-11-13' }), ctx), 30)
    const joined = mergeStates(one, two)
    expect(visibleOptionalEntries(joined, FOODS_KEY)).toHaveLength(2)
    expect(visibleFavourites(joined)).toHaveLength(1)
    const removed = change(joined, s => removeFavourite(s, food()), 40)
    expect(visibleFavourites(removed)).toHaveLength(0)
    expect(visibleOptionalEntries(removed, FOODS_KEY)).toHaveLength(0)
    expect(removed[FOODS_KEY]).toHaveLength(2) // retained as deletion evidence
    // A stale copy replayed from either device cannot bring it back.
    expect(visibleFavourites(mergeStates(removed, one))).toHaveLength(0)
    expect(visibleFavourites(mergeStates(two, removed))).toHaveLength(0)
  })
  test('favourites are searched by name, in a stable order', () => {
    const S = {}
    for (const label of ['Pear', 'Oats', 'Oat milk']) saveFavourite(S, food({ label }), ctx)
    expect(visibleFavourites(S).map(f => f.label)).toEqual(['Oat milk', 'Oats', 'Pear'])
    expect(visibleFavourites(S, { query: 'OAT' }).map(f => f.label)).toEqual(['Oat milk', 'Oats'])
    expect(visibleFavourites(S, { query: 'kiwi' })).toEqual([])
  })
  test('unsupported records stay opaque: retained, never listed, never throwing, counted', () => {
    const future = { id: '11111111-1111-4111-8111-000000000001', schemaVersion: 2, kind: 'favorite', label: 'Future' }
    const junk = [null, 7, { id: 'x' }, { id: '11111111-1111-4111-8111-000000000002', schemaVersion: 1, kind: 'favorite', label: 'Bad', amountG: -1 },
      { id: '11111111-1111-4111-8111-000000000003', schemaVersion: 1, kind: 'favorite', label: 'Dated', day: '2026-11-14' },
      { id: '11111111-1111-4111-8111-000000000004', schemaVersion: 1, kind: 'other', label: 'Other' }]
    const S = { [FOODS_KEY]: [future, ...junk] }, before = JSON.stringify(S)
    expect(visibleFavourites(S)).toEqual([])
    expect(visibleRecipes(S)).toEqual([])
    expect(unsupportedFoods(S)).toBe(5)
    saveFavourite(S, food(), ctx)
    expect(JSON.parse(JSON.stringify(S[FOODS_KEY])).slice(0, 7)).toEqual(JSON.parse(before)[FOODS_KEY])
    removeFavourite(S, { label: 'Future' })
    expect(S[FOODS_KEY][0]).toEqual(future)
    expect(S.deleted?.[FOODS_KEY]?.[future.id]).toBeUndefined()
  })
  test('a favourite from a lookup preview keeps its provenance and validates it', () => {
    const p = product()
    const fav = favouriteFrom({ label: 'Synthetic oats', amountG: 50, energyKcal: 100, proteinG: 4, source: p.source, externalId: p.externalId, contentFingerprint: sourceFingerprint(p), sourceSnapshot: p }, ctx)
    expect(fav.sourceSnapshot.externalId).toBe(p.externalId)
    expect(() => favouriteFrom({ label: 'X', amountG: 50, source: p.source, externalId: p.externalId, contentFingerprint: 'sha256:' + '0'.repeat(64), sourceSnapshot: p }, ctx)).toThrow()
    expect(() => favouriteFrom({ ...food(), schemaVersion: 99 }, ctx)).toThrow()
  })
  test('no-op favourite actions do not materialize the collection', () => {
    const S = { workouts: [] }, before = JSON.stringify(S)
    removeFavourite(S, food()); deleteFood(S, 'missing'); undoFood(S, 'missing')
    expect(JSON.stringify(S)).toBe(before)
  })
})

describe('recipes', () => {
  test('a recipe holds ingredient snapshots and a positive yield; fractions are allowed', () => {
    const r = recipe({ servings: 2.5 })
    expect(r).toMatchObject({ schemaVersion: 1, kind: 'recipe', label: 'Porridge', servings: 2.5 })
    expect(r.ingredients).toHaveLength(2)
    expect(r.ingredients[0]).toEqual({ label: 'Oats', amountG: 100, energyKcal: 380, proteinG: 13, fatG: 7 })
    expect(recipeSupported(r)).toBe(true)
  })
  test('bad yields, amounts and lists are refused, and a recipe cannot hold a recipe', () => {
    for (const servings of [0, -1, NaN, Infinity, LIMITS.servings + 1, '2', null]) expect(() => recipe({ servings })).toThrow()
    expect(() => recipe({ ingredients: [] })).toThrow()
    expect(() => recipe({ label: ' ' })).toThrow()
    for (const amount of [0, -5, NaN, Infinity, LIMITS.ingredientAmount + 1]) expect(() => ingredientFrom({ label: 'X', amountG: amount })).toThrow()
    expect(() => ingredientFrom({ label: 'X' })).toThrow() // no portion, nothing to scale with
    expect(() => recipe({ ingredients: Array.from({ length: LIMITS.ingredients + 1 }, () => ing('X', 1, 'g')) })).toThrow()
    const inner = recipe()
    expect(() => ingredientFrom(inner)).toThrow()
    expect(() => recipe({ ingredients: [{ ...ing('X', 1, 'g'), ingredients: inner.ingredients }] })).toThrow()
    expect(() => recipe({ ingredients: [{ ...ing('X', 1, 'g'), kind: 'recipe' }] })).toThrow()
    expect(recipeSupported({ ...inner, ingredients: [{ ...inner.ingredients[0], ingredients: [] }] })).toBe(false)
    expect(recipeSupported({ ...inner, servings: 0 })).toBe(false)
    expect(recipeSupported({ ...inner, ingredients: [] })).toBe(false)
    expect(() => recipe({ preparedTotal: { amount: 0, unit: 'g' } })).toThrow()
    expect(() => recipe({ preparedTotal: { amount: 500, unit: 'oz' } })).toThrow()
  })
  test('changing an ingredient quantity rescales its totals; unknown stays unknown', () => {
    const base = ing('Oats', 100, 'g', { energyKcal: 380, proteinG: 13 })
    expect(rescaleIngredient(base, 150)).toEqual({ label: 'Oats', amountG: 150, energyKcal: 570, proteinG: 19.5 })
    expect(rescaleIngredient(base, 150)).not.toHaveProperty('fatG')
    const served = ingredientFrom({ label: 'Yogurt', amountG: 250, serving: { label: 'pot', count: 2, size: 125, unit: 'g' }, energyKcal: 200 })
    expect(rescaleIngredient(served, 3)).toEqual({ label: 'Yogurt', amountG: 375, serving: { label: 'pot', count: 3, size: 125, unit: 'g' }, energyKcal: 300 })
    for (const bad of [0, -1, '', 'x', Infinity]) expect(() => rescaleIngredient(base, bad)).toThrow()
  })
  test('per-serving totals: a nutrient any ingredient lacks is incomplete, with the count of ingredients lacking it', () => {
    const t = recipeTotals(recipe())
    expect(t.energyKcal).toEqual({ value: 243.5, missing: 0 })
    expect(t.proteinG).toEqual({ value: 7.15, missing: 0 })
    expect(t.fatG).toEqual({ value: 3.5, missing: 1 })
    expect(t.carbohydrateG).toEqual({ value: 0, missing: 2 })
  })
  test('rounding happens once, over the unrounded sum', () => {
    const r = createRecipe({ label: 'Thirds', servings: 3, ingredients: [ing('A', 1, 'g', { proteinG: 0.001 }), ing('B', 1, 'g', { proteinG: 0.001 })] }, ctx)
    // Per item 0.001 / 3 rounds to 0; the sum 0.002 / 3 rounds to 0.001.
    expect(recipeTotals(r).proteinG.value).toBe(0.001)
    const entry = recipeEntry(r, { count: 3, day: '2026-11-14', meal: 'lunch', ...ctx })
    expect(entry.proteinG).toBe(0.002)
  })
  test('logging N servings makes a canonical entry older clients read, without the unknown nutrients', () => {
    const r = recipe()
    const entry = recipeEntry(r, { count: 1.5, day: '2026-11-14', meal: 'lunch', ...ctx })
    expect(normalizeEntry(entry).supported).toBe(true)
    expect(entry).toMatchObject({ label: 'Porridge', day: '2026-11-14', meal: 'lunch', source: 'recipe', energyKcal: 365.25, proteinG: 10.725,
      amountG: 165, serving: { label: 'Porridge', count: 1.5, size: 110, unit: 'g' } })
    for (const k of ['fatG', 'carbohydrateG', 'fiberG', 'sugarsG', 'sodiumMg']) expect(entry).not.toHaveProperty(k)
    for (const bad of [0, -1, NaN, Infinity, LIMITS.logServings + 1]) expect(() => recipeEntry(r, { count: bad, day: '2026-11-14', meal: 'lunch', ...ctx })).toThrow()
    expect(() => recipeEntry(r, { count: 1, day: 'nope', meal: 'lunch', ...ctx })).toThrow()
  })
  test('grams and millilitres are never converted: a mixed recipe needs its cooked total for a serving amount', () => {
    const mixed = createRecipe({ label: 'Soup', servings: 4, ingredients: [ing('Carrot', 300, 'g', { energyKcal: 120 }), ing('Stock', 1000, 'mL', { energyKcal: 50 })] }, ctx)
    expect(recipePortion(mixed)).toEqual({ mixed: true, total: null })
    const plain = recipeEntry(mixed, { count: 1, day: '2026-11-14', meal: 'dinner', ...ctx })
    expect(normalizeEntry(plain).supported).toBe(true)
    for (const k of ['amountG', 'amountMl', 'serving']) expect(plain).not.toHaveProperty(k)
    expect(plain.energyKcal).toBe(42.5)
    const cooked = { ...mixed, preparedTotal: { amount: 1200, unit: 'mL' } }
    expect(recipeSupported(cooked)).toBe(true)
    expect(recipePortion(cooked)).toEqual({ mixed: true, total: { amount: 1200, unit: 'mL' } })
    const served = recipeEntry(cooked, { count: 2, day: '2026-11-14', meal: 'dinner', ...ctx })
    expect(served).toMatchObject({ amountMl: 600, serving: { count: 2, size: 300, unit: 'mL' } })
    expect(normalizeEntry(served).supported).toBe(true)
    const volume = createRecipe({ label: 'Shake', servings: 2, ingredients: [ing('Milk', 300, 'mL'), ing('Juice', 100, 'mL')] }, ctx)
    expect(recipeEntry(volume, { count: 1, day: '2026-11-14', meal: 'snack', ...ctx })).toMatchObject({ amountMl: 200, serving: { size: 200, unit: 'mL' } })
  })
  test('a logged meal is an independent snapshot: editing or deleting the recipe never changes it', () => {
    let S = change({}, s => addRecipe(s, recipe()), 10)
    const r = visibleRecipes(S)[0]
    const entry = recipeEntry(r, { count: 1, day: '2026-11-14', meal: 'lunch', ...ctx })
    S = change(S, s => addEntry(s, entry), 20)
    const logged = structuredClone(nutritionDays(S, { from: '2026-11-14', to: '2026-11-14' }))
    S = change(S, s => changeRecipe(s, r.id, editRecipe(r, { label: 'New name', servings: 4 })), 30)
    expect(visibleRecipes(S)[0]).toMatchObject({ label: 'New name', servings: 4 })
    S = change(S, s => deleteFood(s, r.id), 40)
    expect(visibleRecipes(S)).toEqual([])
    expect(nutritionDays(S, { from: '2026-11-14', to: '2026-11-14' })).toEqual(logged)
  })
  test('delete and undo: undo only while the deletion and the record are as they were', () => {
    let S = change({}, s => addRecipe(s, recipe()), 10)
    const r = visibleRecipes(S)[0]
    S = change(S, s => deleteFood(s, r.id), 20)
    const removed = { id: r.id, stamp: S.deleted[FOODS_KEY][r.id], record: S[FOODS_KEY][0] }
    expect(canUndoFood(S, removed)).toBe(true)
    const back = change(S, s => undoFood(s, r.id), 30)
    expect(visibleRecipes(back).map(x => x.id)).toEqual([r.id])
    expect(canUndoFood(back, removed)).toBe(false) // already undone elsewhere
    // A competing edit made on another device before the deletion arrived: undo refuses.
    const edited = { ...S, [FOODS_KEY]: [{ ...S[FOODS_KEY][0], label: 'Edited elsewhere' }] }
    expect(canUndoFood(edited, removed)).toBe(false)
    // A competing deletion with another stamp: undo refuses.
    expect(canUndoFood({ ...S, deleted: { [FOODS_KEY]: { [r.id]: removed.stamp + 5 } } }, removed)).toBe(false)
  })
  test('edit of a recipe that is gone, or of an unsupported one, writes nothing', () => {
    const S = { [FOODS_KEY]: [{ id: '11111111-1111-4111-8111-000000000009', schemaVersion: 3, kind: 'recipe' }] }, before = JSON.stringify(S)
    expect(() => changeRecipe(S, '11111111-1111-4111-8111-000000000009', recipe())).toThrow()
    expect(() => changeRecipe(S, 'missing', recipe())).toThrow()
    expect(JSON.stringify(S)).toBe(before)
  })
  test('the collection is part of a reset like the diary', () => {
    const S = change({}, s => { addRecipe(s, recipe()); saveFavourite(s, food(), ctx) }, 10)
    expect(resetIdsOf(S)[FOODS_KEY]).toHaveLength(2)
  })
  test('recipe ingredients come from favourites, past diary foods or hand entry, as snapshots', () => {
    const S = change({}, s => { addEntry(s, food()); saveFavourite(s, food({ label: 'Pear', energyKcal: 50 }), ctx) }, 10)
    const fromFav = ingredientFrom(visibleFavourites(S)[0])
    const fromDiary = ingredientFrom(visibleOptionalEntries(S, 'nutritionEntries')[0])
    expect(fromFav).toEqual({ label: 'Pear', amountG: 50, energyKcal: 50, proteinG: 6.5 })
    expect(fromDiary).toEqual({ label: 'Oats', amountG: 50, energyKcal: 190, proteinG: 6.5 })
    const r = createRecipe({ label: 'Mix', servings: 1, ingredients: [fromFav, fromDiary] }, ctx)
    const after = change(S, s => { addRecipe(s, r); deleteEntry(s, visibleOptionalEntries(S, 'nutritionEntries')[0].id); removeFavourite(s, visibleFavourites(S)[0]) }, 20)
    expect(visibleRecipes(after)[0].ingredients).toEqual([fromFav, fromDiary])
  })
})

describe('an ingredient typed by hand', () => {
  test('blank totals are unknown, the amount is required and bounded, the unit is g or mL', () => {
    expect(handIngredient({ label: ' Rice ', amount: '80', unit: 'g', energyKcal: '290', proteinG: '' })).toEqual({ label: 'Rice', amountG: 80, energyKcal: 290 })
    expect(handIngredient({ label: 'Milk', amount: '200.5', unit: 'mL', fatG: '0' })).toEqual({ label: 'Milk', amountMl: 200.5, fatG: 0 })
    for (const bad of [{ amount: '' }, { amount: '0' }, { amount: '-1' }, { amount: 'x' }, { unit: 'cup' }, { energyKcal: '-3' }, { energyKcal: 'lots' }, { label: '' }])
      expect(() => handIngredient({ label: 'Rice', amount: '80', unit: 'g', ...bad })).toThrow()
  })
})

describe('a favourite removed on one device stays removed', () => {
  // A and B each saved the same food offline; A removed its copy before it had seen B's.
  const offline = () => {
    const start = {}
    const a = change(start, s => saveFavourite(s, food(), ctx), 100)
    const b = change(start, s => saveFavourite(s, food({ day: '2026-11-15' }), ctx), 110)
    const removed = change(a, s => removeFavourite(s, food()), 200)
    return { a, b, removed }
  }
  test('after the merge, in either order, the other device\'s copy does not come back', () => {
    const { b, removed } = offline()
    for (const merged of [mergeStates(removed, b), mergeStates(b, removed)]) {
      expect(visibleOptionalEntries(merged, FOODS_KEY)).toHaveLength(1) // B's copy is still held
      expect(visibleFavourites(merged)).toEqual([])
      expect(isFavourite(merged, food())).toBe(false)
    }
  })
  test('a copy saved after the removal stays a favourite, in either order', () => {
    const { b, removed } = offline()
    const again = change(b, s => saveFavourite(s, food({ meal: 'lunch' }), ctx), 300)
    // B saw nothing yet: its own copy already counts, so it saves nothing new. Saved anew on A:
    const resaved = change(removed, s => saveFavourite(s, food(), ctx), 300)
    expect(visibleFavourites(resaved)).toHaveLength(1)
    for (const merged of [mergeStates(resaved, b), mergeStates(b, resaved), mergeStates(resaved, again), mergeStates(again, resaved)]) {
      expect(visibleFavourites(merged)).toHaveLength(1)
      expect(isFavourite(merged, food())).toBe(true)
    }
  })
  test('the same favourite saved again right after its removal, without the store, shows', () => {
    const S = {}
    saveFavourite(S, food(), ctx)
    removeFavourite(S, food())
    saveFavourite(S, food(), ctx)
    expect(isFavourite(S, food())).toBe(true)
  })
})

describe('a logged recipe keeps its whole weight', () => {
  const pot = (servings, patch = {}) => createRecipe({ label: 'Stew', servings, ingredients: [ing('Beans', 100, 'g', { energyKcal: 300 })], ...patch }, ctx)
  test('3 of 3 servings of 100 g log 100 g; 1 of 3 logs a third, rounded once', () => {
    const whole = recipeEntry(pot(3), { count: 3, day: '2026-11-14', meal: 'dinner', ...ctx })
    expect(whole.amountG).toBe(100)
    expect(whole.energyKcal).toBe(300)
    expect(normalizeEntry(whole).supported).toBe(true)
    const one = recipeEntry(pot(3), { count: 1, day: '2026-11-14', meal: 'dinner', ...ctx })
    expect(one.amountG).toBe(33.333)
    expect(normalizeEntry(one).supported).toBe(true)
  })
  test('an exact serving keeps the serving form', () => {
    const e = recipeEntry(pot(2), { count: 1.5, day: '2026-11-14', meal: 'dinner', ...ctx })
    expect(e).toMatchObject({ amountG: 75, serving: { label: 'Stew', count: 1.5, size: 50, unit: 'g' } })
  })
  test('a serving too small to have an amount is refused, not logged without one', () => {
    const tiny = { ...pot(1), servings: 1000, ingredients: [{ label: 'Salt', amountG: 0.001 }] }
    expect(recipeSupported(tiny)).toBe(true)
    expect(() => recipeEntry(tiny, { count: 1, day: '2026-11-14', meal: 'dinner', ...ctx })).toThrow('tiny')
  })
})

describe('a recipe that could never be logged is not saved', () => {
  const beans = (g, kcal) => ing('Beans', g, 'g', { energyKcal: kcal })
  test('servings below the least that makes sense are refused', () => {
    expect(LIMITS.minServings).toBe(0.01)
    expect(() => createRecipe({ label: 'Stew', servings: 1e-9, ingredients: [beans(100, 300)] }, ctx)).toThrow('servings')
    expect(() => createRecipe({ label: 'Stew', servings: 0.01, ingredients: [beans(100, 300)] }, ctx)).not.toThrow()
    expect(() => editRecipe(recipe(), { servings: 0.001 })).toThrow('servings')
  })
  test('a serving over the limit of one entry is refused, in totals or in amount', () => {
    const many = Array.from({ length: 20 }, () => beans(60000, 900000))
    expect(() => createRecipe({ label: 'Feast', servings: 1, ingredients: many }, ctx)).toThrow('too-large')
    expect(() => createRecipe({ label: 'Feast', servings: 20, ingredients: many }, ctx)).not.toThrow()
    expect(() => createRecipe({ label: 'Pile', servings: 1, ingredients: Array.from({ length: 20 }, () => beans(60000, 1)) }, ctx)).toThrow('too-large')
  })
  test('a serving too small to have an amount is refused at save', () => {
    expect(() => createRecipe({ label: 'Pinch', servings: 1000, ingredients: [ing('Salt', 0.001, 'g')] }, ctx)).toThrow('too-small')
  })
})
