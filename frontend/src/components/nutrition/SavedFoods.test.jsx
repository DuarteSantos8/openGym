// @vitest-environment happy-dom
// Favourites and recipes in the nutrition diary: saved once, used through the entry sheet,
// recipes made, logged through a preview, deleted and undone, and every write checked against
// the account and the module the action was started for.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('../../lib/api.js', () => ({ api: vi.fn(async () => { throw new Error('offline') }), remoteAuth: vi.fn(() => null) }))
import { api } from '../../lib/api.js'
import Nutrition from '../../views/Nutrition.jsx'
import FoodLookup from './FoodLookup.jsx'
import RecipeSheet from './RecipeSheet.jsx'
import RecipeLogSheet from './RecipeLogSheet.jsx'
import { DEF, useStore } from '../../store/useStore.js'
import { useUI } from '../../store/useUI.js'
import { createEntry, localDay, normalizeEntry } from '../../lib/nutrition/entry.js'
import { visibleOptionalEntries } from '../../lib/sync-merge.js'
import { FOODS_KEY, visibleFavourites, visibleRecipes, createRecipe, ingredientFrom, saveFavourite } from '../../lib/nutrition/foods.js'
import { sourceFingerprint } from '../../lib/nutrition/food-source.js'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
const render = async node => act(async () => root.render(<MemoryRouter>{node}</MemoryRouter>))
const buttons = () => [...host.querySelectorAll('button')]
const press = async el => act(async () => el.click())
const byText = text => buttons().find(b => b.textContent.trim() === text)
const byLabel = label => buttons().find(b => b.getAttribute('aria-label') === label)
const input = async (name, value) => act(async () => {
  const el = host.querySelector(`[name="${name}"]`)
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
})
const submit = async () => act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
const entries = () => visibleOptionalEntries(useStore.getState().S, 'nutritionEntries')
const favourites = () => visibleFavourites(useStore.getState().S)
const recipes = () => visibleRecipes(useStore.getState().S)
const mountSheet = async () => { const sheet = useUI.getState().sheets.at(-1); await render(sheet.render(() => useUI.getState().closeSheet(sheet.id))) }
const DAY = localDay()
const oats = () => createEntry({ label: 'Oats', day: DAY, meal: 'breakfast', amount: 50, unit: 'g', energyKcal: 190, proteinG: 6.5 })
const soup = () => createRecipe({ label: 'Soup', servings: 2, ingredients: [
  ingredientFrom({ label: 'Carrot', amountG: 300, energyKcal: 120, proteinG: 3 }),
  ingredientFrom({ label: 'Stock', amountMl: 1000, energyKcal: 50 }),
] })
const withS = patch => useStore.setState({ S: { ...useStore.getState().S, ...patch } })
beforeEach(() => {
  api.mockReset(); api.mockRejectedValue(new Error('offline'))
  localStorage.clear(); useUI.setState({ sheets: [] })
  useStore.setState({ S: { ...structuredClone(DEF), modules: { nutrition: true } }, user: { id: 'one' }, ready: true, config: null })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ user: null, ready: false }); useUI.setState({ sheets: [] }) })

test('a diary entry is saved as a favourite once, shows as saved, and the toggle removes it', async () => {
  withS({ nutritionEntries: [oats(), oats()] })
  await render(<Nutrition />)
  const toggles = () => buttons().filter(b => b.getAttribute('aria-label') === 'Favourite: Oats')
  expect(toggles()).toHaveLength(2) // two diary rows, no favourite yet
  expect(toggles().every(b => b.getAttribute('aria-pressed') === 'false')).toBe(true)
  await press(toggles()[0])
  expect(favourites()).toHaveLength(1)
  // The same food in the other row is the same favourite: pressed, and not saved twice.
  expect(toggles().filter(b => b.getAttribute('aria-pressed') === 'true').length).toBeGreaterThanOrEqual(2)
  await press(toggles()[1])
  expect(favourites()).toHaveLength(0)
  expect(useStore.getState().S[FOODS_KEY]).toHaveLength(1)
})

