// Platform-agnostic bridge to the native `BleHeartRate` Capacitor plugin
// (iOS: ios/App/App/BleHeartRatePlugin.swift; future Android: BluetoothGatt plugin
// behind the exact same JS contract).
//
// Also manages the dev/simulator mock provider behind an explicit `import.meta.env.DEV`
// gate so mock code is never active in production mobile/web builds.
import { MOBILE, nativePlatform } from './mobile.js'

const MOCK_KEY = 'opengym_ble_mock'

const IS_DEV = !!(typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.DEV)

/**
 * True only in development builds when mock BLE mode was explicitly requested
 * (`?bleMock=1` in search/hash or `localStorage['opengym_ble_mock'] === '1'`).
 * Always false in production builds.
 */
export function isBleMockActive () {
  if (!IS_DEV) return false
  try {
    const loc = globalThis.location
    if (loc) {
      const q = `${loc.search || ''}&${loc.hash || ''}`
      if (/[?&#]bleMock=1(?:[&#]|$)/.test(q)) {
        try { localStorage.setItem(MOCK_KEY, '1') } catch { /* ignore */ }
        return true
      }
      if (/[?&#]bleMock=0(?:[&#]|$)/.test(q)) {
        try { localStorage.removeItem(MOCK_KEY) } catch { /* ignore */ }
        return false
      }
    }
    return localStorage.getItem(MOCK_KEY) === '1'
  } catch {
    return false
  }
}

/** Dev-only helper to toggle mock BLE HRM mode cleanly. No-op in production. */
export function setBleMockEnabled (on) {
  if (!IS_DEV) return false
  try {
    if (on) localStorage.setItem(MOCK_KEY, '1')
    else localStorage.removeItem(MOCK_KEY)
    pluginP = null
    return !!on
  } catch {
    return false
  }
}

let pluginP = null
let testOverride = null

/**
 * Resolves to `{ BLE, mock }` or `null` when BLE HRM is not available on this platform.
 * Wrapped in an object so Capacitor's plugin proxy (which answers `.then`) never stalls a Promise.
 */
export function getBleHrPlugin () {
  if (testOverride !== null) return Promise.resolve(testOverride)
  if (pluginP) return pluginP
  pluginP = (async () => {
    if (IS_DEV && isBleMockActive()) {
      const { createMockBleHrPlugin } = await import('./ble-hr-mock.js')
      return { BLE: createMockBleHrPlugin(), mock: true }
    }
    if (!MOBILE) return null
    const platform = await nativePlatform()
    // Phase 1 ships native CoreBluetooth on iOS; Android BluetoothGatt plugs in here later.
    if (platform !== 'ios') return null
    const { registerPlugin } = await import('@capacitor/core')
    return { BLE: registerPlugin('BleHeartRate'), mock: false }
  })().catch(() => null)
  return pluginP
}

// Test seams (same convention as phone-workout.js and watch-sync.ts).
export function _setBleHrPluginForTest (plugin, { mock = false } = {}) {
  testOverride = plugin ? { BLE: plugin, mock } : null
  pluginP = null
}

export function _resetBleHrPlugin () {
  testOverride = null
  pluginP = null
}
