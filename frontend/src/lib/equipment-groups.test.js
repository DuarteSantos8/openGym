import { describe, expect, it } from 'vitest'
import { EQUIPMENT_GROUPS, equipmentGroupOf, groupEquipment } from './equipment-groups.ts'
import { ALL_EQUIPMENT } from './equipment.js'
import { EXDB } from './exercises-data.js'

describe('equipment groups', () => {
  it('puts every piece of catalogue equipment in a named group, none in Other', () => {
    const catalogue = [...new Set(EXDB.map(e => e.eq).filter(Boolean))]
    expect(catalogue.filter(eq => equipmentGroupOf(eq) === 'other')).toEqual([])
  })

  it('knows the equipment the catalogue does not use yet, and the accessories', () => {
    expect(ALL_EQUIPMENT.filter(eq => equipmentGroupOf(eq) === 'other')).toEqual([])
  })

  it('sends equipment it does not know to Other instead of dropping it', () => {
    expect(equipmentGroupOf('hover board')).toBe('other')
    expect(groupEquipment(['dumbbell', 'hover board']).map(g => [g.id, g.items])).toEqual([['free', ['dumbbell']], ['other', ['hover board']]])
  })

  it('does not mistake names on Object.prototype for groups', () => {
    for (const eq of ['Constructor', 'toString', '__proto__', 'hasOwnProperty']) expect(equipmentGroupOf(eq)).toBe('other')
    expect(groupEquipment(['Constructor', 'dumbbell']).map(g => [g.id, g.items])).toEqual([['free', ['dumbbell']], ['other', ['Constructor']]])
  })

  it('keeps each group in the order it was given, and the groups in their own order', () => {
    const groups = groupEquipment(['roller', 'dumbbell', 'cable', 'body weight', 'barbell', 'stationary bike', 'band'])
    expect(groups.map(g => g.id)).toEqual(['body', 'free', 'machines', 'cardio', 'balls'])
    expect(groups.find(g => g.id === 'free').items).toEqual(['dumbbell', 'barbell'])
    expect(groups.find(g => g.id === 'body').items).toEqual(['body weight', 'band'])
  })

  it('lists each option exactly once and leaves out empty groups', () => {
    const opts = ALL_EQUIPMENT.slice(0, 12)
    const groups = groupEquipment(opts)
    expect(groups.flatMap(g => g.items).sort()).toEqual([...opts].sort())
    expect(groups.every(g => g.items.length > 0)).toBe(true)
    expect(groupEquipment([])).toEqual([])
  })

  it('matches whatever the case or spacing', () => {
    expect(equipmentGroupOf(' Smith Machine ')).toBe('machines')
  })

  it('ends with Other, after every named group', () => {
    expect(EQUIPMENT_GROUPS.at(-1)).toBe('other')
    expect(new Set(EQUIPMENT_GROUPS).size).toBe(EQUIPMENT_GROUPS.length)
  })
})
