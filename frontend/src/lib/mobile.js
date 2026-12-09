// Mobile build (VITE_MOBILE=1) — the standalone app-store version (Capacitor native shell).
//
// There is no backend: nothing to sign in to, everything lives on the phone. Unlike guest
// mode in a browser, this is the user's only copy of their training log, so it can't depend
// on WebView localStorage alone (iOS evicts that under storage pressure). Every persist()
// therefore also lands in a JSON file in the app's private data directory, and boot()
// restores from it. The workout reminder uses native local notifications scheduled per future
// calendar date — no server involved, unlike Web Push in the self-hosted version.
//
// Like the demo build, MOBILE is replaced at build time, so all of this folds away in
// web bundles; the Capacitor plugins are only ever imported behind it.
import { t, tn } from './i18n-core.js'
import { isoOf, todayISO } from './format.js'
import { effectiveRoutineIds } from './history.js'
import { NUDGE_COPY, lineIndex, nudgeFor, nudgeMinute, toneOf } from './nudge.js'
import { excusedOn } from './day-notes.js'
import { stateJson } from './state-json.js'
import { withTimeout } from './coach-secrets.js'
import { buildCheckinNotifications, checkinNames, reminderOf, CHECKIN_WINDOW_DAYS, CHECKIN_ID_BASE } from './checkin-reminder.js'

export const MOBILE = import.meta.env.VITE_MOBILE === '1'

// Some features only make sense on Android. The in-app updater downloads an .apk and hands it
// to the system package installer — there is no equivalent on iOS (App Store only) or on the
// web build. On anything but a native Android shell this must stay off.
//
// @capacitor/core is imported dynamically (like every other Capacitor dependency here) so it
// never lands in the web bundle. Capacitor.getPlatform() returns 'android' | 'ios' | 'web'.
export async function isAndroid() {
  if (!MOBILE) return false
  try {
    const { Capacitor } = await import('@capacitor/core')
    return Capacitor.getPlatform() === 'android'
  } catch (e) {
    return false
  }
}

// 'android' or 'ios' inside the phone app, null anywhere else: for what both native shells do,
// each its own way (the rest alert: RestAlertPlugin.java and RestAlertPlugin.swift).
export async function nativePlatform() {
  if (!MOBILE) return null
  try {
    const { Capacitor } = await import('@capacitor/core')
    const p = Capacitor.getPlatform()
    return p === 'android' || p === 'ios' ? p : null
  } catch (e) {
    return null
  }
}

const FILE = 'opengym-state.json'

// Written whole to a second file first and then moved over the first, so a write cut short (the
// app killed mid-write, the battery gone) never leaves a half file where the last good copy was.
// A move that did not finish leaves the new copy under FILE_NEW: whichever of the two parses and
// is the later one (`_ts`) is the copy.
const FILE_NEW = 'opengym-state.next.json'

export async function nativeLoad({ strict = false, withOwner = false } = {}) {
  try {
    const { Filesystem } = await filesystem()
    let snapshotError
    const main = await readJsonFile(FILE, { strict }).catch(error => {
      if (!(error instanceof SyntaxError)) throw error
      snapshotError = error
      return null
    })
    const next = typeof Filesystem.rename === 'function' ? await readJsonFile(FILE_NEW, { strict }).catch(error => {
      // An interrupted staging write can leave incomplete JSON beside the last committed copy.
      if (!(error instanceof SyntaxError)) throw error
      snapshotError ??= error
      return null
    }) : null
    const saved = next && typeof next === 'object' && (!main || (Number(next._ts) || 0) > (Number(main._ts) || 0)) ? next : main
    if (!saved && snapshotError) throw snapshotError
    if (!saved) return null
    const { _mobileMirrorOwner: owner, _liveWorkoutEventIds: liveEventIds, _mobileProfileScope: profileScope, ...state } = saved
    return withOwner ? { state, owner, liveEventIds, ...(profileScope ? { profileScope } : {}) } : state
  } catch (e) {
    if (strict) throw e
    return null   // first launch, or unreadable — localStorage copy takes over
  }
}

