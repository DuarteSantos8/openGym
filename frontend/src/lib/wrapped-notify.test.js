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
  pending: [],
  pendingExtras: {},
  pendingDetails: {},
  order: [],
  failSchedule: false,
  failCancel: false,
  gate: null,
  enter: null,
  cancelGate: null,
  cancelEnter: null,
  pendingGate: null,
  pendingEnter: null,
  promptGate: null,
  promptEnter: null,
  store: null,
}))
vi.mock('./mobile.js', () => ({ MOBILE: true }))
vi.mock('../store/useStore.js', () => ({ useStore: { getState: () => cap.store.getState() } }))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkPermissions: async () => ({ display: cap.granted }),
    checkExactNotificationSetting: async () => {
      if (cap.promptEnter) cap.promptEnter()
      if (cap.promptGate) await cap.promptGate
      return { exact_alarm: 'granted' }
    },
    schedule: async ({ notifications }) => {
      if (cap.enter) cap.enter()
      if (cap.gate) await cap.gate
      if (cap.failSchedule) throw new Error('no')
      cap.scheduled.push(...notifications)
      cap.pending.push(...notifications.map(n => n.id))
      for (const n of notifications) cap.pendingExtras[n.id] = n.extra
      cap.order.push('schedule')
    },
    cancel: async ({ notifications }) => {
      if (cap.cancelEnter) cap.cancelEnter()
      if (cap.cancelGate) await cap.cancelGate
      cap.cancelled.push(...notifications)
      cap.order.push('cancel')
      if (cap.failCancel) throw new Error('no')
      const ids = new Set(notifications.map(n => n.id))
      cap.pending = cap.pending.filter(id => !ids.has(id))
      for (const id of ids) delete cap.pendingExtras[id]
    },
    getPending: async () => {
      if (cap.pendingEnter) cap.pendingEnter()
      if (cap.pendingGate) await cap.pendingGate
      return { notifications: cap.pending.map(id => ({ ...(cap.pendingDetails[id] || {}), id, extra: cap.pendingExtras[id] })) }
    },
  },
}))

const { ackWrappedNotificationRelease, releaseWrappedNotification, restoreWrappedNotification, syncWrappedNotification } = await import('./wrapped-notify.js')
const strength = { id: 's', d: '2026-03-10', start: 1, end: 2, entries: [{ id: '0025', sets: [{ w: 60, r: 5, done: true }] }] }
// The store as this module sees it: the profile through getState, the write through update, which
// hands the profile itself the way the real one does. `updates()` counts the writes asked for.
function makeStore(S) {
  const store = { S, user: null, sync: undefined, getState: () => ({ S: store.S, user: store.user, sync: store.sync }) }
  let updates = 0
  const update = fn => { updates += 1; fn(store.S); return true }
  cap.store = store
  return { store, update, updates: () => updates }
}
const state = (over = {}) => ({ unit: 'kg', weekStart: 1, workouts: [strength], wrapped: {}, ...over })
const nov = new Date(2026, 10, 15, 9)

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('gym_device', 'device-a')
  localStorage.setItem(NOW_KEY, '2026-12-10')
  cap.granted = 'granted'
  cap.scheduled = []
  cap.cancelled = []
  cap.pending = []
  cap.pendingExtras = {}
  cap.pendingDetails = {}
  cap.order = []
  cap.failSchedule = false
  cap.failCancel = false
  cap.gate = null
  cap.enter = null
  cap.cancelGate = null
  cap.cancelEnter = null
  cap.pendingGate = null
  cap.pendingEnter = null
  cap.promptGate = null
  cap.promptEnter = null
  cap.store = null
})

