// The live signals behind the link sign and the Devices sheet (docs/dev/DEVICE_LINK_STATUS.md):
// asks the links, remembers when each last answered, and hands the lot to the rules in
// device-link-status.js. Module state, not the store: none of it belongs in a profile.
import { deviceRows } from './device-link-status.js'
import { watchStatus, pingWatch, relayStatus, watchState, garminCall } from './watch-sync.ts'
import { readWatchPrefs, readWatchSeen, markWatchSeen, readAppleWatchSeen, markAppleWatchSeen } from './watch-settings.js'
import { liveHeartRate } from './phone-workout.js'
import { nativePlatform } from './mobile.js'
import { isOn } from './modules.js'

let watch = null, watchWid = null, ping = null, relay = null, relaySeen = null, heard = null, platform = null
let garmin = null
let appleFields = false
let flight = null
const listeners = new Set()
const emit = () => { for (const fn of listeners) { try { fn() } catch { /* a listener's problem */ } } }

export const onLinkChange = fn => { listeners.add(fn); return () => listeners.delete(fn) }

/** The watch of workout `wid` was heard from just now: an event arrived, or a ping came back. */
export function noteHeard (wid, at = Date.now()) {
  if (wid == null) return
  heard = { wid, at }
  emit()
}

/** One look at the links, and with `ping` a round trip to a watch that is there. One at a time. */
export function checkLinks ({ ping: withPing = false } = {}) {
  if (flight) return flight
  // a new workout's first look starts from nothing, so the sign shows checking again
  const wid = watchState()?.S?.active?.id ?? null
  if (wid !== watchWid) { watch = null; watchWid = wid }
  flight = (async () => {
    try {
      platform = await nativePlatform()
      const st = await watchStatus()
      // Android's one status also counts a Garmin as a watch; this link is the Wear OS watch alone.
      // On iOS `apple` is the Apple Watch alone, the Garmin is merged into the top-level fields.
      watch = st.wear ? { ...st, ...st.wear } : st.apple ? { ...st, ...st.apple } : st
      // a status that says reachable is itself a sign of life; it keeps a quiet watch from going Delayed
      if (watch.reachable) noteHeard(watchState()?.S?.active?.id)
      else ping = null
      // The Apple Watch's own seen flag when the bridge reports the Apple Watch fields apart
      // (`apple` on iOS): the legacy key also counted a Garmin (its merged `installed`), which
      // would leave a Garmin-only iPhone with a stale "Apple Watch not found".
      appleFields = !!st.apple
      if (watch.installed) appleFields ? markAppleWatchSeen() : markWatchSeen()
      relay = await relayStatus()
      if (relay?.reachable) relaySeen = Date.now()
      // Garmin's own link, read only: this poll must never turn the Garmin link on (Settings → Garmin
      // is where it is opted in; Android's garminStatus starts the SDK on first use).
      garmin = await garminCall('garminState')
      if (withPing && watch.reachable) {
        const r = await pingWatch()
        ping = { ...r, at: Date.now() }
        if (r.ok) noteHeard(watchState()?.S?.active?.id, ping.at)
      }
    } finally { flight = null; emit() }
  })()
  emit()
  return flight
}

/** The rows and the overall state as of `now`. `server` is the sync server's connectionView. */
export function linkSnapshot (now = Date.now(), server = null) {
  const S = watchState()?.S
  const a = S?.active
  return deviceRows({
    platform, watch, ping, heard, server, looking: !!flight && !watch,
    watchOn: isOn(S, 'watch') && readWatchPrefs().enabled,
    seen: appleFields ? readAppleWatchSeen() : readWatchSeen(),
    activeId: a?.id ?? null,
    startedAt: a ? Number(a.start) || null : null,
    relay: relay && { ...relay, seen: relaySeen },
    garmin: garmin && { installed: !!garmin.installed, reachable: !!garmin.reachable, state: garmin.state || null, devices: garmin.devices || [] },
    hr: liveHeartRate(now),
  }, now)
}

export function _resetDeviceLink () { watch = watchWid = ping = relay = relaySeen = heard = platform = flight = garmin = null; appleFields = false; listeners.clear() }
