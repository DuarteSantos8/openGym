// The one December notification on the phones (Your year in openGym, lib/wrapped.js): a local
// notification the app plans for itself, Dec 1 at 18:00 on the phone's clock, the next time it is
// opened before then. No server is involved, so it works the same with or without one. The app
// never asks for permission for it: with notifications off there is the Home card and nothing else.
// A planned one is remembered per phone in the profile (S.wrappedPhones[device] = the year, plus
// S.wrapped.phone as the newest claimed year), which also tells a server not to send its web push
// on top (api/wrapped.js), and taken back when the switch in Settings → Notifications goes off. A
// cancel records its release on the phone until the claim leaves the profile, so a sync that dies
// in between can finish removing the claim.
import { MOBILE } from './mobile.js'
import { notificationPlan, reminderYear, wrappedOf, wrappedPhoneYear, wrappedPhonesOf, wrappedNow, NOTIFY_HOUR, NOTIFY_ID } from './wrapped.js'
import { deviceId } from './push.js'
import { t } from './i18n-core.ts'
import { WRAPPED_PUSH } from './wrapped-copy.js'
import { withoutAlarmPrompt } from './exact-alarm.js'
import { useStore } from '../store/useStore.js'

/**
 * The notification itself, for `year`, at `at`, planned by the account `owner`. A replacement of
 * the alarm that backed a legacy claim carries that claim as `legacy`, so a process that dies
 * before the claims map is saved can still prove which shared claim the new alarm replaced.
 */
