import { describe, it, expect } from 'vitest'
import { socialOn, tierOf, tierProgress, boardRows, socialError, tierName } from './social-api.js'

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
    expect(boardRows(null, 'overall')).toEqual([])
  })
  it('words the server refusals', () => {
    expect(socialError({ data: { code: 'unknown-code' } })).toBe('Nobody on this server has that code.')
    expect(socialError({ message: 'boom' })).toBe('boom')
  })
})
