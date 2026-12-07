import { expect, test } from 'vitest'
import apiCatalog from '../../../api/equipment-catalog.json'
import { ACC_V, ALL_EQUIPMENT } from './equipment.js'
import { KIND_IDS, machineFields } from './machine-kinds.js'

test('the token API equipment catalogue matches the app', () => {
  expect(apiCatalog.version).toBe(ACC_V)
  expect(apiCatalog.equipment).toEqual(ALL_EQUIPMENT)
  expect(apiCatalog.machines).toEqual(Object.fromEntries(
    KIND_IDS.map(id => [id, machineFields([], [id]).equipment]),
  ))
})
