// Mobile build only: "connect to my server" mode (see mobile.js's header comment for why the
// mobile flavor has no backend at all by default). This is the alternative — pairing the app to
// an already self-hosted openGym server instead of keeping data device-local.
//
// Passkeys can't be used from inside the app's own WebView (its origin never matches the
// server's RP_ID), so auth here is a short one-time code redeemed from an already signed-in
// browser tab (Settings → "Pair the mobile app") for a bearer token — see api/server.js's
// /api/pair/create + /api/pair/redeem.
import { confirmPairingWithoutCertificate, pairRedeem, probeClientCertificateHealth, setRemoteAuth } from './api.js'
import { phoneSignIn } from './oidc-app.js'
import { loadRemoteFile, nativeLoad, readJsonFile, REMOTE_DELETION_JOURNAL, saveRemoteFile, writeRemoteDeletionJournal } from './mobile.js'
import { clearCfAccess, suspendCfAccess } from './cf-access.js'
import { withTimeout } from './coach-secrets.js'
import { finishClientCertificateSignOut, leaveClientCertificateServer, restoreClientCertificateServer, withPairingCertificate } from './client-certificate.ts'
import { t } from './i18n-core.js'
import { uid } from './format.js'
import { sha256Hex } from './sha256.js'

let deletionPending = null
const readDeletionJournal = () => readJsonFile(REMOTE_DELETION_JOURNAL, { strict: true })

function deletionMatchesPairing(marker, remote) {
  if (marker === true) return !remote.pairingId
  return marker?.kind === 'delete' && marker.pairingId === remote.pairingId &&
    marker.server === remote.base && marker.uid === remote.user?.id
}

// Backups omit the pairing token. Only the exact workout copies known to belong to the
// deleted profile can establish which data to wipe when that pairing is missing.
async function deletionBackupCopies({ uid, at }) {
  const hash = data => sha256Hex(new TextEncoder().encode(data))
  const readMirror = async () => {
    const snapshot = await nativeLoad({ strict: true, withOwner: true })
    if (!snapshot) return null
    let owner = snapshot.owner
    if (owner === undefined) {
      const legacy = await readJsonFile('opengym-state-owner.json', { strict: true })
      if (legacy?.ts === snapshot.state._ts) owner = legacy?.owner
    }
    if (owner === null && snapshot.state._ts >= at) return null
    return owner === uid ? hash(JSON.stringify(snapshot.state)) : false
  }
  const readWebView = async () => {
    const saved = localStorage.getItem('gym_state_v1')
    if (saved === null) return null
    const owner = localStorage.getItem('gym_owner')
    if (!owner && !localStorage.getItem('gym_user') && localStorage.getItem('gym_guest') &&
        JSON.parse(saved)?._ts >= at) return null
    return owner === uid ? hash(saved) : false
  }
  const [mirror, webview] = await Promise.all([readMirror(), readWebView()])
  return { mirror, webview }
}

// Account deletion is already final on the server. Use a separate native file so boot
// can finish detaching even if writing the pairing fails and the WebView is killed.
export async function markRemoteDeleted(cleanup, beforeFingerprints) {
  deletionPending = cleanup
  if (!(await writeRemoteDeletionJournal(cleanup))) {
    // The local pairing record can carry the same cleanup decision.
    await forgetRemote(cleanup).catch(() => { void restoreClientCertificateServer('') })
    return
  }
  // The committed pairing can recover now even if a snapshot read stalls. Fingerprints
  // are for backups without that pairing and only enrich this same deletion decision.
  try {
    await beforeFingerprints?.()
    const backupCopies = await withTimeout(deletionBackupCopies(cleanup))
    const marker = await readDeletionJournal()
    if (deletionPending === cleanup && marker?.kind === 'delete' &&
        ['at', 'server', 'uid', 'pairingId'].every(key => marker[key] === cleanup[key])) {
      await writeRemoteDeletionJournal({ ...cleanup, backupCopies })
    }
  } catch { /* The pairing-scoped decision is already durable. */ }
}

export async function finishRemoteCleanup(cleanup, wiped) {
  if (cleanup.kind === 'delete') {
    try { await forgetRemote(cleanup) }
    catch {
      setRemoteAuth('', null)
      await clearCfAccess().catch(() => {})
      void restoreClientCertificateServer('')
      return false
    }
  }
  try { await clearCfAccess() } catch { return false }
  if (!wiped || !(await finishClientCertificateSignOut())) return false
  if (cleanup.kind === 'delete') {
    try {
      // Older versions could leave truncated JSON. The completed local wipe is now durable.
      const marker = await readDeletionJournal().catch(error => { if (error instanceof SyntaxError) return true; throw error })
      if (marker && !(await writeRemoteDeletionJournal(false))) return false
    } catch { return false }
    deletionPending = null
  }
  return true
}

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

