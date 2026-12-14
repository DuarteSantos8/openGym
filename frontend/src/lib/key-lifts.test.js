import { describe, expect, it } from 'vitest'
import { keyLiftsOf, toggleKeyLift, keyLiftsFirst, setKeyLifts, KEY_LIFTS_MAX } from './key-lifts.ts'
import { mergeStates, stampEdits } from './sync-merge.ts'

describe('key lifts', () => {
  it('reads only a clean list: strings, no repeats, capped', () => {
    expect(keyLiftsOf({})).toEqual([])
    expect(keyLiftsOf({ keyLifts: 'x' })).toEqual([])
    expect(keyLiftsOf({ keyLifts: ['a', 'a', 3, null, '', 'b'] })).toEqual(['a', 'b'])
    expect(keyLiftsOf({ keyLifts: Array.from({ length: 20 }, (_, i) => 'e' + i) })).toHaveLength(KEY_LIFTS_MAX)
  })
  it('toggles at the end, and a full list takes no more', () => {
    expect(toggleKeyLift(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggleKeyLift(['a', 'b'], 'a')).toEqual(['b'])
    const full = Array.from({ length: KEY_LIFTS_MAX }, (_, i) => 'e' + i)
    expect(toggleKeyLift(full, 'x')).toBe(full)
  })
  it('puts the key lifts first, in the picked order, the rest as it was', () => {
    expect(keyLiftsFirst(['h', 'a', 'b', 'c'], ['c', 'gone', 'a'])).toEqual(['c', 'a', 'h', 'b'])
    expect(keyLiftsFirst(['h', 'a'], [])).toEqual(['h', 'a'])
  })
  it('an empty list removes the field', () => {
    const S = { keyLifts: ['a'] }
    setKeyLifts(S, [])
    expect('keyLifts' in S).toBe(false)
    setKeyLifts(S, ['b'])
    expect(S.keyLifts).toEqual(['b'])
  })
})

describe('key lifts: sync', () => {
  const T = Date.UTC(2026, 11, 8, 8)
  const base = { _ts: T, unit: 'kg', restSec: 90, workouts: [], routines: [], customEx: [], bodyweight: [] }
  const clone = v => JSON.parse(JSON.stringify(v))
  it('is a stamped setting: picked on one device, it survives the other device\'s later, unrelated change', () => {
    const phone = clone(base); phone.keyLifts = ['0025', '0032']; stampEdits(base, phone, T + 1000); phone._ts = T + 1000
    expect(phone.edited.keyLifts).toBe(T + 1000)
    const desk = clone(base); desk.restSec = 120; stampEdits(base, desk, T + 5000); desk._ts = T + 5000
    for (const m of [mergeStates(phone, desk), mergeStates(desk, phone)]) {
      expect(m.keyLifts).toEqual(['0025', '0032'])
      expect(m.restSec).toBe(120)
    }
  })
  it('the later change wins, clearing included', () => {
    const a = clone(base); a.keyLifts = ['0025']; stampEdits(base, a, T + 1000); a._ts = T + 1000
    const b = clone(a); delete b.keyLifts; stampEdits(a, b, T + 2000); b._ts = T + 2000
    expect(mergeStates(a, b).keyLifts).toBeUndefined()
    expect(mergeStates(b, a).keyLifts).toBeUndefined()
  })
  it('a copy from an older app that never had the field keeps it', () => {
    const now = clone(base); now.keyLifts = ['0025']; stampEdits(base, now, T + 1000); now._ts = T + 1000
    const old = clone(base); old.workouts = [{ id: 'w1', d: '2026-12-08', start: T + 3000, entries: [] }]; old._ts = T + 3000
    for (const m of [mergeStates(old, now), mergeStates(now, old)]) expect(m.keyLifts).toEqual(['0025'])
  })
})
