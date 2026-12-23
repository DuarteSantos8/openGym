// The one December notification on the phones (Your year in openGym, lib/wrapped.js): a local
// notification the app plans for itself, Dec 1 at 18:00 on the phone's clock, the next time it is
// opened before then. No server is involved, so it works the same with or without one. The app
// never asks for permission for it: with notifications off there is the Home card and nothing else.
// A planned one is remembered in the profile (S.wrapped.phone = the year), which also tells a
// server not to send its web push on top (api/wrapped.js), and taken back when the switch in
// Settings → Notifications goes off.
import { MOBILE } from './mobile.js'
import { notificationPlan, wrappedOf, wrappedNow, NOTIFY_ID } from './wrapped.js'
import { t } from './i18n-core.ts'
import { WRAPPED_PUSH } from './wrapped-copy.js'
import { withoutAlarmPrompt } from './exact-alarm.js'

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

// One plan at a time. Two syncs can overlap (the effect that calls this re-runs while an older
// call is still waiting on the system), and the steps are only atomic in memory: a newer call
// can cancel while the older one is between writing `phone` and handing the alarm to the system,
// which would leave an alarm for a year that no longer has a story. Queued, each call reads the
// profile when its turn comes, so the last plan written is the one the profile states.
let syncQueue = Promise.resolve()

/**
 * Plans, re-plans or takes back the notification, as notificationPlan says. `update` is the
 * store's, to remember the year; returns what was done ('schedule' | 'cancel' | 'none'), and
 * 'none' when the system refused to schedule it (the profile does not keep a plan that is not
 * there). The check-and-write is done inside `update` to avoid a race where a workout is removed
 * between two sync calls and the first one writes `phone` after the second saw it empty; the
 * queue above covers the rest of the operation, which is not synchronous.
 */
export function syncWrappedNotification(update, now = wrappedNow()) {
  const run = syncQueue.then(() => syncOnce(update, now))
  syncQueue = run
  return run
}

async function syncOnce(update, now) {
  if (!MOBILE) return 'none'
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    const granted = (await LocalNotifications.checkPermissions()).display === 'granted'
    let decided = 'none'
    let planYear = null
    let planAt = null
    await update(s => {
      const plan = notificationPlan(s, now, { granted })
      if (plan.action === 'cancel') {
        decided = 'cancel'
        // Clear the phone marker; native cancel is fire-and-forget below.
        if (wrappedOf(s).phone != null) {
          s.wrapped = { ...wrappedOf(s), phone: null }
        }
        return
      }
      if (plan.action !== 'schedule') {
        decided = 'none'
        return
      }
      // Schedule: write phone marker now. If the native schedule fails, we clear it below.
      if (wrappedOf(s).phone !== plan.year) {
        s.wrapped = { ...wrappedOf(s), phone: plan.year }
      }
      decided = 'schedule'
      planYear = plan.year
      planAt = plan.at
    })
    // Fire-and-forget the native operations AFTER the state update.
    if (decided === 'cancel') {
      await LocalNotifications.cancel({ notifications: [{ id: NOTIFY_ID }] }).catch(() => {})
    } else if (decided === 'schedule' && planYear != null && planAt != null) {
      try {
        await LocalNotifications.schedule({ notifications: await withoutAlarmPrompt(LocalNotifications, [wrappedNotification(planYear, planAt)]) })
      } catch (e) {
        // The system refused it; the profile does not claim a plan that is not there.
        await update(s => { if (wrappedOf(s).phone === planYear) s.wrapped = { ...wrappedOf(s), phone: null } })
        return 'none'
      }
    }
    return decided
  } catch (e) { return 'none' }
}

/** Calls cb(year) when the December notification is tapped. Returns a function that stops listening. */
export function onWrappedNotificationOpen(cb) {
  if (!MOBILE) return () => {}
  let handle = null
  let gone = false
  import('@capacitor/local-notifications').then(({ LocalNotifications }) =>
    Promise.resolve(LocalNotifications.addListener('localNotificationActionPerformed', e => {
      const n = e?.notification
      if (e?.actionId === 'dismiss' || n?.id !== NOTIFY_ID) return
      const year = Number(n?.extra?.wrapped)
      cb(Number.isInteger(year) ? year : null)
    })).then(h => { if (gone) h?.remove?.(); else handle = h })
  ).catch(() => {})
  return () => { gone = true; try { handle?.remove?.() } catch (e) { /* gone already */ } }
}