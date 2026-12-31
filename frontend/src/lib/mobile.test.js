import { describe, expect, it } from 'vitest'
import { isoOf } from './format.ts'
import { buildReminderNotifications } from './mobile.js'

const push = { id: 'push', name: 'Push' }
const pull = { id: 'pull', name: 'Pull' }
const legs = { id: 'legs', name: 'Legs' }
const state = (patch = {}) => ({
  routines: [push, pull, legs], week: {}, dayPlan: {}, workouts: [],
  reminder: { on: true, time: '08:00' }, ...patch,
})
const iso = d => isoOf(d)

describe('buildReminderNotifications', () => {
  it('expands the weekly baseline into future dated notifications', () => {
    const now = new Date(2026, 5, 1, 7, 0) // Monday
    const notifications = buildReminderNotifications(state({ week: { 1: 'push', 3: 'pull' } }), now)

    expect(notifications.slice(0, 2).map(n => iso(n.schedule.at))).toEqual([
      iso(now), iso(new Date(2026, 5, 3)),
    ])
    expect(notifications[0].body).toContain('Push')
    expect(notifications[0].schedule.allowWhileIdle).toBe(true)
  })

  it('uses rest today and a routine override tomorrow when rescheduling', () => {
    const now = new Date(2026, 5, 1, 7, 0) // Monday
    const today = iso(now), tomorrow = iso(new Date(2026, 5, 2))
    const notifications = buildReminderNotifications(state({
      week: { 1: 'push' }, dayPlan: { [today]: 'rest', [tomorrow]: 'pull' },
    }), now)

    expect(notifications.slice(0, 1).map(n => [iso(n.schedule.at), n.body])).toEqual([
      [tomorrow, expect.stringContaining('Pull')],
    ])
  })

  it('schedules a valid override on a weekly rest day', () => {
    const now = new Date(2026, 5, 1, 7, 0) // Monday
    const wednesday = new Date(2026, 5, 3)
    const notifications = buildReminderNotifications(state({ dayPlan: { [iso(wednesday)]: 'legs' } }), now)

    expect(notifications.some(n => iso(n.schedule.at) === iso(wednesday) && n.body.includes('Legs'))).toBe(true)
  })

  it('suppresses dates that already have a completed workout', () => {
    const now = new Date(2026, 5, 1, 7, 0) // Monday
    const notifications = buildReminderNotifications(state({
      week: { 1: 'push' }, workouts: [{ d: iso(now) }],
    }), now)

    expect(notifications.some(n => iso(n.schedule.at) === iso(now))).toBe(false)
  })

  it("skips today's reminder after the configured local time has passed", () => {
    const now = new Date(2026, 5, 1, 9, 0) // Monday
    const notifications = buildReminderNotifications(state({ week: { 1: 'push' } }), now)

    expect(notifications.some(n => iso(n.schedule.at) === iso(now))).toBe(false)
    expect(notifications.some(n => iso(n.schedule.at) === iso(new Date(2026, 5, 8)))).toBe(true)
  })

  it('names both routines of a combined day, and reads a legacy scalar day the same', () => {
    const now = new Date(2026, 5, 1, 7, 0) // Monday
    const combined = buildReminderNotifications(state({ week: { 1: ['push', 'pull'] } }), now)[0]
    expect(combined.body).toContain('Push + Pull')

    const legacy = buildReminderNotifications(state({ week: { 1: 'push' } }), now)[0]
    expect(legacy.body).toContain('Push')
  })

  it('falls back to a count for three or more routines on one day', () => {
    const now = new Date(2026, 5, 1, 7, 0)
    const n = buildReminderNotifications(state({ week: { 1: ['push', 'pull', 'legs'] } }), now)[0]
    expect(n.body).toContain('3 routines')
  })

  it("a coach week's next session is reminded every day until it is done, with no weekday behind it", () => {
    const now = new Date(2026, 8, 7, 7, 0)   // Monday 07:00, before the 08:00 reminder
    const queue = { ids: ['push', 'pull'], since: 0, startsOn: iso(now), label: 'US W1' }
    const notifications = buildReminderNotifications(state({ week: {}, queue }), now)
    expect(notifications.length).toBeGreaterThanOrEqual(3)
    expect(notifications.every(n => n.body.includes('Push'))).toBe(true)
    expect(notifications[0].schedule.at.getDate()).toBe(7)
    expect(notifications[1].schedule.at.getDate()).toBe(8)
    // …and nothing before the week starts; the weekday plan speaks for those days.
    const waiting = buildReminderNotifications(state({ week: { 2: 'legs' }, queue: { ...queue, startsOn: iso(new Date(2026, 8, 9)) } }), now)
    expect(waiting[0].body).toContain('Legs')            // Tue: weekday plan
    expect(waiting[1].body).toContain('Push')            // Wed: startsOn — the queue takes over
  })

  it('asks each date about that date, so a session logged for a later day is not done before it', () => {
    // The DONE RULE stops at today (queue.js), and every date here is asked as if it were today:
    // a Push dated Tuesday, started before the apply, has not happened on Monday, and has by Wednesday.
    const now = new Date(2026, 8, 7, 7, 0)   // Monday 07:00
    const queue = { ids: ['push', 'pull'], since: now.getTime(), startsOn: iso(now), label: 'US W1' }
    const tue = { id: 'w1', d: iso(new Date(2026, 8, 8)), start: now.getTime() - 3600000, routineIds: ['push'], name: 'Push', entries: [] }
    const n = buildReminderNotifications(state({ week: {}, queue, workouts: [tue] }), now)
    expect(iso(n[0].schedule.at)).toBe(iso(now))
    expect(n[0].body).toContain('Push')
    expect(iso(n[1].schedule.at)).toBe(iso(new Date(2026, 8, 9)))   // Tuesday has its workout
    expect(n[1].body).toContain('Pull')
  })
})

