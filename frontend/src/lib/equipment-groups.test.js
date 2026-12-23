import { describe, expect, it } from 'vitest'
import { ALL_EQUIPMENT } from './equipment.js'
import { EXDB } from './exercises-data.js'
import { EQUIP_GROUPS, groupOf, groupKinds, groupValue, groupIdOf, eqMatches, eqOnAmong, toggleEq } from './equipment-groups.js'

describe('equipment groups', () => {
  it('names every kind the catalogue and an equipment profile know, each in one group', () => {
    const named = EQUIP_GROUPS.flatMap(g => g.kinds)
    expect(new Set(named).size).toBe(named.length)
    for (const k of ALL_EQUIPMENT) expect(named, k).toContain(k)
    for (const k of new Set(EXDB.map(e => e.eq).filter(Boolean))) expect(named, k).toContain(k)
    expect(groupOf('something new')).toBe('other')
  })

  it('sorts kinds into the groups in the groups’ order, an empty group left out', () => {
    expect(groupKinds(['cable', 'dumbbell', 'body weight', 'kettlebell', 'something new'])).toEqual([
      { id: 'bw', label: 'body weight', kinds: ['body weight'] },
      { id: 'free', label: 'Free weights', kinds: ['dumbbell', 'kettlebell'] },
      { id: 'cable', label: 'Cables', kinds: ['cable'] },
      { id: 'other', label: 'Other', kinds: ['something new'] },
    ])
    expect(groupKinds(null)).toEqual([])
  })

  it('a pick is a kind or a whole group, and any of several will do', () => {
    expect(groupIdOf(groupValue('free'))).toBe('free')
    expect(groupIdOf('dumbbell')).toBe(null)
    expect(eqMatches([], { eq: 'cable' })).toBe(true)
    expect(eqMatches(['dumbbell'], { eq: 'kettlebell' })).toBe(false)
    expect(eqMatches(['dumbbell', 'cable'], { eq: 'cable' })).toBe(true)
    expect(eqMatches([groupValue('free')], { eq: 'kettlebell' })).toBe(true)
    expect(eqMatches([groupValue('free')], { eq: 'barbell' })).toBe(false)
    expect(eqMatches([groupValue('free'), 'barbell'], { eq: 'barbell' })).toBe(true)
    expect(eqMatches([groupValue('other')], { eq: 'something new' })).toBe(true)
    expect(eqMatches([groupValue('free')], {})).toBe(false)
  })

  it('keeps a pick only while the list has something under it (#71)', () => {
    expect(eqOnAmong([groupValue('free'), 'cable'], ['kettlebell', 'cable'])).toEqual([groupValue('free'), 'cable'])
    expect(eqOnAmong([groupValue('free'), 'cable'], ['cable'])).toEqual(['cable'])
    expect(eqOnAmong(['dumbbell'], ['cable'])).toEqual([])
    expect(eqOnAmong([], ['cable'])).toEqual([])
  })

  it('a tap adds a pick or takes it off; a group covers its kinds, a kind takes its group’s place', () => {
    expect(toggleEq([], 'cable')).toEqual(['cable'])
    expect(toggleEq(['cable'], 'cable')).toEqual([])
    expect(toggleEq(['cable', 'dumbbell', 'kettlebell'], groupValue('free'))).toEqual(['cable', groupValue('free')])
    expect(toggleEq(['cable', groupValue('free')], 'dumbbell')).toEqual(['cable', 'dumbbell'])
    expect(toggleEq([groupValue('bar')], groupValue('free'))).toEqual([groupValue('bar'), groupValue('free')])
  })
})
