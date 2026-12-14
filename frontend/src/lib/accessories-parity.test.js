// The server's exercise library (api/domain/library.js gymAccessories) reads a profile's accessories with its own
// copy of profileEquipment's migration, because the api cannot import this app. These tests hold
// the copy to the original, and the generated library index to accessoriesOf.
import { describe, it, expect } from 'vitest'
import { gymAccessories, LIB_BY_ID, ACCESSORIES as API_ACCESSORIES } from '../../../api/domain/library.js'
import { profileEquipment, accessoriesOf, ACCESSORIES, ACC_V } from './equipment.js'
import { EXDB } from './exercises-data.js'

describe('gymAccessories', () => {
  it('lists the same accessories', () => {
    expect(API_ACCESSORIES).toEqual(ACCESSORIES)
  })

  it('agrees with profileEquipment for every profile version and kit', () => {
    const kits = [[], ['body weight'], ['dumbbell'], ['bench'], ['dumbbell', 'bench'], ['roller'], ['pull-up bar'],
      ['barbell'], ['cable'], ['leverage machine'], ['smith machine'], ['bench', 'adjustable bench'], [...ACCESSORIES],
      ['barbell', 'bench', 'pull-up bar']]
    const off = []
    for (const equipment of kits) for (const accV of [undefined, 0, 1, 2, 3, ACC_V]) {
      const p = { id: 'p', name: 'P', equipment, ...(accV === undefined ? {} : { accV }) }
      const want = profileEquipment(p).filter(a => ACCESSORIES.includes(a))
      const got = gymAccessories({ equipFilterOn: true, activeEquipId: 'p', equipProfiles: [p] })
      if (JSON.stringify(got) !== JSON.stringify(want)) off.push([equipment.join('+'), accV, got, want])
    }
    expect(off).toEqual([])
  })

  it('the library index holds accessoriesOf for every exercise', () => {
    const off = EXDB.filter(e => JSON.stringify(LIB_BY_ID.get(e.id)?.acc || []) !== JSON.stringify(accessoriesOf(e))).map(e => e.id)
    expect(off).toEqual([])
  })
})
