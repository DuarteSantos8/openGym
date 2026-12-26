// The one December notification on the phones (Your year in openGym, lib/wrapped.js): a local
// notification the app plans for itself, Dec 1 at 18:00 on the phone's clock, the next time it is
// opened before then. No server is involved, so it works the same with or without one. The app
// never asks for permission for it: with notifications off there is the Home card and nothing else.
// A planned one is remembered per phone in the profile (S.wrappedPhones[device] = the year, plus
// S.wrapped.phone as the newest claimed year), which also tells a server not to send its web push
// on top (api/wrapped.js), and taken back when the switch in Settings → Notifications goes off.
import { MOBILE } from './mobile.js'
import { notificationPlan, reminderYear, wrappedOf, wrappedPhoneYear, wrappedPhonesOf, wrappedNow, NOTIFY_ID } from './wrapped.js'
import { deviceId } from './push.js'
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

// The claims map as written, or null for a profile from before per-phone claims. An empty map is
// different from no map: it says no phone holds an alarm, so the shared phone marker is null too.
const claimsOf = S => {
  const m = S?.wrappedPhones
  return m && typeof m === 'object' && !Array.isArray(m) ? wrappedPhonesOf(S) : null
}

/** Adds this phone's claim for `year` and keeps S.wrapped.phone as the newest claimed year. */
async function rememberPlan(update, year, owner) {
  if ((useStore.getState().user?.id ?? null) !== owner) return false
  const device = deviceId()
  const current = useStore.getState().S
  const claims = claimsOf(current)
  const phone = wrappedOf(current).phone
  const wanted = device ? wrappedPhoneYear({ ...(claims || {}), [device]: year }) : year
  if (device ? claims && Object.hasOwn(claims, device) && claims[device] === year && phone === wanted : phone === year) return false
  await update(s => {
    const w = wrappedOf(s)
    if (device) {
      const cur = claimsOf(s) || {}
      const next = { ...cur, [device]: year }
      const top = wrappedPhoneYear(next)
      if (Object.hasOwn(cur, device) && cur[device] === year && w.phone === top) return
      s.wrappedPhones = next
      s.wrapped = { ...w, phone: top }
    } else if (w.phone !== year) {
      s.wrapped = { ...w, phone: year }
    }
  })
  return true
}

/**
 * Drops this phone's claim after its alarm was taken back. Other phones' claims keep their years,
 * and when the profile has no claims map yet, a current-year alarm this phone owned that was just
 * removed cannot leave the shared marker behind: eligibility may have returned while the cancel was
 * landing, and after the cutoff no later sync could replace the marker with a new alarm.
 */
