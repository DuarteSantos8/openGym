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
import { loadRemoteFile, saveRemoteFile } from './mobile.js'
import { clearCfAccess } from './cf-access.js'
import { clientCertificateAvailable, clientCertificateStatus, leaveClientCertificateServer, withPairingCertificate } from './client-certificate.ts'
import { t } from './i18n-core.ts'
import { uid } from './format.ts'

// Accepts what someone actually types: bare host, no scheme, trailing slash, stray whitespace.
// Defaults to https:// (self-hosting docs already push for HTTPS; the one exception, localhost,
// still parses fine without a scheme). Returns null for anything that isn't a usable URL at all.
export function normalizeServerUrl(raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s
  try {
    const u = new URL(withScheme)
    if (!['https:', 'http:'].includes(u.protocol) || !u.hostname || u.username || u.password) return null
    return u.origin + u.pathname.replace(/\/+$/, '')
  } catch (e) { return null }
}

export async function loadRemote() {
  return loadRemoteFile()
}

export async function chooseLocal() {
  await leaveClientCertificateServer()
}

// The server's Cloudflare Access token goes with it (lib/cf-access.js).
export function forgetRemote({ deleted = false, clearSession } = {}) {
  return leaveClientCertificateServer({
    deleted,
    async onSaved() {
      setRemoteAuth('', null)
      await Promise.all([clearSession?.(), clearCfAccess()])
    },
  })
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
export async function connect(rawUrl, code, options) {
  return pair(rawUrl, base => pairRedeem(base, String(code || '').trim()), true, options)
}

// The same, through the server's identity provider instead of a pairing code (lib/oidc-app.js).
export async function connectWithProvider(rawUrl, label, signIn = phoneSignIn, options) {
  return pair(rawUrl, base => signIn(base, label), false, options)
}

function pair(rawUrl, redeem, pairingCode, { allowWithoutCertificate = false } = {}) {
  const base = normalizeServerUrl(rawUrl)
  if (!base) throw new Error('Enter a valid server address')
  return withPairingCertificate(base, () => pairWith(base, redeem, pairingCode), {
    webView: signal => probeClientCertificateHealth(base, signal, { useAccess: true }),
    withoutCertificate: signal => confirmPairingWithoutCertificate(base, signal, { canonicalize: true }),
    allowWithoutCertificate,
  })
}

async function pairWith(base, redeem, pairingCode) {
  const android = clientCertificateAvailable()
  const previous = android ? await loadRemoteFile({ strict: true }) : null
  const { token, user, resolvedBase } = await redeem(base)
  if (previous?.mode === 'remote' && previous.user?.id !== user.id &&
      new URL(previous.base).origin === new URL(base).origin &&
      (await clientCertificateStatus(base).catch(() => ({ configured: true }))).configured) {
    // Keep the current pairing and its credential. Disconnect clears that credential before
    // the same origin can be paired to a different account.
    throw new Error(t('Disconnect') + '.' + (pairingCode ? ' ' + t('Make a new code') + '.' : ''))
  }
  const session = { mode: 'remote', base: resolvedBase || base, token, user }
  if (android) session.pairingId = globalThis.crypto?.randomUUID?.() || uid()
  if (await saveRemoteFile(session)) return session
  throw new Error(pairingCode ? t('Could not save') + '. ' + t('Make a new code') + '.' : t('Could not save'))
}
