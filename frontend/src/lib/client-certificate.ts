import { Capacitor, registerPlugin } from '@capacitor/core'
import { MOBILE } from './mobile.js'
import { t } from './i18n-core.js'

type CertificateStatus = {
  configured: boolean
  authorized: boolean
  challenged?: boolean
  pairing?: boolean
  problem?: string
}
type Options = { server: string, pairing?: boolean, forget?: boolean, prune?: boolean, restored?: boolean }
type Selection = { server: string, id: string, unfiltered?: boolean, reached?: boolean, automatic?: boolean }

type ClientCertificatePlugin = {
  status(options: Options): Promise<CertificateStatus>
  activate(options: Options): Promise<CertificateStatus>
  beginSelection(options: Selection): Promise<void>
  select(options: Selection): Promise<CertificateStatus>
  cancelSelection(options: { id: string }): Promise<void>
  clear(options: Options): Promise<CertificateStatus>
}

let plugin: ClientCertificatePlugin | undefined
const certificate = () => plugin ??= registerPlugin<ClientCertificatePlugin>('ClientCertificate')

export const clientCertificateAvailable = () => MOBILE && Capacitor.getPlatform() === 'android' &&
  Capacitor.isNativePlatform() && !!Capacitor.isPluginAvailable?.('ClientCertificate')

function httpsOrigin(url: string) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) return parsed.origin
  } catch { /* an unparseable address cannot authorize a certificate */ }
  return ''
}

const noCertificate: CertificateStatus = { configured: false, authorized: false }
export async function clientCertificateStatus(url: string) {
  const server = httpsOrigin(url)
  return server && clientCertificateAvailable() ? certificate().status({ server }) : noCertificate
}

const PROBE_MS = 5000
let selectionId = 0
const selectionError = (code: string) => Object.assign(new Error(code), { code })

type SelectionOptions = { unfiltered?: boolean, signal?: AbortSignal }
type ProbeHealth = (signal: AbortSignal) => Promise<Response>

export function chooseClientCertificate(base: string, probeHealth: ProbeHealth, options?: SelectionOptions) {
  // Passive discovery also changes native authorization. Keep it out of an explicit picker flow.
  return serialize(() => chooseCertificate(base, probeHealth, options))
}

async function chooseCertificate(
  base: string, probeHealth: ProbeHealth, { unfiltered = false, signal }: SelectionOptions = {}, automatic = false,
) {
  const server = httpsOrigin(base)
  if (!server) throw selectionError('https-required')
  if (signal?.aborted) throw selectionError('cancelled')
  const id = String(++selectionId)
  const native = certificate()
  const probe = new AbortController()
  const cancel = () => {
    probe.abort()
    void native.cancelSelection({ id }).catch(() => {})
  }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    if (unfiltered) return await native.select({ server, id, unfiltered: true })
    const timer = setTimeout(() => probe.abort(), PROBE_MS)
    const expired = new Promise<never>((_, reject) => {
      probe.signal.addEventListener('abort', () => reject(selectionError('probe-failed')), { once: true })
    })
    let reached = false
    try {
      await Promise.race([native.beginSelection({ server, id }), expired])
      try {
        await Promise.race([probeHealth(probe.signal), expired])
        reached = true
      } catch { /* The TLS callback can already have captured filters before fetch failed. */ }
    } finally {
      clearTimeout(timer)
      // Fetch resolves at the response headers. Stop reading before opening Android's picker.
      probe.abort()
    }
    if (signal?.aborted) throw selectionError('cancelled')
    return await native.select({ server, id, reached, ...(automatic ? { automatic } : {}) })
  } finally {
    signal?.removeEventListener('abort', cancel)
    cancel()
  }
}

export const clearClientCertificate = (url: string) => certificate().clear({ server: httpsOrigin(url) })

export function clientCertificateConnectionError(problem?: string) {
  const message = problem === 'unavailable'
    ? clientCertificateSelectionError()
    : t('Check the server address, TLS trust and client certificate, then try again.')
  return Object.assign(new Error(message), {
    code: 'client-certificate', status: 0,
  })
}

export function clientCertificateSelectionError() {
  return t('Install a valid client certificate in Android settings, then try again.')
}

let paired = ''
let transition = Promise.resolve()

// Keep discovery, pairing and disconnect from restoring an older authorization over a newer one.
function serialize<T>(run: () => Promise<T>) {
  const result = transition.then(run)
  transition = result.then(() => {}, () => {})
  return result
}

export async function restoreClientCertificateServer(base: string) {
  if (!clientCertificateAvailable()) return
  await serialize(async () => {
    paired = httpsOrigin(base)
    await certificate().activate({ server: paired, restored: true })
  }).catch(() => { /* The pairing and its local data must still open after a bridge failure. */ })
}

export function leaveClientCertificateServer(run: () => Promise<void>) {
  if (!clientCertificateAvailable()) return run()
  return serialize(async () => {
    await run()
    paired = ''
    await certificate().activate({ server: '', forget: true }).catch(() => {})
  })
}

export function withPairingCertificate<T>(base: string, run: () => Promise<T>, probeHealth?: ProbeHealth) {
  if (!clientCertificateAvailable()) return run()
  return serialize(async () => {
    const server = httpsOrigin(base)
    let completed = false
    try {
      await certificate().activate({ server, pairing: !!probeHealth }).catch(() => { throw clientCertificateConnectionError() })
      if (server && probeHealth) {
        // A person can take longer than a network request. Redeem only after KeyChain finishes.
        try { await chooseCertificate(base, probeHealth, undefined, true) }
        catch (error) {
          const cancelled = (error as { code?: string } | null)?.code === 'cancelled'
          throw clientCertificateConnectionError(cancelled ? undefined : 'unavailable')
        }
      }
      const result = await run()
      paired = server
      completed = true
      return result
    } finally {
      await certificate().activate({ server: paired, prune: completed }).catch(() => {})
    }
  })
}

// An isolated config read can discover ordinary HTTPS servers without priming the WebView's
// certificate cache. Different paired endpoints keep their live WebView authorization.
export async function probeWithClientCertificate<T>(
  base: string, current: () => boolean, run: () => Promise<T>, isolated?: () => Promise<T>,
) {
  if (!clientCertificateAvailable()) return run()
  const server = httpsOrigin(base)
  const differentPairing = () => paired !== '' && server !== '' && paired !== server
  if (!current()) return null
  const status = await clientCertificateStatus(base).catch(() => null)
  if (!current()) return null
  if (!status) return differentPairing() ? null : run()
  if (!status.configured) return differentPairing() ? isolated?.() ?? null : run()
  return serialize(async () => {
    if (!current() || differentPairing()) return null
    if (paired === server) return run()
    try {
      await certificate().activate({ server })
      return current() ? await run() : null
    } catch { return null }
    finally { await certificate().activate({ server: paired }).catch(() => {}) }
  })
}
