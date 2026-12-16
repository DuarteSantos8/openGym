// A muscle's own recovery time (#1857, lib/recovery-personal.ts): entries from two devices on
// different muscles are both kept, and a "Use the default" beats an older entry from the other device.
import { describe, expect, it } from 'vitest'
import { stampChange, mergeStates, STAMPED_MAPS } from './sync-merge.ts'
import { personalHalfLives, withEntry, withReset, entriesOf } from './recovery-personal.ts'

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

  it('keeps the later reset cutoff even when the earlier one was stamped later', () => {
    // The phone cleared chest at 4000. The laptop, behind on its clock but ahead on its stamps,
    // resets at 3000 with a stamp of 6001: its cutoff must not bring back the answer at 3500.
    const S = edit(base(), s => { s.recoveryFeel = withEntry(s.recoveryFeel, 'mid', feel('chest', 48, 3500), 3500) }, 3500)
    const phone = edit(S, s => { s.recoveryFeel = withReset(s.recoveryFeel, 'chest', 4000, 4000) }, 4000)
    const laptop = edit(S, s => { s.recoveryFeel = withReset(s.recoveryFeel, 'chest', 3000, 6001) }, 6001)
    for (const [a, b] of [[phone, laptop], [laptop, phone]]) {
      const m = mergeStates(a, b)
      expect(m.recoveryFeel['reset-chest']).toMatchObject({ m: 'chest', reset: 4000, _ts: 6001 })
      expect(entriesOf(m, 'chest')).toEqual([])
      expect(m.recoveryFeel.mid).toBeTruthy()
    }
  })

  it('on sign-in keeps the account cutoff, not a later one from the guest', () => {
    // The account cleared chest at 2000 and answered at 3500. A guest copy cleared chest at 4000:
    // signing in (prefer 'a') must not hide the account's answer behind the guest's cutoff.
    const account = edit(base(), s => {
      s.recoveryFeel = withReset(s.recoveryFeel, 'chest', 2000, 2000)
      s.recoveryFeel = withEntry(s.recoveryFeel, 'acc', feel('chest', 48, 3500), 3500)
    }, 3500)
    const guest = edit(base(), s => { s.recoveryFeel = withReset(s.recoveryFeel, 'chest', 4000, 4000) }, 4000)
    const m = mergeStates(account, guest, { prefer: 'a' })
    expect(m.recoveryFeel['reset-chest']).toMatchObject({ reset: 2000 })
    expect(entriesOf(m, 'chest').map(e => e.T)).toEqual([48])
  })

  for (const prefer of ['a', 'b']) {
    it(`on sign-in drops a guest cutoff the account does not have, and keeps the guest's answers (prefer ${prefer})`, () => {
      // The account answered chest at 3500 and never cleared it. The guest cleared chest at 4000
      // and answered for quadriceps: the guest's cutoff must not hide the account's answer.
      const account = edit(base(), s => { s.recoveryFeel = withEntry(s.recoveryFeel, 'acc', feel('chest', 48, 3500), 3500) }, 3500)
      const guest = edit(base(), s => {
        s.recoveryFeel = withReset(s.recoveryFeel, 'chest', 4000, 4000)
        s.recoveryFeel = withEntry(s.recoveryFeel, 'g1', feel('quadriceps', 90, 4100), 4100)
      }, 4100)
      const m = prefer === 'a' ? mergeStates(account, guest, { prefer: 'a' }) : mergeStates(guest, account, { prefer: 'b' })
      expect(m.recoveryFeel['reset-chest']).toBeUndefined()
      expect(entriesOf(m, 'chest').map(e => e.T)).toEqual([48])
      expect(entriesOf(m, 'quadriceps').map(e => e.T)).toEqual([90])
    })

    it(`on sign-in leaves out a guest answer the guest had cleared, and keeps the rest (prefer ${prefer})`, () => {
      // The guest answered chest at 3000, then chose "Use the default" at 4000, and answered
      // quadriceps at 4100. The account answered chest at 3500 and never cleared it. Dropping the
      // guest cutoff must not bring the cleared chest answer back.
      const account = edit(base(), s => { s.recoveryFeel = withEntry(s.recoveryFeel, 'acc', feel('chest', 48, 3500), 3500) }, 3500)
      const guest = edit(base(), s => {
        s.recoveryFeel = withEntry(s.recoveryFeel, 'gOld', feel('chest', 100, 3000), 3000)
        s.recoveryFeel = withReset(s.recoveryFeel, 'chest', 4000, 4000)
        s.recoveryFeel = withEntry(s.recoveryFeel, 'g1', feel('quadriceps', 90, 4100), 4100)
      }, 4100)
      const m = prefer === 'a' ? mergeStates(account, guest, { prefer: 'a' }) : mergeStates(guest, account, { prefer: 'b' })
      expect(m.recoveryFeel.gOld).toBeUndefined()
      expect(m.recoveryFeel['reset-chest']).toBeUndefined()
      expect(entriesOf(m, 'chest').map(e => e.T)).toEqual([48])
      expect(entriesOf(m, 'quadriceps').map(e => e.T)).toEqual([90])
    })
  }
})
