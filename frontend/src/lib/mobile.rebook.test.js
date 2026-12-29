import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/* A save runs syncReminder, and a ticked set is a save. It used to take back and book again every
   reminder each time; now only when something about them changed (1.4.9). The other way round is the
   danger, a reminder that keeps an old day, name or permission, so each of those has its test. */
const m = vi.hoisted(() => { vi.stubEnv('VITE_MOBILE', '1'); return { perm: 'granted', exact: 'granted', phone: new Map(), cancels: 0, books: 0, removed: [], fail: '', slow: null, status: vi.fn(), arm: vi.fn(async () => true), channel: null } })
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    removeDeliveredNotificationsById: async ({ ids }) => { m.removed.push(ids) },
    cancel: async ({ notifications }) => { m.cancels++; if (m.fail === 'cancel') throw new Error('no'); await m.slow; for (const { id } of notifications) m.phone.delete(id) },
    checkPermissions: async () => ({ display: m.perm }),
    requestPermissions: async () => ({ display: m.perm }),
    checkExactNotificationSetting: async () => ({ exact_alarm: m.exact }),
    schedule: async ({ notifications }) => { m.books++; if (m.fail === 'schedule') throw new Error('no'); for (const n of notifications) m.phone.set(n.id, n) },
  }
}))
vi.mock('./nudge-check.js', () => ({ armNudgeCheck: (...a) => m.arm(...a) }))
// Without the real one: that imports mobile.js back, and the circle sometimes handed out the real module.
vi.mock('./gym-reminder.js', () => ({ pushGymStatus: (...a) => m.status(...a) }))
vi.mock('./reminder-sounds.js', async orig => ({ ...(await orig()), prepareReminderSounds: async () => m.channel, ensureReminderChannels: async () => m.channel }))

// All here before the first call: two imports of a mocked module at the same time can give one the real one.
import '@capacitor/local-notifications'
import './nudge-check.js'
import './exact-alarm.js'
import './reminder-sounds.js'
import { syncReminder, _resetReminderSync } from './mobile.js'

const ALL = { 0: ['push'], 1: ['push'], 2: ['push'], 3: ['push'], 4: ['push'], 5: ['push'], 6: ['push'] }
// Trained the day before: a nudge is booked for the days after.
const LAST = [{ id: 'y', d: '2026-12-15', start: Date.parse('2026-12-15T05:00:00'), end: Date.parse('2026-12-15T05:50:00'), entries: [{ id: '0025', sets: [{ w: 60, r: 5, done: true }] }] }]
const state = (extra = {}) => ({ reminder: { on: true, nudge: true, time: '08:00' }, routines: [{ id: 'push', name: 'Push' }], week: ALL, workouts: LAST, ...extra })
const texts = () => JSON.stringify([...m.phone.values()].map(n => [n.id, n.title, n.body, n.schedule]))
const until = async ok => { for (let i = 0; i < 200 && !ok(); i++) await new Promise(r => setTimeout(r, 10)); expect(ok()).toBe(true) }
const quiet = async S => { const was = [m.cancels, m.books]; await syncReminder(S); return m.cancels === was[0] && m.books === was[1] }

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-16T06:00:00'), toFake: ['Date'] })
  _resetReminderSync()
  Object.assign(m, { perm: 'granted', exact: 'granted', cancels: 0, books: 0, removed: [], fail: '', slow: null })
  m.phone.clear(); m.status.mockClear(); m.arm.mockClear()
})
afterEach(() => vi.useRealTimers())

