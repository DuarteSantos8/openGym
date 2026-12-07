// A muscle's own recovery time (#1857, lib/recovery-personal.js): entries from two devices on
// different muscles are both kept, and a "Use the default" beats an older entry from the other device.
import { describe, expect, it } from 'vitest'
import { stampChange, mergeStates, STAMPED_MAPS } from './sync-merge.js'
import { personalHalfLives, withEntry, withReset, entriesOf } from './recovery-personal.js'

const clone = o => JSON.parse(JSON.stringify(o))
function edit(S, fn, wall) {
  const next = clone(S)
  fn(next)
  next._ts = stampChange(S, next, wall)
  return next
}
const base = () => ({ _ts: 1000, unit: 'kg', routines: [], workouts: [], measurements: [], bodyweight: [], customEx: [], equipProfiles: [], recoveryFeel: {} })
const feel = (m, T, at) => ({ m, at, kind: 'feel', felt: 'ready', T })

describe('recoveryFeel across two devices', () => {
  it('is a stamped map', () => {
    expect(STAMPED_MAPS).toContain('recoveryFeel')
  })

  for (const order of ['phone newer', 'laptop newer']) {
    it(`keeps entries for different muscles from both devices (${order})`, () => {
      const phone = edit(base(), s => { s.recoveryFeel = withEntry(s.recoveryFeel, 'p1', feel('chest', 48, 2000), 2000) }, order === 'phone newer' ? 5000 : 3000)
      const laptop = edit(base(), s => { s.recoveryFeel = withEntry(s.recoveryFeel, 'l1', feel('quadriceps', 90, 2100), 2100) }, order === 'phone newer' ? 3000 : 5000)
      for (const [a, b] of [[phone, laptop], [laptop, phone]]) {
        const m = mergeStates(a, b)
        expect(Object.keys(personalHalfLives(m)).sort()).toEqual(['chest', 'quadriceps'])
      }
    })
  }

  it('a reset on one device beats an older entry from the other, and later entries still count', () => {
    const S = edit(base(), s => { s.recoveryFeel = withEntry(s.recoveryFeel, 'old', feel('chest', 48, 2000), 2000) }, 2000)
    const phone = edit(S, s => { s.recoveryFeel = withReset(s.recoveryFeel, 'chest', 4000, 4000) }, 4000)
    const laptop = edit(S, s => { s.recoveryFeel = withEntry(s.recoveryFeel, 'l2', feel('chest', 60, 3000), 3000) }, 3000)
    for (const [a, b] of [[phone, laptop], [laptop, phone]]) {
      const m = mergeStates(a, b)
      expect(entriesOf(m, 'chest')).toEqual([])
    }
    const after = edit(phone, s => { s.recoveryFeel = withEntry(s.recoveryFeel, 'p3', feel('chest', 30, 5000), 5000) }, 5000)
    const m = mergeStates(after, laptop)
    expect(entriesOf(m, 'chest').map(e => e.T)).toEqual([30])
  })
})
