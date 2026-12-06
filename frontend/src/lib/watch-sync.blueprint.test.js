import { describe, it, expect } from 'vitest'
import { buildSnapshot, fitSnapshot } from './watch-sync.js'
import { garminSnapshot } from './garmin-snapshot.js'

const BENCH = '0025'

function sampleState (extra = {}) {
  return {
    unit: 'kg',
    restSec: 90,
    exNotes: { [BENCH]: '  Pin 6 · Bench notch 0  ' },
    active: {
      id: 'w1',
      name: 'Push A',
      cur: 0,
      entries: [
        {
          id: BENCH,
          target: { sets: 3, reps: 8 },
          sets: [{ w: 100, r: 8, done: false }],
        },
      ],
    },
    routines: [],
    workouts: [],
    ...extra,
  }
}

describe('watch-sync Exercise Blueprint fields', () => {
  it('attaches note, bar, loadKind on active entries and plateInv only when customised', () => {
    const plain = buildSnapshot(sampleState())
    expect(plain.active.plateInv).toBeUndefined()
    expect(plain.active.entries[0].note).toBe('Pin 6 · Bench notch 0')
    expect(plain.active.entries[0].loadKind).toBe('pairs')
    expect(plain.active.entries[0].bar).toBe(20)

    const custom = buildSnapshot(sampleState({ plates: { kg: { 20: 1, 15: 1, _ts: 1 } } }))
    expect(custom.active.plateInv).toEqual([{ w: 20, n: 1 }, { w: 15, n: 1 }])
  })

  it('strips Blueprint fields before best when fitSnapshot trims under max bytes', () => {
    const snap = buildSnapshot(sampleState({
      plates: { kg: { 20: 1, 15: 1, _ts: 1 } },
      workouts: [{ date: '2026-11-01', entries: [{ id: BENCH, sets: [{ w: 95, r: 8, done: true }] }] }],
    }))
    const fullSize = JSON.stringify(snap).length
    // Ask fitSnapshot to trim slightly below fullSize so only step 1 (Blueprint strip) needs to run
    const trimmed = fitSnapshot(snap, fullSize - 10)
    expect(trimmed.active.plateInv).toBeUndefined()
    expect(trimmed.active.entries[0].note).toBeUndefined()
    expect(trimmed.active.entries[0].loadKind).toBeUndefined()
    expect(trimmed.active.entries[0].bar).toBeUndefined()
    expect(trimmed.active.entries[0].best).toEqual(snap.active.entries[0].best)
  })

  it('truncates emoji notes cleanly by code point without lone surrogates', () => {
    const emojiNote = '🏋️'.repeat(90)
    const snap = buildSnapshot(sampleState({ exNotes: { [BENCH]: emojiNote } }))
    const note = snap.active.entries[0].note
    expect([...note].length).toBeLessThanOrEqual(140)
    // No lone UTF-16 surrogates (JSON.stringify + round-trip stays well-formed)
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(note)).toBe(false)
  })

  it('strips Blueprint fields and plateInv in garminSnapshot so 3 KB budget is unaffected', () => {
    const snap = buildSnapshot(sampleState({ plates: { kg: { 20: 1, 15: 1, _ts: 1 } } }))
    const g = garminSnapshot(snap)
    expect(g.active.plateInv).toBeUndefined()
    expect(g.active.entries[0].note).toBeUndefined()
    expect(g.active.entries[0].cues).toBeUndefined()
    expect(g.active.entries[0].bar).toBeUndefined()
    expect(g.active.entries[0].loadKind).toBeUndefined()
  })
})
