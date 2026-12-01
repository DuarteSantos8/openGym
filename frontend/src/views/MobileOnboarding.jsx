// Mobile build only, first launch: the choice useStore.boot() couldn't make on its own — keep
// everything on this device, or connect to a self-hosted openGym server instead. See
// lib/remote.js for the pairing flow this hands off to.
import { useState, useRef, useEffect } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { openLostAccess } from '../components/LostAccess.jsx'
import { t } from '../lib/i18n.js'
import Icon from '../components/Icon.jsx'
import '../road.css'
import { Button } from '../components/ui.jsx'
import { askAddDeviceData } from '../sheets.jsx'
import { normalizeServerUrl } from '../lib/remote.js'
import { BRAND } from '../lib/police/brand.js'
import BadgeLogo from '../components/BadgeLogo.jsx'
import '../police.css'
import { loadCfAccess, saveCfAccess } from '../lib/cf-access.js'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.js'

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
    loadCfAccess().then(c => { if (c) { setClientId(c.clientId); setClientSecret(c.clientSecret); setHad(true); if (c.origin) setAddr(c.origin) } })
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

// `again`: a phone whose server stopped accepting it (components/ServerSync.jsx pairAgain) — the
// address it had is filled in when it still has one, so only the new code is left to type, and
// the sheet says that what the phone kept is merged, not replaced.
export function ConnectSheet({ close, initialUrl = '', again = false }) {
  const { connectToServer } = useStore()
  const [url, setUrl] = useState(initialUrl)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  // Why the last try failed, under the fields: a toast is gone in two seconds, too soon to read
  // "the server was reached but refused the app's request" and act on it (#329).
  const [error, setError] = useState('')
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
  const go = async () => {
    if (!url.trim() || !code.trim()) { useUI.getState().toast(t('Enter your server address and the code')); return }
    setBusy(true)
    setError('')
    try { await connectToServer(url.trim(), code.trim(), askAddDeviceData); close(); useUI.getState().toast(t('Connected')) }
    catch (e) { setError(e.message || t('Could not connect')) }
    finally { setBusy(false) }
  }
  return <div className="kb-lift">
    <h3>{again ? t('Pair again') : t('Connect to my server')}</h3>
    <div className="muted small" style={{ marginBottom: 14 }}>
      {again
        ? t('Open Settings → Account → “Pair the mobile app” on your openGym site in a browser and enter the new code shown there. What this phone kept is merged into your account.')
        : t('Open Settings → Account → “Pair the mobile app” on the openGym site you’re already signed into, then enter its address and the code shown there.')}
    </div>
    <input ref={ref} className="input" placeholder={t('Server address (e.g. gym.example.com)')} value={url}
      onFocus={onFocus} onChange={e => setUrl(e.target.value)} autoCapitalize="none" autoCorrect="off" inputMode="url" />
    {plainHttp(url) && <div className="dim small" role="note" style={{ marginTop: 8, lineHeight: 1.45 }}>
      {t('Plain http:// isn’t encrypted. Fine on your home network, but use https:// if your server is reachable from the internet.')}
    </div>}
    <div style={{ height: 10 }} />
    <input ref={codeRef} className="input" placeholder={t('Pairing code')} maxLength={8} value={code}
      onFocus={onFocus} onChange={e => setCode(e.target.value.toUpperCase())} style={{ letterSpacing: '.14em', fontWeight: 600, textAlign: 'center' }} />
    {error && <div className="small" role="alert" style={{ color: 'var(--red)', marginTop: 10, lineHeight: 1.45, overflowWrap: 'anywhere' }}>{error}</div>}
    <div style={{ height: 12 }} />
    <Button variant="primary" onClick={go} disabled={busy}>{busy ? t('Connecting…') : t('Connect')}</Button>
    <div style={{ height: 10 }} />
    <Button icon="key" onClick={() => openCfAccess(normalizeServerUrl(url) || '')} disabled={busy}>{t('Cloudflare Access')}</Button>
    <Button variant="ghost" className="dim" onClick={openLostAccess} disabled={busy}>{t('Lost access?')}</Button>
  </div>
}

