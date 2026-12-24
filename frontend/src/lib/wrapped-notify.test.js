// @vitest-environment happy-dom
// syncWrappedNotification (lib/wrapped-notify.js): the one December notification is planned from the
// profile's latest state and taken back the moment that state stops justifying it. Each sync reads
// the profile from the store, and the write that remembers the plan happens only when the marker
// really changes, so a refused or repeat sync writes nothing.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NOW_KEY, NOTIFY_ID } from './wrapped.js'

const cap = vi.hoisted(() => ({
  granted: 'granted',
  scheduled: [],
  cancelled: [],
  order: [],
  failSchedule: false,
  failCancel: false,
  gate: null,
  enter: null,
  cancelGate: null,
  cancelEnter: null,
  store: null,
}))
vi.mock('./mobile.js', () => ({ MOBILE: true }))
vi.mock('../store/useStore.js', () => ({ useStore: { getState: () => cap.store.getState() } }))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkPermissions: async () => ({ display: cap.granted }),
    checkExactNotificationSetting: async () => ({ exact_alarm: 'granted' }),
    schedule: async ({ notifications }) => {
      if (cap.enter) cap.enter()
      if (cap.gate) await cap.gate
      if (cap.failSchedule) throw new Error('no')
      cap.scheduled.push(...notifications)
      cap.order.push('schedule')
    },
    cancel: async ({ notifications }) => {
      if (cap.cancelEnter) cap.cancelEnter()
      if (cap.cancelGate) await cap.cancelGate
      cap.cancelled.push(...notifications)
      cap.order.push('cancel')
      if (cap.failCancel) throw new Error('no')
    },
  },
}))

const { syncWrappedNotification } = await import('./wrapped-notify.js')
const strength = { id: 's', d: '2026-03-10', start: 1, end: 2, entries: [{ id: '0025', sets: [{ w: 60, r: 5, done: true }] }] }
// The store as this module sees it: the profile through getState, the write through update, which
// hands the profile itself the way the real one does. `updates()` counts the writes asked for.
function makeStore(S) {
  const store = { S, user: null, getState: () => ({ S: store.S, user: store.user }) }
  let updates = 0
  const update = fn => { updates += 1; fn(store.S) }
  cap.store = store
  return { store, update, updates: () => updates }
}
const state = (over = {}) => ({ unit: 'kg', weekStart: 1, workouts: [strength], wrapped: {}, ...over })
const nov = new Date(2026, 10, 15, 9)

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(NOW_KEY, '2026-12-10')
  cap.granted = 'granted'
  cap.scheduled = []
  cap.cancelled = []
  cap.order = []
  cap.failSchedule = false
  cap.failCancel = false
  cap.gate = null
  cap.enter = null
  cap.cancelGate = null
  cap.cancelEnter = null
  cap.store = null
})

