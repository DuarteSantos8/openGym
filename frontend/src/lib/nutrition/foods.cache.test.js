// Reading saved foods validates each record once per change of the collection, however many
// toggles and lists ask: a toggle per diary row used to check every favourite again.
import { expect, test, vi } from 'vitest'
const calls = vi.hoisted(() => ({ n: 0 }))
vi.mock('../../../../api/coach/core/nutrition-read.js', async orig => {
  const real = await orig()
  return { ...real, canonicalSupported: e => { calls.n++; return real.canonicalSupported(e) } }
})
import { createEntry } from './entry.js'
import { FOODS_KEY, favouriteFrom, isFavourite, visibleFavourites, visibleRecipes, unsupportedFoods, createRecipe, ingredientFrom } from './foods.js'

const ctx = { now: new Date('2026-11-14T10:00:00Z'), timeZone: 'UTC' }
const food = i => createEntry({ label: `Food ${i}`, day: '2026-11-14', meal: 'lunch', amount: 10 + i, unit: 'g', energyKcal: i }, ctx)

test('N lookups validate each saved record once, and again only when the collection changes', () => {
  const favs = Array.from({ length: 50 }, (_, i) => favouriteFrom(food(i), ctx))
  const recipe = createRecipe({ label: 'Soup', servings: 2, ingredients: [ingredientFrom({ label: 'Carrot', amountG: 300 }), ingredientFrom({ label: 'Leek', amountG: 100 })] }, ctx)
  const S = { [FOODS_KEY]: [...favs, recipe], deleted: {} }
  const probes = Array.from({ length: 30 }, (_, i) => food(i * 3))
  calls.n = 0
  for (let round = 0; round < 5; round++) {
    // A store change that leaves the collection alone shares its arrays (the store's draft).
    const next = { ...S, restSec: round }
    for (const p of probes) isFavourite(next, p)
    visibleFavourites(next); visibleFavourites(next, { query: 'food 1' }); visibleRecipes(next); unsupportedFoods(next)
  }
  // 50 favourites, a recipe of 2 ingredients: each looked at once (a recipe once per ingredient).
  expect(calls.n).toBe(52)
  expect(probes.filter(p => isFavourite(S, p)).length).toBe(17)
  calls.n = 0
  const removed = { ...S, deleted: { [FOODS_KEY]: { [favs[0].id]: 5 } } }
  for (const p of probes) isFavourite(removed, p)
  expect(calls.n).toBe(52)
  expect(isFavourite(removed, food(0))).toBe(false)
})
