// Web Push subscribe/unsubscribe — requires a signed-in profile (subscriptions are stored
// server-side per user, same as everything else under /api).
import { api } from './api.js'

// main.jsx registers the service worker on https only, so on any other origin there is no
// worker and `navigator.serviceWorker.ready` never settles — the toggle looked usable and hung.
const secureOrigin = () => typeof location === 'undefined' || location.protocol === 'https:'
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && secureOrigin()

const urlBase64ToUint8Array = b64 => {
  const padded = (b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(padded)
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)))
}
const bytesToUrlBase64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

// One token per browser profile, made up here and never shown: it tells the server which of
// the account's subscriptions belong to this device, so a rest-timer alert goes to the phone
// that started the rest and not to every tab of the account. Nothing identifying in it.
const DEVICE_KEY = 'gym_device'
// The shape the server keeps, mirrored from deviceIdOf in api/server.js: anything else it treats
// as no id at all. A stored value outside it (set by hand, or left by some other build) went out
// as it was, so the row kept no id, the boot sync saw that and sent it again, on every boot, and
// the rest timer's alert went to every device. Such a value is replaced like a missing one.
const DEVICE_ID_RULE = /^[A-Za-z0-9_-]{8,64}$/
export function deviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY)
    if (!id || !DEVICE_ID_RULE.test(id)) {
      id = (crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')).replace(/-/g, '')
      localStorage.setItem(DEVICE_KEY, id)
    }
    return id
  } catch { return undefined }
}

// The worker re-registers a subscription the push service rotated (public/sw.js,
// pushsubscriptionchange), usually with no page open, and it cannot read localStorage. It finds
// the device id and locale here instead, in a cache that its activate sweep leaves alone. Left
// every time this browser holds a subscription the server should have, so a browser subscribed
// before the worker looked for it has it by its next boot.
const DEVICE_CACHE = 'opengym-device'
const DEVICE_URL = '/opengym-device-id'
const LOCALE_URL = '/opengym-push-locale'
async function sharePushPreferences(locale) {
  const id = deviceId()
  try {
    const cache = await caches.open(DEVICE_CACHE)
    if (id) await cache.put(DEVICE_URL, new Response(id))
    if (locale) await cache.put(LOCALE_URL, new Response(locale))
  } catch { /* no Cache API: the worker sends neither */ }
}

// The worker is registered at boot; on https it is there within a moment, but a promise that
// never settles must not hang a settings screen or the boot path — give it a bounded wait.
const readyWorker = (ms = 8000) => Promise.race([
  navigator.serviceWorker.ready,
  new Promise((_, reject) => setTimeout(() => reject(new Error('Service worker not ready')), ms))
])

const post = (sub, locale) => api('/api/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON(), deviceId: deviceId(), locale }) })

/* Hands the server this browser's subscription. A 409 means the server has this endpoint filed
   under another account with keys other than the ones sent, and moves it only for a caller that
   holds its keys, so sending it again changes nothing. A fresh subscription (a new endpoint and
   new keys) is this browser's alone, so it is made and sent once more. If that fails too, the
   fresh one is dropped: a subscription the server does not hold only tells the rest timer that
   an alert is on its way (useUI's pushArmed) when none is. A retry the server answered is thrown
   with `refused` set, so Settings shows the switch off with the server's own words. One that
   never reached it (offline, or the browser would not subscribe) is thrown as it is, and
   Settings reads the browser's side, which by then holds nothing: off as well. */
async function register(reg, key, sub, locale) {
  try { return await post(sub, locale) } catch (e) { if (e.status !== 409) throw e }
  try {
    await sub.unsubscribe().catch(() => {})
    const fresh = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) })
    try { return await post(fresh, locale) } catch (e) { await fresh.unsubscribe().catch(() => {}); throw e }
  } catch (e) {
    throw e.status ? Object.assign(e, { refused: true }) : e
  }
}

export async function enablePush(locale) {
  if (!pushSupported()) throw new Error('Push notifications are not supported in this browser')
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('Notifications permission was not granted')
  const reg = await readyWorker()
  const { key } = await api('/api/push/public-key')
  const subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) })
  await sharePushPreferences(locale)
  await register(reg, key, subscription, locale)
}

export async function disablePush() {
  if (!pushSupported()) return
  const reg = await readyWorker()
  const sub = await reg.pushManager.getSubscription()
  if (!sub) return
  await sub.unsubscribe()
  await api('/api/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {})
}

// Boot and Settings can overlap. Let each sync read the server's row after the previous
// sync has finished, so an older request cannot overwrite a more recent locale.
let pendingSync = Promise.resolve()
export function syncPushSubscription(locale) {
  const result = pendingSync.then(() => syncSubscription(locale))
  pendingSync = result.catch(() => {})
  return result
}

/* Brings the server's copy of this browser's subscription back in line with the browser's.
   Called on signed-in boot, when the locale changes and when Settings opens. The browser keeps its subscription
   through anything that happens on the server — a row pruned after a dead send, a rebuilt
   db.json, a regenerated VAPID key — and the toggle used to read "on" from the browser's side
   while nothing was ever going to arrive. Resolves to whether the server now holds it:
   - no permission or no subscription here → false, nothing to do;
   - the server already has this endpoint with this browser's device id and locale → true, no write;
   - the server has it under no device id or another one → sent again with this one, true;
   - the server lost it → re-registered, true;
   - the server's key changed → the old subscription is useless; unsubscribe, subscribe against
     the new key, register, true;
   - the server has the endpoint under another account → a fresh subscription, sent once more
     (register above); if that is refused too, it throws with `refused` set.
   Network failures propagate — the caller decides what "unknown" means for it. */
async function syncSubscription(locale) {
  if (!pushSupported() || Notification.permission !== 'granted') return false
  const reg = await readyWorker()
  let sub = await reg.pushManager.getSubscription()
  if (!sub) return false
  await sharePushPreferences(locale)
  const { key } = await api('/api/push/public-key')
  const mine = sub.options?.applicationServerKey
  if (mine && key && bytesToUrlBase64(mine) !== key.replace(/=+$/, '')) {
    await sub.unsubscribe().catch(() => {})
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) })
    await register(reg, key, sub, locale)
    return true
  }
  // A row the server stores under no device id, or another one, is sent again with this
  // browser's: the same endpoint and keys, and the server's upsert keeps the row's created date.
  // Without the id the server cannot tell this browser's rest-timer alert from the account's, and
  // sends it to every device. Such rows come from before device ids, or from the worker re-sending
  // a rotated subscription with no id to hand, and the check used to stop at "subscribed". An api
  // from before this answer sends no deviceId at all (not null): it cannot say, and a re-send it
  // never reports back would be a db.json write on every boot.
  const { subscribed, deviceId: storedAs, locale: storedLocale } = await api('/api/push/status?endpoint=' + encodeURIComponent(sub.endpoint))
  const id = deviceId()
  const newLocale = locale && storedLocale !== undefined && storedLocale !== locale
  if (!subscribed || (id && storedAs !== undefined && storedAs !== id) || newLocale) await register(reg, key, sub, locale)
  return true
}

export const sendTestPush = () => api('/api/push/test', { method: 'POST', body: '{}' })
