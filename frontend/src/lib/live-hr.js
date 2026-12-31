// Shared live heart-rate reading bus for the workout screen, Live Activity, and Devices sheet.
// Both BLE heart-rate sensors (lib/ble-hr.js) and the iPhone's own workout session
// (lib/phone-workout.js, AirPods on iOS 26+) publish here. Priority when both are fresh:
//   ble > phone
// Keeping one bus means LiveHeartRate, LiveCard, LiveActivity and LinkSign/DevicesSheet all
// stay in sync without duplicating listeners per source.

export const LIVE_HR_FRESH_MS = 60e3

const bySource = { ble: null, phone: null }
const listeners = new Set()

const emit = () => {
  const cur = liveHeartRate()
  for (const fn of listeners) {
    try { fn(cur) } catch { /* a closed screen */ }
  }
}

/** Publish a live heart-rate reading for `source` ('ble' | 'phone'), or null to clear it. */
export function publishLiveHr (source, reading) {
  if (source !== 'ble' && source !== 'phone') return
  bySource[source] = reading || null
  emit()
}

/** Clear the live heart-rate reading for one source, or all sources when omitted. */
export function clearLiveHr (source = null) {
  if (source === 'ble' || source === 'phone') {
    if (!bySource[source]) return
    bySource[source] = null
  } else {
    bySource.ble = null
    bySource.phone = null
  }
  emit()
}

/**
 * The freshest active live reading (under a minute old), with BLE prioritized over PhoneWorkout.
 * Phone readings keep their exact `{ bpm, at, device? }` shape; BLE readings also carry `source: 'ble'`.
 */
export function liveHeartRate (now = Date.now()) {
  const ble = bySource.ble
  if (ble && now - ble.at < LIVE_HR_FRESH_MS) return ble
  const phone = bySource.phone
  if (phone && now - phone.at < LIVE_HR_FRESH_MS) return phone
  return null
}

export function onLiveHeartRate (fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function _resetLiveHr () {
  bySource.ble = null
  bySource.phone = null
  listeners.clear()
}