test('a favourite press after an account change writes nothing', async () => {
  withS({ nutritionEntries: [oats()] })
  await render(<Nutrition />)
  const toggle = byLabel('Favourite: Oats')
  useStore.setState({ user: { id: 'two' } })
  await press(toggle)
  expect(useStore.getState().S[FOODS_KEY]).toBeUndefined()
})

test('using a favourite prefills the entry sheet; nothing reaches the diary until Save', async () => {
  const S = useStore.getState().S
  const next = structuredClone(S); saveFavourite(next, oats()); useStore.setState({ S: next })
  await render(<Nutrition />)
  expect(host.textContent).toContain('Favourites')
  const use = buttons().find(b => b.classList.contains('nutrition-pick') && b.textContent.includes('Oats'))
  await press(use)
  expect(entries()).toHaveLength(0)
  await mountSheet()
  expect(host.querySelector('[name="label"]').value).toBe('Oats')
  expect(host.querySelector('[name="amount"]').value).toBe('50')
  expect(buttons().find(b => b.getAttribute('aria-pressed') === 'true'), 'the sheet shows the favourite as saved').toBeTruthy()
  expect(entries()).toHaveLength(0)
  await submit()
  expect(entries()).toHaveLength(1)
  expect(entries()[0]).toMatchObject({ label: 'Oats', amountG: 50, energyKcal: 190, day: DAY })
  expect(entries()[0]).not.toHaveProperty('kind')
})

test('favourites are filtered by name, with a message when nothing matches', async () => {
  const next = structuredClone(useStore.getState().S)
  for (const label of ['Oats', 'Pear', 'Rice']) saveFavourite(next, { ...oats(), label })
  useStore.setState({ S: next })
  await render(<Nutrition />)
  await input('favouriteSearch', 'pe')
  const listed = () => buttons().filter(b => b.classList.contains('nutrition-pick')).map(b => b.querySelector('strong').textContent)
  expect(listed()).toEqual(['Pear'])
  await input('favouriteSearch', 'kiwi')
  expect(listed()).toEqual([])
  expect(host.textContent).toContain('Nothing matches this search.')
})

test('a looked-up product can be saved as a favourite before anything is logged', async () => {
  const product = { source: 'open-food-facts', externalId: '012345678905', label: 'Synthetic oats', per100: { basis: 'g', energyKcal: 200, proteinG: 8 }, fetchedAt: '2026-11-14T10:00:00Z', attribution: { text: 'Contains information from Open Food Facts, available under the Open Database License (ODbL).', license: 'ODbL-1.0' } }
  api.mockReset(); api.mockResolvedValue(product)
  useStore.setState({ config: { foodLookup: { status: 'configured-unverified' } } })
  await render(<FoodLookup day={DAY} />)
  await input('barcode', '012345678905'); await press(byText('Lookup'))
  await input('lookupAmount', '40')
  const toggle = buttons().find(b => b.getAttribute('aria-pressed') === 'false')
  await press(toggle)
  expect(entries()).toHaveLength(0)
  expect(favourites()).toHaveLength(1)
  expect(favourites()[0]).toMatchObject({ label: 'Synthetic oats', amountG: 40, energyKcal: 80, proteinG: 3.2, source: 'open-food-facts', contentFingerprint: sourceFingerprint(product) })
  expect(buttons().find(b => b.getAttribute('aria-pressed') === 'true')).toBeTruthy()
})