async function forgetPlan(update, now, ownAlarmGone) {
  const current = useStore.getState().S
  const claims = claimsOf(current)
  const device = deviceId()
  if (claims) {
    if (!device || !Object.hasOwn(claims, device)) return
    await update(s => {
      const cur = claimsOf(s)
      if (!cur || !Object.hasOwn(cur, device)) return
      const next = { ...cur }
      delete next[device]
      s.wrappedPhones = next
      s.wrapped = { ...wrappedOf(s), phone: wrappedPhoneYear(next) }
    })
    return
  }
  const w = wrappedOf(current)
  if (!ownAlarmGone && (w.phone == null || w.phone === reminderYear(current, now))) return
  await update(s => {
    if (claimsOf(s)) return
    const cur = wrappedOf(s)
    if (cur.phone != null) s.wrapped = { ...cur, phone: null }
  })
}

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
 * its claim and year only when it carries the owner that planned it and the process had stopped
 * before the marker. Each phone claims its year separately, so taking an alarm back removes only
 * this phone's claim and another phone's pending alarm keeps the shared marker and the server
 * fallback in line.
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
      // A profile from before per-phone claims has only the shared marker. Ask what this phone
      // holds first, so a current-year alarm it owns and removes can clear that marker even if
      // eligibility returns while the cancel is landing. Another profile's alarm, or one for an
      // older year, does not describe the marker and must not clear it.
      let ownAlarmGone = false
      if (!claimsOf(useStore.getState().S)) {
        try {
          const w = wrappedOf(useStore.getState().S)
          const alarm = wrappedAlarm(await LocalNotifications.getPending())
          ownAlarmGone = !!alarm && alarm.extra?.wrapped === w.phone && (alarm.extra?.owner ?? null) === owner
        } catch (e) { /* the cancel still runs; without the answer the old marker check decides */ }
      }
      await LocalNotifications.cancel({ notifications: [{ id: NOTIFY_ID }] })
      if (!sameAccount()) return 'none'
      // Eligibility can return while the native cancel is landing, and another phone may already
      // have a valid alarm. Other phones keep their claims; this phone's claim is removed without
      // asking whether the profile is eligible again. Without a claims map, clear the shared
      // marker only when the current profile has no reminder to keep, or when the alarm just
      // removed belonged to this phone and backed it. The permission is this phone's, so another
      // phone may still hold its alarm even when this one cannot plan.
      await forgetPlan(update, now, ownAlarmGone)
      return 'cancel'
    }
    if (plan.action !== 'schedule') {
      // Nothing asks for a new alarm. Before doing nothing, ask the system whether this phone
      // still holds one: a schedule whose process died before its marker, or an abandoned alarm
      // whose cancel was refused, is only visible there. A kept alarm recovers this phone's claim;
      // one taken back releases it, since no local alarm is left to justify the claim.
      const pending = await LocalNotifications.getPending()
      const alarm = wrappedAlarm(pending)
      if (!alarm) return 'none'
      // After Dec 1 18:00 there is nothing new to plan, but an alarm already due can still be
      // waiting for an inexact delivery. Keep it when it is this year's reminder and this account
      // planned it; an abandoned alarm, an older year, another account's alarm, or a profile no
      // longer eligible is still taken back.
      const current = useStore.getState().S
      const w = wrappedOf(current)
      const ownAlarmGone = alarm.extra?.wrapped === w.phone && (alarm.extra?.owner ?? null) === owner
      if (granted && alarm.extra?.wrapped === reminderYear(current, now) && alarm.extra?.owner === owner) {
        if (!sameAccount()) return 'none'
        await rememberPlan(update, alarm.extra.wrapped, owner)
        return 'none'
      }
      await LocalNotifications.cancel({ notifications: [{ id: NOTIFY_ID }] })
      if (!sameAccount()) return 'none'
      // The alarm is gone without a replacement, so this phone no longer holds a claim for it.
      await forgetPlan(update, now, ownAlarmGone)
      return 'cancel'
    }
    try {
      await LocalNotifications.schedule({ notifications: await withoutAlarmPrompt(LocalNotifications, [wrappedNotification(plan.year, plan.at, owner)]) })
    } catch (e) {
      // The system refused the plan. Ask what it still holds before cleaning up: an alarm from an
      // earlier sync is still valid, and taking it back would leave neither a local alarm nor the
      // server push (the shared marker can still describe it). Keep that alarm for the next retry
      // and only cancel when nothing is pending. With nothing pending, this phone's claim is
      // released; another phone's claim stays, and a legacy marker with no claims map is only
      // cleared when it does not claim the current reminder year.
      const alarm = wrappedAlarm(await LocalNotifications.getPending())
      if (!alarm) {
        await LocalNotifications.cancel({ notifications: [{ id: NOTIFY_ID }] })
        // No local alarm remains, so this phone's claim for an earlier plan no longer holds.
        if (sameAccount()) await forgetPlan(update, now, false)
        return 'none'
      }
      if (!sameAccount()) return 'none'
      // The system still holds an alarm, either one it accepted before failing or an earlier one.
      // A fixed id does not prove this profile owns it: another profile may have left it on the
      // phone. Claim it only when the alarm carries this account's owner; record the year if the
      // process died before the marker. Another profile's alarm is left as it is.
      const alarmYear = alarm.extra?.wrapped
      const alarmOwner = alarm.extra?.owner
      if (alarmYear === plan.year && alarmOwner === owner) await rememberPlan(update, plan.year, owner)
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
    await rememberPlan(update, plan.year, owner)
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
