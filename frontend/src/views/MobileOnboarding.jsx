// Mobile build only, first launch: the choice useStore.boot() couldn't make on its own — keep
// everything on this device, or connect to a self-hosted openGym server instead. See
// lib/remote.js for the pairing flow this hands off to.
import { useState, useRef, useEffect } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { openLostAccess } from '../components/LostAccess.jsx'
import { t } from '../lib/i18n.js'
import BrandLogo from '../components/BrandLogo.jsx'
import LanguageChip from '../components/LanguageChip.jsx'
import { Button } from '../components/ui.jsx'
import { askAddDeviceData } from '../sheets.jsx'
import { normalizeServerUrl } from '../lib/remote.js'
import { loadCfAccess, saveCfAccess } from '../lib/cf-access.js'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.js'
import { useOfflineBuild } from '../lib/use-offline-build.js'
import { selectClientCertificate, serverConfig } from '../lib/api.js'
import { oidcOn, oidcLabel } from '../lib/oidc.js'
import {
  clearClientCertificate, clientCertificateAvailable, clientCertificateSelectionError,
  clientCertificateStatus, probeWithClientCertificate,
} from '../lib/client-certificate.ts'

// Whether the server being typed in offers sign-in with an identity provider, asked once the
// address has been still for a moment. null while unknown or when it offers none.
export function useServerProvider(url, { wait = 600, probe, certificateRevision = 0 } = {}) {
  const [provider, setProvider] = useState(null)
  useEffect(() => {
    setProvider(null)
    const base = normalizeServerUrl(url)
    if (!base) return
    let live = true
    // Best effort: no answer (or a server from before OIDC) leaves the pairing code as it was.
    const tm = setTimeout(() => {
      try {
        const answer = probe ? probe(base) : probeWithClientCertificate(
          base, () => live, () => serverConfig(base), () => serverConfig(base, { isolated: true }),
        )
        Promise.resolve(answer).then(cfg => { if (live && oidcOn(cfg)) setProvider({ base, label: oidcLabel(cfg) }) }, () => {})
      }
      catch { /* nothing to ask with */ }
    }, wait)
    return () => { live = false; clearTimeout(tm) }
  }, [url, certificateRevision])
  return provider
}

// A plain http:// server works (#428), but whatever the app sends, the pairing code and then its
// token, crosses the network readable. Said once under the field, not in the way: on a home
// network that is often a fine trade. localhost is the phone itself and needs no warning.
export function plainHttp(raw) {
  const base = /^\s*http:\/\//i.test(String(raw || '')) ? normalizeServerUrl(raw) : null
  if (!base) return false
  const host = new URL(base).hostname
  return !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(host)
}


// The sheet's slide-up (index.css @keyframes sheetup, .34s) plus a frame: a field focused before
// it lands has the keyboard reveal it at a position the sheet is about to leave.
export const SHEET_SETTLE_MS = 400

// `server`: the address the token is most likely for (the one being typed into ConnectSheet).
const openCfAccess = server => useUI.getState().openSheet(close => <CfAccessSheet close={close} server={server} />)

