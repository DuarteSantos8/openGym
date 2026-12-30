// Duplicate an exercise (reeverm, hatsflyingcel on Discord): a copy with its own name, the same
// muscles, equipment and picture reference, and none of the original's history or files.
import { describe, expect, it, afterEach } from 'vitest'
import { copyName, exerciseCopy } from './exercise-copy.ts'
import { EXIDX, registerCustom, mediaSourceOf, builtinById, isCustomEx } from './exercises.ts'
import { musclesOf, MUSCLE_MODEL } from './muscles.ts'

const BENCH = '0025'
afterEach(() => registerCustom([]))

describe('copyName', () => {
  it('adds the next free number, and counts on from one already there', () => {
    expect(copyName('Leg press', new Set())).toBe('Leg press 2')
    expect(copyName('Leg press', new Set(['leg press 2', 'leg press 3']))).toBe('Leg press 4')
    expect(copyName('Leg press 2', new Set(['leg press 3']))).toBe('Leg press 4')
    expect(copyName('  Row   machine ', new Set())).toBe('Row machine 2')
  })
  it('stays within 80 characters by shortening the name, not the number', () => {
    const out = copyName('x'.repeat(80), new Set())
    expect(out).toHaveLength(80)
    expect(out.endsWith(' 2')).toBe(true)
  })
})

describe('exerciseCopy', () => {
  it('copies a catalogue exercise as your own: name, body part, equipment, muscles, its animation by id', () => {
    const src = EXIDX[BENCH]
    const S = { customEx: [], workouts: [] }
    const c = exerciseCopy(S, src, 'Barbell bench press')
    expect(c).toMatchObject({ n: 'Barbell bench press 2', custom: true, bp: src.bp, eq: src.eq, tg: src.tg, mv: MUSCLE_MODEL, mediaFrom: BENCH })
    expect(c.id).not.toBe(BENCH)
    // no file name of the shipped dataset on the copy: only the reference to the exercise
    expect(c.img).toBeUndefined()
    expect(c.gif).toBeUndefined()
    expect(c.fv).toBeUndefined()
    // trains what the original trains
    expect(musclesOf(c)).toEqual(musclesOf(src))
    registerCustom([c])
    expect(isCustomEx(EXIDX[c.id])).toBe(true)
    expect(mediaSourceOf(EXIDX[c.id])).toBe(builtinById(BENCH))
  })

  it('capitalises a lower-case catalogue name and keeps clear of names already taken', () => {
    const S = { customEx: [{ id: 'cx', n: 'Barbell bench press 2', custom: true, bp: 'chest', eq: 'barbell' }] }
    expect(exerciseCopy(S, EXIDX[BENCH], 'barbell bench press').n).toBe('Barbell bench press 3')
  })

  it('names a loading variant and keeps a manual duplicate independent of the switch', () => {
    const variant = { ...exerciseCopy({}, EXIDX[BENCH], 'lever press', 'Loading points'), loadingPointSource: BENCH }
    expect(variant.n).toBe('Lever press · Loading points')
    const s = { customEx: [variant] }
    expect(exerciseCopy(s, EXIDX[BENCH], 'lever press', 'Loading points').n).toBe('Lever press · Loading points 2')
    expect(exerciseCopy(s, variant, variant.n).loadingPointSource).toBeUndefined()
  })

  it('duplicates one of your own with its picture reference and settings, not its stamps or other names', () => {
    const ref = { kind: 'image', hash: 'a'.repeat(64), mime: 'image/webp', size: 1, width: 1, height: 1, at: 1 }
    const mine = {
      id: 'c1', n: 'Hack squat', custom: true, bp: 'upper legs', eq: 'machine', tg: 'quads', primaries: ['quads'],
      secondaries: ['glutes'], desc: 'Seat at 4', media: ref, url: 'https://example.com/x', kit: ['belt'],
      aliases: ['hack'], _ts: 5, _f: { n: 5 }, mv: MUSCLE_MODEL,
    }
    const S = { customEx: [mine] }
    const c = exerciseCopy(S, mine, 'Hack squat')
    expect(c).toMatchObject({ n: 'Hack squat 2', custom: true, bp: 'upper legs', eq: 'machine', primaries: ['quads'], secondaries: ['glutes'], desc: 'Seat at 4', url: 'https://example.com/x', kit: ['belt'] })
    expect(c.media).toEqual(ref)
    expect(c.media).not.toBe(ref)            // its own object, the same file
    expect(c.id).not.toBe('c1')
    for (const k of ['aliases', '_ts', '_f']) expect(c[k]).toBeUndefined()
    // a picture of its own wins over a borrowed one
    expect(mediaSourceOf({ ...c, mediaFrom: BENCH })).toBeNull()
  })

  it('a mediaFrom that is no catalogue exercise shows nothing', () => {
    registerCustom([{ id: 'c9', n: 'X', custom: true, mediaFrom: '../../etc' }, { id: 'c8', n: 'Y', custom: true, mediaFrom: 'c9' }])
    expect(mediaSourceOf(EXIDX.c9)).toBeNull()
    expect(mediaSourceOf(EXIDX.c8)).toBeNull()
    expect(mediaSourceOf(EXIDX[BENCH])).toBeNull()   // a catalogue exercise shows its own
  })
})