export async function nativeSave(state, owner, liveEventIds, profileScope) {
  try {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
    // The markers belong to this snapshot. Keep them out of the store, sync and exports.
    const data = stateJson({ ...state, _mobileMirrorOwner: owner, _liveWorkoutEventIds: liveEventIds, _mobileProfileScope: profileScope || undefined })
    if (typeof Filesystem.rename === 'function') {
      // Only a completed move makes this snapshot authoritative over a leftover stage.
      await Filesystem.writeFile({ path: FILE_NEW, directory: Directory.Data, data, encoding: Encoding.UTF8 })
      await Filesystem.rename({ from: FILE_NEW, to: FILE, directory: Directory.Data, toDirectory: Directory.Data })
    } else {
      await Filesystem.writeFile({ path: FILE, directory: Directory.Data, data, encoding: Encoding.UTF8 })
    }
    return true
  } catch (e) { return false }
}

// "Connect to my server" mode (lib/remote.js): which of local-only / a paired remote account this
// device chose, kept in its own file — never inside opengym-state.json, since that file's content
// is exactly what pushState() PUTs to a server, and a device's own connection secret must never
// travel as if it were training data.
const REMOTE_FILE = 'opengym-remote.json'
export const REMOTE_DELETION_JOURNAL = 'opengym-remote-deleted.json'
export const WATCH_DELETION_CUTOFF_FILE = 'watch-deletion-cutoff.json'
export const STASH_FILE = 'opengym-stash.json'

let filesystemModule
const filesystem = async () => filesystemModule ??= await import('@capacitor/filesystem')

// Capacitor Filesystem's browser implementation has no native error code.
export const isMissingFile = e => e?.code === 'OS-PLUG-FILE-0008' || (!e?.code && e?.message === 'File does not exist.')

// Small JSON files in the app's private data directory, for device facts that must not ride
// in S (which syncs and exports): the pairing, and how the Coach runs on this phone.
export async function readJsonFile(name, { strict = false } = {}) {
  try {
    const { Filesystem, Directory, Encoding } = await filesystem()
    const r = await Filesystem.readFile({ path: name, directory: Directory.Data, encoding: Encoding.UTF8 })
    return JSON.parse(r.data)
  } catch (e) {
    if (strict && !isMissingFile(e)) throw e
    return null
  }
}
export async function writeJsonFile(name, data) {
  try {
    const { Filesystem, Directory, Encoding } = await filesystem()
    await Filesystem.writeFile({ path: name, directory: Directory.Data, data: JSON.stringify(data), encoding: Encoding.UTF8 })
    return true
  } catch (e) { return false }
}

// The pairing holds a session token. iOS stores it in Library/NoCloud and Android excludes it
// by name from backups, so a pairing saved there stays on this device.
let iosPairingFile = Promise.resolve()
function withIosPairingFile(operation) {
  const result = iosPairingFile.then(operation)
  iosPairingFile = result.then(() => {}, () => {})
  return result
}

async function iosPairingPlugin() {
  const { registerPlugin } = await import('@capacitor/core')
  // Capacitor method proxies also expose `then`; keep the proxy inside a plain object.
  return { pairing: registerPlugin('PairingFile') }
}

let iosLegacyRemoval
function removeIosLegacyPairing() {
  // The private copy is already authoritative, so slow legacy cleanup cannot hold up startup.
  iosLegacyRemoval ??= (async () => {
    const { Filesystem, Directory } = await filesystem()
    await Filesystem.deleteFile({ path: REMOTE_FILE, directory: Directory.Data })
  })().catch(error => {
    if (!isMissingFile(error)) iosLegacyRemoval = undefined   // retry when the private copy is next used
  })
}

function parseIosPairing(text) {
  const record = JSON.parse(text)
  if (record?.mode === 'local' || (record?.mode === 'remote' &&
      typeof record.base === 'string' && record.base && typeof record.token === 'string' && record.token &&
      typeof record.user?.id === 'string' && record.user.id)) return record
  throw new SyntaxError('Invalid pairing record')
}