describe('syncWrappedNotification', () => {
  it('plans the December notification and remembers the year in the profile', async () => {
    const { store, update, updates } = makeStore(state())
    expect(await syncWrappedNotification(update, nov)).toBe('schedule')
    expect(cap.scheduled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.scheduled[0].extra.wrapped).toBe(2026)
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(1)
  })

  it('takes the planned notification back when the last strength workout goes', async () => {
    const { store, update } = makeStore(state({ workouts: [], wrapped: { phone: 2026 } }))
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBeNull()
  })

  it('reads the profile as it is when it writes, not as the caller saw it', async () => {
    // The caller holds a snapshot from before the workout was deleted: the stale copy still has it.
    const stale = state({ wrapped: { phone: 2026 } })
    const { store, update } = makeStore(state({ workouts: [], wrapped: { phone: 2026 } }))
    expect(stale.workouts).toHaveLength(1)
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(store.S.wrapped.phone).toBeNull()
    expect(cap.cancelled).toHaveLength(1)
  })

  it('does not write the year into a profile that signed in while the plan was landing', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.gate = new Promise(resolve => { release = resolve })
    cap.enter = entered
    const { store, update, updates } = makeStore(state())
    store.user = { id: 'first' }
    const first = syncWrappedNotification(update, nov)
    await reached
    // The first account's plan is still with the system when the second account signs in.
    store.user = { id: 'second' }
    store.S = state({ wrapped: {} })
    release()
    expect(await first).toBe('none')
    expect(store.S.wrapped.phone).toBeUndefined()
    expect(updates()).toBe(0)
    // The system kept the plan it was handed; the next sync plans for the second account.
    expect(cap.scheduled).toHaveLength(1)
  })

  it('does not clear the year of a profile that signed in while the cancel was landing', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.cancelGate = new Promise(resolve => { release = resolve })
    cap.cancelEnter = entered
    const { store, update, updates } = makeStore(state({ workouts: [], wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    const first = syncWrappedNotification(update, nov)
    await reached
    // The first account's cancel is still with the system when the second account signs in.
    store.user = { id: 'second' }
    store.S = state({ workouts: [], wrapped: { phone: 2026 } })
    release()
    expect(await first).toBe('none')
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
    expect(cap.cancelled).toHaveLength(1)
  })

  it('leaves another profile untouched when a failed plan is cleaned up after a sign-in', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.failSchedule = true
    cap.gate = new Promise(resolve => { release = resolve })
    cap.enter = entered
    const { store, update, updates } = makeStore(state())
    store.user = { id: 'first' }
    const first = syncWrappedNotification(update, nov)
    await reached
    store.user = { id: 'second' }
    store.S = state({ wrapped: { phone: 2026 } })
    release()
    expect(await first).toBe('none')
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
    expect(cap.cancelled).toHaveLength(1)
  })

  it('plans again over an existing plan without writing the year twice', async () => {
    // Planning the same fixed id again replaces it, and the profile already says it is planned.
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    expect(await syncWrappedNotification(update, nov)).toBe('schedule')
    expect(store.S.wrapped.phone).toBe(2026)
    expect(cap.scheduled).toHaveLength(1)
    expect(updates()).toBe(0)
  })

  it('takes back what the system kept when the plan fails, and keeps no year', async () => {
    cap.failSchedule = true
    const { store, update, updates } = makeStore(state())
    expect(await syncWrappedNotification(update, nov)).toBe('none')
    expect(cap.scheduled).toHaveLength(0)
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBeUndefined()
    expect(updates()).toBe(0)
  })

  it('keeps the year to retry when the system refuses to take the notification back', async () => {
    cap.failCancel = true
    const { store, update, updates } = makeStore(state({ workouts: [], wrapped: { phone: 2026 } }))
    expect(await syncWrappedNotification(update, nov)).toBe('none')
    expect(cap.cancelled).toHaveLength(1)
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
    // The next sync still plans the cancellation and clears the marker once the system agrees.
    cap.failCancel = false
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(cap.cancelled).toHaveLength(2)
    expect(store.S.wrapped.phone).toBeNull()
    expect(updates()).toBe(1)
  })

  it('keeps the year when the cleanup cancel after a failed plan is refused too', async () => {
    cap.failSchedule = true
    cap.failCancel = true
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    expect(await syncWrappedNotification(update, nov)).toBe('none')
    expect(cap.scheduled).toHaveLength(0)
    expect(cap.cancelled).toHaveLength(1)
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
    // The plan is retried, and the marker still says the year the system is now given.
    cap.failSchedule = false
    cap.failCancel = false
    expect(await syncWrappedNotification(update, nov)).toBe('schedule')
    expect(cap.scheduled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('finishes one plan before starting the next, so a stale call cannot leave an alarm behind', async () => {
    // The first call is inside the native schedule (waiting on the system) when the last strength
    // workout goes and the second call is asked for. Queued, the cancel runs after it, and the
    // alarm the system was handed is the one taken back.
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.gate = new Promise(resolve => { release = resolve })
    cap.enter = entered
    const { store, update } = makeStore(state())
    const first = syncWrappedNotification(update, nov)
    await reached
    expect(cap.scheduled).toHaveLength(0)   // still inside the native call
    expect(store.S.wrapped.phone).toBeUndefined()   // the marker follows the system, never the other way
    store.S = state({ workouts: [], wrapped: { phone: 2026 } })
    const second = syncWrappedNotification(update, nov)
    release()
    cap.gate = null
    cap.enter = null
    expect(await first).toBe('schedule')
    expect(await second).toBe('cancel')
    expect(cap.order).toEqual(['schedule', 'cancel'])
    expect(store.S.wrapped.phone).toBeNull()
  })

  it('plans nothing with notifications off', async () => {
    cap.granted = 'denied'
    const { store, update, updates } = makeStore(state())
    expect(await syncWrappedNotification(update, nov)).toBe('none')
    expect(store.S.wrapped.phone).toBeUndefined()
    expect(cap.scheduled).toHaveLength(0)
    expect(updates()).toBe(0)
  })
})
