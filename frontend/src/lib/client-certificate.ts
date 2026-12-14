import { Capacitor, registerPlugin } from '@capacitor/core'
import { MOBILE, removeDeletedPairing, retireCertificateRevocation, saveRemoteFile } from './mobile.js'
import { uid } from './format.ts'
import { t } from './i18n-core.ts'

type CertificateStatus = {
  configured: boolean
  authorized: boolean
  challenged?: boolean
  problem?: string
}
type Options = { server: string, forget?: boolean, prune?: boolean }
type Selection = {
  server: string, id: string, unfiltered?: boolean, reached?: boolean, automatic?: boolean,
  healthy?: boolean, allowWithoutCertificate?: boolean, preserveSelection?: boolean,
}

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

const onAndroid = () => MOBILE && Capacitor.getPlatform() === 'android' && Capacitor.isNativePlatform()
export const clientCertificateAvailable = () => onAndroid() && !!Capacitor.isPluginAvailable?.('ClientCertificate')

function httpOrigin(url: string) {
  try {
    const parsed = new URL(url)
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password) return parsed.origin
  } catch { /* Ignore unparseable server addresses. */ }
  return ''
}

function httpsOrigin(url: string) {
  const origin = httpOrigin(url)
  return origin.startsWith('https://') ? origin : ''
}

const noCertificate: CertificateStatus = { configured: false, authorized: false }
export async function clientCertificateStatus(url: string) {
  const server = httpsOrigin(url)
  return server && clientCertificateAvailable() ? certificate().status({ server }) : noCertificate
}

const PROBE_MS = 5000
const REVOCATION_MS = 5000
let selectionId = 0
const selectionError = (code: string) => Object.assign(new Error(code), { code })

type SelectionOptions = { unfiltered?: boolean, signal?: AbortSignal }
type ProbeHealth = (signal: AbortSignal) => Promise<Response>
type PairingProbe = { webView: ProbeHealth, withoutCertificate: (signal: AbortSignal) => Promise<boolean>, allowWithoutCertificate?: boolean }

async function withinProbeBudget<T>(run: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal) {
  if (signal?.aborted) throw selectionError('cancelled')
  const probe = new AbortController()
  const abort = () => probe.abort()
  const expired = new Promise<never>((_, reject) => {
    probe.signal.addEventListener('abort', () => reject(selectionError(signal?.aborted ? 'cancelled' : 'probe-failed')), { once: true })
  })
  const timer = setTimeout(abort, PROBE_MS)
  signal?.addEventListener('abort', abort, { once: true })
  try { return await Promise.race([run(probe.signal), expired]) }
  finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    abort()
  }
}

export function chooseClientCertificate(base: string, probeHealth: ProbeHealth, options?: SelectionOptions) {
  // Passive discovery also changes native authorization. Keep it out of an explicit picker flow.
  return serialize(async () => {
    await revokeCertificates().catch(() => { throw selectionError('unavailable') })
    return chooseCertificate(base, probeHealth, options)
  })
}

async function chooseCertificate(
  base: string, probeHealth: ProbeHealth, { unfiltered = false, signal }: SelectionOptions = {},
  pairingProbe?: PairingProbe,
) {
  const server = httpsOrigin(base)
  if (!server) throw selectionError('https-required')
  if (signal?.aborted) throw selectionError('cancelled')
  const id = String(++selectionId)
  const native = certificate()
  const automatic = !!pairingProbe
  let cancellation: Promise<void> | undefined
  let rejectSelection: ((reason: Error) => void) | undefined
  const cancel = () => cancellation ??= native.cancelSelection({ id }).catch(() => {})
  const abort = () => {
    void cancel()
    rejectSelection?.(selectionError('cancelled'))
  }
  const select = async (options: Selection) => {
    const pending = native.select(options)
    const status = signal ? await Promise.race([pending, new Promise<never>((_, reject) => { rejectSelection = reject })]) : await pending
    if (signal?.aborted) throw selectionError('cancelled')
    return status
  }
  signal?.addEventListener('abort', abort, { once: true })
  try {
    if (unfiltered) return await select({ server, id, unfiltered: true })
    let begun = false
    let reached = false
    let healthy = false
    try {
      healthy = await withinProbeBudget(async probe => {
        await native.beginSelection({ server, id })
        if (probe.aborted) return false
        begun = true
        const response = await probeHealth(probe)
        if (probe.aborted) return false
        reached = true
        if (!automatic || !response.ok) return false
        const health: unknown = await response.json()
        return health !== null && typeof health === 'object' && 'ok' in health && health.ok === true
      }, signal)
    } catch (error) {
      if (!begun) throw error
      // The TLS callback can capture filters before Fetch returns or fails.
    }
    if (pairingProbe && !signal?.aborted) {
      // Even if WebView health stalls, the proxy may accept a certificate-free request.
      // A readable GET also cannot predict whether CORS will allow redemption's POST.
      const confirmed = await withinProbeBudget(pairingProbe.withoutCertificate, signal).catch(() => false)
      healthy ||= confirmed
    }
    if (signal?.aborted) throw selectionError('cancelled')
    return await select({ server, id, reached, ...(pairingProbe ? {
      automatic, healthy, preserveSelection: server === paired, allowWithoutCertificate: pairingProbe.allowWithoutCertificate === true,
    } : {}) })
  } catch (error) {
    if (signal?.aborted) throw selectionError('cancelled')
    throw error
  } finally {
    signal?.removeEventListener('abort', abort)
    // Native retires this selection before another transition can use the bridge. Its select
    // reply can still be waiting for a staged write or a WebView cache callback.
    if (signal?.aborted) await cancel()
    else void cancel()
  }
}