export async function loadRemote({ requireReadable = false, startup = false } = {}) {
  let marker = deletionPending
  if (!marker) {
    try { marker = await readDeletionJournal() }
    catch (error) {
      const local = error instanceof SyntaxError ? await loadRemoteFile({ strict: true }).catch(() => null) : null
      if (local?.mode === 'local') {
        // A legacy torn journal cannot override the same decision saved in the pairing file.
        if (local.sessionCleanup?.kind === 'delete') return local
        if (local.signedOut && await writeRemoteDeletionJournal(false)) return local
      }
      if (requireReadable) throw new Error(t('Could not save'))
      // An unreadable marker cannot authorize fetching the old profile or wiping its data.
      const remote = await loadRemoteFile()
      return { mode: 'local', sessionCleanup: remote?.sessionCleanup, certificateRevocationPending: remote?.certificateRevocationPending,
        certificateRevocationId: remote?.certificateRevocationId }
    }
  }
  let remote
  try { remote = await loadRemoteFile({ strict: requireReadable || !!marker }) }
  catch {
    if (requireReadable) throw new Error(t('Could not save'))
    // Applying a deletion journal requires first knowing which pairing is on disk.
    return { mode: 'local' }
  }
  // The ID distinguishes reconnecting to the same server and account.
  if (remote?.mode === 'remote' && !deletionMatchesPairing(marker, remote)) marker = null
  // The earlier Android builds stored a boolean instead of the deleted account's identity.
  const localCleanup = remote?.mode === 'local' ? remote.sessionCleanup : undefined
  const cleanup = localCleanup ?? (marker === true
    ? { kind: 'delete', at: 0, server: remote?.base, uid: remote?.user?.id }
    : marker?.kind === 'delete' ? marker : undefined)
  if (!cleanup) return remote
  const restoredWithoutPairing = remote?.mode !== 'remote' && !localCleanup && !deletionPending
  let discardCopy
  if (restoredWithoutPairing) {
    const known = cleanup.backupCopies
    const current = cleanup.uid && known && await deletionBackupCopies(cleanup)
    const copies = current ? Object.entries(current).filter(([, copy]) => copy !== null) : []
    const matches = copies.filter(([name, copy]) => typeof copy === 'string' && copy === known[name])
    if (!matches.length) {
      // Only a new startup can confirm a WebView repair survived the last process.
      // Journals from older versions with no proof can be retired immediately.
      if (startup || !known) await writeRemoteDeletionJournal(false)
      return remote
    }
    // A mixed restore can include an unrelated profile. Only discard the verified copy.
    if (matches.length < copies.length) discardCopy = matches[0][0]
  }
  return {
    mode: 'local', sessionCleanup: restoredWithoutPairing ? { ...cleanup, preserveStash: true, discardCopy } : cleanup,
    certificateRevocationPending: remote?.certificateRevocationPending,
    certificateRevocationId: remote?.certificateRevocationId,
  }
}

export async function chooseLocal() {
  await leaveClientCertificateServer()
}

// The server's Cloudflare Access token goes with it (lib/cf-access.js).
export async function forgetRemote(cleanup) {
  if (cleanup?.kind === 'disconnect') {
    const remote = await loadRemoteFile({ strict: true })
    const marker = await readDeletionJournal()
    // Retire an older journal while we can still prove it belongs to another pairing.
    if (marker && (remote?.mode !== 'remote' || deletionMatchesPairing(marker, remote) ||
      !(await writeRemoteDeletionJournal(false)))) throw new Error(t('Could not save'))
  }
  await leaveClientCertificateServer(cleanup)
  setRemoteAuth('', null)
  if (cleanup) suspendCfAccess()
  else await clearCfAccess()
}

// The server renewed the token (GET /api/me hands one out once the old is past half its life):
// the pairing file keeps it for the next start. Upgraded pairings without an ID still use the
// persisted bearer to identify native background plans. Keep that token on a failed write.
export async function renewToken(remote, token) {
  const saved = await saveRemoteFile({ ...remote, token })
  if (saved || remote.pairingId) setRemoteAuth(remote.base, token, remote.pairingId)
}

// Redeems the pairing code and persists the connection. The store installs the transport when
// it adopts the account, after native certificate authorization has settled.
export async function connect(rawUrl, code, beforeSave) {
  const base = normalizeServerUrl(rawUrl)
  if (!base) throw new Error('Enter a valid server address')
  if ((await loadRemote({ requireReadable: true }))?.sessionCleanup) throw new Error(t('Could not save'))
  return withPairingCertificate(base, () => pairWith(base, () => pairRedeem(base, String(code || '').trim()), beforeSave, true), {
    webView: signal => probeClientCertificateHealth(base, signal, { useAccess: true }),
    withoutCertificate: signal => confirmPairingWithoutCertificate(base, signal),
  })
}

// The same, through the server's identity provider instead of a pairing code (lib/oidc-app.js).
export async function connectWithProvider(rawUrl, label, signIn = phoneSignIn, beforeSave) {
  const base = normalizeServerUrl(rawUrl)
  if (!base) throw new Error('Enter a valid server address')
  if ((await loadRemote({ requireReadable: true }))?.sessionCleanup) throw new Error(t('Could not save'))
  return withPairingCertificate(base, () => pairWith(base, () => signIn(base, label), beforeSave))
}

async function pairWith(base, redeem, beforeSave, pairingCode = false) {
  const { token, user } = await redeem()
  const session = { mode: 'remote', base, token, user, pairingId: globalThis.crypto?.randomUUID?.() || uid() }
  try {
    if ((!beforeSave || await beforeSave(session)) && await saveRemoteFile(session)) return session
  } catch { /* Redemption has already consumed the code. */ }
  throw new Error(pairingCode ? t('Could not save') + '. ' + t('Make a new code') + '.' : t('Could not save'))
}