async function loadIosPairing() {
  const { pairing } = await iosPairingPlugin()
  const privateText = (await pairing.readPairing())?.data

  let privateError
  if (privateText !== undefined) {
    try {
      const data = parseIosPairing(privateText)
      removeIosLegacyPairing()
      return data
    } catch (error) { privateError = error }
  }

  const legacyText = (await pairing.readPairing({ legacy: true }))?.data
  if (legacyText === undefined) {
    if (privateError) throw privateError
    return null
  }
  const legacy = parseIosPairing(legacyText)
  const text = JSON.stringify(legacy)
  // Older versions wrote the final name directly. Repair a torn private record only when it
  // contains the full legacy bearer and account, with only final JSON delimiters missing.
  if (privateError && !(legacy.mode === 'remote' && text.startsWith(privateText) &&
      /^[}\]]+$/.test(text.slice(privateText.length)))) throw privateError

  await pairing.replacePairing({ data: text })
  removeIosLegacyPairing()
  return legacy
}

export async function loadRemoteFile({ strict = false } = {}) {
  try {
    if ((await nativePlatform()) === 'ios') return await withIosPairingFile(loadIosPairing)
    const { Filesystem, Directory, Encoding } = await filesystem()
    const r = await Filesystem.readFile({ path: REMOTE_FILE, directory: Directory.Data, encoding: Encoding.UTF8 })
    return JSON.parse(r.data)
  } catch (e) {
    if (strict && !isMissingFile(e)) throw e
    return null   // never decided yet
  }
}

async function replaceAndroidFile(method, data, options = {}) {
  const { Capacitor, registerPlugin } = await import('@capacitor/core')
  if (Capacitor.getPlatform() !== 'android' || !Capacitor.isPluginAvailable?.('PairingFile')) return false
  await registerPlugin('PairingFile')[method]({ data: JSON.stringify(data), ...options })
  return true
}

export async function writeRemoteDeletionJournal(data) {
  try {
    if ((await nativePlatform()) === 'ios') {
      const { pairing } = await iosPairingPlugin()
      await pairing.replaceRecoveryRecord({ kind: 'deletionJournal', data: JSON.stringify(data) })
      return true
    }
    if (await replaceAndroidFile('replace', data, { deletionJournal: true })) return true
    return writeJsonFile(REMOTE_DELETION_JOURNAL, data)
  } catch { return false }
}

export async function writeWatchDeletionCutoff(data) {
  try {
    if ((await nativePlatform()) === 'ios') {
      const { pairing } = await iosPairingPlugin()
      await pairing.replaceRecoveryRecord({ kind: 'watchDeletionCutoff', data: JSON.stringify(data) })
      return true
    }
    return await replaceAndroidFile('replaceWatchDeletionCutoff', data)
  } catch { return false }
}

export async function writeStashFile(data) {
  try {
    if ((await nativePlatform()) === 'ios') {
      const { pairing } = await iosPairingPlugin()
      await pairing.replaceRecoveryRecord({ kind: 'stash', data: JSON.stringify(data) })
      return true
    }
    if (await replaceAndroidFile('replaceStash', data)) return true
    return writeJsonFile(STASH_FILE, data)
  } catch { return false }
}

export async function saveRemoteFile(data) {
  try {
    if ((await nativePlatform()) === 'ios') {
      await withIosPairingFile(async () => {
        const { pairing } = await iosPairingPlugin()
        await pairing.replacePairing({ data: JSON.stringify(data) })
        removeIosLegacyPairing()
      })
      return true
    }
    if (await replaceAndroidFile('replace', data)) return true
    const { Filesystem, Directory, Encoding } = await filesystem()
    await Filesystem.writeFile({ path: REMOTE_FILE, directory: Directory.Data, data: JSON.stringify(data), encoding: Encoding.UTF8, recursive: true })
    return true
  } catch (e) { return false }
}

// Never fall back to an unconditional file write. Android checks that the marker still names
// the same revocation and no newer pairing was saved while cleanup was staging its write.
export async function retireCertificateRevocation(revocationId) {
  const { Capacitor, registerPlugin } = await import('@capacitor/core')
  if (Capacitor.getPlatform() !== 'android' || !Capacitor.isPluginAvailable?.('PairingFile')) return
  await registerPlugin('PairingFile').retireCertificateRevocation({ revocationId: revocationId ?? '' })
}