export function wrappedNotification(year, at, owner = null, legacyYear = null) {
  return {
    id: NOTIFY_ID,
    title: t(WRAPPED_PUSH.title, String(year)),
    body: t(WRAPPED_PUSH.body),
    schedule: { at, allowWhileIdle: true },
    extra: {
      wrapped: year,
      owner,
      device: deviceId() ?? null,
      ...(Number.isInteger(legacyYear) ? { legacy: legacyYear } : {}),
    },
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

// Not a valid device id. An older profile cannot say which phone owns its shared claim.
const LEGACY_CLAIM = ':legacy'

// A cancel this phone issued but whose claim may still be in the profile. The system's pending
// list cannot tell a cancelled alarm from one that was delivered and then dismissed, so the
// release is written before the cancel and removed only after the claim leaves the profile. One
// record per account and device: another account signing in must not erase a pending release, and
// a legacy claim this phone owned travels with the record until recovery removes it.
const RELEASE_KEY = 'og_wrapped_release'
// The alarm this sign-out took back, kept in memory for the same run's failed "sign out
// everywhere" rollback. The profile record stays durable until the server acknowledges it; this
// keeps the notification's own details for the rollback after the 18:00 cutoff.
let releasedNotification = null
// Claims whose last profile write was refused: the copy is in memory with the claim, but a later
// call that sees it already there must try storage again instead of treating it as saved.
const pendingClaimSaves = new Map()
const claimSaveKey = (owner, device, year) => `${owner}|${device ?? ''}|${year}`
const ownerNow = () => useStore.getState().user?.id ?? null
const validRelease = v => v && typeof v === 'object' && !Array.isArray(v)
  && (Number.isInteger(v.claimYear) || Number.isInteger(v.legacyYear))
  && (v.claimYear == null || Number.isInteger(v.claimYear))
  && (v.legacyYear == null || Number.isInteger(v.legacyYear))
  && (v.cancelled == null || typeof v.cancelled === 'boolean')
  && (v.owner == null || typeof v.owner === 'string') && (v.device == null || typeof v.device === 'string')
const releases = () => {
  try {
    const v = JSON.parse(localStorage.getItem(RELEASE_KEY) || '[]')
    return Array.isArray(v) ? v.filter(validRelease) : []
  } catch (e) { return [] }
}
const saveReleases = list => {
  try {
    if (list.length) localStorage.setItem(RELEASE_KEY, JSON.stringify(list))
    else localStorage.removeItem(RELEASE_KEY)
  } catch (e) { /* no storage: the profile itself still decides what can be released */ }
}
const ownReleases = (owner = ownerNow(), device = deviceId() ?? null) =>
  releases().filter(r => r.owner === owner && r.device === device)
const putOwnRelease = (record, owner, device) => saveReleases([
  ...releases().filter(r => !(r.owner === owner && r.device === device)),
  { ...record, owner, device },
])
const clearRelease = (owner = ownerNow(), device = deviceId() ?? null) => {
  saveReleases(releases().filter(r => !(r.owner === owner && r.device === device)))
}
const clearReleaseFor = (year, owner = ownerNow(), device = deviceId() ?? null) => {
  saveReleases(releases().filter(r => !(r.owner === owner && r.device === device
    && (r.claimYear === year || r.legacyYear === year))))
}
const dueOf = year => new Date(year, 11, 1, NOTIFY_HOUR, 0, 0, 0)
const showedCancellation = (owner, device, year) => ownReleases(owner, device).some(r =>
  r.cancelled === true && (r.claimYear === year || r.legacyYear === year))
const copyAlarm = alarm => ({
  ...alarm,
  ...(alarm?.schedule && typeof alarm.schedule === 'object' ? { schedule: { ...alarm.schedule } } : {}),
  ...(alarm?.extra && typeof alarm.extra === 'object' ? { extra: { ...alarm.extra } } : {}),
})

// The claim this phone holds, or null: its key in the claims map, or the shared marker when the
// profile is from before per-phone claims.
const claimYearOf = (S, device = deviceId()) => {
  const claims = claimsOf(S)
  if (claims) return device && Object.hasOwn(claims, device) && Number.isInteger(claims[device]) ? claims[device] : null
  const phone = wrappedOf(S).phone
  return Number.isInteger(phone) ? phone : null
}
// The shared marker, or the legacy claim preserved inside a claims map.
const legacyYearOf = S => {
  const claims = claimsOf(S)
  if (claims) return Number.isInteger(claims[LEGACY_CLAIM]) ? claims[LEGACY_CLAIM] : null
  const phone = wrappedOf(S).phone
  return Number.isInteger(phone) ? phone : null
}
// The legacy claim this phone's own pending alarm backs. A device-key claim already describes this
// phone's alarm, so only a phone without one can own the shared marker. An alarm scheduled by this
// version carries `device`, even when the id could not be read (null): it is a new alarm, not the
// older one whose shared claim this phone might be asked to clear, so the claim stays untouched.
// A replacement scheduled while this phone owned the shared claim carries `legacy`; that proof is
// accepted only from this phone, so an unrelated device-carrying alarm cannot clear the claim.
const legacyOwnedByAlarm = (S, alarm, owner) => {
  const legacy = legacyYearOf(S)
  const extra = alarm?.extra
  if (legacy == null || extra?.wrapped !== legacy) return null
  // An alarm from before owners carries neither `owner` nor `device`; on this phone it can only
  // be the one backing this profile's shared claim. Accept it even when the account now has an id.
  const oldOwnerless = extra?.owner == null && !Object.hasOwn(extra ?? {}, 'device')
  if (!oldOwnerless && (extra?.owner ?? null) !== owner) return null
  if (extra && Object.hasOwn(extra, 'device')) {
    return extra.legacy === legacy && (extra.device ?? null) === (deviceId() ?? null) ? legacy : null
  }
  return claimsOf(S) && claimYearOf(S) != null ? null : legacy
}

/**
 * Adds this phone's claim for `year` and keeps S.wrapped.phone as the newest claimed year.
 * Returns false when the account changed or the profile write was refused, so a caller that
 * depends on the claim being durable does not mistake it for saved.
 */
async function rememberPlan(update, year, owner, ownedLegacyYear = null) {
  if ((useStore.getState().user?.id ?? null) !== owner) return false
  const device = deviceId()
  const current = useStore.getState().S
  const claims = claimsOf(current)
  const phone = wrappedOf(current).phone
  const wanted = device ? wrappedPhoneYear({ ...(claims || {}), [device]: year }) : year
  const dropsLegacy = !!claims && ownedLegacyYear != null && claims[LEGACY_CLAIM] === ownedLegacyYear
  const pendingKey = claimSaveKey(owner, device, year)
  if (device
    ? claims && Object.hasOwn(claims, device) && claims[device] === year && phone === wanted && !dropsLegacy
    : phone === year) {
    if (!pendingClaimSaves.has(pendingKey)) return true
    const saved = await update(() => {})
    if (saved === false) return false
    pendingClaimSaves.delete(pendingKey)
    return true
  }
  const saved = await update(s => {
    const w = wrappedOf(s)
    if (device) {
      const cur = claimsOf(s)
      const next = { ...cur, [device]: year }
      if (!cur && w.phone != null && w.phone !== ownedLegacyYear) next[LEGACY_CLAIM] = w.phone
      const drop = !!cur && ownedLegacyYear != null && cur[LEGACY_CLAIM] === ownedLegacyYear
      if (drop) delete next[LEGACY_CLAIM]
      const top = wrappedPhoneYear(next)
      if (cur && Object.hasOwn(cur, device) && cur[device] === year && w.phone === top && !drop) return
      s.wrappedPhones = next
      s.wrapped = { ...w, phone: top }
    } else if (w.phone !== year) {
      s.wrapped = { ...w, phone: year }
    }
  })
  if (saved === false) {
    pendingClaimSaves.set(pendingKey, true)
    return false
  }
  pendingClaimSaves.delete(pendingKey)
  return true
}

/**
 * Drops this phone's claim after its alarm was taken back. Other phones' claims keep their years,
 * and when the profile has no claims map yet, a current-year alarm this phone owned that was just
 * removed cannot leave the shared marker behind: eligibility may have returned while the cancel was
 * landing, and after the cutoff no later sync could replace the marker with a new alarm. Returns
 * false when the profile write was refused, so the caller keeps its release record for a retry.
 */
async function forgetPlan(update, now, ownAlarmGone, ownedLegacyYear = null, releaseDevice = true, owner = ownerNow(), releaseLegacy = true) {
  const current = useStore.getState().S
  const claims = claimsOf(current)
  const device = deviceId()
  // A release still on record means a claim was meant to go. If this profile still holds it, keep
  // the record rather than clearing it; if it is gone from memory, store the profile before letting
  // the record go, since a restart would bring the older saved claim back.
  const releaseState = () => {
    const mine = ownReleases(owner, device ?? null)
    if (!mine.length) return 'none'
    const claim = claimYearOf(current)
    const legacy = legacyYearOf(current)
    let missing = false
    for (const r of mine) {
      if (Number.isInteger(r.claimYear)) {
        // With a claims map the device claim is this phone's claim; the shared marker can stay at
        // the released year because another phone still holds it. Without a map they are the same.
        if (r.claimYear === claim) return 'held'
        if (claim == null) missing = true
      }
      if (Number.isInteger(r.legacyYear)) {
        if (legacy === r.legacyYear) return 'held'
        if (legacy == null) missing = true
      }
    }
    return missing ? 'missing' : 'none'
  }
  const settled = async () => {
    const state = releaseState()
    if (state === 'held') return false
    if (state === 'missing' && (await update(() => {})) === false) return false
    return true
  }
  if (claims) {
    const dropsLegacy = (s, map) => releaseLegacy && Object.hasOwn(map, LEGACY_CLAIM)
      && (map[LEGACY_CLAIM] !== reminderYear(s, now) || map[LEGACY_CLAIM] === ownedLegacyYear)
    if (!(releaseDevice && !!device && Object.hasOwn(claims, device)) && !dropsLegacy(current, claims)
      && wrappedOf(current).phone === wrappedPhoneYear(claims)) return settled()
    const saved = await update(s => {
      const cur = claimsOf(s)
      if (!cur) return
      const next = { ...cur }
      if (releaseDevice && device) delete next[device]
      if (dropsLegacy(s, cur)) delete next[LEGACY_CLAIM]
      if (Object.keys(next).length !== Object.keys(cur).length) s.wrappedPhones = next
      const w = wrappedOf(s)
      const top = wrappedPhoneYear(next)
      if (w.phone !== top) s.wrapped = { ...w, phone: top }
    })
    return saved !== false
  }
  const w = wrappedOf(current)
  if (!ownAlarmGone && (w.phone == null || w.phone === reminderYear(current, now))) return settled()
  const saved = await update(s => {
    if (claimsOf(s)) return
    const cur = wrappedOf(s)
    if (cur.phone != null) s.wrapped = { ...cur, phone: null }
  })
  return saved !== false
}

/**
 * Finishes a cancel whose claim never left the profile. Only the local release record proves the
 * alarm was taken back rather than delivered and dismissed, which is why an empty pending list
 * alone never releases a claim. A release recorded after the system confirmed the cancel still
 * counts after the alarm's time has passed; an unconfirmed intent does not, because the alarm may
 * have been delivered instead. The release applies only to the account and year it was written
 * for; a claim that changed since then makes it obsolete.
 */
async function recoverRelease(update, now) {
  const owner = ownerNow()
  const mine = ownReleases(owner)
  if (!mine.length) return false
  // A sign-in adoption has not read the server copy yet: the claim this release is meant to
  // remove may be on its way here. Keep the record as the marker; the next sync after the
  // adoption settles can match it against the merged claim.
  const syncState = useStore.getState().sync
  if (syncState?.held || syncState?.adopting) return false
  const current = useStore.getState().S
  const claims = claimsOf(current)
  const claim = claimYearOf(current)
  const legacy = legacyYearOf(current)
  const matches = r => (Number.isInteger(r.claimYear) && r.claimYear === claim)
    || (Number.isInteger(r.legacyYear) && r.legacyYear === legacy)
    || (!claims && r.claimYear === legacy && r.ownAlarmGone)
  const record = mine.find(matches)
  if (!record) {
    // The claim may have left memory without reaching storage (a refused write), and a restart can
    // bring it back from the older saved copy. Store the profile as it stands before dropping the
    // release record; only a changed claim makes an unmatched release obsolete outright.
    const missing = mine.some(r => (Number.isInteger(r.claimYear) && claim == null)
      || (Number.isInteger(r.legacyYear) && legacy == null))
    if (missing && (await update(() => {})) === false) return false
    clearRelease(owner)
    return false
  }
  // An intent is written before the native cancel. Once the alarm's scheduled time has passed, an
  // empty pending list and an unconfirmed release cannot tell a cancelled alarm from one that was
  // delivered and dismissed. Keep the claim in that case: a second reminder is worse than a
  // missing confirmation. Before the scheduled time, the alarm could not have been delivered, so
  // the intent alone proves it was taken back.
  const tooLate = [record.claimYear, record.legacyYear]
    .some(y => Number.isInteger(y) && now >= dueOf(y))
  if (record.cancelled !== true && tooLate) return false
  const legacyGone = Number.isInteger(record.legacyYear)
    ? record.legacyYear === legacy
    : !claims && !!record.ownAlarmGone && record.claimYear === legacy
  const releaseDevice = Number.isInteger(record.claimYear) && record.claimYear === claim
  const removed = await forgetPlan(update, now, !claims && legacyGone, legacyGone ? legacy : null, releaseDevice, owner)
  if (removed) clearRelease(owner)
  return removed
}

/**
 * Takes the alarm back after recording the release. A process that dies before the profile is
 * saved leaves the record for the next sync to finish; a refused cancel restores what was there
 * before, because the alarm is still on the phone.
 */
async function cancelAlarm(LocalNotifications, claimYear, ownAlarmGone, owner = ownerNow(), legacyYear = null) {
  const device = deviceId() ?? null
  const carries = claimYear != null || legacyYear != null
  const previous = carries ? ownReleases(owner, device) : []
  const record = {
    claimYear: Number.isInteger(claimYear) ? claimYear : null,
    legacyYear: Number.isInteger(legacyYear) ? legacyYear : null,
    ownAlarmGone: !!ownAlarmGone,
    cancelled: false,
  }
  if (carries) putOwnRelease(record, owner, device)
  try {
    await LocalNotifications.cancel({ notifications: [{ id: NOTIFY_ID }] })
  } catch (e) {
    if (carries) {
      saveReleases([...releases().filter(r => !(r.owner === owner && r.device === device)), ...previous])
    }
    throw e
  }
  // The system confirmed the alarm is gone. Record that before the profile write, so a process that
  // dies in between leaves a release recovery can trust after the alarm's time has passed.
  if (carries) putOwnRelease({ ...record, cancelled: true }, owner, device)
}

// One plan at a time. Two syncs can overlap (the effect that calls this re-runs while an older
// call is still waiting on the system), and the native step is not synchronous. Queued, each call
// reads the profile when its turn comes, so the last plan written is the one the profile states.
let syncQueue = Promise.resolve()
// A release must see and undo whatever an already-running sync planned, so it waits its turn too.
// The queue moves on after a failed step; each caller still receives its own failure.
function queueNotification(work) {
  const run = syncQueue.then(work)
  syncQueue = run.then(() => {}, () => {})
  return run
}

/**
 * Plans, re-plans or takes back the notification, as notificationPlan says. The profile is read
 * from the store, not from the caller's snapshot, and `update` (the store's) is only called when
 * the marker really changes: a denied permission, a date out of the window or a year already
 * planned writes nothing. A cancel writes its release record before the native step and a schedule
 * writes its claim after it; a process that dies between the two leaves either an alarm the next
 * sync finds pending or a release record it finishes, never a claim with no alarm that nothing
 * repairs. An alarm accepted before a process died is still pending, so a later sync asks the
 * system about it: it takes the alarm back when nothing asks for one (except a current-year alarm
 * still waiting after the cutoff), and a refused schedule leaves an alarm the system still holds
 * in place, recording its claim and year only when it carries the owner that planned it and the
 * process had stopped before the marker. Each phone claims its year separately, so taking an
 * alarm back removes only this phone's claim and another phone's pending alarm keeps the shared
 * marker and the server fallback in line.
 * Returns what was done ('schedule' | 'cancel' | 'none'), with 'none' when the system refused the
 * plan. The marker changes only after the system confirmed the native step it records or still
 * holds an alarm for it, so a refused call leaves it for the next sync to retry. If another
 * account signs in while the native step is awaited, the marker is not written into that
 * account's profile, and an alarm just scheduled is taken back on this phone.
 */
export function syncWrappedNotification(update, now = wrappedNow()) {
  return queueNotification(() => syncOnce(update, now))
}

/**
 * Takes this account's December notification and claim off this phone when the account signs out.
 * Unlike a sync this ignores whether Wrapped is still eligible. Before the cutoff it can clear this
 * phone's own claim even when no alarm is pending; the caller must push the profile while the
 * session is still valid.
 * An alarm that belongs to another account is left alone, and an unresolved legacy claim it might
 * back is kept. A delivered or ambiguous reminder keeps its claim after the cutoff, and a scalar
 * claim shared by older profiles is kept unless this phone confirms it cancelled its own alarm.
 * The release record is not cleared here: the caller acknowledges it once the server has the
 * profile, so a failed sign-out push leaves work the next sync can finish. Returns false when
 * there was nothing safe to release or the profile write failed.
 */
export function releaseWrappedNotification(update, now = wrappedNow()) {
  return queueNotification(() => {
    releasedNotification = null
    return releaseOnce(update, now)
  })
}

/** Clears this account's sign-out release record after the server accepted the profile. */
export function ackWrappedNotificationRelease(owner = ownerNow(), device = deviceId() ?? null) {
  clearRelease(owner, device)
  if (releasedNotification && releasedNotification.owner === owner && releasedNotification.device === device) {
    releasedNotification = null
  }
}

async function releaseOnce(update, now) {
  if (!MOBILE) return false
  try {
    const owner = ownerNow()
    if (owner == null) return false
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    const pending = await LocalNotifications.getPending()
    if (ownerNow() !== owner) return false
    const current = useStore.getState().S
    const alarm = wrappedAlarm(pending)
    const claims = claimsOf(current)
    // A profile from before owners cannot say whose alarm this is. Its shared marker is this
    // account's claim, so an unowned alarm on that profile is still this sign-out's to remove.
    const unowned = alarm && alarm.extra?.owner == null && !claims && wrappedOf(current).phone != null
    // An ownerless alarm that provably backs a legacy claim is this sign-out's to take back too,
    // even when the claims map has no device claim for this phone.
    const legacy = legacyOwnedByAlarm(current, alarm, owner)
    if (alarm && (alarm.extra?.owner === owner || unowned || legacy != null)) {
      const claimYear = claimYearOf(current)
      await cancelAlarm(LocalNotifications, claimYear, true, owner, legacy)
      if (ownerNow() !== owner) return false
      releasedNotification = {
        owner,
        device: deviceId() ?? null,
        alarm: copyAlarm(alarm),
        year: Number.isInteger(alarm.extra?.wrapped) ? alarm.extra.wrapped : null,
        claimYear,
        legacyYear: legacy,
        hadMap: claims != null,
      }
      // cancelAlarm wrote the release record; it stays until the caller's push succeeds, so a
      // later sync can finish removing a claim the server never received.
      const removed = await forgetPlan(update, now, true, legacy, true, owner, legacy != null)
      return removed
    }
    // No alarm of this account is on the phone (or the one there belongs to someone else): keep
    // that alarm, and remove only this phone's claim. A shared legacy marker is not proved this
    // phone's, so it stays for its owner. A profile from before per-phone claims has one shared
    // marker that may back another phone's alarm: only a confirmed cancellation on this phone's
    // record lets sign-out clear it. A device claim is this phone's own, but after its alarm time
    // it could have been delivered and dismissed, which looks just like this; it is released
    // before the cutoff, or after it only when a confirmed cancellation is on record.
    const device = deviceId()
    if (claims) {
      if (!device || !Object.hasOwn(claims, device) || !Number.isInteger(claims[device])) return false
      const year = claims[device]
      if (now >= dueOf(year) && !showedCancellation(owner, device, year)) return false
      return forgetPlan(update, now, false, null, true, owner, false)
    }
    const phone = wrappedOf(current).phone
    if (!Number.isInteger(phone) || !showedCancellation(owner, device ?? null, phone)) return false
    return forgetPlan(update, now, true, null, true, owner, false)
  } catch (e) { return false }
}

/**
 * Undoes a sign-out release when "sign out everywhere" was refused and the account stays signed
 * in. It puts back the exact alarm the release cancelled, including one that is already due and
 * would no longer be planned by the ordinary post-cutoff rule, then records the claim again.
 * Returns true when the alarm and its claim are back, false when a released alarm could not be
 * restored or its claim could not be saved, and null when this phone released no alarm.
 */
export function restoreWrappedNotification(update, now = wrappedNow()) {
  return queueNotification(() => restoreOnce(update, now))
}

async function restoreOnce(update, now) {
  if (!MOBILE) return false
  try {
    const owner = ownerNow()
    const released = releasedNotification
    if (owner == null || !released || released.owner !== owner
      || released.device !== (deviceId() ?? null)) return null
    if (!Number.isInteger(released.year)) return false
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    const pending = await LocalNotifications.getPending()
    if (ownerNow() !== owner) return false
    const alarm = wrappedAlarm(pending)
    if (alarm) {
      // Another account's or a different year's alarm must not be overwritten by the rollback.
      if (alarm.extra?.owner !== owner || alarm.extra?.wrapped !== released.year) return false
    } else {
      // The notification keeps its original schedule; a due alarm scheduled in the past is
      // delivered immediately by the native plugin, so the cutoff does not stop this rollback.
      const notifications = await withoutAlarmPrompt(LocalNotifications, [copyAlarm(released.alarm)])
      if (ownerNow() !== owner) return false
      await LocalNotifications.schedule({ notifications })
      if (ownerNow() !== owner) {
        // The account changed while the native step ran: this phone must not keep its alarm.
        await LocalNotifications.cancel({ notifications: [{ id: NOTIFY_ID }] })
        return false
      }
    }
    // The alarm is back on the phone, so its claim is current again. The release it came from is
    // undone, not pending, and the ordinary plan must not create a second one.
    if (released.alarm?.extra?.owner == null && Number.isInteger(released.legacyYear)) {
      // The restored alarm is ownerless, so its claim must stay the legacy one that proves this
      // phone owns it; a device claim would leave the next sync unable to recognize the alarm.
      const saved = await update(s => {
        const w = wrappedOf(s)
        if (released.hadMap) {
          const next = { ...(claimsOf(s) || {}), [LEGACY_CLAIM]: released.year }
          s.wrappedPhones = next
          s.wrapped = { ...w, phone: wrappedPhoneYear(next) }
        } else if (w.phone !== released.year) {
          s.wrapped = { ...w, phone: released.year }
        }
      })
      if (saved === false) return false
    } else if (!await rememberPlan(update, released.year, owner, released.legacyYear)) {
      return false
    }
    clearRelease(owner, released.device)
    releasedNotification = null
    return true
  } catch (e) { return false }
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
    // The claim this cancel takes back. If another account signed in before the native step, keep
    // the release scoped to the account that asked for it, not to the one now in the store.
    const releaseClaim = () => sameAccount() ? claimYearOf(useStore.getState().S) : claimYearOf(state.S)
    if (plan.action === 'cancel') {
      // Native first, marker after: dying in between leaves an alarm taken back and a marker the
      // next sync clears, never a scheduled alarm the profile no longer justifies. A refused
      // cancel keeps the marker, so the next sync asks the system again.
      // A profile from before per-phone claims has only the shared marker. Ask what this phone
      // holds first, so a current-year alarm it owns and removes can clear that marker even if
      // eligibility returns while the cancel is landing. Another profile's alarm, or one for an
      // older year, does not describe the marker and must not clear it. A legacy claim inside a
      // claims map belongs to this phone only when it has no device-key claim of its own.
      let ownAlarmGone = false
      let ownedLegacyYear = null
      const initial = useStore.getState().S
      const claims = claimsOf(initial)
      const legacy = legacyYearOf(initial)
      if (!claims || (legacy != null && claimYearOf(initial) == null)) {
        let alarm = null
        try { alarm = wrappedAlarm(await LocalNotifications.getPending()) } catch (e) { /* the old marker check decides */ }
        if (!sameAccount()) return 'none'
        const current = useStore.getState().S
        ownedLegacyYear = legacyOwnedByAlarm(current, alarm, owner)
        ownAlarmGone = !claimsOf(current) && ownedLegacyYear != null
      }
      await cancelAlarm(LocalNotifications, releaseClaim(), ownAlarmGone, owner, ownedLegacyYear)
      if (!sameAccount()) return 'none'
      // Eligibility can return while the native cancel is landing, and another phone may already
      // have a valid alarm. Other phones keep their claims; this phone's claim is removed without
      // asking whether the profile is eligible again. Without a claims map, clear the shared
      // marker only when the current profile has no reminder to keep, or when the alarm just
      // removed belonged to this phone and backed it. The permission is this phone's, so another
      // phone may still hold its alarm even when this one cannot plan.
      if (await forgetPlan(update, now, ownAlarmGone, ownedLegacyYear, true, owner)) clearRelease(owner)
      return 'cancel'
    }
    if (plan.action !== 'schedule') {
      // Nothing asks for a new alarm. Before doing nothing, ask the system whether this phone
      // still holds one: a schedule whose process died before its marker, or an abandoned alarm
      // whose cancel was refused, is only visible there. A kept alarm recovers this phone's claim;
      // without one, only a recorded interrupted cancel releases a claim, since a dismissed
      // reminder also leaves nothing pending.
      const pending = await LocalNotifications.getPending()
      if (!sameAccount()) return 'none'
      const alarm = wrappedAlarm(pending)
      if (!alarm) {
        await recoverRelease(update, now)
        return 'none'
      }
      // After Dec 1 18:00 there is nothing new to plan, but an alarm already due can still be
      // waiting for an inexact delivery. Keep it when it is this year's reminder and this account
      // planned it, or when this phone's verified legacy claim backs it; an abandoned alarm, an
      // older year, another account's alarm, or a profile no longer eligible is still taken back.
      const current = useStore.getState().S
      const w = wrappedOf(current)
      const ownedLegacyYear = legacyOwnedByAlarm(current, alarm, owner)
      const ownerOwned = alarm.extra?.owner === owner
      const ownedAlarm = ownerOwned || (alarm.extra?.owner == null && ownedLegacyYear != null)
      const ownAlarmGone = alarm.extra?.wrapped === w.phone && ownedAlarm
      if (granted && alarm.extra?.wrapped === reminderYear(current, now) && ownedAlarm) {
        if (!sameAccount()) return 'none'
        // An ownerless alarm from before owners cannot carry new owner metadata. Converting its
        // legacy claim to a device claim would erase the only evidence tying the alarm to that
        // claim, so leave the verified legacy claim as it is and keep the pending alarm.
        if (!(alarm.extra?.owner == null && ownedLegacyYear != null)) {
          if (await rememberPlan(update, alarm.extra.wrapped, owner, ownedLegacyYear)) {
            clearReleaseFor(alarm.extra.wrapped, owner)
          }
        }
        return 'none'
      }
      await cancelAlarm(LocalNotifications, releaseClaim(), ownAlarmGone, owner, ownedLegacyYear)
      if (!sameAccount()) return 'none'
      // The alarm is gone without a replacement, so this phone no longer holds a claim for it.
      if (await forgetPlan(update, now, ownAlarmGone, ownedLegacyYear, true, owner)) clearRelease(owner)
      return 'cancel'
    }
    // A legacy claim backed by this phone's own pending alarm belongs to this phone: replacing
    // that alarm is not how a second phone erases an unresolved shared claim.
    let ownedLegacyYear = null
    const legacyYear = legacyYearOf(useStore.getState().S)
    if (legacyYear != null) {
      let alarm = null
      try {
        alarm = wrappedAlarm(await LocalNotifications.getPending())
      } catch (e) { /* the schedule still runs; the legacy claim stays unresolved */ }
      if (!sameAccount()) return 'none'
      ownedLegacyYear = legacyOwnedByAlarm(useStore.getState().S, alarm, owner)
    }
    try {
      const notifications = await withoutAlarmPrompt(LocalNotifications, [wrappedNotification(plan.year, plan.at, owner, ownedLegacyYear)])
      if (!sameAccount()) return 'none'
      await LocalNotifications.schedule({ notifications })
    } catch (e) {
      // The system refused the plan. Ask what it still holds before cleaning up: an alarm from an
      // earlier sync is still valid, and taking it back would leave neither a local alarm nor the
      // server push (the shared marker can still describe it). Keep that alarm for the next retry
      // and only cancel when nothing is pending. With nothing pending, this phone's claim is
      // released; another phone's claim stays, and a legacy marker with no claims map is only
      // cleared when it does not claim the current reminder year.
      const alarm = wrappedAlarm(await LocalNotifications.getPending())
      if (!sameAccount()) return 'none'
      if (!alarm) {
        await cancelAlarm(LocalNotifications, releaseClaim(), false, owner)
        // No local alarm remains, so this phone's claim for an earlier plan no longer holds.
        if (sameAccount()) {
          if (await forgetPlan(update, now, false, null, true, owner)) clearRelease(owner)
        }
        return 'none'
      }
      // The system still holds an alarm, either one it accepted before failing or an earlier one.
      // A fixed id does not prove this profile owns it: another profile may have left it on the
      // phone. Claim it only when the alarm carries this account's owner; record the year if the
      // process died before the marker. Another profile's alarm is left as it is.
      const alarmYear = alarm.extra?.wrapped
      const alarmOwner = alarm.extra?.owner
      if (alarmYear === plan.year && alarmOwner === owner) {
        const yearLegacy = legacyOwnedByAlarm(useStore.getState().S, alarm, owner)
        if (await rememberPlan(update, plan.year, owner, yearLegacy)) clearReleaseFor(plan.year, owner)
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
    if (await rememberPlan(update, plan.year, owner, ownedLegacyYear)) clearRelease(owner)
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
