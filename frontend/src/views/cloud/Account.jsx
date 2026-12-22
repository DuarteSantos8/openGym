// The Cloud edition's account screen (ADR 0010, 0013): sign in, create an account, reset a
// password, see and change who you are, take your data, delete the account, and approve a
// sign-in to the app's own server. One screen, one panel, a title that always says which step
// this is. Reached only in the cloud edition (App.jsx); the default build does not carry it.
//
// Links in the project's emails come back here as #/account?token_hash=…&type=…, and the hosted
// sign-in server sends people here as #/account?authorization_id=… to approve (ADR 0013).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { t } from '../../lib/i18n.js'
import { Button, TextField } from '../../components/ui.jsx'
import { cloud } from '../../lib/cloud/client.js'
import Billing from './Billing.jsx'
import { api } from '../../lib/api.js'
import { incompleteDelete } from '../../lib/incomplete-delete.js'
import { createPendingReset } from '../../lib/cloud/pending-reset.js'
import { enterApp } from '../../lib/cloud/enter-app.js'
import { startUrl, startWebSignIn } from '../../lib/oidc.js'
import { serverLink } from '../../lib/cloud/server-link.js'
import { setCloudAccount } from '../../lib/account-badge.js'
import Icon from '../../components/Icon.jsx'
import { useStore } from '../../store/useStore.js'
import { ageBandOf } from '../../lib/use-age-band.js'
import { APP_NAME } from '../../lib/brand.js'
import { canHaveAccount, canPay } from '../../lib/age-policy.js'
import { AgeQuestion, AgePage } from '../../components/AgeQuestion.jsx'
import { legalState } from '../../lib/cloud/legal.js'
import LegalLinks from './LegalLinks.jsx'
import './account.css'

export const MIN_PASSWORD = 8

// A reset link has been followed and the new password not yet chosen: kept for the tab
// (lib/cloud/pending-reset.js), not in component state. The app remounts a view when its address
// changes, and taking the link's hash out of the address is such a change; and the page can be
// loaded again while the session the link gave is still there. Either way the person would land
// on their account without ever being asked for the password.
let pending = createPendingReset()
// Why a followed link failed (its code), kept outside the component for the first reason: the
// remount would otherwise wipe the message, and a dead link would show nothing at all. Cleared
// by the next thing done.
let linkFailure = null
/** For tests: what loading the page again does here. Its memory goes; what the tab keeps stays. */
export const forgetLink = () => { pending = createPendingReset(); linkFailure = null }

/** A refusal's code, in words. Anything not listed gets the general line: never the raw code. */
export function wordFor(code) {
  switch (code) {
    case 'invalid_credentials': return t('That email or password is not right.')
    case 'email_not_confirmed': return t('Confirm your email first. The link is in your inbox.')
    case 'user_already_exists': case 'email_exists': return t('That address already has an account. Sign in instead.')
    case 'weak_password': return t('That password is too easy to guess. Try a longer one, or a few random words strung together.')
    case 'email_address_invalid': case 'email_address_not_authorized': case 'validation_failed': return t('That email address is not accepted.')
    case 'over_request_rate_limit': case 'over_email_send_rate_limit': return t('Too many tries. Wait a minute and try again.')
    case 'otp_expired': case 'flow_state_expired': case 'flow_state_not_found': return t('This link has expired. Ask for a new one.')
    case 'user_banned': return t('This account has been disabled.')
    case 'subscription_active': return t('Cancel your subscription first, then delete the account.')
    case 'checkout_pending': return t('Finish checkout or wait for it to expire before deleting your account.')
    case 'billing_in_progress': return t('A billing operation is in progress. Try again shortly.')
    case 'server_unavailable': return t('Could not reach your server')
    case 'server_origin': return t('Sign-in is only available on the server’s configured website.')
    case 'storage_refused': return t('This browser will not store anything for this site, so the app cannot open here. Free up storage or leave private browsing, then try again.')
    case 'server_signout': return t('Your training on the server could not be signed out, so nothing was changed. Try again when you are online.')
    case 'network': return t('No connection. Check your network and try again.')
    default: return t('Something went wrong. Try again.')
  }
}

