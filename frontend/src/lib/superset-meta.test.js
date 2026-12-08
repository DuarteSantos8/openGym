import { describe, it, expect } from 'vitest'
import { supersetMeta, setSupersetMeta, syncSupersetMeta, cleanSgGap } from './superset-meta.js'
import { restSecFor } from './supersetFlow.js'
import { copyRoutine } from './routines.js'
import { rememberRegular, restoreRegular } from './circuit.js'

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

describe('the rest between a superset\'s members (#1656)', () => {
  it('is written onto every member, read back from the group and cleared with 0', () => {
    const ex = [{ id: 'a', sg: 'g' }, { id: 'b', sg: 'g' }, { id: 'c' }]
    setSupersetMeta(ex, 'g', { rest: 90, gap: 15 })
    expect(ex.map(e => e.sgGap)).toEqual([15, 15, undefined])
    expect(supersetMeta(ex, [0, 1])).toEqual({ name: '', rest: 90, gap: 15 })
    setSupersetMeta(ex, 'g', { rest: 90, gap: 0 })
    expect(ex.some(e => 'sgGap' in e)).toBe(false)
    expect(supersetMeta(ex, [0, 1])).toEqual({ name: '', rest: 90 })
  })
  it('follows members in and out of the group', () => {
    const ex = [{ id: 'a', sg: 'g', sgGap: 20 }, { id: 'b', sg: 'g' }, { id: 'c', sgGap: 30 }]
    syncSupersetMeta(ex)
    expect(ex[1].sgGap).toBe(20)
    expect(ex[2].sgGap).toBeUndefined()
  })
  it('reads only a positive number, capped at the rest picker\'s 15 minutes', () => {
    expect([15, '15', 14.6, 0, -3, 'x', null, true, [15], {}, 99999].map(cleanSgGap)).toEqual([15, 15, 15, 0, 0, 0, 0, 0, 0, 0, 900])
  })
  it('a duplicated routine keeps it', () => {
    const copy = copyRoutine({ id: 'r', name: 'Pair', ex: [{ id: 'a', sg: 'g', sgGap: 15 }, { id: 'b', sg: 'g', sgGap: 15 }] })
    expect(copy.ex.map(e => e.sgGap)).toEqual([15, 15])
  })
  it('comes back when a routine goes from a circuit back to Regular', () => {
    const ex = [{ id: 'a', sets: 3, sg: 'g', sgGap: 15 }, { id: 'b', sets: 3, sg: 'g', sgGap: 15 }]
    rememberRegular(ex)
    for (const e of ex) { delete e.sgGap; e.sgCircuit = { mode: 'circuit', rounds: 3 } }
    restoreRegular(ex)
    expect(ex.map(e => e.sgGap)).toEqual([15, 15])
  })
})
