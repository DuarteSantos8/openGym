// Which screens are fetched before anyone opens them. The two tabs a start does not need come as
// soon as the app is idle. The rest waits: in the phone apps every file is on the phone, and on the
// web the service worker keeps them all, so they open as fast without being read ahead. Only a
// page without a worker (a server on plain http) has nobody to keep them, so there they follow
// once the start is long over, one at a time: a tab left open must still work away from the server.
export const REST_AFTER_MS = 20000

const idle = (fn, timeout) => {
  if (typeof globalThis.requestIdleCallback === 'function') globalThis.requestIdleCallback(fn, { timeout })
  else setTimeout(fn, 1500)
}
const quiet = load => Promise.resolve().then(() => load()).catch(() => {})

/** Fetches one screen in the next idle moment. */
export const whenIdle = load => idle(() => { quiet(load) }, 4000)

/** `tabs`: loaders; `rest()`: the loaders of the other screens this profile has. `kept()`: whether the device holds the other screens anyway. */
export function prefetchScreens({ tabs, rest, kept }) {
  idle(() => { for (const load of tabs) quiet(load) }, 4000)
  setTimeout(async () => {
    if (kept()) return
    for (const load of rest()) await quiet(load)
  }, REST_AFTER_MS)
}
