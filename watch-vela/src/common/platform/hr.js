// Safe no-op heart rate adapter for Xiaomi Watch S4.
// Official Watch S4 @system.sensor does NOT expose subscribeHeartRate, and statically
// importing unsupported sensor modules in app.js can crash the app before onCreate.
// Heart rate UI stays cleanly hidden without crashing.

export function isHrSupported () {
  return false
}

export function getCurrentBpm () {
  return null
}

export function startHr () {}
export function stopHr () {}
export function resetSetSamples () {}

export function takeSetSamples () {
  return []
}

export function takeSessionSamples () {
  return []
}