// Keep enough dates queued to cover normal app use between foregrounds without creating an
// unbounded notification list. The next sync cancels and replaces this whole window.
export const REMINDER_WINDOW_DAYS = 60
const REMINDER_ID_BASE = 1000
const LEGACY_REMINDER_IDS = Array.from({ length: 7 }, (_, d) => ({ id: 100 + d }))

// Pure date expansion for the native reminder. `now` is injectable so the calendar boundary,
// completed-day suppression, and today's past-time rule stay deterministic in tests.
export function buildReminderNotifications(S, now = new Date()) {
  const r = S?.reminder
  if (!r?.on) return []
  const routines = Array.isArray(S.routines) ? S.routines : []
  const completed = new Set((S.workouts || []).map(w => w.d))
  const state = { ...S, routines, week: S.week || {}, dayPlan: S.dayPlan || {} }
  const [hour, minute] = (r.time || '08:00').split(':').map(Number)
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return []
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)
  const notifications = []
  for (let offset = 0; offset < REMINDER_WINDOW_DAYS; offset++) {
    const day = new Date(date)
    day.setDate(date.getDate() + offset)
    const iso = isoOf(day)
    // A day you noted as sick or away (lib/day-notes.js) is off the hook, reminder included.
    if (completed.has(iso) || excusedOn(S, iso)) continue
    // A weekday can hold several routines; name them all, or fall back to a count. Each day is
    // asked as if it were today: a coach week's next session is due every day until it is done,
    // so it is reminded every day (the app re-syncs these after every workout and on open).
    const dayRoutines = effectiveRoutineIds(state, iso, iso).map(id => routines.find(x => x.id === id)).filter(Boolean)
    if (!dayRoutines.length) continue
    const label = dayRoutines.length <= 2 ? dayRoutines.map(r => r.name).join(' + ') : tn('{0} routine', '{0} routines', dayRoutines.length)
    const at = new Date(day)
    at.setHours(hour, minute, 0, 0)
    if (at <= now) continue
    notifications.push({
      id: REMINDER_ID_BASE + offset,
      title: t('Workout day'),
      body: t('{0} is on the plan today. Let’s go!', label),
      schedule: { at, allowWhileIdle: true },
    })
  }
  return notifications
}

// The missed-workout nudge (lib/nudge.js) as native notifications: one per future date that would
// be a missed day if nothing gets logged before its evening. nudgeFor() reads only workouts up to
// that date, so asking about tomorrow and the day after already applies the back-off of a break
// that goes on — at most 3 of these are ever queued past the last workout. Logging a workout
// resyncs (every persist does), which drops the day and resets the count.
export const NUDGE_WINDOW_DAYS = 7
const NUDGE_ID_BASE = 2000
export function buildNudgeNotifications(S, now = new Date()) {
  const r = S?.reminder
  if (!r?.on || !r.nudge) return []
  const at = nudgeMinute(r.time || '08:00')
  if (at == null) return []
  const routines = Array.isArray(S.routines) ? S.routines : []
  const copy = NUDGE_COPY[toneOf(r)]
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)
  const notifications = []
  for (let offset = 0; offset < NUDGE_WINDOW_DAYS; offset++) {
    const day = new Date(date)
    day.setDate(date.getDate() + offset)
    const iso = isoOf(day)
    // a session on screen right now is today's workout in the making, not a miss
    if (offset === 0 && S.active) continue
    const ids = nudgeFor(S, iso)
    if (!ids) continue
    const names = ids.map(id => routines.find(x => x.id === id)?.name).filter(Boolean)
    const label = names.length && names.length <= 2 ? names.join(' + ') : tn('{0} routine', '{0} routines', ids.length)
    const when = new Date(day)
    when.setHours(Math.floor(at / 60), at % 60, 0, 0)
    if (when <= now) continue
    notifications.push({
      id: NUDGE_ID_BASE + offset,
      title: t(copy.title),
      body: t(copy.lines[lineIndex(iso, copy.lines.length)], label),
      schedule: { at: when, allowWhileIdle: true },
    })
  }
  return notifications
}

