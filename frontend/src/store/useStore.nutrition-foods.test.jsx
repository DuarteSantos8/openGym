// @vitest-environment happy-dom
// Saved favourites and recipes (lib/nutrition/foods.js, S.nutritionFoods) follow the food diary
// through every account transition: a guest who only saved foods has data, is asked on sign-in,
// keeps what was saved while the question was open, and survives reload, backup and reset.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
import { api } from '../lib/api.js'
import { DEF, hasData, useStore } from './useStore.js'
import { useUI } from './useUI.js'
import { askAddDeviceData } from '../sheets.jsx'
import { localExtras, visibleOptionalEntries, mergeStates } from '../lib/sync-merge.js'
import { countChanges, syncFingerprint } from '../lib/sync-changes.js'
import { createEntry } from '../lib/nutrition/entry.js'
import { stateJson } from '../lib/state-json.js'
import { FOODS_KEY, saveFavourite, removeFavourite, createRecipe, ingredientFrom, addRecipe, deleteFood, undoFood, visibleFavourites, visibleRecipes } from '../lib/nutrition/foods.js'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = structuredClone
const ctx = { now: new Date('2026-11-14T08:00:00Z'), timeZone: 'UTC' }
const oats = createEntry({ label: 'Oats', day: '2026-11-14', meal: 'breakfast', amount: 50, unit: 'g', energyKcal: 190 }, ctx)
const saved = () => { const S = clone(DEF); saveFavourite(S, oats, ctx); return S }
const foods = S => visibleOptionalEntries(S, FOODS_KEY)
const soup = () => createRecipe({ label: 'Soup', servings: 2, ingredients: [ingredientFrom({ label: 'Carrot', amountG: 300, energyKcal: 120 })] }, ctx)

beforeEach(() => { localStorage.clear(); api.mockReset(); useUI.setState({ sheets: [] }); useStore.setState({ S: clone(DEF), user: null, ready: true }) })
afterEach(() => { useStore.setState({ user: null, ready: false }); useUI.setState({ sheets: [] }); localStorage.clear() })

test('a profile with only saved foods, or only their deletion evidence, is data', () => {
  expect(hasData(saved())).toBe(true)
  expect(hasData({ ...clone(DEF), deleted: { [FOODS_KEY]: { x: 123 } } })).toBe(true)
  expect(hasData(clone(DEF))).toBe(false)
})

test('only visible guest-only saved foods are adoption extras, and the question counts them', async () => {
  expect(localExtras(saved(), {})).toMatchObject({ [FOODS_KEY]: 1 })
  const mine = saved()
  expect(localExtras(mine, clone(mine))[FOODS_KEY] || 0).toBe(0)
  const gone = saved(); removeFavourite(gone, oats)
  expect(localExtras(gone, {})[FOODS_KEY] || 0).toBe(0)
  const pending = askAddDeviceData({ workouts: 0, bodyweight: 0, customEx: 0, [FOODS_KEY]: 2 })
  const element = useUI.getState().sheets.at(-1).render(() => {})
  expect(element.props.message).toMatch(/2 nutrition entries/)
  element.props.onCancel(); await pending
})

for (const choice of ['Add them', 'Keep profile as is']) test(`a guest with only saved foods signing in is asked, and ${choice} is honoured`, async () => {
  let stored = { ...clone(DEF), restSec: 77, _ts: 5 }
  api.mockImplementation(async (path, opt) => {
    if (opt?.method === 'PUT') { stored = JSON.parse(opt.body).state; return { ok: true, rev: 2 } }
    return { state: clone(stored), rev: 1 }
  })
  useStore.setState({ S: saved(), user: { id: 'synthetic' } })
  const pending = useStore.getState().adoptProfile(askAddDeviceData)
  await new Promise(r => setTimeout(r, 0))
  const sheet = useUI.getState().sheets.at(-1)
  expect(sheet, 'saved foods must ask before adoption').toBeTruthy()
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host)
  try {
    await act(async () => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
    await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === choice).click())
    await pending
    expect(useStore.getState().S.restSec).toBe(77)
    if (choice === 'Add them') {
      expect(visibleFavourites(stored).map(f => f.label)).toEqual(['Oats'])
      expect(visibleFavourites(useStore.getState().S)).toHaveLength(1)
    } else expect(foods(stored)).toEqual([])
  } finally { act(() => root.unmount()); host.remove() }
})

test('Keep profile as is keeps foods saved for the account while adoption was pending, with their deletion map', async () => {
  let stored = { ...clone(DEF), _ts: 5 }
  api.mockImplementation(async (path, opt) => {
    if (opt?.method === 'PUT') { stored = JSON.parse(opt.body).state; return { ok: true, rev: 2 } }
    return { state: clone(stored), rev: 1 }
  })
  useStore.setState({ S: saved(), user: null })
  useStore.getState().setUser({ id: 'pending-account' }, { adopt: true })
  let answer
  const pending = useStore.getState().adoptProfile(() => new Promise(r => { answer = r }))
  await new Promise(r => setTimeout(r, 0))
  const kept = soup(), gone = soup()
  useStore.getState().update(s => { addRecipe(s, kept); addRecipe(s, gone) }, false)
  useStore.getState().update(s => deleteFood(s, gone.id), false)
  answer(false); await pending
  const S = useStore.getState().S
  expect(visibleRecipes(S).map(r => r.id)).toEqual([kept.id])
  expect(visibleRecipes(stored).map(r => r.id)).toEqual([kept.id])
  expect(S.deleted?.[FOODS_KEY]?.[gone.id]).toBeGreaterThan(0)
  expect(visibleFavourites(S)).toEqual([])
})

test('an offline removal, and the undo of a synced one, are changes owed', () => {
  const synced = saved(), id = synced[FOODS_KEY][0].id
  const fp = syncFingerprint(synced)
  const removed = clone(synced); deleteFood(removed, id)
  expect(countChanges(removed, fp)).toBe(1)
  const fpRemoved = syncFingerprint(removed)
  const undone = clone(removed); undoFood(undone, id)
  expect(countChanges(undone, fpRemoved)).toBe(1)
  expect(countChanges(clone(synced), fp)).toBe(0)
})

test('saved foods survive a reload, a backup round trip and a cross-tab merge; a reset hides them', async () => {
  useStore.getState().update(s => { saveFavourite(s, oats, ctx); addRecipe(s, soup()) }, false)
  const before = useStore.getState().S
  // Reload: the persisted copy holds the collection exactly.
  expect(JSON.parse(localStorage.getItem('gym_state_v1'))[FOODS_KEY]).toEqual(before[FOODS_KEY])
  // Backup: the JSON export is the state itself; importing it back restores both kinds.
  const backup = JSON.parse(stateJson(before))
  useStore.getState().resetEverything()
  expect(foods(useStore.getState().S)).toEqual([])
  // A stale tab that still holds them cannot bring them back past the reset.
  expect(foods(mergeStates(useStore.getState().S, before))).toEqual([])
  useStore.getState().importBackup(backup)
  const S = useStore.getState().S
  expect(visibleFavourites(S).map(f => f.label)).toEqual(['Oats'])
  expect(visibleRecipes(S).map(r => r.label)).toEqual(['Soup'])
})
