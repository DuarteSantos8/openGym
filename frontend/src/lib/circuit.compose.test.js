import { describe, it, expect } from 'vitest'
import { composeIntervals } from './circuit.js'

const KINDS = { legs: ['l1', 'l2', 'l3'], upper: ['u1', 'u2'], core: ['c1', 'c2', 'c3', 'c4'], cardio: ['k1'] }
const kindsOf = out => out.map(s => s.kind)
const count = (out, kind) => out.filter(s => s.kind === kind).length

describe('composeIntervals', () => {
  it('fills every round, each with an exercise of its kind', () => {
    const out = composeIntervals({ kinds: KINDS, rounds: 8, seed: 1 })
    expect(out).toHaveLength(8)
    for (const s of out) expect(KINDS[s.kind]).toContain(s.id)
  })

  it('never runs the same kind twice in a row', () => {
    for (let seed = 1; seed <= 200; seed++) {
      for (const rounds of [2, 5, 7, 8, 12, 20]) {
        const k = kindsOf(composeIntervals({ kinds: KINDS, rounds, seed }))
        for (let i = 1; i < k.length; i++) expect(k[i], `seed ${seed}, ${rounds} rounds`).not.toBe(k[i - 1])
      }
    }
  })

  it('goes round without the same kind at the seam, last station into the first, wherever that can be', () => {
    const bad = []
    for (const [name, kinds] of [['four', KINDS], ['three', { legs: KINDS.legs, upper: KINDS.upper, core: KINDS.core }], ['two', { legs: KINDS.legs, core: KINDS.core }]]) {
      const k = Object.keys(kinds).length
      for (let seed = 1; seed <= 300; seed++) {
        for (let rounds = 2; rounds <= 20; rounds++) {
          if (k === 2 && rounds % 2) continue // two kinds, an odd number: one kind has to meet itself
          const ks = kindsOf(composeIntervals({ kinds, rounds, seed }))
          if (ks[0] === ks[ks.length - 1]) bad.push(`${name} kinds, seed ${seed}, ${rounds} rounds`)
          for (let i = 1; i < ks.length; i++) if (ks[i] === ks[i - 1]) bad.push(`${name}: in a row at ${i}, seed ${seed}, ${rounds}`)
        }
      }
    }
    expect(bad).toEqual([])
    // The case the review found: six from all four kinds, seed 2.
    const six = kindsOf(composeIntervals({ kinds: KINDS, rounds: 6, seed: 2 }))
    expect(six[0]).not.toBe(six[5])
  })

  it('mending the seam keeps every pass through a kind whole: each move once before any comes back', () => {
    const bad = []
    for (const size of [3, 4, 5, 6]) {
      const ids = Array.from({ length: size }, (_, i) => 'u' + i)
      for (let seed = 1; seed <= 200; seed++) {
        for (let rounds = 2; rounds <= 20; rounds++) {
          const got = composeIntervals({ kinds: { upper: ids }, rounds, seed }).map(s => s.id)
          for (let p = 0; p < got.length; p += size) {
            const pass = got.slice(p, p + size)
            if (new Set(pass).size !== pass.length) bad.push(`${size} moves, seed ${seed}, ${rounds}: pass ${got.join(',')}`)
          }
          for (let i = 1; i < got.length; i++) if (got[i] === got[i - 1]) bad.push(`${size} moves, seed ${seed}, ${rounds}: in a row`)
          if (rounds > 1 && got[0] === got[got.length - 1]) bad.push(`${size} moves, seed ${seed}, ${rounds}: seam ${got.join(',')}`)
        }
      }
    }
    expect(bad).toEqual([])
  })

  it('one kind alone does not end on the move it began with', () => {
    for (let seed = 1; seed <= 200; seed++) {
      for (const rounds of [4, 5, 7, 10]) {
        const ids = composeIntervals({ kinds: { core: ['c1', 'c2', 'c3'] }, rounds, seed }).map(s => s.id)
        expect(ids[ids.length - 1], `seed ${seed}, ${rounds}`).not.toBe(ids[0])
      }
    }
  })

  it('shares the rounds out evenly: the kinds differ by one at most', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const out = composeIntervals({ kinds: KINDS, rounds: 10, seed })
      const counts = Object.keys(KINDS).map(k => count(out, k))
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1)
    }
  })

  it('the same seed gives the same session, another seed another one', () => {
    const a = composeIntervals({ kinds: KINDS, rounds: 8, seed: 42 })
    expect(composeIntervals({ kinds: KINDS, rounds: 8, seed: 42 })).toEqual(a)
    const others = [43, 44, 45, 46].map(seed => JSON.stringify(composeIntervals({ kinds: KINDS, rounds: 8, seed })))
    expect(others.some(o => o !== JSON.stringify(a))).toBe(true)
  })

  it('uses every exercise of a kind before it repeats one', () => {
    const out = composeIntervals({ kinds: { core: ['c1', 'c2', 'c3', 'c4'], legs: ['l1', 'l2', 'l3', 'l4'] }, rounds: 8, seed: 7 })
    expect(new Set(out.filter(s => s.kind === 'core').map(s => s.id)).size).toBe(4)
    expect(new Set(out.filter(s => s.kind === 'legs').map(s => s.id)).size).toBe(4)
  })

  it('a kind with one exercise repeats it, not next to itself', () => {
    const out = composeIntervals({ kinds: { cardio: ['k1'], legs: ['l1'] }, rounds: 6, seed: 3 })
    expect(out.map(s => s.id)).toEqual(out[0].id === 'k1' ? ['k1', 'l1', 'k1', 'l1', 'k1', 'l1'] : ['l1', 'k1', 'l1', 'k1', 'l1', 'k1'])
  })

  it('one kind alone still fills the rounds, never the same exercise twice running', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const ids = composeIntervals({ kinds: { core: ['c1', 'c2', 'c3'] }, rounds: 9, seed }).map(s => s.id)
      expect(ids).toHaveLength(9)
      for (let i = 1; i < ids.length; i++) expect(ids[i]).not.toBe(ids[i - 1])
    }
  })

  it('leaves out kinds with nothing in them, and gives nothing back with no kinds at all', () => {
    const out = composeIntervals({ kinds: { legs: ['l1', 'l2'], upper: [], core: null }, rounds: 4, seed: 1 })
    expect(new Set(kindsOf(out))).toEqual(new Set(['legs']))
    expect(composeIntervals({ kinds: {}, rounds: 4, seed: 1 })).toEqual([])
    expect(composeIntervals({ kinds: { legs: [] }, rounds: 4, seed: 1 })).toEqual([])
    expect(composeIntervals()).toEqual([])
  })

  it('keeps the rounds between 1 and 50', () => {
    expect(composeIntervals({ kinds: KINDS, rounds: 0, seed: 1 })).toHaveLength(1)
    expect(composeIntervals({ kinds: KINDS, rounds: 500, seed: 1 })).toHaveLength(50)
    expect(composeIntervals({ kinds: KINDS, rounds: 'x', seed: 1 })).toHaveLength(1)
  })
})