test('a recipe is made from a favourite and a hand-typed ingredient; quantity changes rescale; unknowns are marked incomplete', async () => {
  const next = structuredClone(useStore.getState().S); saveFavourite(next, oats()); useStore.setState({ S: next })
  const close = vi.fn()
  await render(<RecipeSheet owner="one" close={close} />)
  await input('recipeName', 'Porridge'); await input('servings', '2')
  await press(buttons().find(b => b.classList.contains('nutrition-pick') && b.textContent.includes('Oats')))
  await input(host.querySelector('[name^="ingredient-"]').name, '100')
  await press(byText('Add by hand'))
  await input('handLabel', 'Milk'); await input('handAmount', '200'); await input('handUnit', 'mL'); await input('hand-energyKcal', '130')
  await press(byText('Add ingredient'))
  expect(host.textContent).toContain('Per serving')
  // Energy is known for both: (380 + 130) / 2. Protein only for the oats: at least 13 / 2.
  expect(host.querySelector('[data-nutrient="energyKcal"] dd').textContent).toBe('255')
  expect(host.querySelector('[data-nutrient="proteinG"] dd').textContent).toBe('At least 6.5 (incomplete, ingredients without a value: 1)')
  expect(host.querySelector('[data-nutrient="fatG"] dd').textContent).toBe('Unknown')
  expect(recipes()).toHaveLength(0)
  await submit()
  expect(close).toHaveBeenCalledTimes(1)
  expect(recipes()).toHaveLength(1)
  expect(recipes()[0]).toMatchObject({ label: 'Porridge', servings: 2, ingredients: [{ label: 'Oats', amountG: 100, energyKcal: 380, proteinG: 13 }, { label: 'Milk', amountMl: 200, energyKcal: 130 }] })
})

test('a recipe without ingredients, or with a bad yield, is not saved', async () => {
  await render(<RecipeSheet owner="one" close={() => {}} />)
  await input('recipeName', 'Nothing'); await input('servings', '2')
  await submit()
  expect(host.textContent).toContain('Could not save recipe')
  await press(byText('Add by hand'))
  await input('handLabel', 'Rice'); await input('handAmount', '80')
  await press(byText('Add ingredient'))
  await input('servings', '0')
  await submit()
  expect(recipes()).toHaveLength(0)
})

test('logging a recipe shows a preview and writes one entry only on confirm', async () => {
  const r = soup()
  withS({ [FOODS_KEY]: [{ ...r, preparedTotal: { amount: 1200, unit: 'mL' } }] })
  const close = vi.fn()
  await render(<RecipeLogSheet id={r.id} day={DAY} owner="one" close={close} />)
  await input('count', '1.5'); await input('meal', 'dinner')
  expect(entries()).toHaveLength(0)
  expect(host.textContent).toContain('1.5 × Soup (600 mL)')
  await submit()
  expect(close).toHaveBeenCalledTimes(1)
  expect(entries()).toHaveLength(1)
  const e = entries()[0]
  expect(normalizeEntry(e).supported).toBe(true)
  expect(e).toMatchObject({ label: 'Soup', meal: 'dinner', day: DAY, source: 'recipe', amountMl: 900, energyKcal: 127.5 })
  expect(e).not.toHaveProperty('proteinG')
})

test('a mixed recipe without a cooked total logs no amount and says why', async () => {
  const r = soup()
  withS({ [FOODS_KEY]: [r] })
  await render(<RecipeLogSheet id={r.id} day={DAY} owner="one" close={() => {}} />)
  expect(host.textContent).toContain('The ingredients mix grams and millilitres')
  expect(host.textContent).toContain('Nutrients an ingredient does not know are left out.')
  await submit()
  expect(entries()[0]).not.toHaveProperty('amountG')
  expect(entries()[0]).not.toHaveProperty('amountMl')
  expect(entries()[0].energyKcal).toBe(85)
})

test('a recipe deleted while its preview is open, or an account change, logs nothing', async () => {
  const r = soup()
  withS({ [FOODS_KEY]: [r] })
  const close = vi.fn()
  await render(<RecipeLogSheet id={r.id} day={DAY} owner="one" close={close} />)
  await act(async () => withS({ deleted: { [FOODS_KEY]: { [r.id]: Date.now() } } }))
  await submit()
  expect(entries()).toHaveLength(0)
  expect(host.textContent).toContain('This recipe was deleted, here or on another device. Nothing was logged.')
  withS({ deleted: {} })
  await render(<RecipeLogSheet id={r.id} day={DAY} owner="one" close={close} />)
  await act(async () => useStore.setState({ user: { id: 'two' } }))
  expect(close).toHaveBeenCalled()
  expect(host.querySelector('form'), 'the sheet of the other account is gone').toBeNull()
  expect(entries()).toHaveLength(0)
})

