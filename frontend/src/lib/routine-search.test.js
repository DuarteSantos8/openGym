import { describe, expect, it, vi } from 'vitest'
vi.mock('./exercise-aliases.js', async orig => ({ ...await orig(), exerciseAliases: e => (e?.id === '0043' ? ['Kniebeuge'] : []) }))
import { searchRoutines } from './routine-search.ts'

const R = (id, name, ex = [], folder) => ({ id, name, folder, ex: ex.map(id => ({ id })) })
const list = [R('p', 'Push-Pull A', ['0025']), R('l', 'Beine', ['0043'], 'Block 2'), R('o', 'Épaules', [], 'Archive'), { id: 'x', name: null }]
const ids = q => searchRoutines(list, q).map(r => r.id)

describe('searchRoutines (#2108)', () => {
  it('finds by name, folder and exercise, whatever the case, accents or hyphens', () => {
    expect(ids('push pull')).toEqual(['p'])
    expect(ids('EPAULES')).toEqual(['o'])
    expect(ids('block 2')).toEqual(['l'])
    expect(ids('bench')).toEqual(['p'])
    expect(ids('kniebeuge')).toEqual(['l'])
  })
  it('needs every word, in any order and anywhere in the routine', () => {
    expect(ids('squat beine')).toEqual(['l'])
    expect(ids('squat push')).toEqual([])
  })
  it('gives all of them for an empty search', () => {
    expect(ids('  ')).toEqual(['p', 'l', 'o', 'x'])
    expect(searchRoutines(null, 'a')).toEqual([])
  })
})