describe('syncWrappedNotification', () => {
  it('plans the December notification and remembers the year in the profile', async () => {
    const { store, update, updates } = makeStore(state())
    expect(await syncWrappedNotification(update, nov)).toBe('schedule')
    expect(cap.scheduled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.scheduled[0].extra).toEqual({ wrapped: 2026, owner: null, device: 'device-a' })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(updates()).toBe(1)
  })

  it('keeps the unresolved legacy year when a second phone schedules and cancels', async () => {
    const { store, update } = makeStore(state({ wrapped: { phone: 2026 } }))
    expect(await syncWrappedNotification(update, nov)).toBe('schedule')
    cap.granted = 'denied'
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(store.S.wrappedPhones).toEqual({ ':legacy': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(cap.pending).toEqual([])
    store.S.workouts = []
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
  })

  it('removes the legacy claim that this phone cancelled alarm backed, keeping another phone claim', async () => {
    cap.granted = 'denied'
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first' }
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { ':legacy': 2026, 'device-b': 2026 },
    }))
    store.user = { id: 'first' }
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.pending).toEqual([])
    expect(store.S.wrappedPhones).toEqual({ 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(1)
  })

  it('finishes removing a released legacy claim after the cancel write was interrupted', async () => {
    let writes = 0
    cap.granted = 'denied'
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first' }
    const { store } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { ':legacy': 2026, 'device-b': 2026 },
    }))
    store.user = { id: 'first' }
    const interrupted = fn => { writes += 1; if (writes === 1) throw new Error('interrupted'); fn(store.S) }
    expect(await syncWrappedNotification(interrupted, nov)).toBe('none')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.pending).toEqual([])
    expect(store.S.wrappedPhones).toEqual({ ':legacy': 2026, 'device-b': 2026 })
    store.S = state({
      wrapped: { phone: 2026 },
      wrappedPhones: { ':legacy': 2026, 'device-b': 2026 },
    })
    expect(await syncWrappedNotification(interrupted, nov)).toBe('none')
    expect(store.S.wrappedPhones).toEqual({ 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(writes).toBe(2)
  })

  it('keeps a legacy claim when the cancelled alarm belongs to another account', async () => {
    cap.granted = 'denied'
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'second' }
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { ':legacy': 2026, 'device-b': 2026 },
    }))
    store.user = { id: 'first' }
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({ ':legacy': 2026, 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('keeps a legacy claim when this phone device-key claim already backs the cancelled alarm', async () => {
    cap.granted = 'denied'
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first' }
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { ':legacy': 2026, 'device-a': 2026, 'device-b': 2026 },
    }))
    store.user = { id: 'first' }
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({ ':legacy': 2026, 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(1)
  })

  it('keeps a legacy claim another phone still holds when a new alarm is cancelled', async () => {
    localStorage.setItem('gym_device', 'device-b')
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { ':legacy': 2026, 'device-a': 2026 },
    }))
    store.user = { id: 'first' }
    let writes = 0
    const stopped = fn => { writes += 1; if (writes === 1) throw new Error('stopped'); fn(store.S) }
    // This phone schedules its alarm, then dies before its own device claim reaches the profile.
    expect(await syncWrappedNotification(stopped, nov)).toBe('none')
    expect(cap.scheduled[0].extra).toEqual({ wrapped: 2026, owner: 'first', device: 'device-b' })
    expect(store.S.wrappedPhones).toEqual({ ':legacy': 2026, 'device-a': 2026 })
    cap.granted = 'denied'
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.pending).toEqual([])
    // Without provenance, the new alarm looked like the one backing the shared claim, and the other
    // phone's alarm lost it even though it is still pending.
    expect(store.S.wrappedPhones).toEqual({ ':legacy': 2026, 'device-a': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('keeps legacy ownership when replacing its backing alarm', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first' }
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { ':legacy': 2026 },
    }))
    store.user = { id: 'first' }
    let writes = 0
    const stopped = fn => { writes += 1; if (writes === 1) throw new Error('stopped'); fn(store.S) }
    // This phone owns the shared claim through its pending alarm, schedules a replacement, then dies
    // before its own device claim reaches the profile.
    expect(await syncWrappedNotification(stopped, nov)).toBe('none')
    expect(cap.scheduled[0].extra).toEqual({
      wrapped: 2026, owner: 'first', device: 'device-a', legacy: 2026,
    })
    expect(store.S.wrappedPhones).toEqual({ ':legacy': 2026 })
    cap.granted = 'denied'
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    expect(updates()).toBe(1)
  })

  it('marks the alarm with the account and device that planned it', async () => {
    const { store, update } = makeStore(state())
    store.user = { id: 'first' }
    expect(await syncWrappedNotification(update, nov)).toBe('schedule')
    expect(cap.scheduled[0].extra).toEqual({ wrapped: 2026, owner: 'first', device: 'device-a' })
    expect(store.S.wrapped.phone).toBe(2026)
  })

  it('leaves a current-year alarm waiting for an inexact delivery after the cutoff', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: null }
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } }))
    expect(await syncWrappedNotification(update, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(cap.cancelled).toHaveLength(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('keeps an ownerless legacy alarm for a signed-in account after the cutoff and on sign-out', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026 }
    const { store, update } = makeStore(state({ wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    const now = new Date(2026, 11, 1, 18, 1)
    expect(await syncWrappedNotification(update, now)).toBe('none')
    expect(await syncWrappedNotification(update, now)).toBe('none')
    expect(cap.cancelled).toHaveLength(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toBeUndefined()
    expect(store.S.wrapped.phone).toBe(2026)
    expect(await releaseWrappedNotification(update, now)).toBe(true)
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.pending).toEqual([])
    expect(store.S.wrapped.phone).toBeNull()
    ackWrappedNotificationRelease()
  })

  it('keeps an ownerless alarm backing a legacy map claim and clears both on sign-out', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026 }
    const { store, update } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { ':legacy': 2026 },
    }))
    store.user = { id: 'first' }
    const now = new Date(2026, 11, 1, 18, 1)
    expect(await syncWrappedNotification(update, now)).toBe('none')
    expect(await syncWrappedNotification(update, now)).toBe('none')
    expect(cap.cancelled).toHaveLength(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({ ':legacy': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(await releaseWrappedNotification(update, now)).toBe(true)
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.pending).toEqual([])
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    ackWrappedNotificationRelease()
  })

  it('cancels a current-year alarm after the cutoff when the profile is no longer eligible', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: null }
    const { store, update, updates } = makeStore(state({ workouts: [], wrapped: { phone: null } }))
    expect(await syncWrappedNotification(update, new Date(2026, 11, 1, 18, 10))).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.pending).toEqual([])
    expect(store.S.wrapped.phone).toBeNull()
    expect(updates()).toBe(0)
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

  it('takes back an alarm that landed after another account signed in', async () => {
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
    // The system kept the plan it was handed, so this phone takes it back for the account that is
    // gone. Nothing about it is written into the second account's profile.
    expect(cap.scheduled).toHaveLength(1)
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.pending).toEqual([])
  })

  it('retries an abandoned alarm on the next sync when its cancel is refused', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.gate = new Promise(resolve => { release = resolve })
    cap.enter = entered
    cap.failCancel = true
    const { store, update, updates } = makeStore(state())
    store.user = { id: 'first' }
    const first = syncWrappedNotification(update, nov)
    await reached
    store.user = { id: 'second' }
    store.S = state({ workouts: [], wrapped: {} })
    release()
    expect(await first).toBe('none')
    expect(cap.scheduled).toHaveLength(1)
    expect(cap.cancelled).toHaveLength(1)
    expect(store.S.wrapped.phone).toBeUndefined()
    expect(updates()).toBe(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    // The second account has no eligible workouts and no marker, so its plan is none. The alarm
    // the first account left is still on the phone; the next sync finds it through the system.
    cap.gate = null
    cap.enter = null
    cap.failCancel = false
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(cap.cancelled).toHaveLength(2)
    expect(cap.pending).toEqual([])
    expect(store.S.wrapped.phone).toBeUndefined()
    expect(updates()).toBe(0)
  })

  it('takes back an alarm the system kept when the process stopped before the year was saved', async () => {
    const { store } = makeStore(state())
    let writes = 0
    const stopped = fn => {
      writes += 1
      // The system accepted the schedule, then the process stopped before the marker was saved.
      if (writes === 1) throw new Error('stopped')
      fn(store.S)
    }
    expect(await syncWrappedNotification(stopped, nov)).toBe('none')
    expect(cap.scheduled).toHaveLength(1)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBeUndefined()
    expect(writes).toBe(1)
    // The last qualifying workout goes before the next open. No marker says this phone has an
    // alarm, so only the system knows it is still there.
    store.S = state({ workouts: [], wrapped: {} })
    expect(await syncWrappedNotification(stopped, nov)).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.pending).toEqual([])
    expect(store.S.wrapped.phone).toBeUndefined()
    expect(writes).toBe(1)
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

  it('keeps the shared year when eligibility returns while the cancel is landing', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.cancelGate = new Promise(resolve => { release = resolve })
    cap.cancelEnter = entered
    const { store, update, updates } = makeStore(state({ workouts: [], wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    const first = syncWrappedNotification(update, nov)
    await reached
    // Another phone plans the current year while this cancel is still with the system.
    store.S = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-b': 2026 } })
    release()
    expect(await first).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBe(2026)
    expect(store.S.wrappedPhones).toEqual({ 'device-b': 2026 })
    // This phone's claim is absent from memory; the shared year belongs to the other phone, so the
    // removal still has to be persisted before any release record can be dropped.
    expect(updates()).toBe(1)
  })

  it('removes this phone claim when eligibility returns while its cancel is landing', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.cancelGate = new Promise(resolve => { release = resolve })
    cap.cancelEnter = entered
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first' }
    const { store, update, updates } = makeStore(state({
      workouts: [],
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026 },
    }))
    store.user = { id: 'first' }
    const first = syncWrappedNotification(update, nov)
    await reached
    // The last workout comes back before the cancel is confirmed: the alarm is still removed and
    // the marker must stop claiming this phone has one, or the server fallback is lost after Dec 1.
    store.S = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } })
    release()
    expect(await first).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.pending).toEqual([])
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    expect(updates()).toBe(1)
  })

  it('repairs a stale shared year after both device claims were removed', async () => {
    const { store, update, updates } = makeStore(state({ workouts: [], wrapped: { phone: 2026 }, wrappedPhones: {} }))
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    expect(updates()).toBe(1)
  })

  it('removes only this phone claim while another phone keeps its alarm year', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: null }
    const { store, update, updates } = makeStore(state({
      workouts: [],
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026, 'device-b': 2026 },
    }))
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({ 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(1)
  })

  it('releases this phone claim when a pending alarm is taken back without a replacement', async () => {
    cap.granted = 'denied'
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: null }
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026, 'device-b': 2026 },
    }))
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({ 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(1)
  })

  it('does not release the next account claim when a pending alarm is taken back during a sign-in', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.granted = 'denied'
    cap.cancelGate = new Promise(resolve => { release = resolve })
    cap.cancelEnter = entered
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first' }
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026 },
    }))
    store.user = { id: 'first' }
    const first = syncWrappedNotification(update, nov)
    await reached
    store.user = { id: 'second' }
    store.S = state({ wrapped: { phone: 2027 }, wrappedPhones: { 'device-a': 2027, 'device-b': 2027 } })
    release()
    expect(await first).toBe('none')
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2027, 'device-b': 2027 })
    expect(store.S.wrapped.phone).toBe(2027)
    expect(updates()).toBe(0)
  })

  it('stops a stale cancel before taking back the alarm found after a sign-in', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.pendingGate = new Promise(resolve => { release = resolve })
    cap.pendingEnter = entered
    const { store, update, updates } = makeStore(state({ workouts: [], wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    const first = syncWrappedNotification(update, nov)
    await reached
    store.user = { id: 'second' }
    store.S = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } })
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'second' }
    release()
    expect(await first).toBe('none')
    expect(cap.cancelled).toHaveLength(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('stops a stale cleanup before taking back the alarm found after a sign-in', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.granted = 'denied'
    cap.pendingGate = new Promise(resolve => { release = resolve })
    cap.pendingEnter = entered
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    const first = syncWrappedNotification(update, nov)
    await reached
    store.user = { id: 'second' }
    store.S = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } })
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'second' }
    release()
    expect(await first).toBe('none')
    expect(cap.cancelled).toHaveLength(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('stops a stale schedule before replacing the alarm found after a sign-in', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.pendingGate = new Promise(resolve => { release = resolve })
    cap.pendingEnter = entered
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    const first = syncWrappedNotification(update, nov)
    await reached
    store.user = { id: 'second' }
    store.S = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-b': 2026 } })
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'second' }
    release()
    expect(await first).toBe('none')
    expect(cap.scheduled).toHaveLength(0)
    expect(cap.cancelled).toHaveLength(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({ 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('stops a stale schedule before handing the alarm to the system after a sign-in', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.promptGate = new Promise(resolve => { release = resolve })
    cap.promptEnter = entered
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    const first = syncWrappedNotification(update, nov)
    await reached
    store.user = { id: 'second' }
    store.S = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-b': 2026 } })
    release()
    expect(await first).toBe('none')
    expect(cap.scheduled).toHaveLength(0)
    expect(cap.cancelled).toHaveLength(0)
    expect(store.S.wrappedPhones).toEqual({ 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('stops a stale failed-plan cleanup before taking back the alarm found after a sign-in', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.failSchedule = true
    cap.pendingGate = new Promise(resolve => { release = resolve })
    cap.pendingEnter = entered
    const { store, update, updates } = makeStore(state())
    store.user = { id: 'first' }
    const first = syncWrappedNotification(update, nov)
    await reached
    store.user = { id: 'second' }
    store.S = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } })
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'second' }
    release()
    expect(await first).toBe('none')
    expect(cap.cancelled).toHaveLength(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('clears a legacy shared marker when a denied plan takes this phone alarm back', async () => {
    cap.granted = 'denied'
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: null }
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBeNull()
    expect(updates()).toBe(1)
  })

  it('clears a legacy shared marker when this phone own current alarm is cancelled', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    cap.cancelGate = new Promise(resolve => { release = resolve })
    cap.cancelEnter = entered
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first' }
    const { store, update, updates } = makeStore(state({ workouts: [], wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    const first = syncWrappedNotification(update, nov)
    await reached
    // A profile from before per-phone claims: the marker is all there is. Eligibility returns while
    // the cancel lands, and the removed alarm was the one the marker stood for.
    store.S = state({ wrapped: { phone: 2026 } })
    release()
    expect(await first).toBe('cancel')
    expect(store.S.wrapped.phone).toBeNull()
    expect(updates()).toBe(1)
  })

  it('recovers the year and this phone claim when retaining an owned due alarm', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: null }
    const { store, update, updates } = makeStore(state())
    expect(await syncWrappedNotification(update, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(cap.cancelled).toHaveLength(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBe(2026)
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(updates()).toBe(1)
  })

  it('does not keep another account alarm after the cutoff as this account reminder', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'second' }
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    expect(await syncWrappedNotification(update, new Date(2026, 11, 1, 18, 10))).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.pending).toEqual([])
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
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
    // The pending lookup found no alarm after the sign-in, so the stale sync stops before the
    // cleanup cancel instead of touching the alarm surface the new account now owns.
    expect(cap.cancelled).toHaveLength(0)
  })

  it('plans again over an existing plan without writing the year twice', async () => {
    // Planning the same fixed id again replaces it, and the profile already says it is planned.
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } }))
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

  it('keeps an alarm from an earlier sync when the new plan is refused, and keeps its year', async () => {
    cap.failSchedule = true
    cap.pending = [NOTIFY_ID]
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    expect(await syncWrappedNotification(update, nov)).toBe('none')
    expect(cap.scheduled).toHaveLength(0)
    expect(cap.cancelled).toHaveLength(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('records the year of an alarm that outlived the process when the new plan is refused', async () => {
    cap.failSchedule = true
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first' }
    const { store, update, updates } = makeStore(state())
    store.user = { id: 'first' }
    expect(await syncWrappedNotification(update, nov)).toBe('none')
    expect(cap.cancelled).toHaveLength(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBe(2026)
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(updates()).toBe(1)
  })

  it('keeps an older-year alarm pending when the plan is refused, without claiming it', async () => {
    cap.failSchedule = true
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2025, owner: null }
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    expect(await syncWrappedNotification(update, nov)).toBe('none')
    expect(cap.cancelled).toHaveLength(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('does not claim an alarm another profile left on the phone when the plan is refused', async () => {
    cap.failSchedule = true
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first' }
    const { store, update, updates } = makeStore(state())
    store.user = { id: 'second' }
    expect(await syncWrappedNotification(update, nov)).toBe('none')
    expect(cap.cancelled).toHaveLength(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBeUndefined()
    expect(updates()).toBe(0)
  })

  it('does not claim an unowned alarm from an older app version', async () => {
    cap.failSchedule = true
    cap.pending = [NOTIFY_ID]
    const { store, update, updates } = makeStore(state())
    store.user = { id: 'second' }
    expect(await syncWrappedNotification(update, nov)).toBe('none')
    expect(cap.cancelled).toHaveLength(0)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBeUndefined()
    expect(updates()).toBe(0)
  })

  it('keeps a synced year when this phone cannot plan it, because another phone may hold the alarm', async () => {
    // The marker came from another phone. This phone's schedule fails and its cleanup succeeds,
    // but that says nothing about the alarm the other phone still has.
    cap.failSchedule = true
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    expect(await syncWrappedNotification(update, nov)).toBe('none')
    expect(cap.scheduled).toHaveLength(0)
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBe(2026)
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

  it('releases this phone claim when a failed plan leaves no alarm on the phone', async () => {
    cap.failSchedule = true
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026, 'device-b': 2026 },
    }))
    expect(await syncWrappedNotification(update, nov)).toBe('none')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({ 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(1)
  })

  it('keeps the year when the cleanup cancel after a failed plan is refused too', async () => {
    cap.failSchedule = true
    cap.failCancel = true
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } }))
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

  it('records a legacy year as this phone claim when its own alarm backs it', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: null }
    const { store, update } = makeStore(state({ wrapped: { phone: 2026 } }))
    expect(await syncWrappedNotification(update, nov)).toBe('schedule')
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    cap.granted = 'denied'
    expect(await syncWrappedNotification(update, nov)).toBe('cancel')
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
  })

  it('takes over an old ownerless alarm without leaving a legacy claim after disconnect', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: null }
    const { store, update } = makeStore(state({ wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    expect(await syncWrappedNotification(update, nov)).toBe('schedule')
    expect(cap.scheduled[0].extra).toEqual({
      wrapped: 2026, owner: 'first', device: 'device-a', legacy: 2026,
    })
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(await releaseWrappedNotification(update, nov)).toBe(true)
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    ackWrappedNotificationRelease()
  })

  it('finishes a claim release after a cancel succeeded but its write did not', async () => {
    let writes = 0
    const { store } = makeStore(state({ workouts: [], wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } }))
    const interrupted = fn => { writes += 1; if (writes === 1) throw new Error('interrupted'); fn(store.S) }
    expect(await syncWrappedNotification(interrupted, nov)).toBe('none')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.pending).toEqual([])
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    // The workout returns and the cutoff has passed: nothing is planned, so only the release record
    // can tell this from a notification the user received and dismissed.
    store.S = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } })
    expect(await syncWrappedNotification(interrupted, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    expect(writes).toBe(2)
  })

  it('keeps the release record until a refused claim removal reaches storage', async () => {
    const stale = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } })
    const { store } = makeStore(state({ workouts: [], wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } }))
    let writes = 0
    const refused = fn => { writes += 1; fn(store.S); return false }
    expect(await syncWrappedNotification(refused, nov)).toBe('cancel')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    // Without permission and with the alarm already gone, the next sync only recovers the release.
    // The claim disappeared from memory but not from storage, so that removal must be stored before
    // the release can be dropped.
    cap.granted = 'denied'
    expect(await syncWrappedNotification(refused, nov)).toBe('none')
    expect(writes).toBe(2)
    // Restarting restores the last stored copy, claim included. A refused retry still keeps the
    // release, and the next successful one removes the claim.
    store.S = state(stale)
    expect(await syncWrappedNotification(refused, nov)).toBe('none')
    expect(store.S.wrappedPhones).toEqual({})
    expect(writes).toBe(3)
    store.S = state(stale)
    const stored = fn => { writes += 1; fn(store.S); return true }
    expect(await syncWrappedNotification(stored, nov)).toBe('none')
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    expect(writes).toBe(4)
  })

  it('retries persistence when another phone claim keeps the shared year in cancel', async () => {
    const stale = state({
      workouts: [strength],
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026, 'device-b': 2026 },
    })
    const { store } = makeStore(state({
      workouts: [],
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026, 'device-b': 2026 },
    }))
    let writes = 0
    const refused = fn => { writes += 1; fn(store.S); return false }
    expect(await syncWrappedNotification(refused, nov)).toBe('cancel')
    expect(store.S.wrappedPhones).toEqual({ 'device-b': 2026 })
    // The remaining claim keeps the plan in cancel. This sync has no device claim left to remove;
    // the shared year cannot stand in for it, so storage must be asked to keep the removal.
    expect(await syncWrappedNotification(refused, nov)).toBe('cancel')
    expect(writes).toBe(2)
    cap.granted = 'denied'
    store.S = state({ workouts: [strength], wrapped: { phone: 2026 }, wrappedPhones: { 'device-b': 2026 } })
    expect(await syncWrappedNotification(refused, nov)).toBe('none')
    expect(writes).toBe(3)
    // Restarting restores the stale claim. The retained release still removes it.
    store.S = state(stale)
    const stored = fn => { writes += 1; fn(store.S); return true }
    expect(await syncWrappedNotification(stored, nov)).toBe('none')
    expect(store.S.wrappedPhones).toEqual({ 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(writes).toBe(4)
  })

  it('keeps the claim when an unconfirmed cancel may have delivered after the cutoff', async () => {
    localStorage.setItem('og_wrapped_release', JSON.stringify([
      { owner: null, device: 'device-a', claimYear: 2026, legacyYear: null, ownAlarmGone: false, cancelled: false },
    ]))
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026 },
    }))
    // No pending alarm and a release that only recorded the intent. The reminder's time has passed,
    // so it could have been delivered before the cancel landed; recovery must not withdraw the
    // claim on that uncertainty.
    expect(await syncWrappedNotification(update, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
    const kept = JSON.parse(localStorage.getItem('og_wrapped_release'))
    expect(kept).toHaveLength(1)
    expect(kept[0].cancelled).toBe(false)
  })

  it('finishes an unconfirmed cancel before the alarm could deliver', async () => {
    localStorage.setItem('og_wrapped_release', JSON.stringify([
      { owner: null, device: 'device-a', claimYear: 2026, legacyYear: null, ownAlarmGone: false, cancelled: false },
    ]))
    cap.granted = 'denied'
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026 },
    }))
    expect(await syncWrappedNotification(update, nov)).toBe('none')
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    expect(updates()).toBe(1)
    expect(localStorage.getItem('og_wrapped_release')).toBeNull()
  })

  it('finishes a confirmed cancel after the cutoff', async () => {
    localStorage.setItem('og_wrapped_release', JSON.stringify([
      { owner: null, device: 'device-a', claimYear: 2026, legacyYear: null, ownAlarmGone: false, cancelled: true },
    ]))
    cap.granted = 'denied'
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026 },
    }))
    expect(await syncWrappedNotification(update, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    expect(updates()).toBe(1)
    expect(localStorage.getItem('og_wrapped_release')).toBeNull()
  })

  it('repairs a shared marker after an interrupted cancel of this phone alarm', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first' }
    let writes = 0
    const { store } = makeStore(state({ workouts: [], wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    const interrupted = fn => { writes += 1; if (writes === 1) throw new Error('interrupted'); fn(store.S) }
    expect(await syncWrappedNotification(interrupted, nov)).toBe('none')
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBe(2026)
    store.S = state({ wrapped: { phone: 2026 } })
    expect(await syncWrappedNotification(interrupted, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(store.S.wrapped.phone).toBeNull()
    expect(writes).toBe(2)
  })

  it('keeps a claim after the cutoff when no release was recorded', async () => {
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } }))
    expect(await syncWrappedNotification(update, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('keeps an interrupted release scoped to its account and claim', async () => {
    let writes = 0
    const { store } = makeStore(state({ workouts: [], wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } }))
    store.user = { id: 'first' }
    const interrupted = fn => { writes += 1; if (writes === 1) throw new Error('interrupted'); fn(store.S) }
    expect(await syncWrappedNotification(interrupted, nov)).toBe('none')
    expect(cap.cancelled).toHaveLength(1)
    // Another account signs in with its own claim. The release belongs to the first account.
    store.user = { id: 'second' }
    store.S = state({ wrapped: { phone: 2027 }, wrappedPhones: { 'device-a': 2027 } })
    expect(await syncWrappedNotification(interrupted, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2027 })
    expect(store.S.wrapped.phone).toBe(2027)
    // The first account returns while its old claim is still in the profile: now it is released.
    store.user = { id: 'first' }
    store.S = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } })
    expect(await syncWrappedNotification(interrupted, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    expect(writes).toBe(2)
  })

  it('drops an obsolete release when the claim changed since the cancel', async () => {
    let writes = 0
    const { store } = makeStore(state({ workouts: [], wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } }))
    store.user = { id: 'first' }
    const interrupted = fn => { writes += 1; if (writes === 1) throw new Error('interrupted'); fn(store.S) }
    expect(await syncWrappedNotification(interrupted, nov)).toBe('none')
    // This phone now holds a newer claim; the old release must not take it back.
    store.S = state({ wrapped: { phone: 2027 }, wrappedPhones: { 'device-a': 2027 } })
    expect(await syncWrappedNotification(interrupted, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2027 })
    expect(store.S.wrapped.phone).toBe(2027)
    expect(writes).toBe(1)
  })

  it('keeps one account release while another account cancels its own plan', async () => {
    let writes = 0
    const { store } = makeStore(state({ workouts: [], wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } }))
    store.user = { id: 'first' }
    const interrupted = fn => { writes += 1; if (writes === 1) throw new Error('interrupted'); fn(store.S) }
    expect(await syncWrappedNotification(interrupted, nov)).toBe('none')
    // The second account's cancel writes and clears its own release, leaving the first one alone.
    store.user = { id: 'second' }
    store.S = state({ workouts: [], wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } })
    expect(await syncWrappedNotification(interrupted, nov)).toBe('cancel')
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    store.user = { id: 'first' }
    store.S = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } })
    expect(await syncWrappedNotification(interrupted, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    expect(writes).toBe(3)
  })

  it('clears only the cancelling account release when another account signs in during cleanup', async () => {
    let writes = 0
    const { store } = makeStore(state({ workouts: [], wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } }))
    store.user = { id: 'second' }
    const interrupted = fn => { writes += 1; if (writes === 1) throw new Error('interrupted'); fn(store.S) }
    expect(await syncWrappedNotification(interrupted, nov)).toBe('none')
    // The second account's release is still pending. The first account cancels while the account
    // flips in the middle of its profile write.
    store.user = { id: 'first' }
    store.S = state({ workouts: [], wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } })
    const switched = fn => {
      writes += 1
      if (writes === 2) store.user = { id: 'second' }
      fn(store.S)
    }
    expect(await syncWrappedNotification(switched, nov)).toBe('cancel')
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    // The second account returns: only its own release may finish removing its old claim.
    store.S = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } })
    expect(await syncWrappedNotification(switched, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    expect(writes).toBe(3)
  })

  it('clears only the retaining account release when another account signs in during recovery', async () => {
    let writes = 0
    const { store } = makeStore(state({ workouts: [], wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } }))
    store.user = { id: 'second' }
    const interrupted = fn => { writes += 1; if (writes === 1) throw new Error('interrupted'); fn(store.S) }
    expect(await syncWrappedNotification(interrupted, nov)).toBe('none')
    // The first account retains an owned due alarm while the account flips during the claim write.
    store.user = { id: 'first' }
    store.S = state({ wrapped: { phone: 2027 }, wrappedPhones: {} })
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first' }
    const switched = fn => {
      writes += 1
      if (writes === 2) store.user = { id: 'second' }
      fn(store.S)
    }
    expect(await syncWrappedNotification(switched, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    // The second account returns with no alarm pending: its own release must still recover the claim.
    cap.pending = []
    cap.pendingExtras = {}
    store.S = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } })
    expect(await syncWrappedNotification(switched, new Date(2026, 11, 1, 18, 10))).toBe('none')
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    expect(writes).toBe(3)
  })
})

