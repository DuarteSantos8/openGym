import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { webauthnOK, passkeyLogin, passkeyRegister, passkeyError, bio } from '../lib/api.js'
import { hasData } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { DEMO, REPO } from '../lib/demo.js'
import { guestAllowed } from '../lib/guest.js'
import { Suspense, lazy, useState, useRef, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import BrandLogo from '../components/BrandLogo.jsx'
import { Button, Segmented } from '../components/ui.jsx'
import { askAddDeviceData } from '../sheets.jsx'
import { passwordOn, PasswordRegisterForm, openPasswordSignIn } from '../components/PasswordAuth.jsx'
import { openDeviceLinkRedeem } from '../components/Passkeys.jsx'
import { openLostAccess } from '../components/LostAccess.jsx'
import { oidcWebOn, oidcOnly, oidcLabel, startWebSignIn, oidcArrival, clearOidcArrival, oidcErrorText } from '../lib/oidc.js'
import { isCloud } from '../lib/edition.js'
import { AgeQuestion, AgePage, YoungNoAccount } from '../components/AgeQuestion.jsx'
import { APP_NAME } from '../lib/brand.js'
import './first-screen.css'

// The hosted service's legal pages are linked from its first screen (views/cloud/LegalLinks.jsx).
const LegalLinks = import.meta.env.VITE_EDITION === 'cloud' && import.meta.env.VITE_LEGAL_EFFECTIVE ? lazy(() => import('./cloud/LegalLinks.jsx')) : null

function RegisterSheet({ close }) {
  const { setUser, pushState, pullState, loadConfig } = useStore()
  const config = useStore(s => s.config)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const inviteOnly = !!config?.invite_only
  // A password is offered only where the instance allows it (#118), and is the only choice in a
  // browser that cannot make a passkey. Where both work, the passkey stays the first one.
  const pwOn = passwordOn(config)
  const [how, setHow] = useState(webauthnOK() ? 'passkey' : 'password')
  const ref = useRef(null)
  useEffect(() => { setTimeout(() => ref.current?.focus(), 250) }, [])
  // Boot already fetched this; retry here only if that attempt failed, so the invite field still
  // appears on an instance whose config arrived late rather than never.
  useEffect(() => { loadConfig() }, [loadConfig])
  const go = async () => {
    const n = name.trim()
    if (!n) { useUI.getState().toast(t('Enter a name')); return }
    if (inviteOnly && !code.trim()) { useUI.getState().toast(t('An invite code is required')); return }
    try {
      const u = await passkeyRegister(n, code.trim())
      // The age answered for "Create new profile" goes into this new account, and only it.
      setUser(u); useStore.getState().startAgeCarry(u.id); close()
      if (hasData(useStore.getState().S)) { await pushState(); useUI.getState().toast(t('Profile created, and this device’s data moved into it')) }
      else { await pullState(); useUI.getState().toast(t('Welcome, {0}', u.name)) }
    } catch (e) { if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') useUI.getState().toast(passkeyError(e, t('Registration failed'))) }
    finally { useStore.getState().finishAgeCarry() }
  }
  const choose = pwOn && webauthnOK() && <>
    <Segmented options={[{ value: 'passkey', label: t('Passkey'), icon: 'fingerprint' }, { value: 'password', label: t('Password'), icon: 'key' }]}
      value={how} onChange={setHow} />
    <div style={{ height: 12 }} />
  </>
  if (pwOn && how === 'password') return <>
    <h3>{t('Create your profile')}</h3>
    {choose}
    <div className="muted small" style={{ marginBottom: 14 }}>{t('Pick a name and a password. You sign in with both.')}</div>
    <PasswordRegisterForm close={close} inviteOnly={inviteOnly} name={name} setName={setName} code={code} setCode={setCode} />
  </>
  return <>
    <h3>{t('Create your profile')}</h3>
    {choose}
    <div className="muted small" style={{ marginBottom: 14 }}>{t('Pick a name, then confirm with {0}. The passkey lives on your device, so no password needed.', bio())}</div>
    <input ref={ref} className="input" placeholder={t('Your name')} maxLength={40} value={name} onChange={e => setName(e.target.value)} />
    {inviteOnly && <>
      <div style={{ height: 10 }} />
      <input className="input" placeholder={t('Invite code')} maxLength={40} value={code}
        onChange={e => setCode(e.target.value.toUpperCase())} style={{ letterSpacing: '.14em', fontWeight: 600, textAlign: 'center' }} />
      <div className="dim small" style={{ marginTop: 6 }}>{t('This app is invite-only. Enter the code you were given.')}</div>
    </>}
    <div style={{ height: 12 }} />
    <Button variant="primary" onClick={go}>{t('Create passkey')}</Button>
  </>
}

/** A line of short sentences, one to a row: "A. B. C." becomes ["A.", "B.", "C."]. Any script's
    full stop counts; a line with none stays whole. */
export const sentences = line => String(line || '').match(/[^.!?。！？]+[.!?。！？]*/g)?.map(s => s.trim()).filter(Boolean) || []

/** To the account, through the router: that numbers the step in this session's history, which is
    how the account's Back can return here. Its own component so that only the Cloud edition's
    first screen needs a router around it. */
function AccountButton({ gate }) {
  const nav = useNavigate()
  return <Button variant="primary" icon="person" onClick={() => gate(() => nav('/account'))}>{t('Sign in or create account')}</Button>
}

export default function Login() {
  const { setUser, adoptProfile, setGuest } = useStore()
  const config = useStore(s => s.config)
  const canGuest = guestAllowed(config)
  const pwOn = passwordOn(config)
  const register = () => useUI.getState().openSheet(close => <RegisterSheet close={close} />)
  // The age question (lib/age-policy.js) comes before a profile is made, and before the app is
  // opened without one unless this device has answered it already. `ask` holds what was tapped:
  // 'guest', 'create' (with what creating means here), 'sso' (the provider's sign-in, ssoStart),
  // or 'again' from "Not you, or picked the
  // wrong age?". Only the guest-entry question can initialize that guest's unanswered profile. Someone at
  // the first screen may not be the person whose guest profile is loaded, so a parent answering
  // 18 or older does not lift a 13 to 15 year old's limits there (the app goes by the younger of
  // the two for a guest, effectiveBand). An account made from here takes the answer given for it
  // (setAgeCreate), and an account signed in to is asked itself if it has no band.
  const device = useStore(s => s.ageDevice)
  const setAgeBand = useStore(s => s.setAgeBand)
  const setAgeCreate = useStore(s => s.setAgeCreate)
  const [ask, setAsk] = useState(null)
  const [youngNote, setYoungNote] = useState(false)
  const guestGo = () => { if (device) setGuest(true); else setAsk({ path: 'guest' }) }
  // Creating an account: the sheet here, or the Cloud edition's account screen (`go`). Asked each
  // time, even where this device answered before: an account is the one thing that leaves it.
  const createGo = (go = register) => { if (device === 'young') setYoungNote(true); else setAsk({ path: 'create', go }) }
  const answered = band => {
    const was = ask
    setAsk(null)
    setAgeBand(band, { profile: false })
    if (!was || was.path === 'again') return
    if (was.path === 'guest') { setGuest(true, { answeredBand: band }); return }
    // 13 to 15: no account. The app on this device, with a word about why.
    if (band === 'young') { setYoungNote(true); return }
    // The provider's sign-in leaves the page, and the server makes a profile on the way back for
    // an identity it has not seen: the in-memory answer cannot ride along, and the arrival does
    // not say whether the account is new, so an account without a band is asked once inside.
    if (was.path === 'sso') { ssoGo(); return }
    setAgeCreate(band)
    was.go()
  }
  // Sign in with the identity provider (OIDC): first where the server offers it, the only button
  // with OIDC_ONLY, where passkeys are left for admins one tap further down.
  const sso = oidcWebOn(config)
  const ssoOnly = oidcOnly(config)
  const label = oidcLabel(config)
  const [ssoBack] = useState(() => oidcArrival()?.error || null)
  const [leaving, setLeaving] = useState(false)
  const [adminWay, setAdminWay] = useState(false)
  useEffect(() => { if (ssoBack) clearOidcArrival() }, [ssoBack])
  // Back from the provider with the browser's back button: the page comes out of the cache as it
  // was left, so the button wakes up again.
  useEffect(() => { const f = () => setLeaving(false); window.addEventListener('pageshow', f); return () => window.removeEventListener('pageshow', f) }, [])
  const ssoGo = async () => {
    setLeaving(true)
    try { await startWebSignIn() } catch {
      setLeaving(false)
      useUI.getState().toast(t('Sign-in failed'))
    }
  }
  // Signing in with the provider can make a profile (api/oidc/routes.js, an identity it has not
  // seen), so it is asked like creating one where this device has no answer yet. A device that
  // answered 13 to 15 never gets here: its screen offers no way to an account. One that answered
  // 16 or older goes straight on, the way signing in to an account that exists does.
  const ssoStart = () => { if (device === 'young') setYoungNote(true); else if (device) ssoGo(); else setAsk({ path: 'sso' }) }
  const ssoButton = sso && <>
    <Button variant="primary" icon="shield" onClick={ssoStart}disabled={leaving} aria-busy={leaving || undefined}>
      {leaving ? t('Off to {0}…', label) : t('Sign in with {0}', label)}
    </Button>
    <div style={{ height: 10 }} />
  </>
  const ssoNote = ssoBack && ssoBack !== 'cancelled' && <div className="card small" role="alert" style={{ textAlign: 'start', marginBottom: 14, color: 'var(--red)' }}>{oidcErrorText(ssoBack, label)}</div>
  const signIn = async () => {
    try { const u = await passkeyLogin(); setUser(u, { adopt: true }); await adoptProfile(askAddDeviceData); useUI.getState().toast(t('Welcome back, {0}', u.name)) }
    catch (e) { if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') useUI.getState().toast(passkeyError(e, t('Sign-in failed'))) }
  }
  const head = <>
    {/* The official lockup (assets/logo), not an icon from the app's set. */}
    <h1 style={{ margin: '0 0 10px', display: 'flex', justifyContent: 'center' }}><BrandLogo size={36} /></h1>
  </>
  // A sign-in column, not a full-width form: on a desktop the buttons stay a hand's width.
  const wrap = { display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: '78vh', textAlign: 'center', width: '100%', maxWidth: 440, marginInline: 'auto' }

  // Demo build: no backend to sign in against — the only way in is the local guest profile.
  if (DEMO) return (
    <div className="narrow" style={wrap}>
      {head}
      <div className="muted" style={{ marginBottom: 30 }}>{t('Live demo. Everything stays in this browser.')}</div>
      <Button variant="primary" icon="play" onClick={() => setGuest(true)}>{t('Start the demo')}</Button>
      <div className="card small muted" style={{ textAlign: 'start', marginTop: 16 }}>
        {t('This demo runs entirely in your browser on example data. Nothing is sent anywhere. Passkey sign-in and sync across your devices come with the openGym server, which you get by self-hosting it.')}
      </div>
      <div className="dim small" style={{ marginTop: 22, lineHeight: 1.6 }}>
        <a href={REPO} target="_blank" rel="noopener">{t('Self-host it in a minute →')}</a>
      </div>
    </div>
  )

  if (ask) return <AgePage><AgeQuestion onAnswer={answered} onBack={() => setAsk(null)} /></AgePage>
  if (youngNote) return <AgePage><YoungNoAccount onContinue={() => { setYoungNote(false); if (canGuest) setGuest(true) }} /></AgePage>

  // 13 to 15 on this device: accounts start at 16, so no way to sign in, create one, or link a
  // device is offered. The app works here as a guest. Someone else on this device, or a wrong
  // tap, answers again.
  if (device === 'young') return (
    <div className="narrow" style={wrap}>
      {head}
      <h2 style={{ margin: '0 0 8px' }}>{t('Accounts start at 16')}</h2>
      <div className="muted" style={{ marginBottom: 26 }}>{canGuest
        ? t('You can use {0} on this device without one. Your workouts stay on this device.', APP_NAME)
        : t('This server needs an account, and accounts start at 16.')}</div>
      {canGuest && <Button variant="primary" onClick={() => setGuest(true)}>{t('Continue without account')}</Button>}
      <Button variant="ghost" className="dim" onClick={() => setAsk({ path: 'again' })} style={{ marginTop: 10 }}>{t('Not you, or picked the wrong age?')}</Button>
    </div>
  )

  // Cloud edition. No server of the app's own answered: a profile on one cannot be made or
  // opened from here, so those buttons would only fail, and what works is the account and this
  // device (ADR 0008, 0013). Or one answered and signs everyone in with that same account
  // (OIDC_ONLY): the way in is still the account, whose Continue goes through the server's
  // sign-in (lib/cloud/enter-app.js), and an admin keeps the passkey that server still takes
  // from them. A server with other ways in beside the provider offers them all, below.
  if (isCloud() && (!config || ssoOnly)) return (
    <div className="narrow iv-first">
      <div className="iv-first-mark"><BrandLogo size={30} /></div>
      {/* The statement is the screen: one sentence a line, set large. */}
      <h1 className="iv-first-say">{sentences(t('Your workouts. Your weights. Your profile.')).map((line, i) => <span key={i}>{line}</span>)}</h1>
      <p className="iv-first-lead">{t('Answer six questions for a plan that fits you, or pick one yourself.')}</p>
      {ssoNote}
      <div className="iv-first-do">
        <AccountButton gate={createGo} />
        {canGuest && <Button onClick={guestGo}>{t('Continue without account')}</Button>}
      </div>
      {/* Opened from an address that is not the server's own, with no use on this device: the
          account cannot get anyone in from here, so the screen says so and promises nothing. */}
      <p className="iv-first-note">{ssoOnly && !sso && !canGuest
        ? t('Sign-in is only available on the server’s configured website.')
        : ssoOnly && sso
          ? t('With an account your training follows you to your other devices. Without one it stays on this device.')
          : t('Your training stays on this device. An account is for your plan and purchases.')}</p>
      {/* The break-glass way, as on the provider-only screen below: an admin's passkey still
          works on that server when the provider is down. */}
      {ssoOnly && sso && webauthnOK() && (adminWay
        ? <Button icon="fingerprint" onClick={signIn}>{t('Sign in with passkey')}</Button>
        : <Button variant="ghost" className="dim" onClick={() => setAdminWay(true)}>{t('Admin? Use your passkey')}</Button>)}
      {LegalLinks && <Suspense fallback={null}><LegalLinks /></Suspense>}
    </div>
  )

  if (ssoOnly) return (
    <div className="narrow" style={wrap}>
      {head}
      <div className="muted" style={{ marginBottom: 34 }}>{t('Your workouts. Your weights. Your profile.')}</div>
      {ssoNote}
      {ssoButton}
      {!sso && !canGuest && <p>{t('Sign-in is only available on the server’s configured website.')}</p>}
      {/* A real button, not grey small print: trying the app on this device is a full way in. */}
      {canGuest && <Button onClick={guestGo}>{t('Continue without account')}</Button>}
      {sso && <div className="dim small" style={{ marginTop: 26, lineHeight: 1.5 }}>{t('This server signs everyone in with {0}. New here? Signing in makes your profile.', label)}</div>}
      {/* The break-glass way: an admin's passkey still works when the provider is down. */}
      {sso && webauthnOK() && (adminWay
        ? <><div style={{ height: 14 }} /><Button icon="fingerprint" onClick={signIn}>{t('Sign in with passkey')}</Button></>
        : <Button variant="ghost" className="dim" onClick={() => setAdminWay(true)} style={{ marginTop: 10 }}>{t('Admin? Use your passkey')}</Button>)}
    </div>
  )

  return (
    <div className="narrow" style={wrap}>
      {head}
      <div className="muted" style={{ marginBottom: 34 }}>{t('Your workouts. Your weights. Your profile.')}</div>
      {ssoNote}
      {ssoButton}
      {webauthnOK() ? <>
        <Button variant={sso ? undefined : 'primary'} icon="fingerprint" onClick={signIn}>{t('Sign in with passkey')}</Button>
        <div style={{ height: 10 }} />
        {pwOn && <><Button icon="key" onClick={() => openPasswordSignIn()}>{t('Sign in with password')}</Button><div style={{ height: 10 }} /></>}
        <Button icon="plusCircle" onClick={() => createGo()}>{t('Create new profile')}</Button>
        {/* Already signed in on another device: a code from there gives this one a passkey of
            its own (#95), instead of a new, empty profile. */}
        <div style={{ height: 10 }} />
        <Button variant="ghost" className="dim" icon="qr" onClick={openDeviceLinkRedeem}>{t('Use a code from your other device')}</Button>
        {/* No device signs you in any more (#584): what to try, and where a recovery code goes. */}
        <Button variant="ghost" className="dim" onClick={openLostAccess}>{t('Lost access?')}</Button>
        {canGuest && <div style={{ height: 4 }} />}
      </> : pwOn ? <>
        {sso && <div style={{ height: 4 }} />}
        {/* Plain http on a LAN address, or a browser without passkey support: the password is
            the way in, and the only way to create a profile from here. */}
        <div className="card small muted" style={{ textAlign: 'start', marginBottom: 14 }}>{t("This browser doesn't support passkeys. Sign in with your name and password instead.")}</div>
        <Button variant="primary" icon="key" onClick={() => openPasswordSignIn()}>{t('Sign in with password')}</Button>
        <div style={{ height: 10 }} />
        <Button icon="plusCircle" onClick={() => createGo()}>{t('Create new profile')}</Button>
        <Button variant="ghost" className="dim" onClick={openLostAccess}>{t('Lost access?')}</Button>
        {canGuest && <div style={{ height: 10 }} />}
      </> : sso ? null : <div className="card small muted" style={{ textAlign: 'start' }}>{canGuest
        ? t("This browser doesn't do passkeys, but you can still use openGym locally on this device.")
        // Without passkeys and without the guest entrance there is no way in from this browser,
        // so say that plainly instead of offering a local profile that cannot be created.
        : t("This browser doesn't support passkeys, and this instance requires an account. Try a browser or device with passkey support.")}</div>}
      {/* A real button, not grey small print: trying the app on this device is a full way in. */}
      {canGuest && <Button onClick={guestGo}>{t('Continue without account')}</Button>}
      <div className="dim small" style={{ marginTop: 26, lineHeight: 1.5 }}>{pwOn ? t('Passkeys use {0}. A password works too, where passkeys do not.', bio()) : t('Passkeys use {0}. No passwords to remember.', bio())}<br />{t('Each profile keeps its own plan, workouts & body weight.')}</div>
      {LegalLinks && <Suspense fallback={null}><LegalLinks /></Suspense>}
    </div>
  )
}