describe('syncReminder books again only what changed', () => {
  it('leaves the reminders alone when a save has nothing to do with them, and still tells the gym reminder', async () => {
    const active = done => ({ entries: [{ id: '0025', sets: [{ done }, { done: false }] }] })
    await syncReminder(state({ active: active(false) }))
    expect(m.phone.size).toBeGreaterThan(0)
    const before = texts()
    expect(await quiet(state({ active: active(true) }))).toBe(true)
    expect(texts()).toBe(before)
    expect(m.arm).toHaveBeenCalledTimes(2)
    // Asked until the mock is hit: of two overlapping imports vitest can hand one the real module.
    m.status.mockClear()
    for (let i = 0; i < 30 && !m.status.mock.calls.length; i++) {
      expect(await quiet(state({ active: active(true) }))).toBe(true)
      await new Promise(r => setTimeout(r, 10))
    }
    expect(m.status).toHaveBeenCalled()
  })
  it.each([
    ['the time', { reminder: { on: true, nudge: true, time: '09:30' } }],
    ['the evening nudge', { reminder: { on: true, nudge: false, time: '08:00' }, workouts: LAST }],
    ['a workout started', { active: { entries: [] } }],
    ['the plan', { week: { 1: ['push'] } }],
    ["a routine's name", { routines: [{ id: 'push', name: 'Chest day' }] }],
    ["today's workout done", { workouts: [...LAST, { id: 'w', d: '2026-12-16', start: Date.parse('2026-12-16T05:00:00'), end: Date.parse('2026-12-16T05:50:00'), entries: [{ id: '0025', sets: [{ w: 60, r: 5, done: true }] }] }] }],
  ])('books again after a change of %s', async (_, change) => {
    await syncReminder(state())
    const before = texts()
    expect(await quiet(state(change))).toBe(false)
    expect(texts()).not.toBe(before)
    const after = texts()
    _resetReminderSync(); m.phone.clear(); await syncReminder(state(change))
    expect(after).toBe(texts())
  })
  it('books again on a new day, so the window moves on', async () => {
    await syncReminder(state())
    const before = texts()
    vi.setSystemTime(new Date('2026-12-17T06:00:00'))
    expect(await quiet(state())).toBe(false)
    expect(texts()).not.toBe(before)
    // Also with nothing booked: the day itself counts.
    await syncReminder(state({ week: {} }))
    vi.setSystemTime(new Date('2026-12-18T06:00:00'))
    expect(await quiet(state({ week: {} }))).toBe(false)
  })
  it('books when the permission is given later, and takes them back when it is taken', async () => {
    m.perm = 'denied'
    expect(await syncReminder(state())).toBe(false)
    expect(m.phone.size).toBe(0)
    expect(await quiet(state())).toBe(true)
    m.perm = 'granted'
    expect(await syncReminder(state())).toBe(true)
    expect(m.phone.size).toBeGreaterThan(0)
    m.perm = 'denied'
    await syncReminder(state())
    expect(m.phone.size).toBe(0)
  })
  it('books again, exactly, when "Alarms & reminders" is allowed', async () => {
    m.exact = 'denied'
    await syncReminder(state())
    expect([...m.phone.values()].every(n => n.isExactNotification === false)).toBe(true)
    m.exact = 'granted'
    expect(await quiet(state())).toBe(false)
    expect([...m.phone.values()].every(n => n.isExactNotification === true)).toBe(true)
  })
  it('takes everything back once when switched off, and books when switched on again', async () => {
    await syncReminder(state())
    await syncReminder(state({ reminder: { on: false } }))
    expect(m.phone.size).toBe(0)
    expect(await quiet(state({ reminder: { on: false } }))).toBe(true)
    await syncReminder(state())
    expect(m.phone.size).toBeGreaterThan(0)
  })
  it('the switch in Settings and the way back into the app always book again', async () => {
    await syncReminder(state())
    m.phone.clear()   // the phone dropped them
    await syncReminder(state(), false, true)
    expect(m.phone.size).toBeGreaterThan(0)
    m.phone.clear()
    await syncReminder(state(), true)
    expect(m.phone.size).toBeGreaterThan(0)
  })
  it.each(['cancel', 'schedule'])('tries again with the next save when the phone refused to %s', async what => {
    m.fail = what
    await syncReminder(state())
    m.fail = ''
    expect(await quiet(state())).toBe(false)
    expect(m.phone.size).toBeGreaterThan(0)
  })
  it('two saves at once: the next one sorts the phone out', async () => {
    let go
    m.slow = new Promise(r => { go = r })
    const a = syncReminder(state())
    await until(() => m.cancels === 1)
    const b = syncReminder(state({ week: { 1: ['push'] } }))
    await until(() => m.cancels === 2)
    m.slow = null; go()
    await Promise.all([a, b])
    expect(await quiet(state({ week: { 1: ['push'] } }))).toBe(false)
    expect(await quiet(state({ week: { 1: ['push'] } }))).toBe(true)
  })
})

describe('a reminder on the screen (#2311)', () => {
  const done = [...LAST, { id: 't', d: '2026-12-16', start: 1, end: 2, entries: [] }]
  it('goes when today’s workout is logged, once, and not before', async () => {
    await syncReminder(state())
    expect(m.removed).toEqual([])
    await syncReminder(state({ workouts: done }))
    await syncReminder(state({ workouts: done }))
    expect(m.removed).toHaveLength(1)
    expect(m.removed[0]).toEqual(expect.arrayContaining([1000, 1059, 2000, 2006]))
    expect(m.removed[0].some(id => id >= 4000)).toBe(false)
  })
  it('stays when it may be about tomorrow', async () => {
    await syncReminder(state({ workouts: done, reminder: { on: true, nudge: true, eve: true, time: '20:00' } }))
    expect(m.removed[0].some(id => id < 2000)).toBe(false)
  })
})