describe('releaseWrappedNotification', () => {
  it('cancels this account\'s alarm and removes only this phone\'s claim', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first', device: 'device-a' }
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026, 'device-b': 2026 },
    }))
    store.user = { id: 'first' }
    expect(await releaseWrappedNotification(update, nov)).toBe(true)
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({ 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(1)
    // The release stays durable until the caller confirms the server received the profile.
    expect(localStorage.getItem('og_wrapped_release')).not.toBeNull()
    ackWrappedNotificationRelease()
    expect(localStorage.getItem('og_wrapped_release')).toBeNull()
  })

  it('leaves another account\'s alarm on the phone and removes only this phone\'s claim', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'second', device: 'device-b' }
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026, 'device-b': 2026 },
    }))
    store.user = { id: 'first' }
    expect(await releaseWrappedNotification(update, nov)).toBe(true)
    expect(cap.cancelled).toEqual([])
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({ 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(1)
  })

  it('removes this phone\'s claim and keeps an unresolved legacy claim without an alarm', async () => {
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026, ':legacy': 2026, 'device-b': 2026 },
    }))
    store.user = { id: 'first' }
    // March is outside the Wrapped season, where a cancel may not clear a legacy claim it cannot own.
    expect(await releaseWrappedNotification(update, new Date(2026, 2, 10, 9))).toBe(true)
    expect(cap.cancelled).toEqual([])
    expect(store.S.wrappedPhones).toEqual({ ':legacy': 2026, 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(1)
  })

  it('preserves the shared claim of a profile from before per-phone claims when no own alarm is pending', async () => {
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    expect(await releaseWrappedNotification(update, nov)).toBe(false)
    expect(cap.cancelled).toEqual([])
    expect(store.S.wrapped.phone).toBe(2026)
    expect(store.S.wrappedPhones).toBeUndefined()
    expect(updates()).toBe(0)
  })

  it('removes the legacy claim that this account\'s pending alarm backs', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first' }
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { ':legacy': 2026, 'device-b': 2026 },
    }))
    store.user = { id: 'first' }
    expect(await releaseWrappedNotification(update, nov)).toBe(true)
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrappedPhones).toEqual({ 'device-b': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(1)
    ackWrappedNotificationRelease()
  })

  it('leaves another account\'s alarm and the shared claim when a shared profile is signed out', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'second', device: 'device-b' }
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    expect(await releaseWrappedNotification(update, nov)).toBe(false)
    expect(cap.cancelled).toEqual([])
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('takes back an unowned alarm that a shared profile claims for this account', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: null }
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    store.user = { id: 'first' }
    expect(await releaseWrappedNotification(update, nov)).toBe(true)
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(store.S.wrapped.phone).toBeNull()
    expect(updates()).toBe(1)
    ackWrappedNotificationRelease()
  })

  it('does nothing for a signed-out copy', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first' }
    const { store, update, updates } = makeStore(state({ wrapped: { phone: 2026 } }))
    store.user = null
    expect(await releaseWrappedNotification(update, nov)).toBe(false)
    expect(cap.cancelled).toEqual([])
    expect(updates()).toBe(0)
  })

  it('keeps this phone\'s claim when the account changes while pending alarms are read', async () => {
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first', device: 'device-a' }
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026 },
    }))
    store.user = { id: 'first' }
    cap.pendingEnter = () => { store.user = { id: 'second' } }
    expect(await releaseWrappedNotification(update, nov)).toBe(false)
    expect(cap.cancelled).toEqual([])
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(updates()).toBe(0)
  })

  it('keeps a delivered or ambiguous device claim after the cutoff without cancellation evidence', async () => {
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026 },
    }))
    store.user = { id: 'first' }
    expect(await releaseWrappedNotification(update, new Date(2026, 11, 1, 18, 10))).toBe(false)
    expect(cap.cancelled).toEqual([])
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(updates()).toBe(0)
  })

  it('releases a device claim after the cutoff when a confirmed cancellation is on record', async () => {
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026 },
    }))
    store.user = { id: 'first' }
    localStorage.setItem('og_wrapped_release', JSON.stringify([
      { claimYear: 2026, legacyYear: null, ownAlarmGone: false, cancelled: true, owner: 'first', device: 'device-a' },
    ]))
    expect(await releaseWrappedNotification(update, new Date(2026, 11, 1, 18, 10))).toBe(true)
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    expect(updates()).toBe(1)
    expect(localStorage.getItem('og_wrapped_release')).not.toBeNull()
  })

  it('waits for an in-flight sync before taking the alarm back', async () => {
    const { store, update } = makeStore(state({
      wrapped: { phone: 2026 },
      wrappedPhones: { 'device-a': 2026 },
    }))
    store.user = { id: 'first' }
    let unlock
    cap.gate = new Promise(resolve => { unlock = resolve })
    let entered
    const atSchedule = new Promise(resolve => { entered = resolve })
    cap.enter = entered
    const syncing = syncWrappedNotification(update, nov)
    await atSchedule
    const releasing = releaseWrappedNotification(update, nov)
    // The sync is paused inside the native schedule; the release must still be waiting for it.
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(cap.cancelled).toEqual([])
    unlock()
    expect(await syncing).toBe('schedule')
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(await releasing).toBe(true)
    expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
    expect(cap.pending).toEqual([])
    expect(store.S.wrappedPhones).toEqual({})
    ackWrappedNotificationRelease()
  })

  it('restores a due alarm released on sign-out when the server flow later fails', async () => {
    const at = new Date(2026, 11, 1, 18, 0, 0, 0)
    const now = new Date(2026, 11, 1, 18, 1, 0, 0)
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first', device: 'device-a' }
    cap.pendingDetails[NOTIFY_ID] = { title: 'Your 2026 in openGym', body: 'A year in numbers.', schedule: { at, allowWhileIdle: true } }
    const { store, update, updates } = makeStore(state({
      wrapped: { phone: 2026, opened: [2025] },
      wrappedPhones: { 'device-a': 2026 },
    }))
    store.user = { id: 'first' }
    expect(await releaseWrappedNotification(update, now)).toBe(true)
    expect(cap.pending).toEqual([])
    expect(store.S.wrappedPhones).toEqual({})
    expect(store.S.wrapped.phone).toBeNull()
    expect(await restoreWrappedNotification(update, now)).toBe(true)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(cap.scheduled).toHaveLength(1)
    expect(cap.scheduled[0].title).toBe('Your 2026 in openGym')
    expect(cap.scheduled[0].body).toBe('A year in numbers.')
    expect(cap.scheduled[0].schedule.at).toBe(at)
    expect(store.S.wrappedPhones).toEqual({ 'device-a': 2026 })
    expect(store.S.wrapped.phone).toBe(2026)
    expect(store.S.wrapped.opened).toEqual([2025])
    expect(updates()).toBe(2)
    expect(localStorage.getItem('og_wrapped_release')).toBeNull()
  })

  it('does not create an alarm when sign-out released none', async () => {
    const { store, update, updates } = makeStore(state({ wrapped: { phone: null }, wrappedPhones: {} }))
    store.user = { id: 'first' }
    expect(await restoreWrappedNotification(update, new Date(2026, 11, 1, 18, 10))).toBeNull()
    expect(cap.scheduled).toEqual([])
    expect(cap.pending).toEqual([])
    expect(updates()).toBe(0)
  })

  it('retries a restored claim whose profile write was refused before clearing the release', async () => {
    const at = new Date(2026, 11, 1, 18, 0, 0, 0)
    const now = new Date(2026, 11, 1, 18, 1, 0, 0)
    cap.pending = [NOTIFY_ID]
    cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026, owner: 'first', device: 'device-a' }
    cap.pendingDetails[NOTIFY_ID] = { title: 'Your 2026 in openGym', body: 'A year in numbers.', schedule: { at, allowWhileIdle: true } }
    const m = makeStore(state({
      wrapped: { phone: 2026, opened: [2025] },
      wrappedPhones: { 'device-a': 2026 },
    }))
    m.store.user = { id: 'first' }
    let saves = 0
    let allowWrite = false
    const update = fn => {
      saves += 1
      m.update(fn)
      return saves === 1 || allowWrite
    }
    // The release's profile write succeeds; the restored claim's write is refused.
    expect(await releaseWrappedNotification(update, now)).toBe(true)
    expect(cap.pending).toEqual([])
    expect(await restoreWrappedNotification(update, now)).toBe(false)
    expect(cap.pending).toEqual([NOTIFY_ID])
    expect(cap.scheduled).toHaveLength(1)
    expect(localStorage.getItem('og_wrapped_release')).not.toBeNull()
    // The claim is already in memory. The next attempt must retry storage instead of treating it
    // as saved, and only then may the release record go.
    const beforeRetry = saves
    allowWrite = true
    expect(await restoreWrappedNotification(update, now)).toBe(true)
    expect(saves).toBe(beforeRetry + 1)
    expect(localStorage.getItem('og_wrapped_release')).toBeNull()
  })

  it('keeps an interrupted-cancel release record while a sign-in adoption is open', async () => {
    const now = new Date(2026, 11, 1, 18, 10)
    const m = makeStore(state({ wrapped: { phone: null }, wrappedPhones: {} }))
    m.store.user = { id: 'first' }
    localStorage.setItem('og_wrapped_release', JSON.stringify([
      { claimYear: 2026, legacyYear: null, ownAlarmGone: true, cancelled: true, owner: 'first', device: 'device-a' },
    ]))
    for (const open of [{ held: true }, { adopting: true }]) {
      m.store.sync = open
      expect(await syncWrappedNotification(m.update, now)).toBe('none')
      expect(localStorage.getItem('og_wrapped_release')).not.toBeNull()
      expect(m.updates()).toBe(0)
    }
    // The adoption has merged the server's claim: now recovery can match and remove it.
    m.store.sync = { adopting: false }
    m.store.S = state({ wrapped: { phone: 2026 }, wrappedPhones: { 'device-a': 2026 } })
    expect(await syncWrappedNotification(m.update, now)).toBe('none')
    expect(m.store.S.wrappedPhones).toEqual({})
    expect(m.store.S.wrapped.phone).toBeNull()
    expect(localStorage.getItem('og_wrapped_release')).toBeNull()
  })

  it('restores an ownerless legacy alarm as a claim the next sync still owns', async () => {
    const scenarios = [
      { profile: state({ wrapped: { phone: 2026 }, wrappedPhones: { ':legacy': 2026 } }), map: { ':legacy': 2026 } },
      { profile: state({ wrapped: { phone: 2026 } }), map: undefined },
    ]
    for (const scenario of scenarios) {
      cap.pending = [NOTIFY_ID]
      cap.cancelled = []
      cap.pendingExtras[NOTIFY_ID] = { wrapped: 2026 }
      const { store, update } = makeStore(scenario.profile)
      store.user = { id: 'first' }
      const now = new Date(2026, 11, 1, 18, 1)
      expect(await releaseWrappedNotification(update, now)).toBe(true)
      expect(cap.cancelled.map(n => n.id)).toEqual([NOTIFY_ID])
      expect(store.S.wrapped.phone).toBeNull()
      // Sign out everywhere fails after the release; the rollback must not convert the ownerless
      // alarm's legacy claim into a device claim that the next sync cannot connect to it.
      expect(await restoreWrappedNotification(update, now)).toBe(true)
      expect(cap.pending).toEqual([NOTIFY_ID])
      expect(store.S.wrappedPhones).toEqual(scenario.map)
      expect(store.S.wrapped.phone).toBe(2026)
      expect(await syncWrappedNotification(update, now)).toBe('none')
      expect(cap.cancelled).toHaveLength(1)
      expect(cap.pending).toEqual([NOTIFY_ID])
      expect(store.S.wrappedPhones).toEqual(scenario.map)
      expect(store.S.wrapped.phone).toBe(2026)
    }
  })
})
