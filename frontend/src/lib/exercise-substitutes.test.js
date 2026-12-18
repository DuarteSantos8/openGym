import { describe, expect, it } from 'vitest'
import { EXDB, EXIDX } from './exercises.js'
import { eqAvailable } from './equipment.js'
import { SUBSTITUTE_FAMILIES, suggestedSubstitutes, relatedSubstitutes } from './exercise-substitutes.js'

describe('reviewed substitutes', () => {
  it('covers every catalogue exercise, without relying on a manually mapped movement family', () => {
    const missing = EXDB.filter(exercise => !relatedSubstitutes(EXDB, exercise).length)
    expect(missing.map(e => ({ id: e.id, name: e.n }))).toEqual([])
    expect(relatedSubstitutes(EXDB, EXIDX['8877']).every(e => e.tg === 'forearms')).toBe(true)
    expect(relatedSubstitutes(EXDB, EXIDX['5897']).every(e => e.cat === 'yoga')).toBe(true)
  }, 60000)   // every exercise against every other: 18 s on a CI runner with coverage, 2.5 s without
  it('offers lat stretches for dead hang without suggesting loaded pulls or unavailable hanging equipment', () => {
    const ex = EXIDX['5055']
    expect(suggestedSubstitutes(EXDB, ex)).toEqual([])
    const available = EXDB.filter(e => eqAvailable([], e))
    const related = relatedSubstitutes(available, ex)
    expect(related).toHaveLength(3)
    expect(related.every(e => e.tg === 'lats' && e.cat === 'stretching' && e.id !== ex.id)).toBe(true)
    expect(available.some(e => e.id === '10438')).toBe(false)
    expect(eqAvailable(['pull-up bar'], EXIDX['10438'])).toBe(true)
    expect(relatedSubstitutes(EXDB, { tg: 'lats' })).toEqual([])
    expect(relatedSubstitutes(EXDB, null)).toEqual([])
  })
  it('has unique, existing catalogue IDs and excludes self, other muscles and fly movements', () => {
    const ids = Object.values(SUBSTITUTE_FAMILIES).flat()
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.filter(id => !EXIDX[id])).toEqual([])
    const candidates = ['0025', '0308', '0405', '0289', '0662'].map(id => EXIDX[id])
    expect(suggestedSubstitutes(candidates, EXIDX['0025']).map(e => e.id)).toEqual(['0289', '0662'])
  })
  it('respects equipment and accessories, preserves favourite order and caps suggestions', () => {
    const available = EXDB.filter(e => eqAvailable(['dumbbell'], e))
    const suggestions = suggestedSubstitutes(available, EXIDX['0025'])
    expect(suggestions.map(e => e.id)).toEqual(['0662'])
    const ordered = ['0662', '0289', '0748', '0576'].map(id => EXIDX[id])
    expect(suggestedSubstitutes(ordered, EXIDX['0025']).map(e => e.id)).toEqual(['0662', '0289', '0748'])
  })
  it('does not guess for unknown, custom or missing exercise metadata', () => {
    expect(suggestedSubstitutes(EXDB, { id: 'custom', n: 'bench press', tg: 'pectorals' })).toEqual([])
    expect(suggestedSubstitutes(EXDB, { ...EXIDX['0025'], custom: true })).toEqual([])
    expect(suggestedSubstitutes(EXDB, null)).toEqual([])
    expect(suggestedSubstitutes(EXDB, { id: '0025' })).toEqual([])
  })
})

// N20 (#199): your own exercises on equal terms. A custom exercise names its muscles in the map's
// words ('chest'), the catalogue in its own ('pectorals'), and it has no catalogue type, so the two
// were never matched: a custom exercise was never offered, and nothing was offered for one.
describe('custom exercises as substitutes (N20)', () => {
  const familyIds = new Set(Object.values(SUBSTITUTE_FAMILIES).flat())
  const cablePress = EXDB.find(e => e.tg === 'pectorals' && e.cat === 'strength' && e.eq === 'cable' && !familyIds.has(e.id))
  // The shape CustomExForm writes.
  const own = (id, over = {}) => ({
    id, n: id, bp: 'chest', eq: 'cable', tg: 'chest', primaries: ['chest'], secondaries: ['triceps'], sm: ['triceps'],
    muscleGroups: ['chest', 'triceps'], mv: 2, desc: '', custom: true, ...over,
  })
  const mine = own('cMine')

  it('offers a custom exercise with muscles and kit like a catalogue one with the same', () => {
    expect(cablePress).toBeTruthy()
    const twin = EXDB.find(e => e.id !== cablePress.id && e.tg === 'pectorals' && e.cat === 'strength' && !familyIds.has(e.id))
    const got = relatedSubstitutes([cablePress, twin, mine], cablePress).map(e => e.id)
    expect(got).toContain(mine.id)
    expect(got).toContain(twin.id)
  })

  it('never offers a custom exercise with no muscles, or one on other muscles', () => {
    const bare = own('cBare', { tg: '', primaries: [], secondaries: [], sm: [], muscleGroups: [] })
    const legs = own('cLegs', { bp: 'upper legs', tg: 'quadriceps', primaries: ['quadriceps'], secondaries: [], sm: [], muscleGroups: ['quadriceps'] })
    expect(relatedSubstitutes([cablePress, bare, legs, mine], cablePress).map(e => e.id)).toEqual([mine.id])
  })

  it('offers catalogue exercises for a custom one: same muscle, same kind of exercise', () => {
    const got = relatedSubstitutes(EXDB, mine)
    expect(got).toHaveLength(3)
    expect(got.every(e => e.tg === 'pectorals' && e.cat === 'strength')).toBe(true)
    // A body-weight one of your own is matched with the catalogue's body-weight work.
    const pushup = own('cPush', { eq: 'body weight' })
    const bw = relatedSubstitutes(EXDB, pushup)
    expect(bw).toHaveLength(3)
    expect(bw.every(e => e.tg === 'pectorals' && e.cat === 'calisthenics')).toBe(true)
    // A cardio one with other cardio.
    const row = own('cRow', { bp: 'cardio', eq: 'leverage machine', tg: 'cardiovascular system', primaries: ['cardiovascular system'], secondaries: [], sm: [], muscleGroups: ['cardiovascular system'] })
    const cardio = relatedSubstitutes(EXDB, row)
    expect(cardio).toHaveLength(3)
    expect(cardio.every(e => e.cat === 'cardio')).toBe(true)
  })

  it('offers one custom exercise for another', () => {
    const other = own('cOther', { eq: 'dumbbell' })
    expect(relatedSubstitutes([mine, other], mine).map(e => e.id)).toEqual(['cOther'])
  })

  it('leaves the reviewed families to the catalogue', () => {
    expect(suggestedSubstitutes([mine, ...EXDB], EXIDX['0025']).some(e => e.custom)).toBe(false)
    expect(suggestedSubstitutes(EXDB, mine)).toEqual([])
  })
})