const here = () => (typeof location === 'undefined' ? '' : location.origin + location.pathname + '#/account')

function save(name, text) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

// The app's own server, as this screen needs it: the profile open there, and signing out of it.
const DELETE_SUBJECT = 'opengym.cloud.delete-subject'
const appServer = {
  configured: import.meta.env.VITE_CLOUD_SERVER !== 'off',
  config: () => useStore.getState().refreshConfig(),
  forgetDeletedAccount: id => useStore.getState().forgetDeletedAccount(id),
  user: () => useStore.getState().user,
  signOut: opts => useStore.getState().signOut(opts),
}

export default function Account({ client = cloud(), go = url => { location.assign(url) }, enter = who => enterApp(useStore.getState(), who), link = () => startWebSignIn(), server = appServer, note = serverLink() }) {
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const tokenHash = params.get('token_hash'), linkType = params.get('type'), authorizationId = params.get('authorization_id')
  const [session, setSession] = useState(() => client?.auth.session() ?? null)
  const [mode, setModeState] = useState(() => (pending.isFor(client?.auth.session()?.user?.id) ? 'newpass' : 'signin'))   // signin | signup | forgot | sent | newpass
  const setMode = m => { if (m === 'newpass') pending.mark(client?.auth.session()?.user?.id); else pending.clear(); setModeState(m) }
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [inUS, setInUS] = useState(false)   // said to live in the United States: the only place accounts are offered at launch
  const [word, setWord] = useState('')
  const [error, setError] = useState(() => (linkFailure ? wordFor(linkFailure) : ''))
  const [left, setLeft] = useState(null)   // what the training server could not remove with the profile
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)   // off to the app's own server to sign in there
  // Back from that sign-in with the browser's back button: the page comes out of the cache as it
  // was left, so the button wakes up again (as views/Login.jsx does for its own).
  useEffect(() => { const f = () => setLeaving(false); window.addEventListener('pageshow', f); return () => window.removeEventListener('pageshow', f) }, [])
  const [request, setRequest] = useState(null)
  const [sentAfter, setSentAfter] = useState('')     // what led to "check your email": signup | forgot
  const [ready, setReady] = useState(false)          // the profile has loaded: only then may the name be saved
  const title = useRef(null)
  const [savedName, setSavedName] = useState('')     // the name as the server has it: Save has work only when the field differs
  const [saved, setSaved] = useState(false)          // the last Save went through, and nothing was typed since
  const edits = useRef(0)           // how many times the name was typed in: a save that lands after more typing leaves the field alone
  const typedName = useRef(false)   // the name field has been edited: a late profile load must not replace it
  // The age band that gates this screen (lib/age-policy.js): the app-server account's while
  // signed in to it, this device's answer otherwise. Signed out, whoever's guest profile is
  // loaded may not be the person at the screen (a shared device), so that profile's band never
  // gates hosted account access: an adult answering "18 or older" reaches the sign-in, and the
  // guest profile keeps its own limits. The app itself still goes by the younger of the two.
  const gateBand = useStore(s => (s.user ? ageBandOf(s) : s.ageDevice))
  // The question asked over a hosted session that has no answer yet (see `unanswered` below).
  const [askAge, setAskAge] = useState(false)
  // An answer here goes where gateBand reads it: the app-server profile while signed in to it,
  // otherwise this device only, never a guest profile someone else may have left loaded.
  const answerAge = band => {
    setAskAge(false)
    const st = useStore.getState()
    st.setAgeBand(band, { device: !st.user, profile: !!st.user })
  }

  useEffect(() => client?.auth.onChange(setSession), [client])
  // Announce the new step before paint so a late focus change cannot interrupt typing.
  useLayoutEffect(() => { title.current?.focus() }, [mode, !!session, !!request])

  /** Runs one action: busy while it does, its refusal in words, never two at once. */
  const run = async fn => {
    if (busy) return
    linkFailure = null
    setBusy(true); setError(''); setLeft(null)
    try { await fn() } catch (e) { setError(wordFor(e?.code)) } finally { setBusy(false) }
  }

  // The Account view stays mounted when only its query changes. Handle a link that
  // arrives then, too, after any in-progress account action has settled.
  const handledLink = useRef(null)
  useEffect(() => {
    if (!tokenHash || !linkType) { handledLink.current = null; return }
    if (!client || busy || (handledLink.current?.tokenHash === tokenHash && handledLink.current?.linkType === linkType)) return
    handledLink.current = { tokenHash, linkType }
    run(async () => {
      try { await client.auth.verify({ type: linkType, tokenHash }); if (linkType === 'recovery') setMode('newpass') }
      catch (e) { linkFailure = e?.code || 'unknown'; throw e }
      finally { setParams(p => { p.delete('token_hash'); p.delete('type'); return p }, { replace: true }) }
    })
  }, [client, tokenHash, linkType, busy])

  // Whoever is signed in has changed: nothing typed for the last account carries over to this
  // one. Above all not the word that confirms deleting it.
  useEffect(() => { setWord(''); setName(''); setSavedName(''); setSaved(false); setReady(false) }, [session?.user?.id])
  // Nor a password to choose: that step belongs to the account the link signed in. Signed out,
  // or signed in as someone else, it is over.
  useEffect(() => {
    if (pending.isFor(session?.user?.id)) return
    pending.clear()
    setModeState(m => (m === 'newpass' ? 'signin' : m))
  }, [session?.user?.id])

  useEffect(() => {
    if (!client || !session) return
    let live = true
    typedName.current = false
    client.profiles.get().then(p => { if (!live) return; if (p) setSavedName(p.display_name || ''); if (p && !typedName.current) setName(p.display_name || ''); setReady(true) }).catch(() => {})
    return () => { live = false }
  }, [client, session?.user?.id])

  // Someone is being asked to approve a sign-in to the app's own server: find out what for.
  useEffect(() => {
    if (!client || !session || !authorizationId) { setRequest(null); return }
    let live = true
    client.auth.authorization(authorizationId).then(r => {
      if (!live) return
      // Allowed before: the hosted server has approved it already and only says where to go.
      // Asking again here could only fail, so the browser is sent on with nothing to press.
      if (r?.redirectTo) { setLeaving(true); go(r.redirectTo); return }
      setRequest(r || {})
    }).catch(e => { if (live) setError(wordFor(e?.code)) })
    return () => { live = false }
  }, [client, session?.user?.id, authorizationId])

  const deletion = params.get('server-delete')
  const hostedDeletion = async (subject, confirm, intent) => {
    if (client.auth.session()?.user?.id !== subject) throw new Error('account changed')
    const { status, data } = await client.fn('delete-account', { confirm, subject, ...(intent ? { intent } : {}) })
    if (status !== 200) throw { code: data?.error }
    return data
  }
  const checkHostedDeletion = async subject => {
    if ((await hostedDeletion(subject, 'check'))?.allowed !== true) throw new Error('eligibility unavailable')
    if (client.auth.session()?.user?.id !== subject) throw new Error('account changed')
  }
  const checkDeletionServer = async () => {
    const config = await server.config()
    if (config?.oidc?.deleteProfile !== true) throw { code: 'server_unavailable' }
    if (config.oidc.webOrigin && config.oidc.webOrigin !== location.origin) throw { code: 'server_origin' }
  }
  const finishHostedDeletion = async subject => {
    await hostedDeletion(subject, 'delete')
    setWord(''); setMode('signin')
    await client.auth.signOut()
  }

  useEffect(() => {
    if (!client || !deletion) return
    run(async () => {
      const subject = sessionStorage.getItem(DELETE_SUBJECT)
      sessionStorage.removeItem(DELETE_SUBJECT)
      history.replaceState(history.state, '', here())
      if (!server.configured || deletion !== 'ready' || !subject || client.auth.session()?.user?.id !== subject) {
        throw new Error('identity not confirmed')
      }
      await checkDeletionServer()
      const preparation = await hostedDeletion(subject, 'prepare')
      if (preparation?.allowed !== true || !preparation.intent) throw new Error('eligibility unavailable')
      if (client.auth.session()?.user?.id !== subject) throw new Error('account changed')
      const finish = note.beginDeletion(subject)
      try {
        const answer = await api('/api/oidc/delete-profile', { method: 'POST', body: JSON.stringify({ subject, confirm: 'delete' }) })
        const { deleted, profileId } = answer || {}
        if (deleted === true && typeof profileId === 'string' && profileId) {
          await server.forgetDeletedAccount(profileId)
          // A delete the server could not finish is said once the account is gone, not dropped.
          if (answer.complete === false) setLeft(answer.left)
        } else if (deleted !== false) throw new Error('unexpected deletion result')
      } catch (error) {
        // Release only after a refusal that guarantees the profile was left intact.
        if ((error?.status === 409 && error.data?.code === 'last-admin') ||
            (error?.status === 403 && error.data?.code === 'disabled')) {
          await hostedDeletion(subject, 'abort', preparation.intent)
        }
        throw error
      } finally { finish() }
      await finishHostedDeletion(subject)
    })
  }, [client, deletion])

  if (!client) return <div className="page iv-acct"><h1 className="iv-acct-title">{t('Account')}</h1><p className="iv-acct-lead" role="alert">{t('Something went wrong. Try again.')}</p></div>

  const frame = (heading, lead, body) => <div className="page iv-acct" data-mode={session ? (request ? 'consent' : mode === 'newpass' ? 'newpass' : 'account') : mode}>
    <p className="iv-acct-eyebrow">{t('Account')}</p>
    <h1 className="iv-acct-title" tabIndex={-1} ref={title}>{heading}</h1>
    {lead && <p className="iv-acct-lead">{lead}</p>}
    <section className="iv-acct-panel">
      {error && <p className="iv-acct-error" role="alert">{error}</p>}
      {left && <p className="iv-acct-error" role="alert">{incompleteDelete(left)}</p>}
      {body}
    </section>
  </div>

  const emailField = <label className="iv-acct-field"><span>{t('E-mail address')}</span>
    <TextField className="input" type="email" name="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} required value={email} onChange={e => setEmail(e.target.value)} /></label>
  const passwordField = (auto, hint, fresh = false) => <label className="iv-acct-field"><span>{fresh ? t('New password') : t('Password')}</span>
    <TextField className="input" type="password" name="password" autoComplete={auto} required minLength={auto === 'new-password' ? MIN_PASSWORD : undefined} value={password} onChange={e => setPassword(e.target.value)} />
    {hint && <small>{t('At least 8 characters')}</small>}</label>
  const swap = (to, label) => <button type="button" className="btn ghost sm" data-go={to} onClick={() => { linkFailure = null; setMode(to); setError(''); setPassword('') }}>{label}</button>

  // The hosted server's refusal of an answer ("no longer pending": answered already, or expired)
  // carries the same code as a badly formed address on the forms. Here it is not about an address.
  const answer = ok => run(async () => {
    const { redirectTo } = await client.auth.consent(authorizationId, ok).catch(e => { throw e?.code === 'validation_failed' ? { code: 'approval_gone' } : e })
    if (redirectTo) go(redirectTo)
  })
  // 13 to 15 with a hosted session (an account from before the rule, lib/age-policy.js): only the
  // way out is offered. Managing or cancelling the plan, the export, signing out and deleting the
  // account. Not the app, not a sign-in for another app, not a new password.
  const youngSession = !!session && !canHaveAccount(gateBand)
  // A hosted session and no answer yet: signed in on another device and back here, or restored by
  // the link in an email on a new one. Nothing with an age limit happens until the question is
  // answered: not the app, not a sign-in for another app, not a plan. The export, managing or
  // cancelling a plan, signing out and deleting the account stay on the page meanwhile.
  const unanswered = !!session && !gateBand
  if (unanswered && (askAge || request)) return <AgePage><AgeQuestion onAnswer={answerAge}
    onBack={request ? () => answer(false) : () => setAskAge(false)} /></AgePage>
  if (session && request && !youngSession) return frame(t('Allow {0} to sign you in?', request.client?.name || t('Account')), t('Signed in as {0}', session.user.email), <div className="iv-acct-actions">
    <Button variant="primary" disabled={busy} type="button" data-allow="" onClick={() => answer(true)}>{t('Allow')}</Button>
    <Button variant="ghost" disabled={busy} type="button" data-deny="" onClick={() => answer(false)}>{t('Cancel')}</Button>
  </div>)

  if (session && mode === 'newpass' && !youngSession) return frame(t('New password'), null, <form className="iv-acct-form" onSubmit={e => { e.preventDefault(); run(async () => { await client.auth.updatePassword(password); setPassword(''); setMode('signin') }) }}>
    {passwordField('new-password', true, true)}
    <div className="iv-acct-actions"><Button variant="primary" type="submit" disabled={busy || password.length < MIN_PASSWORD}>{t('Save')}</Button></div>
  </form>)

  // Signed in. What most people came for is first and largest: the way on into the app. Then the
  // one thing to edit, with a Save that says when it saved. The rest are plain rows, and deleting
  // the account stays folded away until it is asked for.
  const dirty = name.trim() !== savedName.trim()
  // Into the app. Where its own server signs people in with this account, that sign-in is the
  // way in and the page leaves for it; otherwise the app opens here (lib/cloud/enter-app.js).
  // A server profile that is open ends with the account it was opened through
  // (lib/cloud/server-link.js). Forced: changes the server has not seen are kept aside on this
  // device for that account, as the app's own sign-out does. If it cannot be ended, nothing
  // else happens: leaving it open is the one thing that must not.
  const endServer = async () => {
    if (!server.user()) return
    await server.signOut({ force: true })
    if (server.user()) throw { code: 'server_signout' }
  }
  // Whether this browser keeps the account session over a page load. The server's sign-in is a
  // full-page trip, so where it does not, that trip is never started (lib/cloud/enter-app.js).
  const lasting = typeof client.auth.lasting !== 'function' || client.auth.lasting()
  const onward = () => run(async () => {
    const who = () => ({ hostedId: session.user.id, owner: note.ownerOf(server.user()), lasting })
    let how = enter(who())
    if (how === 'switch') {
      await endServer()
      // Someone else's profile is out of the way. Without a session that lasts, what comes next
      // is asked again: this device's profile, not the server's sign-in.
      if (!lasting) how = enter(who())
    }
    if (how === 'refused') throw { code: 'storage_refused' }
    if (!lasting || (how !== 'link' && how !== 'switch')) { nav('/home'); return }
    note.leaving(session.user.id)
    setLeaving(true)
    try { await link() } catch (error) { setLeaving(false); throw error }
  })
  // Signing out is immediate where there is only the account: a slow server cannot undo what is
  // tapped next. With a server profile open, that one ends first, and only then the account.
  // With none open in this tab the note of whose profile is open is left as it is: another tab
  // may have that profile open, and will end it when it hears of this sign-out.
  const signOut = () => {
    if (!server.user()) { setMode('signin'); setPassword(''); return run(() => client.auth.signOut()) }
    return run(async () => { await endServer(); note.ended(); setMode('signin'); setPassword(''); await client.auth.signOut() })
  }
  const returnState = params.get('billing')
  const billingEnabled = Boolean(import.meta.env.VITE_ENTITLEMENT_PUBLIC_JWK)
  const billingFirst = billingEnabled && ['plans', 'done', 'cancelled', 'portal'].includes(returnState)
  const membership = billingEnabled && session && <Billing key={session.user.id} client={client} go={go}
    canPay={!!gateBand && canPay(gateBand)} onAskAge={unanswered ? () => setAskAge(true) : undefined}
    userId={session.user.id} returnState={returnState} />
  if (session) return frame(savedName || session.user.email, null, <>
    <p className="iv-acct-who">{t('Signed in as {0}', session.user.email)}</p>
    {youngSession && <p className="iv-acct-hint" data-young="">{t('Accounts start at 16')} {t('Nothing in your account has been deleted.')}</p>}
    {!lasting && <p className="iv-acct-hint" data-not-kept="">{t('This browser is not keeping you signed in (private browsing, or its storage is full). What you log here may not be kept either.')}</p>}
    {billingFirst && membership}
    {!youngSession && <div className="iv-acct-actions">
      <Button variant={billingFirst ? 'plain' : 'primary'} disabled={busy || leaving} aria-busy={leaving || undefined} type="button" data-continue="" onClick={unanswered ? () => setAskAge(true) : onward}>
        {billingFirst ? t('Continue to IronVane') : t('Continue')}
      </Button>
    </div>}
    {!youngSession && <form className="iv-acct-form iv-acct-block" onSubmit={e => { e.preventDefault(); if (!ready || !dirty) return; run(async () => {
      const me = session.user, typed = edits.current
      const p = await client.profiles.update({ display_name: name })
      // Signed out, or someone else signed in, while this was under way: it is not theirs to hear.
      // Asked of the client, not of this screen: the screen may be gone by now.
      if (!p || client.auth.session()?.user?.id !== me.id) return
      const kept = p.display_name || ''
      setSavedName(kept)
      setCloudAccount({ email: me.email, name: kept })
      // Typed on in the meantime: what is in the field is newer than what was saved. Leave it,
      // and let Save offer itself again.
      if (edits.current !== typed) return
      setName(kept); setSaved(true)
    }) }}>
      <label className="iv-acct-field"><span>{t('Name')}</span>
        <span className="iv-acct-inline">
          <TextField className="input" name="name" autoComplete="nickname" maxLength={80} value={name} onChange={e => { typedName.current = true; edits.current++; setSaved(false); setName(e.target.value) }} />
          <Button variant="tinted" type="submit" disabled={busy || !ready || !dirty} data-save="">{t('Save')}</Button>
        </span></label>
      {/* Always in the page, so that a screen reader hears it fill in. */}
      <p className="iv-acct-ok" role="status" data-saved="">{saved && !dirty ? t('Saved') : ''}</p>
    </form>}
    {!billingFirst && membership}
    <div className="iv-acct-list">
      {unanswered && <button type="button" className="iv-acct-row" disabled={busy} data-age-ask="" onClick={() => setAskAge(true)}><span>{t('Age range')}</span><Icon name="chevronRight" /></button>}
      {!youngSession && <button type="button" className="iv-acct-row" disabled={busy} data-change="" onClick={() => { setError(''); setPassword(''); setMode('newpass') }}><span>{t('Change password')}</span><Icon name="chevronRight" /></button>}
      <button type="button" className="iv-acct-row" disabled={busy} data-export="" onClick={() => run(async () => {
        const { status, data } = await client.fn('export-account')
        if (status !== 200) throw { code: data?.error }
        save('ironvane-account.json', JSON.stringify(data, null, 2))
      })}><span>{t('Export')}</span><Icon name="chevronRight" /></button>
      <button type="button" className="iv-acct-row" disabled={busy} data-signout="" onClick={signOut}><span>{t('Sign out')}</span></button>
    </div>
    <details className="iv-acct-danger">
      <summary>{t('Delete account')}</summary>
      {!server.configured && note.ownerOf(server.user()) === session.user.id ? <p className="iv-acct-hint">{t('Delete your training first: in the app, open Settings, then Account, then Delete my account. After that, come back here to delete this account.')}</p>
      : <form className="iv-acct-form" onSubmit={e => { e.preventDefault(); run(async () => {
        const subject = session.user.id
        if (server.configured) {
          await checkDeletionServer()
          await checkHostedDeletion(subject)
          sessionStorage.setItem(DELETE_SUBJECT, subject)
          go(startUrl('delete'))
          return
        }
        await finishHostedDeletion(subject)
      }) }}>
        <label className="iv-acct-field"><span>{t('Type the word delete to confirm. Your account is removed and cannot be brought back.')}</span>
          <TextField className="input" name="confirm" autoComplete="off" autoCapitalize="none" spellCheck={false} value={word} onChange={e => setWord(e.target.value)} /></label>
        <div className="iv-acct-actions"><Button variant="danger" type="submit" disabled={busy || word.trim().toLowerCase() !== 'delete'} data-delete="">{t('Delete account')}</Button></div>
      </form>}
    </details>
  </>)

  // After a sign-up the server answers the same whether the address is new or already has an
  // account, and for the second it sends nothing, so that nobody can probe which addresses are
  // registered. This screen cannot know either. It says what to do if nothing arrives, the same
  // for everyone, and puts the reset one tap away.
  if (mode === 'sent') return frame(t('Check your email'), t('We sent a link to {0}. Open it on this device to continue.', email), <>
    {sentAfter === 'signup' && <p className="iv-acct-hint">{t('No email after a minute? This address may already have an account: sign in, or reset your password.')}</p>}
    <div className="iv-acct-actions">{swap('signin', t('Sign in'))}{sentAfter === 'signup' && swap('forgot', t('Forgot password?'))}</div>
  </>)

  if (mode === 'forgot') return frame(t('Reset your password'), null, <form className="iv-acct-form" onSubmit={e => { e.preventDefault(); run(async () => { await client.auth.recover(email, { redirectTo: here() }); setSentAfter('forgot'); setMode('sent') }) }}>
    {emailField}
    <div className="iv-acct-actions"><Button variant="primary" type="submit" disabled={busy || !email.trim()}>{t('Send reset link')}</Button>{swap('signin', t('Back'))}</div>
  </form>)

  // Back means back: to the screen they came from (Settings, the first screen), with the account
  // no longer behind them in the history. The router numbers this session's entries; at the first
  // one there is nothing of the app's to go back to (a link, a bookmark), so go to the app.
  const leave = () => { if ((window.history.state?.idx ?? 0) > 0) nav(-1); else nav('/home', { replace: true }) }
  // Ask before the hosted sign-in form. The app-server profile owns the answer if signed in;
  // otherwise this is the first-screen device answer and must not overwrite a guest profile.
  if (!gateBand) return <AgePage><AgeQuestion onAnswer={answerAge} onBack={leave} /></AgePage>
  // 13 to 15 by the band above: no account to make or sign in to. The way back stays.
  if (!canHaveAccount(gateBand)) return frame(t('Accounts start at 16'), t('You can use {0} on this device without one. Your workouts stay on this device.', APP_NAME),
    <div className="iv-acct-links"><button type="button" className="btn ghost sm" data-back="" onClick={leave}>{t('Back')}</button></div>)
  const signup = mode === 'signup'
  return frame(signup ? t('Create account') : t('Sign in'), billingFirst && !signup
    ? t('Sign in to view plans and manage your subscription.')
    : t('One account for your plan and purchases. Your training stays where it is.'), <>
    <form className="iv-acct-form" onSubmit={e => { e.preventDefault(); run(async () => {
      if (!signup) { await client.auth.signIn(email, password); setPassword(''); return }
      if (!inUS) return
      const out = await client.auth.signUp(email, password, { redirectTo: here() })
      setPassword('')
      if (out.needsConfirmation) { setSentAfter('signup'); setMode('sent') }
    }) }}>
      {emailField}
      {passwordField(signup ? 'new-password' : 'current-password', signup)}
      {/* The person's own word, as with the age range. Nothing is looked up from their address. */}
      {signup && <div className="iv-acct-field">
        <button type="button" role="checkbox" aria-checked={inUS} aria-describedby="iv-acct-us" className="iv-acct-check" data-us="" onClick={() => setInUS(v => !v)}>
          <span className={'chk' + (inUS ? ' on' : '')} aria-hidden="true"><Icon name="check" /></span>{t('I live in the United States')}</button>
        <small id="iv-acct-us">{t('Accounts are only available in the United States for now. You can use the app on this device without one.')}</small>
      </div>}
      {signup && legalState() && <p className="iv-acct-hint" data-legal="">{t('By creating an account you agree to the Terms of service. The Privacy policy explains how we use your data.')}</p>}
      <div className="iv-acct-actions"><Button variant="primary" type="submit" disabled={busy || !email.trim() || password.length < (signup ? MIN_PASSWORD : 1) || (signup && !inUS)} data-submit="">{signup ? t('Create account') : t('Sign in')}</Button></div>
    </form>
    <div className="iv-acct-links">
      {swap(signup ? 'signin' : 'signup', signup ? t('Sign in') : t('Create account'))}
      {!signup && swap('forgot', t('Forgot password?'))}
      {/* The way out for someone who will not sign in: an app installed to the home screen has no
          browser back, and the first screen is where "Continue without account" is. */}
      <button type="button" className="btn ghost sm" data-back="" onClick={leave}>{t('Back')}</button>
    </div>
    <LegalLinks newTab />
  </>)
}
