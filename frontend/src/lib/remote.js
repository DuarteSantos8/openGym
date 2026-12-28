// Mobile build only: "connect to my server" mode (see mobile.js's header comment for why the
// mobile flavor has no backend at all by default). This is the alternative — pairing the app to
// an already self-hosted openGym server instead of keeping data device-local.
//
// Passkeys can't be used from inside the app's own WebView (its origin never matches the
// server's RP_ID), so auth here is a short one-time code redeemed from an already signed-in
// browser tab (Settings → "Pair the mobile app") for a bearer token — see api/server.js's
// /api/pair/create + /api/pair/redeem.
import { pairRedeem, setRemoteAuth } from './api.js'
import { phoneSignIn } from './oidc-app.js'
import { loadRemoteFile, saveRemoteFile } from './mobile.js'
import { clearCfAccess } from './cf-access.js'
import { certificates, supportsCertificates } from './client-certificate.ts'

// Accepts what someone actually types: bare host, no scheme, trailing slash, stray whitespace.
// Defaults to https:// (self-hosting docs already push for HTTPS; the one exception, localhost,
// still parses fine without a scheme). Returns null for anything that isn't a usable URL at all.
export function normalizeServerUrl(raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s
  try {
    const u = new URL(withScheme)
    if (!u.hostname) return null
    return u.origin + u.pathname.replace(/\/+$/, '')
  } catch (e) { return null }
}

export async function loadRemote() {
  return loadRemoteFile()
}

// Keep failed removals with the pairing, in the same backup-excluded file.
// A new pairing owns its own origin, even if an earlier removal failed.
export function pendingRemovals(remote) {
  if (!Array.isArray(remote?.pendingRemovals)) return []
  let active
  try { if (remote.mode === 'remote') active = new URL(remote.base).origin }
  catch { return [] }
  return remote.pendingRemovals.filter(server => {
    try { return server !== active && server.startsWith('https://') && new URL(server).origin === server }
    catch { return false }
  })
}

async function savePairing(data, pending) {
  const current = pending ?? pendingRemovals(await loadRemoteFile())
  const removals = pendingRemovals({ ...data, pendingRemovals: current })
  if (removals.length) data.pendingRemovals = removals
  else delete data.pendingRemovals
  if (await saveRemoteFile(data) === false) throw Object.assign(new Error('Could not save'), { code: 'pairing-save' })
}

export async function chooseLocal() {
  await saveRemoteFile({ mode: 'local' })
}

export async function finishRemoval(server, retry = false) {
  const remote = await loadRemoteFile()
  if (!remote) throw new Error('Could not read the pairing file')
  const pending = pendingRemovals(remote)
  if (!pending.includes(server)) return pending
  if (retry) await certificates().clear({ server })
  const remaining = pending.filter(value => value !== server)
  await savePairing(remote, remaining)
  return remaining
}

// Commit the retry address before touching the native binding. A crash at
// either side of clear leaves an idempotent, user-visible recovery action.
export async function forgetRemote(base) {
  const server = base?.startsWith('https://') && supportsCertificates() ? new URL(base).origin : null
  const pending = pendingRemovals(await loadRemoteFile())
  if (server && !pending.includes(server)) pending.push(server)
  await savePairing({ mode: 'local' }, pending)
  setRemoteAuth('', null)
  await clearCfAccess()
  if (server) {
    try {
      await certificates().clear({ server })
      await savePairing({ mode: 'local' }, pending.filter(value => value !== server))
    } catch { return server }
  }
}

// The server renewed the token (GET /api/me hands one out once the old is past half its life):
// every request from now on carries it, and the pairing file keeps it for the next start. The
// old one stays valid until its own expiry, so a write that fails here costs nothing but a
// renewal on a later start.
export async function renewToken(remote, token) {
  setRemoteAuth(remote.base, token)
  await saveRemoteFile({ ...remote, token })
}

// Redeems the pairing code, wires api.js at the resolved base, and persists the connection so
// boot() can restore it on the next launch.
export async function connect(rawUrl, code) {
  const base = normalizeServerUrl(rawUrl)
  if (!base) throw new Error('Enter a valid server address')
  const { token, user } = await pairRedeem(base, String(code || '').trim())
  await savePairing({ mode: 'remote', base, token, user })
  setRemoteAuth(base, token)
  return user
}

// The same, through the server's identity provider instead of a pairing code (lib/oidc-app.js).
export async function connectWithProvider(rawUrl, label, signIn = phoneSignIn) {
  const base = normalizeServerUrl(rawUrl)
  if (!base) throw new Error('Enter a valid server address')
  const { token, user } = await signIn(base, label)
  await savePairing({ mode: 'remote', base, token, user })
  setRemoteAuth(base, token)
  return user
}
