import { describe, expect, it } from 'vitest'
import { favIds, isFav, toggleFav, sortFavouritesFirst, sortYoursFirst, sortForBrowsing, usageOf } from './favourites.js'
import { BODYPARTS, CATALOGUE, EXIDX } from './exercises.ts'
import { _setLangState } from './i18n-core.ts'

const ex = id => ({ id, n: id })

describe('favourites', () => {
  it('reads a profile without the field as no favourites', () => {
    expect(favIds({})).toEqual([])
    expect(favIds({ favEx: null })).toEqual([])
    expect(isFav({}, '0001')).toBe(false)
  })

  it('toggles an id in and out of the list and reports the new state', () => {
    const s = {}
    expect(toggleFav(s, '0001')).toBe(true)
    expect(toggleFav(s, 'c123')).toBe(true)
    expect(s.favEx).toEqual(['0001', 'c123'])
    expect(isFav(s, '0001')).toBe(true)
    expect(toggleFav(s, '0001')).toBe(false)
    expect(s.favEx).toEqual(['c123'])
  })

  it('moves favourites to the front and keeps both halves in their original order', () => {
    const list = ['a', 'b', 'c', 'd', 'e'].map(ex)
    const S = { favEx: ['d', 'b', 'zzz-not-listed'] }
    expect(sortFavouritesFirst(list, S).map(e => e.id)).toEqual(['b', 'd', 'a', 'c', 'e'])
  })

  it('returns the very same list when there are no favourites', () => {
    const list = ['a', 'b'].map(ex)
    expect(sortFavouritesFirst(list, {})).toBe(list)
  })
})

describe('sortYoursFirst', () => {
  const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]
  it('puts favourites, then exercises you use, then the rest, each in search order', () => {
    expect(sortYoursFirst(list, { favEx: ['d'] }, { c: 3, b: 1 }).map(e => e.id)).toEqual(['d', 'b', 'c', 'a'])
  })
  it('leaves the search order alone when nothing is yours', () => {
    expect(sortYoursFirst(list, {}, {})).toBe(list)
  })
  it('counts routines and logged workouts as use', () => {
    expect(usageOf({ routines: [{ ex: [{ id: 'a' }] }], workouts: [{ entries: [{ id: 'a' }, { id: 'b' }] }] })).toEqual({ a: 2, b: 1 })
  })
})

describe('sortForBrowsing', () => {
  const chest = CATALOGUE.filter(e => e.bp === 'chest')
  const ids = (list, S = {}, usage = {}, w) => sortForBrowsing(list, S, usage, w).map(e => e.id)

  it('opens on everyday lifts, not on the alphabetically first exercise', () => {
    expect(ids(chest)[0]).toBe('0025')
    expect(ids(CATALOGUE).slice(0, 10)).toContain('0025')
    for (const bp of BODYPARTS) if (bp !== 'neck') {
      expect(sortForBrowsing(CATALOGUE.filter(e => e.bp === bp), {}, {}).slice(0, 5).some(e => ['stretching', 'mobility', 'yoga'].includes(e.cat)), bp).toBe(false)
    }
  })

  it('opens cardio on the machines and a run, not on the bear crawl', () => {
    const first = ids(CATALOGUE.filter(e => e.bp === 'cardio')).slice(0, 6)
    expect(first).toEqual(expect.arrayContaining(['2197', '0798', '1161', '0685']))
  })

  it('puts favourites first, then what you use (most used first), then your own, then the rest', () => {
    const own = { id: 'c1', n: 'my press', bp: 'chest', custom: true }
    const got = ids([own, ...chest], { favEx: ['1254'] }, { '0251': 2, '0308': 9 })
    expect(EXIDX['1254'].bp).toBe('chest')
    expect(got.slice(0, 5)).toEqual(['1254', '0308', '0251', 'c1', '0025'])
    expect(got).toHaveLength(chest.length + 1)
    expect(new Set(got).size).toBe(got.length)
  })

  it('leads with what works the chosen muscle most, and does not touch the list it was given', () => {
    const list = [EXIDX['0025'], EXIDX['0241']], before = [...list]
    expect(ids(list, {}, {}, e => (e.id === '0241' ? 1 : 0.5))).toEqual(['0241', '0025'])
    expect(list).toEqual(before)
  })

  it('goes from A to Z in the reader\'s language after the everyday lifts', () => {
    const neck = CATALOGUE.filter(e => e.bp === 'neck').slice(0, 3)
    _setLangState('de', {}, null, { [neck[0].id]: 'Zug', [neck[1].id]: 'Ärmel', [neck[2].id]: 'Beuge' })
    try { expect(ids(neck)).toEqual([neck[1].id, neck[2].id, neck[0].id]) } finally { _setLangState('en', {}, null, null) }
  })
})