// Discussions #201 (the evening before) and #2276 (a pause until a date).
describe('reminder on the evening before, and a pause', () => {
  const now = new Date(2026, 5, 1, 7, 0) // Monday
  const eve = { on: true, time: '08:00', eve: true, eveTime: '19:30' }
  const when = d => [iso(d), d.getHours(), d.getMinutes()]

  it('fires on the day before the workout, at its own time, and says tomorrow', () => {
    const [a, b] = buildReminderNotifications(state({ week: { 3: 'push', 1: 'pull' }, reminder: eve }), now)
    expect(when(a.schedule.at)).toEqual(['2026-06-02', 19, 30])
    expect(a).toMatchObject({ title: 'Workout day tomorrow', body: 'Push is on the plan tomorrow. Sleep well!', extra: { eve: true } })
    expect(when(b.schedule.at)).toEqual(['2026-06-07', 19, 30])
    expect(b.body).toContain('Pull')
  })

  it('goes by the calendar, over a month and a clock change', () => {
    const list = buildReminderNotifications(state({ week: { 0: 'push' }, reminder: eve }), new Date(2026, 9, 20, 7, 0))
    expect(when(list[0].schedule.at)).toEqual(['2026-10-24', 19, 30])
    expect(when(list[1].schedule.at)).toEqual(['2026-10-31', 19, 30])
  })

  it('without a time of its own it is 20:00; only a real true moves it', () => {
    expect(when(buildReminderNotifications(state({ week: { 3: 'push' }, reminder: { on: true, time: '08:00', eve: true } }), now)[0].schedule.at)).toEqual(['2026-06-02', 20, 0])
    expect(when(buildReminderNotifications(state({ week: { 3: 'push' }, reminder: { on: true, time: '08:00', eve: 'yes' } }), now)[0].schedule.at)).toEqual(['2026-06-03', 8, 0])
  })

  it('a pause is quiet before its date and reminds on it', () => {
    const paused = r => buildReminderNotifications(state({ week: { 1: 'push', 3: 'push', 5: 'push' }, reminder: { ...r, pausedUntil: '2026-06-10' } }), now)
    expect(iso(paused({ on: true, time: '08:00' })[0].schedule.at)).toBe('2026-06-10')
    expect(iso(paused(eve)[0].schedule.at)).toBe('2026-06-09')
  })
})
