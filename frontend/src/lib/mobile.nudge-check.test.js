import { beforeEach, describe, expect, it, vi } from 'vitest'

/* syncReminder hands what it scheduled to the background check (lib/nudge-check.js), and nothing
   once nothing is scheduled: the check follows the notifications, never the other way round. */
const mocks = vi.hoisted(() => ({ perm: 'granted', auth: null, cancel: vi.fn(async () => {}), schedule: vi.fn(async () => {}), arm: vi.fn(async () => true) }))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    cancel: (...a) => mocks.cancel(...a),
    checkPermissions: async () => ({ display: mocks.perm }),
    requestPermissions: async () => ({ display: mocks.perm }),
    schedule: (...a) => mocks.schedule(...a),
  }
}))
vi.mock('./nudge-check.js', () => ({ armNudgeCheck: (...a) => mocks.arm(...a) }))
vi.mock('./api.js', () => ({ remoteAuth: () => mocks.auth }))

import { syncReminder } from './mobile.js'

const S = reminder => ({ reminder, routines: [{ id: 'push', name: 'Push' }], week: { 0: ['push'], 1: ['push'], 2: ['push'], 3: ['push'], 4: ['push'], 5: ['push'], 6: ['push'] }, workouts: [] })

beforeEach(() => { mocks.perm = 'granted'; mocks.auth = null; mocks.cancel.mockReset().mockResolvedValue(undefined); mocks.schedule.mockReset().mockResolvedValue(undefined); mocks.arm.mockReset().mockResolvedValue(true) })

describe('syncReminder and the background check', () => {
  it('hands over exactly what it scheduled', async () => {
    const state = S({ on: true, nudge: true, time: '08:00' })
    expect(await syncReminder(state)).toBe(true)
    const scheduled = mocks.schedule.mock.calls[0][0].notifications
    expect(scheduled.length).toBeGreaterThan(0)
    expect(mocks.arm).toHaveBeenCalledWith(state, scheduled)
  })
  it('skips rescheduling when the reminder schedule has not changed', async () => {
    const state = S({ on: true, nudge: true, time: '09:00' })
    await syncReminder(state)
    expect(mocks.schedule).toHaveBeenCalledTimes(1)
    mocks.schedule.mockClear()
    mocks.arm.mockClear()
    expect(await syncReminder(state)).toBe(true)
    expect(mocks.schedule).not.toHaveBeenCalled()
    expect(mocks.arm).not.toHaveBeenCalled()
  })
  it('the reminder off, or no permission: the check is handed nothing', async () => {
    await syncReminder(S({ on: false }))
    mocks.perm = 'denied'
    await syncReminder(S({ on: true, nudge: true, time: '08:00' }))
    expect(mocks.arm.mock.calls.map(c => c[1])).toEqual([[], []])
    expect(mocks.schedule).not.toHaveBeenCalled()
  })
  it('retries cancelling when cancel fails instead of caching off', async () => {
    mocks.cancel.mockRejectedValueOnce(new Error('bridge down'))
    expect(await syncReminder(S({ on: false }))).toBe(false)
    expect(mocks.cancel).toHaveBeenCalledTimes(1)
    expect(await syncReminder(S({ on: false }))).toBe(true)
    expect(mocks.cancel).toHaveBeenCalledTimes(2)
  })
  it('re-arms when paired auth changes and retries failed armNudgeCheck without rescheduling', async () => {
    const state = S({ on: true, nudge: true, time: '10:00' })
    mocks.auth = { base: 'https://gym.one', headers: { Authorization: 'Bearer a' } }
    mocks.arm.mockResolvedValueOnce(false)
    expect(await syncReminder(state)).toBe(true)
    expect(mocks.schedule).toHaveBeenCalledTimes(1)
    expect(mocks.arm).toHaveBeenCalledTimes(1)

    mocks.schedule.mockClear()
    mocks.arm.mockClear()
    expect(await syncReminder(state)).toBe(true)
    expect(mocks.schedule).not.toHaveBeenCalled()
    expect(mocks.arm).toHaveBeenCalledTimes(1)

    mocks.schedule.mockClear()
    mocks.arm.mockClear()
    mocks.auth = { base: 'https://gym.one', headers: { Authorization: 'Bearer b' } }
    expect(await syncReminder(state)).toBe(true)
    expect(mocks.arm).toHaveBeenCalledTimes(1)
  })
})