export const clearClientCertificate = (url: string) => certificate().clear({ server: httpsOrigin(url) })

export function clientCertificateConnectionError(problem?: string) {
  const message = problem === 'save-failed' ? t('Could not save') : problem === 'unavailable'
    ? clientCertificateSelectionError()
    : t('Check the server address, TLS trust and client certificate, then try again.')
  return Object.assign(new Error(message), {
    code: 'client-certificate', status: 0,
  })
}

export function clientCertificateSelectionError() {
  return t('Install a valid client certificate in Android settings, then try again.')
}

type LocalPairing = { mode: 'local', certificateRevocationId?: string }

let paired = ''
let revocationPending: LocalPairing | null = null
let transition = Promise.resolve()

// Keep discovery, pairing and disconnect from restoring an older authorization over a newer one.
function serialize<T>(run: () => Promise<T>) {
  const result = transition.then(run)
  transition = result.then(() => {}, () => {})
  return result
}

async function revokeCertificates() {
  if (!revocationPending) return
  if (!clientCertificateAvailable()) throw clientCertificateConnectionError()
  const { certificateRevocationId } = revocationPending
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      certificate().activate({ server: '', forget: true }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(clientCertificateConnectionError()), REVOCATION_MS) }),
    ])
    revocationPending = null
    // The credentials are gone. Keep loading even if marker retirement stalls; Android
    // only clears the same marker, and a failed write leaves it for the next startup.
    void retireCertificateRevocation(certificateRevocationId).catch(() => {})
  } finally { clearTimeout(timer) }
}

export async function restoreClientCertificateServer(base: string, pending = false, local: LocalPairing = { mode: 'local' }) {
  if (!onAndroid()) return
  await serialize(async () => {
    if (pending) revocationPending = local
    if (revocationPending) {
      paired = ''
      await revokeCertificates()
      return
    }
    if (!clientCertificateAvailable()) return
    paired = httpsOrigin(base)
    await certificate().activate({ server: paired })
  }).catch(() => { /* The pairing and its local data must still open after a bridge failure. */ })
}

export function leaveClientCertificateServer({ deleted, onSaved }: { deleted?: boolean, onSaved?: () => Promise<void> } = {}) {
  return serialize(async () => {
    const local: LocalPairing = { mode: 'local' }
    // Keep the live alias until the local decision is saved. The marker also blocks
    // background use of the alias if the bridge cannot revoke it now.
    const revoke = onAndroid() && (clientCertificateAvailable() || !!revocationPending || !!paired)
    const record = revoke
      ? { ...local, certificateRevocationId: globalThis.crypto?.randomUUID?.() || uid(), certificateRevocationPending: true }
      : local
    if (!(await saveRemoteFile(record))) {
      if (!deleted) throw revoke ? clientCertificateConnectionError() : new Error(t('Could not save'))
      await removeDeletedPairing().catch(() => { /* Still clear the live credentials. */ })
    }
    if (!revoke) return onSaved?.()
    paired = ''
    revocationPending = record
    await Promise.all([
      onSaved?.(),
      revokeCertificates().catch(() => { /* Keep the saved marker for retry. */ }),
    ])
  })
}

export function withPairingCertificate<T>(base: string, run: () => Promise<T>, probe: PairingProbe) {
  if (!clientCertificateAvailable()) return revocationPending ? Promise.reject(clientCertificateConnectionError()) : run()
  return serialize(async () => {
    const server = httpsOrigin(base)
    let completed = false
    await revokeCertificates().catch(() => { throw clientCertificateConnectionError() })
    try {
      await certificate().activate({ server }).catch(() => { throw clientCertificateConnectionError() })
      if (server) {
        // A person can take longer than a network request. Redeem only after KeyChain finishes.
        try { await chooseCertificate(base, probe.webView, undefined, probe) }
        catch (error) {
          const code = (error as { code?: string } | null)?.code
          if (code === 'certificate-choice') {
            throw Object.assign(new Error(t('No client certificate selected')), { code, status: 0 })
          }
          if (code === 'certificate-change' || code === 'certificate-select') {
            const message = code === 'certificate-change' ? t('Change client certificate') : t('Select client certificate')
            throw Object.assign(new Error(message), { code: 'client-certificate', status: 0 })
          }
          // A URL accepted by the WebView can still be outside Android's certificate parser.
          // In that case the server can answer the ordinary HTTPS pairing request itself.
          if (code !== 'https-required') {
            throw clientCertificateConnectionError(code === 'cancelled' || code === 'save-failed' ? code : 'unavailable')
          }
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
  if (!clientCertificateAvailable()) return revocationPending ? null : run()
  const origin = httpOrigin(base)
  const differentPairing = () => paired !== '' && origin !== '' && paired !== origin
  if (!current()) return null
  if (revocationPending) {
    try { await serialize(revokeCertificates) } catch { return null }
    if (!current()) return null
  }
  const status = await clientCertificateStatus(base).catch(() => null)
  if (!current() || revocationPending) return null
  if (!status) return differentPairing() ? null : run()
  if (!status.configured) return differentPairing() ? isolated?.() ?? null : run()
  const server = httpsOrigin(base)
  return serialize(async () => {
    if (!current() || revocationPending || differentPairing()) return null
    if (paired === server) return run()
    try {
      await certificate().activate({ server })
      return current() ? await run() : null
    } catch { return null }
    finally { await certificate().activate({ server: paired }).catch(() => {}) }
  })
}