// The channel ids of the workout and check-in reminders' sounds, null for the default channel.
const reminderChannels = S => import('./reminder-sounds.js')
  .then(m => Promise.all([m.reminderChannel(S, 'workout'), m.reminderChannel(S, 'checkin')]))
  .catch(() => [null, null])
export const onChannel = (list, channelId) => (channelId ? list.map(n => ({ ...n, channelId })) : list)

// (Re)schedule the workout-day reminder: one one-off notification per future calendar date in
// the bounded window. Cheap enough to run after any state change — the plan or the reminder time
// may just have been edited. `interactive` gates the OS permission prompt to the Settings toggle;
// a background resync never pops a dialog.
let reminderQueue = Promise.resolve()
export function syncReminder(S, interactive = false) {
  const result = reminderQueue.then(() => replaceReminders(S, interactive))
  reminderQueue = result.catch(() => {})
  return result
}

async function replaceReminders(S, interactive) {
  // The gym reminder (lib/gym-reminder.js) decides on the phone whether to go off, from what it
  // was last told about today: told again here, after every save and on every return to the app.
  if (MOBILE) import('./gym-reminder.js').then(m => m.pushGymStatus(S)).catch(() => {})
  try {
    // The background check can still cancel a prior plan's IDs. Retire that plan before
    // scheduling new notifications with those IDs, and keep concurrent replacements ordered.
    const check = notifications => import('./nudge-check.js').then(m => m.armNudgeCheck(S, notifications)).catch(() => {})
    await withTimeout(check([]))
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    await LocalNotifications.cancel({ notifications: [
      ...LEGACY_REMINDER_IDS,
      ...Array.from({ length: REMINDER_WINDOW_DAYS }, (_, d) => ({ id: REMINDER_ID_BASE + d })),
      ...Array.from({ length: NUDGE_WINDOW_DAYS }, (_, d) => ({ id: NUDGE_ID_BASE + d })),
      ...Array.from({ length: CHECKIN_WINDOW_DAYS }, (_, d) => ({ id: CHECKIN_ID_BASE + d })),
    ] }).catch(() => {})
    const r = S.reminder
    // The check-in reminder (lib/checkin-reminder.js) is its own switch: on without the workout one.
    const checkin = reminderOf(S).on
    if (!r?.on && !checkin) return true
    let perm = await LocalNotifications.checkPermissions()
    if (perm.display !== 'granted' && interactive) perm = await LocalNotifications.requestPermissions()
    if (perm.display !== 'granted') return false
    // Settings → Reminders → Sounds (lib/reminder-sounds.js): each kind on the channel of its sound.
    const [workoutCh, checkinCh] = await reminderChannels(S)
    const notifications = onChannel(r?.on ? [...buildReminderNotifications(S), ...buildNudgeNotifications(S)] : [], workoutCh)
    const checkins = onChannel(checkin ? buildCheckinNotifications(S, { t, names: keys => checkinNames(S, keys, t) }) : [], checkinCh)
    // Exact when Android allows it; the "Alarms & reminders" screen only from the Settings switch (lib/exact-alarm.js).
    if (notifications.length || checkins.length) {
      const { withoutAlarmPrompt } = await import('./exact-alarm.js')
      await LocalNotifications.schedule({ notifications: await withoutAlarmPrompt(LocalNotifications, [...notifications, ...checkins], { prompt: interactive }) })
    }
    if (notifications.length) await withTimeout(check(notifications)).catch(() => {})
    return true
  } catch (e) { return false }
}

// Capacitor emits appStateChange when the native shell returns to the foreground. The visibility
// listener also covers WebView/browser transitions, and both are harmless on a non-mobile build.
let reminderSyncStarted = false
export function initReminderSync(getState) {
  if (!MOBILE || reminderSyncStarted) return
  reminderSyncStarted = true
  const resync = () => {
    if (document.visibilityState === 'hidden') return
    syncReminder(getState()).catch(() => {})
  }
  document.addEventListener('visibilitychange', resync)
  // addListener is a promise of its own — it rejects when the App plugin is not behind the bridge
  // (a native project cap sync never updated, a custom platform) — so it is returned into the
  // catch below. Dropped inside a block, as it was before, that rejection went unhandled.
  import('@capacitor/app').then(({ App }) =>
    App.addListener('appStateChange', ({ isActive }) => { if (isActive) resync() })
  ).catch(() => {})
}

