import { describe, expect, it } from 'vitest'
import { matchRoutines } from './routine-search.js'

const names = { a: 'Hip Thrust', b: 'Bench Press', c: 'Elevação lateral' }
const nameOf = id => names[id] || ''
const R = [
  { id: 'r1', name: 'Push A', ex: [{ id: 'b' }] },
  { id: 'r2', name: 'Glutes', folder: 'Lower', ex: [{ id: 'a' }] },
  { id: 'r3', name: 'Shoulders', folder: 'Archive', ex: [{ id: 'c' }] },
]
const ids = (q) => matchRoutines(R, q, nameOf).map(r => r.id)

describe('matchRoutines (#2108)', () => {
  it('finds by name, folder or an exercise in it, any case', () => {
    expect(ids('push')).toEqual(['r1'])
    expect(ids('LOWER')).toEqual(['r2'])
    expect(ids('hip thr')).toEqual(['r2'])
    expect(ids('archive')).toEqual(['r3'])
  })
  it('ignores accents and needs every word', () => {
    expect(ids('elevacao')).toEqual(['r3'])
    expect(ids('bench a')).toEqual(['r1'])
    expect(ids('bench lower')).toEqual([])
    expect(matchRoutines([{ id: 'tr', name: 'Isınma' }], 'ISINMA').map(r => r.id)).toEqual(['tr'])
  })
  it('a blank query is every routine, in order; junk in the list is skipped', () => {
    expect(ids('  ')).toEqual(['r1', 'r2', 'r3'])
    expect(matchRoutines([null, { id: 'x', name: 'X' }], 'x').map(r => r.id)).toEqual(['x'])
    expect(matchRoutines(undefined, 'x')).toEqual([])
  })
})
