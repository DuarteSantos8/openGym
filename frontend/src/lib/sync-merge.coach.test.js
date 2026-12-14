/* A `coach` key left in a profile by the AI Coach, which this app no longer has. Nothing reads it,
   and it merges like any other top-level key the merge does not know: on either device (a 409)
   and on the server (a push from an older app). It used to have a merge of its own that joined
   the chat, log and Undo snapshots of both copies (#779); a profile written since must not
   depend on that. Each case runs the same diverged copies twice, once with the value under
   `coach` and once under a key nothing has ever known, and expects the same result. */
import { describe, expect, it } from 'vitest'
import { mergeStates, stampChange } from './sync-merge.js'
import * as server from '../../../api/sync-stamps.js'

const T = 1_800_000_000_000
const clone = o => JSON.parse(JSON.stringify(o))
const LEFTOVER = {
  consent: { agreedAt: '2026-07-01T00:00:00Z', version: 2 }, profile: { goal: 'muscle' }, cadence: 'off',
  chat: [{ id: 'c0', role: 'user', kind: 'intake', at: T - 100 }], log: [], snapshots: [],
}
const base = key => ({
  _ts: T, unit: 'kg', lang: 'en', workouts: [], bodyweight: [], customEx: [], exWeights: {}, dayPlan: {},
  routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0001', sets: 3, reps: 10 }], _ts: T }], week: { 1: ['r1'] },
  [key]: clone(LEFTOVER),
  edited: { [key]: T - 100 },
})
// A change made on one device, stamped the way the store stamps it. `wall` is that device's clock.
const change = (prev, wall, mut) => { const n = clone(prev); mut(n); n._ts = stampChange(prev, n, wall); return n }
// Two devices that each changed the key: B early, A later.
const diverged = key => {
  const S0 = base(key)
  const B = change(S0, T + 10, s => { s[key].chat.push({ id: 'b1', role: 'user', kind: 'text', at: T + 10 }) })
  const A = change(S0, T + 800, s => { s[key].chat.push({ id: 'a1', role: 'coach', kind: 'nochange', at: T + 800 }); s[key].cadence = { everyWorkouts: 4 } })
  return { A, B }
}
const UNKNOWN = 'zzLeftover'

describe('a leftover `coach` key on two devices', () => {
  it('merges like a key the merge has never known, in either direction', () => {
    const c = diverged('coach'), u = diverged(UNKNOWN)
    expect(mergeStates(c.A, c.B).coach).toEqual(mergeStates(u.A, u.B)[UNKNOWN])
    expect(mergeStates(c.B, c.A).coach).toEqual(mergeStates(u.B, u.A)[UNKNOWN])
  })

  it('is one value: the copy that changed it last wins it whole, nothing is joined', () => {
    const { A, B } = diverged('coach')
    for (const out of [mergeStates(A, B), mergeStates(B, A)]) {
      expect(out.coach).toEqual(A.coach)
      expect(out.coach.chat.map(m => m.id)).toEqual(['c0', 'a1'])
    }
  })

  it('a sign-in (prefer) keeps the preferred side, as for any key', () => {
    const c = diverged('coach'), u = diverged(UNKNOWN)
    expect(mergeStates(c.A, c.B, { prefer: 'b' }).coach).toEqual(mergeStates(u.A, u.B, { prefer: 'b' })[UNKNOWN])
  })

  it('a reset this copy has not seen treats it as any key', () => {
    const run = key => {
      const { B } = diverged(key)
      const R = change(base(key), T + 2000, s => { s[key].chat = [] })
      R.resetAt = T + 2000
      return mergeStates(R, B)[key]
    }
    expect(run('coach')).toEqual(run(UNKNOWN))
  })
})

describe('the server and a leftover `coach` key', () => {
  it('has no merge of its own for it any more', () => {
    expect(server.mergeCoach).toBeUndefined()
    expect(server.COACH_CAPS).toBeUndefined()
  })

  it('an unstamped push from an older app treats it as any key', () => {
    const run = key => {
      const stored = base(key)
      stored[key].chat.push({ id: 'b1', role: 'user', kind: 'text', at: T + 10 })
      const sent = clone(base(key))
      sent[key].chat.push({ id: 'a1', role: 'coach', kind: 'nochange', at: T + 20 })
      server.stampPut(stored, sent, { overRead: true, stamped: false, now: T + 30 })
      return sent[key]
    }
    expect(run('coach')).toEqual(run(UNKNOWN))
  })

  it('an app that stamps its own changes is taken as sent', () => {
    const run = key => {
      const stored = base(key)
      stored[key].chat.push({ id: 'b1', role: 'user', kind: 'text', at: T + 10 })
      const sent = clone(base(key))
      server.stampPut(stored, sent, { overRead: true, stamped: true, now: T + 30 })
      return sent[key]
    }
    expect(run('coach')).toEqual(run(UNKNOWN))
    expect(run('coach').chat.map(m => m.id)).toEqual(['c0'])
  })
})