// Runs cb whenever the native shell returns to the foreground — the store pulls the account's
// state then, so a phone that sat in a pocket all afternoon shows what the desktop did. No-op
// off mobile; the store's own visibility/focus listeners cover the browser.
export function onAppActive(cb) {
  if (!MOBILE) return
  // Returned, not dropped, for the same reason as in initReminderSync.
  import('@capacitor/app').then(({ App }) =>
    App.addListener('appStateChange', ({ isActive }) => { if (isActive) cb() })
  ).catch(() => {})
}

// WKWebView can't do blob-URL downloads, so the backup goes out through the OS share sheet
// (Files, AirDrop, mail, …) from a temp file instead.
export async function shareExport(json, filename) {
  const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
  const { Share } = await import('@capacitor/share')
  const w = await Filesystem.writeFile({ path: filename, directory: Directory.Cache, data: json, encoding: Encoding.UTF8 })
  await Share.share({ title: filename, url: w.uri })
}

// The same for a binary export — the backup with photos and videos (lib/backup-media.js). The
// file crosses the native bridge as base64 in 3 MB pieces, never as one string the size of the
// whole zip, which could be a few hundred MB.
export async function shareExportBlob(blob, filename) {
  const { Filesystem, Directory } = await import('@capacitor/filesystem')
  const { Share } = await import('@capacitor/share')
  const { toBase64 } = await import('./media-store-fs.js')
  const CHUNK = 3 * 1024 * 1024
  for (let o = 0; o < blob.size || o === 0; o += CHUNK) {
    const data = toBase64(new Uint8Array(await blob.slice(o, o + CHUNK).arrayBuffer()))
    if (o === 0) await Filesystem.writeFile({ path: filename, directory: Directory.Cache, data })
    else await Filesystem.appendFile({ path: filename, directory: Directory.Cache, data })
    if (!blob.size) break
  }
  const { uri } = await Filesystem.getUri({ path: filename, directory: Directory.Cache })
  await Share.share({ title: filename, url: uri })
}

// The same picture straight into Photos / the gallery (SaveImagePlugin on iOS and Android), so
// nobody has to share it to themselves first. Resolves 'saved', 'denied' (no access to Photos)
// or 'unsupported' (Android 9 and older: the caller falls back to the share sheet). The plugin
// is called inline and never returned from an async function: a Capacitor proxy is a thenable.
export async function saveImageToPhotos(blob, filename) {
  const { Filesystem, Directory } = await import('@capacitor/filesystem')
  const { registerPlugin } = await import('@capacitor/core')
  const { toBase64 } = await import('./media-store-fs.js')
  const data = toBase64(new Uint8Array(await blob.arrayBuffer()))
  await Filesystem.writeFile({ path: filename, directory: Directory.Cache, data })
  const { uri } = await Filesystem.getUri({ path: filename, directory: Directory.Cache })
  try {
    await registerPlugin('SaveImage').save({ path: uri })
    return 'saved'
  } catch (e) {
    if (e?.code === 'denied') return 'denied'
    if (e?.code === 'unsupported' || e?.code === 'UNIMPLEMENTED') return 'unsupported'
    throw e
  } finally {
    Filesystem.deleteFile({ path: filename, directory: Directory.Cache }).catch(() => {})
  }
}

// Hand a self-contained HTML document (lib/plan-share.js planPrintHTML) to the OS print flow.
// Android routes it through the system PrintManager — "Save as PDF", "Save to Drive", a real
// printer; iOS through the print sheet — "Save to Files" (as PDF), share, print. Either way the
// platform renders the PDF, so no PDF library rides in the bundle. The local `Print` plugin is
// registered natively (android MainActivity, ios PrintPlugin.m); on the web build this file's
// callers gate on MOBILE and never reach here.
// `paper` ('a4' | 'letter') is the size the sheet starts on (lib/print-doc.js paperFor); Android
// uses it, iOS takes the printer's or the region's own default. `footer` is the bottom line the
// iOS plugin draws itself, since WebKit has no @page margin boxes: { left, page } with {0}/{1}
// in `page` for the page number and the page count.
export async function printHtml(html, name, { paper = 'a4', footer } = {}) {
  const { registerPlugin } = await import('@capacitor/core')
  const Print = registerPlugin('Print')
  await Print.printHtml({ html, name, paper, ...(footer ? { footer } : {}) })
}