test('editing a recipe never changes an entry already logged from it', async () => {
  const r = soup()
  withS({ [FOODS_KEY]: [r] })
  await render(<RecipeLogSheet id={r.id} day={DAY} owner="one" close={() => {}} />)
  await submit()
  const logged = structuredClone(entries()[0])
  await render(<RecipeSheet recipe={recipes()[0]} owner="one" close={() => {}} />)
  await input('recipeName', 'Better soup'); await input('servings', '4')
  await submit()
  expect(recipes()[0]).toMatchObject({ label: 'Better soup', servings: 4 })
  expect(entries()[0]).toMatchObject({ label: logged.label, energyKcal: logged.energyKcal })
})

test('a recipe is deleted with Undo; Undo refuses after a competing edit or an account change', async () => {
  const r = soup()
  withS({ [FOODS_KEY]: [r] })
  await render(<Nutrition />)
  await press(byLabel('Delete: Soup'))
  expect(recipes()).toHaveLength(0)
  expect(host.textContent).toContain('Recipe deleted')
  await press(buttons().filter(b => b.textContent.trim() === 'Undo').at(-1))
  expect(recipes()).toHaveLength(1)
  // Deleted again, then edited on another device before the Undo: nothing is restored.
  await render(<Nutrition />)
  await press(byLabel('Delete: Soup'))
  await act(async () => useStore.getState().update(s => { s[FOODS_KEY] = s[FOODS_KEY].map(x => ({ ...x, label: 'Soup from elsewhere' })) }, false))
  await press(buttons().filter(b => b.textContent.trim() === 'Undo').at(-1))
  expect(recipes()).toHaveLength(0)
  // Another deletion with an Undo pending, then the account changes: the Undo is gone.
  withS({ [FOODS_KEY]: [soup()], deleted: {} })
  await render(<Nutrition />)
  await press(byLabel('Delete: Soup'))
  await act(async () => useStore.setState({ user: { id: 'two' } }))
  expect(host.textContent).not.toContain('Recipe deleted')
})

test('recipes are filtered by name and an empty library says so', async () => {
  await render(<Nutrition />)
  expect(host.textContent).toContain('No recipes yet.')
  expect(host.textContent).toContain('No favourites yet.')
  withS({ [FOODS_KEY]: [soup(), { ...soup(), label: 'Stew' }] })
  await render(<Nutrition />)
  await input('recipeSearch', 'ste')
  expect([...host.querySelectorAll('[data-recipe] strong')].map(x => x.textContent)).toEqual(['Stew'])
})

const favState = labels => {
  const next = structuredClone(useStore.getState().S)
  for (const label of labels) saveFavourite(next, { ...oats(), label })
  useStore.setState({ S: next })
}
const pickOf = label => buttons().find(b => b.classList.contains('nutrition-pick') && b.querySelector('strong')?.textContent === label)

test('removing a favourite from the list moves focus to the next one, offers Undo, and Undo brings it back', async () => {
  favState(['Apple', 'Bread', 'Cheese'])
  await render(<Nutrition />)
  await press(byLabel('Favourite: Bread'))
  expect(favourites().map(f => f.label)).toEqual(['Apple', 'Cheese'])
  expect(document.activeElement).toBe(pickOf('Cheese'))
  expect(host.textContent).toContain('Favourite removed')
  await press(buttons().filter(b => b.textContent.trim() === 'Undo').at(-1))
  expect(favourites().map(f => f.label)).toEqual(['Apple', 'Bread', 'Cheese'])
  expect(document.activeElement).toBe(pickOf('Bread'))
  // The last one removed: focus goes to the list's heading.
  await press(byLabel('Favourite: Cheese'))
  await press(byLabel('Favourite: Bread'))
  await press(byLabel('Favourite: Apple'))
  expect(document.activeElement).toBe(host.querySelector('#nutrition-favourites-title'))
})

