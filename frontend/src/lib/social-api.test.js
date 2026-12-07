import { describe, it, expect } from 'vitest'
import { socialOn, tierOf, tierProgress, boardRows, boardLifts, socialError, tierName, tierStep, tierLabel, muscleGroups, tierFills, GROUPS, TIERS } from './social-api.js'
import { SPECS } from '../../../api/social/exercise-specs.js'
import { decodeSpec } from '../../../api/social/spec-code.js'

describe('social-api', () => {
  it('is on only for a signed-in, non-guest profile on a server that has it', () => {
    expect(socialOn({ social: { on: true } }, { id: 'a' })).toBe(true)
    expect(socialOn({ social: { on: true } }, { id: 'a', guest: true })).toBe(false)
    expect(socialOn({ social: { on: true } }, null)).toBe(false)
    expect(socialOn({}, { id: 'a' })).toBe(false)
  })
  it('names tiers and how far to the next', () => {
    expect(tierOf(0)).toBe(null)
    expect(tierOf(450)).toBe('gold')
    expect(tierName(null)).toBe('Unranked')
    expect(tierName('grandmaster')).toBe('Grandmaster')
    expect(tierProgress(450)).toEqual({ frac: 0.5, toNext: 50, next: 'platinum' })
    expect(tierProgress(100)).toMatchObject({ toNext: 100, next: 'bronze' })
    expect(tierProgress(950).toNext).toBe(null)
    expect(tierProgress(0)).toEqual({ frac: 0, toNext: 1, next: 'iron' })
  })
  it('sorts a board, ties share a place, nothing on it goes last without one', () => {
    const rows = [
      { id: 'me', me: true, name: 'Me', overall: { score: 300 }, lifts: { bench: 400 }, muscles: {}, week: 2 },
      { id: 'a', name: 'Ana', overall: { score: 500 }, lifts: { bench: 400 }, muscles: { chest: 10 } },
      { id: 'b', name: 'Ben', overall: { score: 0 }, lifts: {}, muscles: {}, week: 3 },
    ]
    expect(boardRows(rows, 'overall').map(r => [r.id, r.place])).toEqual([['a', 1], ['me', 2], ['b', null]])
    expect(boardRows(rows, 'lift:bench').map(r => [r.id, r.place])).toEqual([['me', 1], ['a', 1], ['b', null]])
    expect(boardRows(rows, 'muscle:chest')[0].id).toBe('a')
    expect(boardRows(rows, 'week').map(r => [r.id, r.value])).toEqual([['b', 3], ['me', 2], ['a', undefined]].map(([i, v]) => [i, v ?? null]))
    expect(boardRows([{ id: 'x', name: 'X', cardio: { score: 450 } }, ...rows], 'cardio').map(r => [r.id, r.place])).toEqual([['x', 1], ['me', null], ['a', null], ['b', null]])
    expect(boardRows(null, 'overall')).toEqual([])
    // A friend sharing workouts but not ranks: on the points board only.
    const more = [...rows.map(r => ({ ...r, points: r.week ? r.week * 20 : undefined })), { id: 'w', name: 'W', ranked: false, week: 1, points: 50 }]
    expect(boardRows(more, 'overall').map(r => r.id)).not.toContain('w')
    expect(boardRows(more, 'points').map(r => [r.id, r.value, r.place])).toEqual([['b', 60, 1], ['w', 50, 2], ['me', 40, 3], ['a', null, null]])
  })
  it('words the server refusals', () => {
    expect(socialError({ data: { code: 'unknown-code' } })).toBe('Nobody on this server has that code.')
    expect(socialError({ message: 'boom' })).toBe('boom')
  })

  it('splits each tier into three steps', () => {
    expect(tierStep(0)).toBe(null)
    expect(tierStep(1)).toBe(1)
    expect(tierStep(199)).toBe(3)
    expect(tierStep(400)).toBe(1)
    expect(tierStep(433)).toBe(1)
    expect(tierStep(434)).toBe(2)
    expect(tierStep(467)).toBe(3)
    expect(tierStep(499)).toBe(3)
    expect(tierStep(1000)).toBe(3)
    expect(tierLabel(450)).toBe('Gold II')
    expect(tierLabel(0)).toBe('Unranked')
  })

  it('rolls muscles up into groups, an unranked muscle counting zero', () => {
    const g = Object.fromEntries(muscleGroups([
      { muscle: 'biceps', score: 450 }, { muscle: 'triceps', score: 300 }, { muscle: 'chest', score: 520 },
    ]).map(x => [x.id, x]))
    expect(g.arms.score).toBe(250)
    expect(g.arms.tier).toBe('bronze')
    expect(g.arms.muscles.map(m => [m.muscle, m.tier])).toEqual([['biceps', 'gold'], ['triceps', 'silver'], ['forearm', null]])
    expect(g.chest.tier).toBe('platinum')
    expect(g.legs.score).toBe(0)
    expect(g.legs.tier).toBe(null)
  })

  it('groups muscles that exercises rank, each once', () => {
    const ranked = new Set(Object.values(SPECS).map(decodeSpec).filter(s => !s.none && s.conf !== 'g').flatMap(s => Object.keys(s.muscles)))
    const grouped = GROUPS.flatMap(g => g.muscles)
    for (const m of grouped) expect(ranked.has(m), m).toBe(true)
    expect(new Set(grouped).size).toBe(grouped.length)
  })

  it('lists the board’s exercises, most people first, with the names of their own', () => {
    const rows = [{ lifts: { '0025': 400, c_1: 300 }, names: { c_1: 'Sled push' } }, { lifts: { '0025': 200, '0043': 100 } }]
    expect(boardLifts(rows)).toEqual([{ id: '0025' }, { id: '0043' }, { id: 'c_1', name: 'Sled push' }])
    expect(boardLifts(null)).toEqual([])
  })

  it('colours ranked muscles by tier', () => {
    expect(tierFills([{ muscle: 'chest', score: 450, tier: 'gold' }, { muscle: 'lats', score: 0 }]))
      .toEqual({ chest: TIERS.find(x => x.id === 'gold').color })
  })
})