// "Auto-backup on changes" (Settings): a dated snapshot dropped into Documents/openGym/ —
// visible in Files (iOS) / a file manager (Android), unlike the private mirror nativeSave keeps
// — so whatever the user points at that folder (a sync app, a manual copy) always has something
// recent. One file per day; later triggers the same day just overwrite it.
//
// The folder is ours alone (#161): until v1.3.9 the files landed in the Documents root, so a
// sync app pointed at them had to carry the whole Documents folder along, and a year of daily
// copies piled up there. Now each write keeps only the newest AUTO_BACKUP_KEEP in the folder.
// The root is never pruned: a manual export saved there carries the same name, and nothing
// tells it apart from an old automatic copy, so those stay for the person to clear (Import
// backup still reads either kind).
export const AUTO_BACKUP_DIR = 'openGym'
export const AUTO_BACKUP_KEEP = 14
// Only the exact names writeAutoBackup gives its files are ever pruned; anything else someone
// keeps in the folder is theirs.
const AUTO_BACKUP_NAME = /^opengym-backup-\d{4}-\d{2}-\d{2}(-[2-9])?\.json$/

// Android's scoped storage lets an install write over, list and delete only the files it wrote
// itself. After a reinstall, or with the test build beside the real one, today's name can belong
// to the other install: writing it fails with EACCES, and that day went without a copy, silently.
// The copy then goes under the day's next name (-2 up to -9), which this install owns after its first write.
// The other install's files stay where they are; this one cannot see them to prune them.
export async function writeAutoBackup(state) {
  const day = todayISO()
  // A folder the person chose (Android, #161) comes first. When it can no longer be written —
  // the permission revoked, the folder deleted, the sync app gone — the copy goes to the default
  // folder after all, and Settings says so: a backup that silently stops is the one thing this
  // feature must not do.
  if (await writeToChosenFolder(state, day)) return
  let fs
  try { fs = await import('@capacitor/filesystem') } catch (e) { return }
  const write = name => fs.Filesystem.writeFile({
    path: `${AUTO_BACKUP_DIR}/${name}`,
    directory: fs.Directory.Documents,
    data: JSON.stringify(state),
    encoding: fs.Encoding.UTF8,
    recursive: true,
  })
  // The day's names in turn: a second earlier install (or a third) can own the first two, and that
  // day then went without a copy, silently, while the newest file there was another install's.
  let name = null
  for (const suffix of ['', '-2', '-3', '-4', '-5', '-6', '-7', '-8', '-9']) {
    const n = `opengym-backup-${day}${suffix}.json`
    try { await write(n); name = n; break } catch (e) { /* owned by another install, or the disk said no: the next name */ }
  }
  if (!name) return   // best effort — the private mirror in Directory.Data still has the data
  // Pruning waits for a successful write: a full disk must never cost the copies already there.
  await pruneAutoBackups(fs, name)
}

async function pruneAutoBackups({ Filesystem, Directory }, written) {
  let files
  try { files = (await Filesystem.readdir({ path: AUTO_BACKUP_DIR, directory: Directory.Documents })).files || [] } catch (e) { return }
  const older = files
    // Capacitor before 4 listed bare names; since then an object that also says what it is.
    .filter(f => typeof f === 'string' || f?.type !== 'directory')
    .map(f => (typeof f === 'string' ? f : f?.name))
    // The copy just written is never a candidate, even if a clock set back makes it sort
    // below the others: it is one of the AUTO_BACKUP_KEEP whatever its date says.
    .filter(n => AUTO_BACKUP_NAME.test(n || '') && n !== written)
    // Newest first by the date in the name, which a sync app or a copy cannot disturb the way
    // it can a modification time.
    .sort().reverse()
  for (const n of older.slice(AUTO_BACKUP_KEEP - 1)) {
    try { await Filesystem.deleteFile({ path: `${AUTO_BACKUP_DIR}/${n}`, directory: Directory.Documents }) } catch (e) { /* one stuck file does not stop the rest */ }
  }
}
/* ------------------------------------------------- the backup folder (#161) --
   Android only: the system folder picker (Storage Access Framework) through the local
   BackupFolder plugin (android/.../BackupFolderPlugin.java), since @capacitor/filesystem cannot
   write into a picked folder. The choice is a fact of this phone, kept in its own private file
   and never in S: S syncs and exports, and a content:// address means nothing anywhere else.

   { uri, label }       the chosen folder, and its name as the picker showed it
   { lost, lostLabel }  the folder stopped accepting copies; they go to Documents/openGym again
   {}                   the default, Documents/openGym */
