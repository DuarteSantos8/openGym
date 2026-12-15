import { test, expect } from 'vitest'
import nutrition from './__fixtures__/contracts/nutrition-entry.json'
import sourced from './__fixtures__/contracts/nutrition-source-entry.json'
import { sourceFingerprint, sourceSnapshot } from './nutrition/food-source.js'
import activity from './__fixtures__/contracts/activity.json'
import link from './__fixtures__/contracts/provider-link.json'
import deleted from './__fixtures__/contracts/tombstoned-profile.json'
import older from './__fixtures__/contracts/older-nutrition-entry.json'
import { mergeStates, stampOptionalCollections, visibleOptionalEntries } from './sync-merge.js'
import { stateJson } from './state-json.js'

test('confirmed source fixture retains original ml basis and fingerprint across serialization', () => {
  const restored = JSON.parse(stateJson({ nutritionEntries: [sourced] })).nutritionEntries[0]
  expect(restored).toEqual(sourced)
  expect(sourceSnapshot(restored.sourceSnapshot)).toEqual(restored.sourceSnapshot)
  expect(sourceFingerprint(restored.sourceSnapshot)).toBe(restored.contentFingerprint)
  expect(restored.amountMl).toBe(250)
  expect(restored.energyKcal).toBe(100)
  expect(restored).not.toHaveProperty('amountG')
  expect(restored).not.toHaveProperty('fatG')
})

test('canonical fixtures round-trip without changing units, provenance, unknown fields or tombstones', () => {
  const S = { ...deleted, importedActivities: [activity], providerLinks: [link], workouts: [], unit: 'lb' }
  const restored = JSON.parse(stateJson(S))
  expect(restored).toEqual(S)
  const merged = mergeStates(restored, { unit: 'kg', workouts: [], _ts: 1, nutritionEntries: [older] })
  expect(visibleOptionalEntries(merged, 'nutritionEntries')).toEqual([])
  expect(merged.importedActivities[0].distanceM).toBe(5000)
  expect(merged.importedActivities[0].contentFingerprint).toBe(activity.contentFingerprint)
  expect(merged.providerLinks[0].serverConnectionId).toBe(link.serverConnectionId)
})
test('an older schema can be read without silently filling missing nutrients with zero', () => {
  const merged = mergeStates({ nutritionEntries: [nutrition] }, { nutritionEntries: [older] })
  expect(merged.nutritionEntries[0].schemaVersion).toBe(1)
  expect(older.proteinG).toBeUndefined()
  expect(merged.nutritionEntries[0].proteinG).toBe(8)
})
test('optional hooks do not add any key or change serialized bytes in a legacy profile', () => {
  const text = '{"unit":"kg","workouts":[],"routines":[],"modules":{"body":false},"_ts":42}'
  const saved = JSON.parse(text), next = JSON.parse(text)
  stampOptionalCollections(saved, next, 43)
  expect(stateJson(next)).toBe(text)
})

test('saved foods round-trip unchanged; an unreadable one stays opaque and a logged serving is a diary entry', async () => {
  const { default: foods } = await import('./__fixtures__/contracts/nutrition-foods.json')
  const { visibleFavourites, visibleRecipes, unsupportedFoods, recipeEntry } = await import('./nutrition/foods.js')
  const { normalizeEntry } = await import('./nutrition/entry.js')
  const S = { workouts: [], unit: 'kg', nutritionFoods: foods }
  const restored = JSON.parse(stateJson(S))
  expect(restored).toEqual(S)
  expect(visibleFavourites(restored).map(f => f.label)).toEqual(['Fixture oats'])
  expect(visibleRecipes(restored).map(r => r.label)).toEqual(['Fixture soup'])
  expect(unsupportedFoods(restored)).toBe(1)
  const merged = mergeStates(restored, { unit: 'kg', workouts: [], _ts: 1 })
  expect(merged.nutritionFoods.find(r => r.schemaVersion === 2)).toMatchObject({ futureField: { kept: true } })
  const entry = recipeEntry(visibleRecipes(restored)[0], { count: 1, day: '2026-11-14', meal: 'dinner', now: new Date('2026-11-14T10:00:00Z'), timeZone: 'UTC' })
  expect(normalizeEntry(entry).supported).toBe(true)
  expect(entry).toMatchObject({ energyKcal: 68, amountMl: 480, serving: { size: 480, unit: 'mL' } })
  expect(entry).not.toHaveProperty('proteinG')
})