// BadgeFit's phone app: straight to its own server (lib/police/brand.js), the shield instead of
// the dumbbell. The code comes from the website: sign in there (Google, Apple or a password),
// then Settings → Account → Pair the mobile app.
// Apple's logo, as on the website's sign-in (views/Login.jsx).
const APPLE_LOGO = 'M16.4 12.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9s-2-.9-3.4-.9C5.9 6.8 4.2 7.8 3.3 9.5c-1.9 3.3-.5 8.1 1.4 10.8.9 1.3 2 2.8 3.4 2.7 1.4-.1 1.9-.9 3.5-.9s2.1.9 3.5.9c1.5 0 2.4-1.3 3.3-2.6 1-1.5 1.5-3 1.5-3-.1 0-2.9-1.1-3-4.8ZM13.8 4.9c.7-.9 1.3-2.2 1.1-3.4-1.1 0-2.4.7-3.2 1.6-.7.8-1.3 2.1-1.1 3.3 1.2.1 2.5-.6 3.2-1.5Z'

function BadgeFitOnboarding() {
  const { chooseLocalMode, connectToServer } = useStore()
  const [busy, setBusy] = useState(false)
  // Came here from inside the app (Sign in on Home or in Settings), with a guest's training on it.
  const returning = useStore(s => !!(s.S?.police?.level || (s.S?.workouts || []).length))
  // Sign in on the website (Google, Apple or a password), which hands the code back through a
  // badgefit://pair?code=... link (views/LinkApp.jsx): nothing to type.
  const gone = useRef(false)
  const got = async url => {
    const m = /^badgefit:\/\/pair\/?\?(?:.*&)?code=([A-Za-z0-9]+)/.exec(String(url || ''))
    if (!m || gone.current) return
    setBusy(true)
    try { await connectToServer(BRAND.server, m[1].toUpperCase(), askAddDeviceData); useUI.getState().toast('Signed in') }
    catch (e) { useUI.getState().toast(e?.message || 'Could not link the app. Try again.') }
    finally { if (!gone.current) setBusy(false) }
  }
  // The sign-in sheet over the app (the iPhone's own, WebAuthPlugin.swift): it shows the website's
  // link page and closes by itself with the link. Where there is no such sheet, the browser opens
  // and the link comes back through appUrlOpen below.
  // Which one-tap sign-ins the BadgeFit server offers (Google, Apple): asked once, here.
  const [social, setSocial] = useState([])
  // Apple's own sheet (Face ID) on the iPhone, when the server takes its token (AppleSignInPlugin).
  const [appleNative, setAppleNative] = useState(false)
  useEffect(() => {
    let live = true
    fetch(`https://${BRAND.server}/api/config`).then(r => r.json()).then(async c => {
      if (!live) return
      if (Array.isArray(c?.social)) setSocial(c.social)
      if (c?.appleNative) {
        const { Capacitor } = await import('@capacitor/core')
        if (live && Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('AppleSignIn')) setAppleNative(true)
      }
    }).catch(() => {})
    return () => { live = false }
  }, [])
  const appleSignIn = async () => {
    if (busy) return
    setBusy(true)
    try {
      const base = `https://${BRAND.server}`
      const { nonce } = await (await fetch(base + '/api/auth/apple/nonce')).json()
      const { registerPlugin } = await import('@capacitor/core')
      const r = await registerPlugin('AppleSignIn').signIn({ nonce })
      const res = await fetch(base + '/api/auth/apple/native', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nonce, idToken: r.idToken, name: r.givenName || '' }) })
      const out = await res.json().catch(() => ({}))
      if (!res.ok || !out.code) throw new Error(out.code === 'disabled' ? 'This account has been disabled.' : 'Sign in with Apple did not work. Try again.')
      await connectToServer(BRAND.server, out.code, askAddDeviceData)
      useUI.getState().toast('Signed in')
    } catch (e) {
      if (e?.code !== 'cancelled') useUI.getState().toast(e?.message && !/^The operation/.test(e.message) ? e.message : 'Sign in with Apple did not work. Try again.')
    } finally { if (!gone.current) setBusy(false) }
  }
  const signIn = async via => {
    const link = `https://${BRAND.server}/#/link-app` + (typeof via === 'string' ? '?with=' + via : '')
    try {
      const { registerPlugin } = await import('@capacitor/core')
      const r = await registerPlugin('WebAuth').start({ url: link, scheme: 'badgefit' })
      if (r?.url) got(r.url)
    } catch (e) {
      if (e?.code === 'cancelled') return
      window.open(link, '_blank', 'noopener')
    }
  }
  useEffect(() => {
    let off = null
    gone.current = false
    import('@capacitor/app').then(({ App }) => {
      App.getLaunchUrl?.().then(r => { if (r?.url) got(r.url) }).catch(() => {})
      Promise.resolve(App.addListener('appUrlOpen', e => { if (e?.url) got(e.url) })).then(h => { if (gone.current) h?.remove?.(); else off = h })
    }).catch(() => {})
    return () => { gone.current = true; off?.remove?.() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [taps, setTaps] = useState(0)
  // First time here: ▶ goes straight in (Hayden's four questions, components/Welcome.jsx), no
  // account first. The sign-in buttons are one tap away under "I have an account"; signing up
  // later keeps everything done as a guest. Back from inside the app (to sign in), they show.
  const [accounts, setAccounts] = useState(false)
  const wrap = { display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: '78vh', textAlign: 'center' }
  if (!returning && !accounts) return <div className="narrow" style={wrap}>
    <div style={{ display: 'flex', justifyContent: 'center' }} onClick={() => setTaps(n => n + 1)}><BadgeLogo size={84} /></div>
    <h1 className="t-large bf-word" style={{ fontWeight: 800, margin: '10px 0 4px' }}>Badge<span>Fit</span></h1>
    <div className="muted" style={{ marginBottom: 30 }}>{BRAND.tagline}</div>
    <div style={{ display: 'flex', justifyContent: 'center' }}><button type="button" className="wl-go" disabled={busy} onClick={() => chooseLocalMode()} aria-label="Start"><Icon name="play" /></button></div>
    <div style={{ height: 34 }} />
    <button className="ls-guest" disabled={busy} onClick={() => setAccounts(true)}>I have an account</button>
  </div>
  return <div className="narrow" style={wrap}>
    {/* Five taps on the shield bring back Log in (older password accounts, testers). */}
    <div style={{ display: 'flex', justifyContent: 'center' }} onClick={() => setTaps(n => n + 1)}><BadgeLogo size={84} /></div>
    <h1 className="t-large bf-word" style={{ fontWeight: 800, margin: '10px 0 4px' }}>Badge<span>Fit</span></h1>
    <div className="muted" style={{ marginBottom: 26 }}>{BRAND.tagline}</div>
    {appleNative
      ? <><button className="ls-btn ls-apple" onClick={appleSignIn} disabled={busy}><svg className="ls-apple-i" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d={APPLE_LOGO} /></svg> Continue with Apple</button><div style={{ height: 10 }} /></>
      : social.includes('apple') && <><Button variant="primary" onClick={() => signIn('apple')} disabled={busy}> Continue with Apple</Button><div style={{ height: 10 }} /></>}
    {social.includes('google') && <><Button variant="primary" onClick={() => signIn('google')} disabled={busy}>Continue with Google</Button><div style={{ height: 10 }} /></>}
    {/* Members sign in with Google (or Apple): no BadgeFit password of their own. Log in only
        when neither is offered here, or after five taps on the shield. */}
    {((!social.length && !appleNative) || taps >= 5) && <Button variant={social.length || appleNative ? undefined : 'primary'} onClick={() => signIn()} disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</Button>}
    <div style={{ height: 28 }} />
    <button className="ls-guest" disabled={busy} onClick={() => (returning ? useStore.setState({ needsMobileOnboarding: false }) : setAccounts(false))} aria-label={returning ? 'Not now' : 'Back'}>{returning ? 'Not now' : <Icon name="chevronLeft" />}</button>
  </div>
}

export default function MobileOnboarding() {
  const { chooseLocalMode } = useStore()
  if (BRAND.server) return <BadgeFitOnboarding />
  const head = <>
    <div style={{ fontSize: 54, display: 'flex', justifyContent: 'center', color: 'var(--acc-ink)' }}><Icon name="dumbbell" /></div>
    <h1 className="t-large" style={{ fontWeight: 700, margin: '10px 0 4px' }}>openGym</h1>
  </>
  const wrap = { display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: '78vh', textAlign: 'center' }
  return (
    <div className="narrow" style={wrap}>
      {head}
      <div className="muted" style={{ marginBottom: 34 }}>{t('How do you want to use openGym?')}</div>
      <Button variant="primary" icon="lock" onClick={() => chooseLocalMode()}>{t('Use on this device')}</Button>
      <div style={{ height: 10 }} />
      <Button icon="cloud" onClick={() => useUI.getState().openSheet(close => <ConnectSheet close={close} />)}>{t('Connect to my server')}</Button>
      <div className="dim small" style={{ marginTop: 26, lineHeight: 1.5 }}>
        {t('Local keeps everything on this phone. Connecting syncs to your own openGym server instead. You can switch later in Settings.')}
      </div>
      <div style={{ height: 18 }} />
      <Button icon="gear" onClick={() => openCfAccess()}>{t('Connection settings')}</Button>
    </div>
  )
}
