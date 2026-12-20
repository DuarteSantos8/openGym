// Keeping a guest's workouts (age policy, 2026-12): under 16 the app works only on the device, so
// the device's copy is the only one there is. Two small things make it last:
//
//   - the browser is asked once per start to keep this site's storage (persistStorage), so it is
//     not the first thing cleared when the disk runs low. Never awaited: startup does not wait.
//   - after a guest's first finished workout, and then every NUDGE_EVERY more, Home says once that
//     the workouts are only here and offers a backup (backupNudgeDue). Dismissed or used, it stays
//     away until the next step; it never comes back every session.
//
// Pure, apart from persistStorage, which takes the navigator it asks.

export const NUDGE_EVERY = 10

/**
 * Whether Home shows the backup card now. `count` workouts logged, `lastAt` the count at which it
 * was last dismissed or used (null: never shown), `guest` only a profile with no account.
 */
export function backupNudgeDue({ count = 0, lastAt = null, guest = false } = {}) {
  if (!guest || !(count >= 1)) return false
  if (typeof lastAt !== 'number' || !Number.isFinite(lastAt)) return true
  return count - lastAt >= NUDGE_EVERY
}

/**
 * The stamp to keep when there are fewer workouts than when the card was put away (some deleted,
 * an older backup restored): the count now, so the card is ten workouts away again rather than
 * the whole gap plus ten. Anything else comes back as it was.
 */
export function clampNudgeAt({ count = 0, lastAt = null } = {}) {
  return typeof lastAt === 'number' && Number.isFinite(lastAt) && lastAt > count ? Math.max(0, count) : lastAt
}

/**
 * iPhone or iPad Safari, not added to the Home Screen: Safari may clear a site's storage after a
 * few weeks without a visit, and an installed web app is kept. `env` holds what the browser says:
 * { ua, maxTouchPoints, standalone (navigator.standalone), displayStandalone (the display-mode
 * media query) }.
 */
export function iosNotInstalled({ ua = '', maxTouchPoints = 0, standalone = false, displayStandalone = false } = {}) {
  // An iPad asks for the desktop site and says Macintosh; it is the touch points that give it away.
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)
  return ios && standalone !== true && displayStandalone !== true
}

let asked = false
/** Asks once per start that this site's storage be kept. Missing API, refusal or error: nothing. */
export function persistStorage(nav = typeof navigator === 'undefined' ? null : navigator) {
  if (asked) return false
  asked = true
  try {
    const p = nav?.storage?.persist?.()
    if (p && typeof p.catch === 'function') p.catch(() => {})
    return !!p
  } catch { return false }
}
/** For tests: as if the app had just started. */
export const forgetPersistAsked = () => { asked = false }
