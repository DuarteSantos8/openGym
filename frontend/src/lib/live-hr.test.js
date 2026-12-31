// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { publishLiveHr, clearLiveHr, liveHeartRate, onLiveHeartRate, _resetLiveHr, LIVE_HR_FRESH_MS } from './live-hr.js'

const NOW = 1_800_000_000_000

beforeEach(() => {
  _resetLiveHr()
})

describe('live-hr bus', () => {
  it('prioritizes fresh BLE readings over PhoneWorkout readings and falls back when BLE expires', () => {
    publishLiveHr('phone', { bpm: 120, at: NOW - 5000, device: 'AirPods Pro' })
    expect(liveHeartRate(NOW)).toEqual({ bpm: 120, at: NOW - 5000, device: 'AirPods Pro' })

    publishLiveHr('ble', { bpm: 138, at: NOW - 2000, device: 'Fitbit Charge 6', source: 'ble' })
    expect(liveHeartRate(NOW)).toEqual({ bpm: 138, at: NOW - 2000, device: 'Fitbit Charge 6', source: 'ble' })

    // BLE reading becomes stale while phone reading is still fresh
    const later = NOW + LIVE_HR_FRESH_MS - 1000
    publishLiveHr('phone', { bpm: 122, at: later - 500, device: 'AirPods Pro' })
    expect(liveHeartRate(later)).toEqual({ bpm: 122, at: later - 500, device: 'AirPods Pro' })
  })

  it('notifies subscribers on publish and clear', () => {
    const fn = vi.fn()
    const off = onLiveHeartRate(fn)
    publishLiveHr('ble', { bpm: 140, at: NOW, device: 'Polar H10', source: 'ble' })
    expect(fn).toHaveBeenCalledTimes(1)
    clearLiveHr('ble')
    expect(fn).toHaveBeenCalledTimes(2)
    expect(liveHeartRate(NOW)).toBeNull()
    off()
  })
})
