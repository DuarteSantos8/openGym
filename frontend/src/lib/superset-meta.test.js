import { describe, it, expect } from 'vitest'
import { cleanupSg, pairAdjacent, unpairSuperset } from './history.js'
import { supersetMeta, setSupersetMeta, syncSupersetMeta } from './superset-meta.js'
import { restSecFor } from './supersetFlow.js'

describe('a superset\'s name and rest between rounds (#292)', () => {
  it('is written onto every member and read back from the group', () => {
    const ex = [{ id: 'a', sg: 'g' }, { id: 'b', sg: 'g' }, { id: 'c' }]
    setSupersetMeta(ex, 'g', { name: '  Arms finisher ', rest: 75 })
    expect(ex[0]).toMatchObject({ sgName: 'Arms finisher', sgRest: 75 })
    expect(ex[1]).toMatchObject({ sgName: 'Arms finisher', sgRest: 75 })
    expect(ex[2].sgName).toBeUndefined()
    expect(supersetMeta(ex, [0, 1])).toEqual({ name: 'Arms finisher', rest: 75 })
    setSupersetMeta(ex, 'g', { name: '', rest: 0 })
    expect(ex[0].sgName).toBeUndefined()
    expect(ex[0].sgRest).toBeUndefined()
  })
  it('a new member takes the group\'s values, one that left drops them', () => {
    const ex = [{ id: 'a', sg: 'g', sgName: 'Pair', sgRest: 60 }, { id: 'b', sg: 'g' }, { id: 'c', sgName: 'Old', sgRest: 30 }]
    syncSupersetMeta(ex)
    expect(ex[1]).toMatchObject({ sgName: 'Pair', sgRest: 60 })
    expect(ex[2].sgName).toBeUndefined()
  })
  it('the group\'s rest replaces the longest member rest after a round', () => {
    const entries = [{ target: { restSec: 120, sgRest: 45 } }, { target: { restSec: 90, sgRest: 45 } }]
    expect(restSecFor(entries, [0, 1], 90)).toBe(45)
    // On a single exercise a leftover value means nothing.
    expect(restSecFor(entries, [0], 90)).toBe(120)
    expect(restSecFor([{ target: { restSec: 120 } }, { target: {} }], [0, 1], 90)).toBe(120)
  })
})

describe('optional rest between superset stations', () => {
  it('follows the group when members join or leave, and can be switched off', () => {
    const ex = [{ id: 'a', sg: 'g' }, { id: 'b', sg: 'g' }]
    setSupersetMeta(ex, 'g', { gap: 15 })
    ex.push({ id: 'c', sg: 'g' })
    delete ex[0].sg
    syncSupersetMeta(ex)
    expect(ex[0].sgGap).toBeUndefined()
    expect(ex[2].sgGap).toBe(15)
    expect(supersetMeta(ex, [1, 2]).gap).toBe(15)
    setSupersetMeta(ex, 'g', { gap: 0 })
    expect(ex.every(e => e.sgGap === undefined)).toBe(true)
  })
})


it('drops the transition when a superset is unpaired', () => {
  const ex = [{ id: 'a', sg: 'g', sgGap: 15 }, { id: 'b', sgGap: 15 }]
  cleanupSg(ex)
  expect(ex.every(e => !e.sgGap)).toBe(true)
})


describe('live-session transition metadata', () => {
  it('does not resurrect the old gap when an unpaired member joins a new partner', () => {
    const original = [
      { id: 'a', sg: 'g', target: { sgGap: 15 } },
      { id: 'b', sg: 'g', target: { sgGap: 15 } },
      { id: 'c', target: {} },
    ]
    const unpaired = unpairSuperset(original, 1)
    expect(unpaired[0].target.sgGap).toBeUndefined()
    expect(unpaired[1].target.sgGap).toBeUndefined()
    const paired = pairAdjacent(unpaired, 1, 2)
    expect(supersetMeta(paired, [1, 2], { onTarget: true }).gap).toBeUndefined()
    expect(original[0].target.sgGap).toBe(15)
    expect(original[1].target.sgGap).toBe(15)
  })
  it('discards legacy orphan gaps before pairing while preserving established groups', () => {
    const paired = pairAdjacent([{ target: { sgGap: 15 } }, { target: {} }], 0, 1)
    expect(paired[0].target.sgGap).toBeUndefined()
    const entries = [{ sg: 'g', target: { sgGap: 20 } }, { sg: 'g', target: { sgGap: 20 } }, { target: {} }]
    expect(pairAdjacent(entries, 1, 2)[0].target.sgGap).toBe(20)
  })
})
