// Backup to WebDAV (#582): the runs, as the app does them. lib/webdav.js holds the rules and the
// client; this file wires them to the store, the secure storage and the network, and keeps one
// run at a time per folder. The daily one starts from App.jsx (on start, on coming back to the app, and
// every hour while it is open); Back up now and Restore from the sheet (components/WebDavBackup.jsx).
import { useStore } from '../store/useStore.js'
import { secureGet, secureSet, secureRemove } from './coach-secrets.js'
import { nativeFetch } from './capacitor-fetch.js'
import { davClient, backupTo, readBackup, loadConfig, loadConfigs, saveConfig, removeConfig, isDue, ownership, DavError, secretKey } from './webdav.js'

// Folder id, address and user name → its run: a folder that took another's place, or got another
// address, never joins a run to the old one.
const running = new Map()

/**
 * Who is using the app right now, as WebDAV settings remember it: the signed-in (or paired)
 * account, or 'local' for a guest or a phone in local mode. null while the app is still starting
 * and does not know yet.
 */
export function currentOwner(st = useStore.getState()) {
  if (!st.ready) return null
  return st.user?.id ? 'u:' + st.user.id : 'local'
}

/**
 * Settings from before they had an owner are taken as the active one's, once the app knows who
 * that is: on that device they were almost surely theirs. Returns the settings as they are now
 * (the first folder's without an id).
 */
export function claimWebdav(owner = currentOwner(), id = null) {
  if (owner) for (const cfg of loadConfigs()) if (!cfg.owner) saveConfig({ ...cfg, owner })
  return loadConfig(id)
}

/** The settings as the screens see them: with `foreign` when another account set them up here. */
export function webdavView(cfg = loadConfig(), owner = currentOwner()) {
  if (!cfg) return null
  return owner && ownership(cfg, owner) === 'foreign' ? { ...cfg, foreign: true } : cfg
}

/** The one folder a single line speaks for: one that needs attention, else the one longest without a backup. */
export function webdavSummary(views) {
  return views.find(c => c.foreign) || views.find(c => c.last && !c.last.ok)
    || views.reduce((a, c) => !a || c.lastOk < a.lastOk ? c : a, null)
}

// Nothing goes up to and nothing comes down from another person's folder.
const guard = cfg => {
  const owner = currentOwner()
  if (!owner) throw new DavError('not-ready')
  if (ownership(cfg && !cfg.owner ? claimWebdav(owner, cfg.id) : cfg, owner) === 'foreign') throw new DavError('foreign')
}

export const getPassword = id => secureGet(secretKey(id))
export const setPassword = (v, id) => secureSet(secretKey(id), v)

/** Forget one folder's settings and password, or every folder's without an id (the backups on the server stay). */
export async function forgetWebdav(id = null) {
  const ids = id ? [id] : loadConfigs().map(c => c.id)
  if (id) removeConfig(id); else saveConfig(null)
  for (const x of ids) await secureRemove(secretKey(x))
}

export async function clientFor(cfg = loadConfig(), password = null, fetchFn = nativeFetch) {
  if (!cfg) throw new DavError('bad-url')
  const pass = password ?? await getPassword(cfg.id)
  if (!pass) throw new DavError('no-password')
  return davClient({ url: cfg.url, user: cfg.user, password: pass, fetchFn })
}

const hasSomething = S => !!(S && ((S.workouts || []).length || (S.routines || []).length || (S.bodyweight || []).length))

/**
 * One backup now, to the folder `id` (the first one without an id). `manual` runs it whatever the
 * schedule says; the daily one only when due.
 * Resolves { ok, name? , skipped?, error? } and never throws; the outcome is kept in the config
 * for the sheet to show.
 */
export function runBackup({ id = null, manual = false, now = Date.now(), fetchFn = nativeFetch } = {}) {
  const cfg = loadConfig(id)
  if (!cfg) return Promise.resolve({ ok: false, skipped: 'off' })
  const key = JSON.stringify([cfg.id, cfg.url, cfg.user])
  if (running.has(key)) return running.get(key)
  // The outcome, unless the folder was disconnected or changed while its backup ran.
  const keep = patch => { const c = loadConfig(cfg.id); if (c && c.url === cfg.url && c.user === cfg.user) saveConfig({ ...c, ...patch }) }
  const run = (async () => {
    try { guard(cfg) } catch (e) { return manual ? { ok: false, error: e } : { ok: false, skipped: e.code } }
    if (!manual && !isDue(cfg, now)) return { ok: false, skipped: 'not-due' }
    const S = useStore.getState().S
    if (!hasSomething(S)) {
      if (manual) return { ok: false, error: new DavError('empty') }
      return { ok: false, skipped: 'empty' }
    }
    try {
      const client = await clientFor(cfg, null, fetchFn)
      const out = await backupTo(client, S, { now })
      keep({ lastOk: now, last: { at: now, ok: true, name: out.name } })
      return { ok: true, name: out.name }
    } catch (e) {
      const error = e instanceof DavError ? e : new DavError('http')
      keep({ last: { at: now, ok: false, msg: error.code } })
      return { ok: false, error }
    }
  })().finally(() => { running.delete(key) })
  running.set(key, run)
  return run
}

/** The daily backup of every folder that is due, side by side: a server that hangs keeps nobody waiting. */
export const runDaily = (opts = {}) => Promise.all(loadConfigs().map(({ id }) => runBackup({ ...opts, id })))

/** The list of backups in the folder, newest first. Throws a DavError. */
export async function listBackups({ id = null, fetchFn = nativeFetch } = {}) {
  guard(loadConfig(id))
  const client = await clientFor(loadConfig(id), null, fetchFn)
  return client.index()
}

/** One backup's text, checked. Throws a DavError. */
export async function fetchBackup(name, { id = null, fetchFn = nativeFetch } = {}) {
  guard(loadConfig(id))
  const client = await clientFor(loadConfig(id), null, fetchFn)
  return readBackup(client, name)
}
