import { describe, it, expect } from 'vitest'
import { cleanObservation, photoCandidates, customDraft, SURE_CONFIDENCE } from './machine-photo.js'
import { EXDB } from './exercises-data.js'

const TARGETS = new Set(EXDB.map(e => e.tg))
const byId = id => EXDB.find(e => e.id === id)
const ids = r => r.candidates.map(c => c.ex.id)

describe('cleanObservation', () => {
  it('keeps only words from the closed sets', () => {
    const o = cleanObservation({ kind: 'leg-curl', eq: 'spaceship', brand: '  Life   Fitness ', movement: 'Seated LEG curl', target: 'hamstrings', confidence: 3 }, { targets: TARGETS })
    expect(o).toMatchObject({ kind: 'leg-curl', eq: 'leverage machine', brand: 'Life Fitness', movement: 'seated leg curl', target: 'hamstrings', confidence: 1, gym: true })
  })

  it('drops a made-up kind, target or exercise id and is null for no answer', () => {
    const o = cleanObservation({ kind: 'quantum-press', id: '0001', target: 'spleen', confidence: 'high' }, { targets: TARGETS })
    expect(o.kind).toBe(null)
    expect(o.eq).toBe(null)
    expect(o.target).toBe('')
    expect(o.confidence).toBe(0)
    expect('id' in o).toBe(false)
    expect(cleanObservation(null)).toBe(null)
    expect(cleanObservation([])).toBe(null)
  })

  it('reads "not gym kit" only from an explicit false', () => {
    expect(cleanObservation({ gym: false }).gym).toBe(false)
    expect(cleanObservation({}).gym).toBe(true)
  })
})

describe('photoCandidates', () => {
  const legPressLike = EXDB.find(e => e.mk === 'leg-press' && e.tg === 'quads')

  it('stays inside the photographed kind', () => {
    const obs = cleanObservation({ kind: 'leg-curl', movement: 'lying leg curl', confidence: 0.9 })
    const r = photoCandidates(EXDB, obs, { like: legPressLike })
    expect(r.unknown).toBe(false)
    expect(r.candidates.length).toBeGreaterThan(0)
    expect(r.candidates.every(c => c.ex.mk === 'leg-curl')).toBe(true)
  })

  it('ranks the movement read off the machine first', () => {
    const obs = cleanObservation({ kind: 'leg-curl', movement: 'seated leg curl', confidence: 0.9 })
    const r = photoCandidates(EXDB, obs)
    expect(r.candidates[0].ex.n).toMatch(/seated/)
    expect(r.candidates[0].why).toContain('movement')
  })

  it('without movement words, ranks the swapped exercise\'s muscle first', () => {
    const like = EXDB.find(e => e.mk === 'chest-press' && e.tg === 'pectorals')
    const obs = cleanObservation({ kind: 'pec-deck', confidence: 0.8 })
    const r = photoCandidates(EXDB, obs, { like })
    expect(r.candidates[0].ex.tg).toBe('pectorals')
    expect(r.candidates[0].why).toContain('muscle')
  })

  it('never offers the exercise being swapped away from', () => {
    const obs = cleanObservation({ kind: 'leg-press', confidence: 0.9 })
    expect(ids(photoCandidates(EXDB, obs, { like: legPressLike, max: 50 }))).not.toContain(legPressLike.id)
  })

  it('ranks up a machine logged before with the same brand, and your usual pick', () => {
    const pool = EXDB.filter(e => e.mk === 'seated-row')
    const pick = pool[pool.length - 1]
    const obs = cleanObservation({ kind: 'seated-row', brand: 'Technogym', confidence: 0.7 })
    const r = photoCandidates(EXDB, obs, { brands: new Map([[pick.id, ['technogym']]]), usage: { [pick.id]: 5 } })
    expect(r.candidates[0].ex.id).toBe(pick.id)
    expect(r.candidates[0].why).toEqual(expect.arrayContaining(['brand', 'yours']))
  })

  it('finds a custom exercise made from an earlier photo of the same kind', () => {
    const mine = { id: 'c_glute', n: 'Glute drive', eq: 'leverage machine', mk: 'hip-thrust', tg: 'glutes', bp: 'upper legs' }
    const obs = cleanObservation({ kind: 'hip-thrust', movement: 'glute drive', confidence: 0.9 })
    const r = photoCandidates([mine, ...EXDB], obs)
    expect(r.candidates[0].ex.id).toBe('c_glute')
  })

  it('preselects only when confident and clearly ahead', () => {
    const strong = cleanObservation({ kind: 'leg-curl', movement: 'seated leg curl', confidence: 0.9 })
    const weak = { ...strong, confidence: SURE_CONFIDENCE - 0.1 }
    expect(photoCandidates(EXDB, weak).sure).toBe(false)
    const vague = cleanObservation({ kind: 'smith', confidence: 0.95 })
    expect(photoCandidates(EXDB, vague).sure).toBe(false)
  })

  it('falls back to the equipment value for a cable station', () => {
    const obs = cleanObservation({ eq: 'cable', attachment: 'rope', movement: 'triceps pushdown', target: 'triceps', confidence: 0.8 }, { targets: TARGETS })
    const r = photoCandidates(EXDB, obs)
    // "Pushdown" alone also reaches the lat pushdown: the muscle the model saw is what decides.
    expect(r.candidates.every(c => c.ex.eq === 'cable')).toBe(true)
    expect(r.candidates[0].ex.tg).toBe('triceps')
  })

  it('is unknown when nothing in the library fits, and not offered for non-gym pictures', () => {
    expect(photoCandidates(EXDB, cleanObservation({ confidence: 0.9 })).unknown).toBe(true)
    expect(photoCandidates([], cleanObservation({ kind: 'leg-press' })).unknown).toBe(true)
    const notGym = photoCandidates(EXDB, cleanObservation({ kind: 'leg-press', gym: false }))
    expect(notGym).toEqual({ candidates: [], sure: false, unknown: false })
  })
})

describe('customDraft', () => {
  it('fills the create form from the answer and the swapped exercise', () => {
    const like = byId(EXDB.find(e => e.mk === 'leg-press').id)
    const d = customDraft(cleanObservation({ kind: 'squat-machine', movement: 'pendulum squat', brand: 'Atlantis', confidence: 0.4 }), like)
    expect(d).toEqual({ n: 'Pendulum squat (Atlantis)', eq: 'leverage machine', mk: 'squat-machine', bp: like.bp, primaries: [like.tg], brand: 'Atlantis' })
  })

  it('does not repeat a brand already in the name, and is null without an answer', () => {
    const d = customDraft(cleanObservation({ kind: 'chest-press', movement: 'hammer strength iso press', brand: 'Hammer Strength' }))
    expect(d.n).toBe('Hammer strength iso press')
    expect(customDraft(null)).toBe(null)
  })
})