test('deleting a recipe moves focus to Undo, and Undo to the recipe again', async () => {
  withS({ [FOODS_KEY]: [soup()] })
  await render(<Nutrition />)
  await press(byLabel('Delete: Soup'))
  const undo = buttons().filter(b => b.textContent.trim() === 'Undo').at(-1)
  expect(document.activeElement).toBe(undo)
  await press(undo)
  expect(document.activeElement).toBe(byLabel('Log recipe: Soup'))
})

test('an Undo the recipe no longer allows says so instead of disappearing', async () => {
  withS({ [FOODS_KEY]: [soup()] })
  await render(<Nutrition />)
  await press(byLabel('Delete: Soup'))
  await act(async () => useStore.getState().update(s => { s[FOODS_KEY] = s[FOODS_KEY].map(x => ({ ...x, label: 'Soup from elsewhere' })) }, false))
  await press(buttons().filter(b => b.textContent.trim() === 'Undo').at(-1))
  expect(recipes()).toHaveLength(0)
  expect(host.textContent).toContain('Could not undo. It changed on another device, or the account changed.')
})

test('a favourite without an amount is not offered as an ingredient', async () => {
  const next = structuredClone(useStore.getState().S)
  saveFavourite(next, oats())
  saveFavourite(next, { label: 'Tea', energyKcal: 2 })
  useStore.setState({ S: next })
  await render(<RecipeSheet owner="one" close={() => {}} />)
  const picks = buttons().filter(b => b.classList.contains('nutrition-pick')).map(b => b.querySelector('strong').textContent)
  expect(picks).toContain('Oats')
  expect(picks).not.toContain('Tea')
})

test('an added ingredient takes the focus, by hand or from the list', async () => {
  const next = structuredClone(useStore.getState().S); saveFavourite(next, oats()); useStore.setState({ S: next })
  await render(<RecipeSheet owner="one" close={() => {}} />)
  await press(pickOf('Oats'))
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Amount: Oats (g)')
  await press(byText('Add by hand'))
  await input('handLabel', 'Milk'); await input('handAmount', '200'); await input('handUnit', 'mL')
  await press(byText('Add ingredient'))
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Amount: Milk (mL)')
})

test('a recipe that could never be logged is refused with what to change', async () => {
  await render(<RecipeSheet owner="one" close={() => {}} />)
  await input('recipeName', 'Pinch'); await input('servings', '0.001')
  await press(byText('Add by hand'))
  await input('handLabel', 'Rice'); await input('handAmount', '80')
  await press(byText('Add ingredient'))
  await submit()
  expect(host.textContent).toContain('Servings must be from 0.01 to 1,000.')
  await input('servings', '1000'); await input(host.querySelector('[name^="ingredient-"]').name, '0.001')
  await submit()
  expect(host.textContent).toContain('One serving of this recipe is too small to have an amount.')
  expect(recipes()).toHaveLength(0)
})

test('a deleted recipe says it was deleted; a serving too small to log says so', async () => {
  const r = soup()
  withS({ [FOODS_KEY]: [r], deleted: { [FOODS_KEY]: { [r.id]: Date.now() } } })
  await render(<RecipeLogSheet id={r.id} day={DAY} owner="one" close={() => {}} />)
  expect(host.textContent).toContain('This recipe was deleted, here or on another device. Nothing was logged.')
  expect(host.textContent).not.toContain('Could not save food')
  const tiny = { ...soup(), servings: 1000, ingredients: [{ label: 'Salt', amountG: 0.001 }] }
  withS({ [FOODS_KEY]: [tiny], deleted: {} })
  await render(<RecipeLogSheet id={tiny.id} day={DAY} owner="one" close={() => {}} />)
  expect(host.textContent).toContain('One serving of this recipe is too small to have an amount.')
  await submit()
  expect(entries()).toHaveLength(0)
})
