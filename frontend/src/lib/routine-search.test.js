import { describe, expect, it, vi } from 'vitest'
import { _setLangState } from './i18n-core.ts'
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
  it('knows the short forms of the exercise search, after the routines that have the words as typed', () => {
    const more = [R('d', 'Hinge', ['0085']), R('n', 'Day two', ['0289']), R('named', 'DB only'), R('h', 'Pull', ['0811'])]
    const find = q => searchRoutines(more, q).map(r => r.id)
    expect(find('rdl')).toEqual(['d'])
    expect(find('db')).toEqual(['named', 'n'])
    expect(find('db bench')).toEqual(['n'])
    expect(find('bb rdl')).toEqual(['d'])
    expect(find('hex bar')).toEqual(['h'])
    expect(find('ohp')).toEqual([])
  })
  it('knows the other number of a word in the language of the app', () => {
    _setLangState('de', {}, null, { '0652': 'Klimmzug' })
    try { expect(searchRoutines([R('u', 'Oben', ['0652']), R('b', 'Beine', ['0043'])], 'klimmzüge').map(r => r.id)).toEqual(['u']) }
    finally { _setLangState('en', {}, null, null) }
  })
  it('gives all of them for an empty search', () => {
    expect(ids('  ')).toEqual(['p', 'l', 'o', 'x'])
    expect(searchRoutines(null, 'a')).toEqual([])
  })
})