export const BACKUP_FOLDER_FILE = 'opengym-backup-folder.json'

// The plugin proxy lives here and is never handed through a promise: a Capacitor plugin proxy
// answers every property, `then` included, so a promise resolving to it never settles (#42/#58).
let folderPlugin = null
async function loadFolderPlugin() {
  if (folderPlugin) return
  const { registerPlugin } = await import('@capacitor/core')
  folderPlugin = registerPlugin('BackupFolder')
}

let folderState = null   // the file's content once read; {} for the default
const folderListeners = new Set()
const setFolderState = async next => {
  folderState = next
  await writeJsonFile(BACKUP_FOLDER_FILE, next)
  folderListeners.forEach(fn => { try { fn(next) } catch (e) { /* a listener's problem */ } })
}

/** Where auto-backup writes on this phone: { uri, label } | { lost, lostLabel } | {}. */
export async function backupFolder() {
  if (!folderState) {
    const saved = await readJsonFile(BACKUP_FOLDER_FILE)
    folderState = saved && typeof saved === 'object' ? saved : {}
  }
  return folderState
}

/** Settings listens, so a fallback in the middle of a backup shows without a reload. */
export function onBackupFolderChange(fn) {
  folderListeners.add(fn)
  return () => folderListeners.delete(fn)
}

/** Opens the system folder picker. Resolves to the new state, or null when cancelled. */
export async function chooseBackupFolder() {
  await loadFolderPlugin()
  const picked = await folderPlugin.pick()
  if (!picked?.uri) return null
  const before = await backupFolder()
  if (before.uri && before.uri !== picked.uri) await releaseFolder(before.uri)
  const next = { uri: picked.uri, label: picked.label || null }
  await setFolderState(next)
  return next
}

/** Back to Documents/openGym; also how the warning about a lost folder is put away. */
export async function resetBackupFolder() {
  const before = await backupFolder()
  if (before.uri) await releaseFolder(before.uri)
  await setFolderState({})
  return folderState
}

async function releaseFolder(uri) {
  try { await loadFolderPlugin(); await folderPlugin.release({ uri }) } catch (e) { /* already gone */ }
}

// True when today's copy is in the chosen folder. False with no folder chosen, and after a
// failure, which is recorded so Settings can say the copies went to the default folder.
async function writeToChosenFolder(state, day) {
  const folder = await backupFolder()
  if (!folder.uri) return false
  const name = `opengym-backup-${day}.json`
  try {
    await loadFolderPlugin()
    const { ok } = await folderPlugin.check({ uri: folder.uri })
    if (!ok) throw new Error('permission lost')
    await folderPlugin.write({ uri: folder.uri, name, data: JSON.stringify(state) })
  } catch (e) {
    await setFolderState({ lost: true, lostLabel: folder.label || null })
    await releaseFolder(folder.uri)
    return false
  }
  // Pruning waits for a successful write, and only ever touches the app's own dated names.
  try { await folderPlugin.prune({ uri: folder.uri, keep: AUTO_BACKUP_KEEP, pattern: AUTO_BACKUP_NAME.source, written: name }) } catch (e) { /* housekeeping */ }
  return true
}

// Tests only: forget the cached choice, as a fresh start of the app would.
export function _resetBackupFolder() { folderState = null; folderPlugin = null; folderListeners.clear() }
