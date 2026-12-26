// The one December notification on the phones (Your year in openGym, lib/wrapped.js): a local
// notification the app plans for itself, Dec 1 at 18:00 on the phone's clock, the next time it is
// opened before then. No server is involved, so it works the same with or without one. The app
// never asks for permission for it: with notifications off there is the Home card and nothing else.
// A planned one is remembered in the profile (S.wrapped.phone = the year), which also tells a
// server not to send its web push on top (api/wrapped.js), and taken back when the switch in
// Settings → Notifications goes off.
import { MOBILE } from './mobile.js'
import { notificationPlan, reminderYear, wrappedOf, wrappedNow, NOTIFY_ID } from './wrapped.js'
import { t } from './i18n-core.ts'
import { WRAPPED_PUSH } from './wrapped-copy.js'
import { withoutAlarmPrompt } from './exact-alarm.js'
import { useStore } from '../store/useStore.js'

/** The notification itself, for `year`, at `at`, planned by the account `owner`. */
export function wrappedNotification(year, at, owner = null) {
  return {
    id: NOTIFY_ID,
    title: t(WRAPPED_PUSH.title, String(year)),
    body: t(WRAPPED_PUSH.body),
    schedule: { at, allowWhileIdle: true },
    extra: { wrapped: year, owner },
  }
}

const wrappedAlarm = pending => Array.isArray(pending?.notifications)
  ? pending.notifications.find(n => n?.id === NOTIFY_ID) ?? null
  : null

// One plan at a time. Two syncs can overlap (the effect that calls this re-runs while an older
// call is still waiting on the system), and the native step is not synchronous. Queued, each call
// reads the profile when its turn comes, so the last plan written is the one the profile states.
let syncQueue = Promise.resolve()

/**
 * Plans, re-plans or takes back the notification, as notificationPlan says. The profile is read
 * from the store, not from the caller's snapshot, and `update` (the store's) is only called when
 * the marker really changes: a denied permission, a date out of the window or a year already
 * planned writes nothing. The native operation runs first and the marker follows it: a process
 * that dies between a cancel and its marker leaves a marker the next sync clears, and an alarm
 * accepted before a process died is still pending, so a later sync asks the system about it: it
 * takes the alarm back when nothing asks for one (except a current-year alarm still waiting after
 * the cutoff), and a refused schedule leaves an alarm the system still holds in place, recording
 * its year only when it carries the owner that planned it and the process had stopped before the
 * marker.
 * Returns what was done ('schedule' | 'cancel' | 'none'), with 'none' when the system refused the
 * plan. The marker changes only after the system confirmed the native step it records or still
 * holds an alarm for it, so a refused call leaves it for the next sync to retry. If another
 * account signs in while the native step is awaited, the marker is not written into that
 * account's profile, and an alarm just scheduled is taken back on this phone.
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
    const state = useStore.getState()
    const plan = notificationPlan(state.S, now, { granted })
    const owner = state.user?.id ?? null
    const sameAccount = () => (useStore.getState().user?.id ?? null) === owner
    if (plan.action === 'cancel') {
      // Native first, marker after: dying in between leaves an alarm taken back and a marker the
      // next sync clears, never a scheduled alarm the profile no longer justifies. A refused
      // cancel keeps the marker, so the next sync asks the system again.
      await LocalNotifications.cancel({ notifications: [{ id: NOTIFY_ID }] })
      if (!sameAccount()) return 'none'
      // Eligibility can return while the native cancel is landing, and another phone may already
      // have a valid alarm for the year the shared marker suppresses. Clear the marker only when
      // the current profile has no reminder to keep: notifications off, no Wrapped workout, before
      // November, or an older year. The permission is this phone's, so another phone may still
      // hold the alarm even when this one cannot plan.
      const current = useStore.getState().S
      if (wrappedOf(current).phone != null && wrappedOf(current).phone !== reminderYear(current, now)) {
        await update(s => {
          const w = wrappedOf(s)
          if (w.phone != null && w.phone !== reminderYear(s, now)) s.wrapped = { ...w, phone: null }
        })
      }
      return 'cancel'
    }
    if (plan.action !== 'schedule') {
      // Nothing asks for a new alarm. Before doing nothing, ask the system whether this phone
      // still holds one: a schedule whose process died before its marker, or an abandoned alarm
      // whose cancel was refused, is only visible there. The profile is left untouched.
      const pending = await LocalNotifications.getPending()
      const alarm = wrappedAlarm(pending)
      if (!alarm) return 'none'
      // After Dec 1 18:00 there is nothing new to plan, but an alarm already due can still be
      // waiting for an inexact delivery. Keep it when it is this year's reminder; an abandoned
      // alarm, an older year, or a profile no longer eligible is still taken back.
      if (granted && alarm.extra?.wrapped === reminderYear(state.S, now)) return 'none'
      await LocalNotifications.cancel({ notifications: [{ id: NOTIFY_ID }] })
      return 'cancel'
    }
    try {
      await LocalNotifications.schedule({ notifications: await withoutAlarmPrompt(LocalNotifications, [wrappedNotification(plan.year, plan.at, owner)]) })
    } catch (e) {
      // The system refused the plan. Ask what it still holds before cleaning up: an alarm from an
      // earlier sync is still valid, and taking it back would leave neither a local alarm nor the
      // server push (the shared marker can still describe it). Keep that alarm for the next retry
      // and only cancel when nothing is pending. The marker is never cleared here: it may describe
      // another phone's alarm.
      const alarm = wrappedAlarm(await LocalNotifications.getPending())
      if (!alarm) {
        await LocalNotifications.cancel({ notifications: [{ id: NOTIFY_ID }] })
        return 'none'
      }
      if (!sameAccount()) return 'none'
      // The system still holds an alarm, either one it accepted before failing or an earlier one.
      // A fixed id does not prove this profile owns it: another profile may have left it on the
      // phone. Claim it only when the alarm carries this account's owner; record the year if the
      // process died before the marker. Another profile's alarm is left as it is.
      const alarmYear = alarm.extra?.wrapped
      const alarmOwner = alarm.extra?.owner
      if (alarmYear === plan.year && alarmOwner === owner && wrappedOf(useStore.getState().S).phone !== plan.year) {
        await update(s => { if (wrappedOf(s).phone !== plan.year) s.wrapped = { ...wrappedOf(s), phone: plan.year } })
      }
      return 'none'
    }
    // The system took it. The account that asked for it must still be the one this store holds.
    if (!sameAccount()) {
      // The marker stays out of the other account's profile, but this phone must not keep an
      // alarm for an account that is gone. A refused cancel leaves the alarm pending for the next
      // sync with no schedule plan to find.
      await LocalNotifications.cancel({ notifications: [{ id: NOTIFY_ID }] })
      return 'none'
    }
    if (wrappedOf(useStore.getState().S).phone !== plan.year) {
      await update(s => { if (wrappedOf(s).phone !== plan.year) s.wrapped = { ...wrappedOf(s), phone: plan.year } })
    }
    return 'schedule'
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
