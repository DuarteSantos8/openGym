import { wrappedNow, NOTIFY_ID } from './wrapped.js'
import { t } from './i18n-core.js'
import { WRAPPED_PUSH } from './wrapped-copy.js'

/** The notification itself, for `year`, at `at`. */
export function wrappedNotification(year, at) {
  return {
    id: NOTIFY_ID,
    title: t(WRAPPED_PUSH.title, String(year)),
    body: t(WRAPPED_PUSH.body),
    schedule: { at, allowWhileIdle: true },
    extra: { wrapped: year },
  }
}

/**
 * Plans, re-plans or takes back the notification, as notificationPlan says. `update` is the
 * store's, to remember the year; returns what was done ('schedule' | 'cancel' | 'none').
 */
export async function syncWrappedNotification(S, update, now = wrappedNow()) {
  return 'none'
}

/** Calls cb(year) when the December notification is tapped. Returns a function that stops listening. */
export function onWrappedNotificationOpen(cb) {
  return () => {}
}