// A server behind Cloudflare Access (lib/cf-access.js): the service token that lets this phone
// through, entered before pairing because the pairing request has to get through as well. It is
// saved with the address of its server and only ever sent there, so the sheet asks for that
// address too and says it: a stored token shows the server it belongs to, not `server`.
export function CfAccessSheet({ close, server = '' }) {
  const [addr, setAddr] = useState(typeof server === 'string' ? server : '')
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [had, setHad] = useState(false)
  const [busy, setBusy] = useState(false)
  const addrRef = useRef(null)
  const onFocus = useSheetKeyboard(addrRef, true, { reveal: true })
  const origin = normalizeServerUrl(addr)
  useEffect(() => {
    loadCfAccess().then(c => { if (c && !c.unreadable) { setClientId(c.clientId); setClientSecret(c.clientSecret); setHad(true); if (c.origin) setAddr(c.origin) } })
  }, [])
  const save = async (id, secret) => {
    if (!!id.trim() !== !!secret.trim()) { useUI.getState().toast(t('Enter both the Client ID and the Client Secret')); return }
    if (id.trim() && !origin) { useUI.getState().toast(t('Enter the address of the server this token is for')); return }
    setBusy(true)
    try {
      const saved = await saveCfAccess({ clientId: id, clientSecret: secret, server: origin })
      close()
      useUI.getState().toast(saved ? t('Saved') : t('Removed'))
    } catch (e) { useUI.getState().toast(e.message || t('Could not save')) }
    finally { setBusy(false) }
  }
  return <div className="kb-lift">
    <h3>{t('Cloudflare Access')}</h3>
    <div className="muted small" style={{ marginBottom: 14 }}>
      {t('Only if your server is behind Cloudflare Access: the service token this phone sends with every request to it. Kept in this phone’s secure storage.')}
    </div>
    <input ref={addrRef} className="input" placeholder={t('Server address (e.g. gym.example.com)')} value={addr} aria-label={t('Server address (e.g. gym.example.com)')}
      onFocus={onFocus} onChange={e => setAddr(e.target.value)} autoCapitalize="none" autoCorrect="off" inputMode="url" />
    {origin && <div className="dim small" role="note" style={{ marginTop: 8, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
      {t('Sent only to {0}, never to another server.', new URL(origin).host)}
    </div>}
    <div style={{ height: 10 }} />
    <input className="input" placeholder="CF-Access-Client-Id" value={clientId} onFocus={onFocus}
      onChange={e => setClientId(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
    <div style={{ height: 10 }} />
    <input className="input" type="password" placeholder="CF-Access-Client-Secret" value={clientSecret} onFocus={onFocus}
      onChange={e => setClientSecret(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" />
    <div style={{ height: 12 }} />
    <Button variant="primary" onClick={() => save(clientId, clientSecret)} disabled={busy}>{t('Save')}</Button>
    {had && <>
      <div style={{ height: 10 }} />
      <Button icon="trash" onClick={() => save('', '')} disabled={busy}>{t('Remove')}</Button>
    </>}
  </div>
}

export function ClientCertificateSheet({ server, close, onChange }) {
  const [configured, setConfigured] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [unfiltered, setUnfiltered] = useState(false)
  const operation = useRef(null)
  useEffect(() => {
    let live = true
    setConfigured(null)
    setBusy(false)
    setError('')
    setUnfiltered(false)
    clientCertificateStatus(server).then(status => { if (live) setConfigured(status.configured) },
      () => { if (live) { setConfigured(false); setError(clientCertificateSelectionError()) } })
    return () => {
      live = false
      operation.current?.abort()
      operation.current = null
    }
  }, [server])
  const update = async ({ clear, withoutFilters } = {}) => {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setBusy(true)
    setError('')
    setUnfiltered(false)
    try {
      const status = await (clear ? clearClientCertificate(server) :
        selectClientCertificate(server, { unfiltered: !!withoutFilters, signal: controller.signal }))
      if (controller.signal.aborted) return
      setConfigured(status.configured)
      onChange?.()
    } catch (e) {
      if (controller.signal.aborted || e?.code === 'cancelled') return
      if (e?.code === 'no-challenge' || e?.code === 'probe-failed') {
        setUnfiltered(true)
        setError(e.code === 'no-challenge'
          ? t('No live client certificate requirements were received.')
          : t('Couldn’t read this server’s client certificate requirements. Check the HTTPS address and try again.'))
      } else if (e?.code === 'no-selection') {
        setError(t('No certificate was chosen. Check that Android has a certificate this server accepts.'))
      } else if (e?.code === 'save-failed') {
        setError(t('Could not save'))
      } else setError(clientCertificateSelectionError())
    } finally {
      if (operation.current === controller) {
        operation.current = null
        setBusy(false)
      }
    }
  }
  return <div>
    <h3>{t('Client certificate (mTLS)')}</h3>
    <div className="muted small" style={{ marginBottom: 14, overflowWrap: 'anywhere' }}>
      {t('Sent only to {0}, never to another server.', new URL(server).host)}
    </div>
    {configured !== null && <div className="small" role="status" style={{ marginBottom: 12 }}>
      {configured ? t('Client certificate selected') : t('No client certificate selected')}
    </div>}
    {error && <div className="small" role="alert" style={{ color: 'var(--red)', marginBottom: 12 }}>{error}</div>}
    <Button icon="key" variant="primary" onClick={() => update()} disabled={busy || configured === null}>
      {busy ? t('Connecting…') : configured ? t('Change client certificate') : t('Select client certificate')}
    </Button>
    {unfiltered && <Button icon="key" onClick={() => update({ withoutFilters: true })} disabled={busy}>
      {t('Choose without server filters')}
    </Button>}
    {configured && <Button icon="trash" onClick={() => update({ clear: true })} disabled={busy}>{t('Clear client certificate')}</Button>}
    <Button variant="ghost" onClick={close} disabled={busy}>{t('Done')}</Button>
  </div>
}

// `again`: a phone whose server stopped accepting it (components/ServerSync.jsx pairAgain) — the
// address it had is filled in when it still has one, so only the new code is left to type, and
// the sheet says that what the phone kept is merged, not replaced.
export function ConnectSheet({ close, lock, initialUrl = '', again = false }) {
  const { connectToServer, connectWithProvider } = useStore()
  const [url, setUrl] = useState(initialUrl)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  // Why the last try failed, under the fields: a toast is gone in two seconds, too soon to read
  // "the server was reached but refused the app's request" and act on it (#329).
  const [error, setError] = useState('')
  const [certificateChoice, setCertificateChoice] = useState(false)
  const [certificateRevision, setCertificateRevision] = useState(0)
  const ref = useRef(null)
  const codeRef = useRef(null)
  // The sheet stands on the keyboard and scrolls the focused field into view itself (index.css
  // .kb-lift). On iOS the code field went out of sight above the screen (TestFlight build 26):
  // the sheet sat at the bottom under the keys, so WebKit scrolled the pinned page to reach the
  // field, and the first focus came 250 ms into the sheet's 340 ms slide-up, measured on a
  // sheet still moving. The autofocus now waits for the sheet to land.
  const onFocus = useSheetKeyboard(ref, true, { reveal: true })
  useEffect(() => {
    const tm = setTimeout(() => (initialUrl ? codeRef : ref).current?.focus(), SHEET_SETTLE_MS)
    return () => clearTimeout(tm)
  }, [])
  const go = async options => {
    if (!url.trim() || !code.trim()) { useUI.getState().toast(t('Enter your server address and the code')); return }
    lock?.(true)
    setBusy(true)
    setError('')
    setCertificateChoice(false)
    try {
      await connectToServer(url.trim(), code.trim(), askAddDeviceData, options)
      close()
      useUI.getState().toast(t('Connected'))
    }
    catch (e) {
      setCertificateChoice(e?.code === 'certificate-choice')
      setError(e.message || t('Could not connect'))
    }
    finally { setBusy(false); lock?.(false) }
  }
  const provider = useServerProvider(url, { certificateRevision })
  const openCertificate = () => {
    const server = normalizeServerUrl(url)
    if (!server?.startsWith('https://')) { setError(t('Enter an HTTPS server address first.')); return }
    setError('')
    useUI.getState().openSheet(done => <ClientCertificateSheet close={done} server={server}
      onChange={() => { setCertificateChoice(false); setCertificateRevision(n => n + 1) }} />, { locked: true })
  }
  const viaProvider = async () => {
    lock?.(true)
    setBusy(true)
    setError('')
    try { await connectWithProvider(provider.base, provider.label, askAddDeviceData); close(); useUI.getState().toast(t('Connected')) }
    catch (e) { if (e?.code !== 'cancelled') setError(e.message || t('Could not connect')) }
    finally { setBusy(false); lock?.(false) }
  }
  return <div className="kb-lift">
    <h3>{again ? t('Pair again') : t('Connect to my server')}</h3>
    <div className="muted small" style={{ marginBottom: 14 }}>
      {again
        ? t('Open Settings → Account → “Pair the mobile app” on your openGym site in a browser and enter the new code shown there. What this phone kept is merged into your account.')
        : t('Open Settings → Account → “Pair the mobile app” on the openGym site you’re already signed into, then enter its address and the code shown there.')}
    </div>
    <input ref={ref} className="input" placeholder={t('Server address (e.g. gym.example.com)')} value={url} disabled={busy}
      onFocus={onFocus} onChange={e => { setError(''); setCertificateChoice(false); setUrl(e.target.value) }} autoCapitalize="none" autoCorrect="off" inputMode="url" />
    {plainHttp(url) && <div className="dim small" role="note" style={{ marginTop: 8, lineHeight: 1.45 }}>
      {t('Plain http:// isn’t encrypted. Fine on your home network, but use https:// if your server is reachable from the internet.')}
    </div>}
    {/* The server signs people in with its identity provider: that, in the phone's own browser,
        instead of a code from a browser that is already signed in. */}
    {provider && <>
      <div style={{ height: 12 }} />
      <Button variant="primary" icon="shield" onClick={viaProvider} disabled={busy}>{t('Sign in with {0}', provider.label)}</Button>
      <div className="dim small" style={{ margin: '12px 0 2px', textAlign: 'center' }}>{t('or use a pairing code')}</div>
    </>}
    <div style={{ height: 10 }} />
    <input ref={codeRef} className="input" placeholder={t('Pairing code')} maxLength={8} value={code} disabled={busy}
      onFocus={onFocus} onChange={e => setCode(e.target.value.toUpperCase())} style={{ letterSpacing: '.14em', fontWeight: 600, textAlign: 'center' }} />
    {error && <div className="small" role="alert" style={{ color: 'var(--red)', marginTop: 10, lineHeight: 1.45, overflowWrap: 'anywhere' }}>{error}</div>}
    <div style={{ height: 12 }} />
    <Button variant={provider ? undefined : 'primary'} onClick={() => certificateChoice ? openCertificate() : go()} disabled={busy}>
      {busy ? t('Connecting…') : certificateChoice ? t('Select client certificate') : t('Connect')}
    </Button>
    {certificateChoice && <Button onClick={() => go({ allowWithoutCertificate: true })} disabled={busy}>{t('Continue')}</Button>}
    <div style={{ height: 10 }} />
    <Button icon="key" onClick={() => openCfAccess(normalizeServerUrl(url) || '')} disabled={busy}>{t('Cloudflare Access')}</Button>
    {clientCertificateAvailable() && <Button icon="key" onClick={openCertificate} disabled={busy}>{t('Client certificate (mTLS)')}</Button>}
    <Button variant="ghost" className="dim" onClick={openLostAccess} disabled={busy}>{t('Lost access?')}</Button>
  </div>
}

export default function MobileOnboarding() {
  const { chooseLocalMode } = useStore()
  const chooseLocal = () => chooseLocalMode().catch(() => useUI.getState().toast(t('Could not save')))
  // openGym Offline (lib/build-caps.js): there is no server to connect to, so one way in.
  const offline = useOfflineBuild()
  const head = <>
    {/* #1037: the language before anything else, in the corner where it stays out of the way. */}
    <LanguageChip />
    {/* The official lockup (assets/logo), not an icon from the app's set. */}
    <h1 style={{ margin: '0 0 10px', display: 'flex', justifyContent: 'center' }}><BrandLogo size={36} /></h1>
  </>
  const wrap = { display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: '78vh', textAlign: 'center' }
  const openConnection = () => {
    const sheet = useUI.getState().openSheet(close => <ConnectSheet close={close} lock={value => sheet.lock(value)} />)
  }
  return (
    <div className="narrow" style={wrap}>
      {head}
      {offline ? <>
        <div className="muted" style={{ marginBottom: 34 }}>{t('openGym Offline has no internet permission. Your training stays on this phone, full stop.')}</div>
        <Button variant="primary" icon="lock" onClick={chooseLocal}>{t('Let’s go')}</Button>
        <div className="dim small" style={{ marginTop: 26, lineHeight: 1.5 }}>
          {t('Back it up now and then in Settings, Data & backup. A file on your phone is the only copy there is.')}
        </div>
      </> : <>
      <div className="muted" style={{ marginBottom: 34 }}>{t('How do you want to use openGym?')}</div>
      <Button variant="primary" icon="lock" onClick={chooseLocal}>{t('Use on this device')}</Button>
      <div style={{ height: 10 }} />
      <Button icon="cloud" onClick={openConnection}>{t('Connect to my server')}</Button>
      <div className="dim small" style={{ marginTop: 26, lineHeight: 1.5 }}>
        {t('Local keeps everything on this phone. Connecting syncs to your own openGym server instead. You can switch later in Settings.')}
      </div>
      <div style={{ height: 18 }} />
      <Button icon="gear" onClick={() => openCfAccess()}>{t('Connection settings')}</Button>
      </>}
    </div>
  )
}
