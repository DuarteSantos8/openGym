import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { TOKEN_CATEGORIES, TOKEN_DAYS, completeScopes, knownCategories } from '../lib/api-tokens.js'
import { ScopePicker } from './ApiTokens.jsx'
import { keepConnect } from '../lib/connect-resume.js'
import { useStore } from '../store/useStore.js'
import { signInAgain } from '../components/ServerSync.jsx'
import Icon from '../components/Icon.jsx'
import { Section, SelectRow, Button } from '../components/ui.jsx'

/* The consent screen of the MCP connector's sign-in (api/oauth.js, docs/MCP_REMOTE.md): Claude,
   ChatGPT or another assistant sent the browser here. It says who is asking and where the answer
   goes, lets the person pick what it may see and change, and only then makes the token.
   The server describes a request only to a session (401 otherwise). A guest, or a profile whose
   session ended, is offered the sign-in, not told the request expired: it has not.
   There is a row for every category the server lists, Settings included, and only those come back
   in the answer: what the assistant asked for is shown, never passed on unseen. */
// What an assistant that asked for nothing in particular gets offered: enough to read the training
// and plan it. Anything else is Off until the person picks it.
const OFFERED = { workouts: 'view', plans: 'apply', bodyweight: 'view' }
export default function Connect() {
  const { id } = useParams()
  const nav = useNavigate()
  const user = useStore(s => s.user)
  const signedIn = !!user
  const [ask, setAsk] = useState(0)
  const [req, setReq] = useState(null)
  const [gone, setGone] = useState(false)
  const [needsSignIn, setNeedsSignIn] = useState(false)
  const [scopes, setScopes] = useState(null)
  const [days, setDays] = useState(90)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState(null)

  // Asked again once there is a profile: signing in again here keeps this screen up.
  useEffect(() => {
    setGone(false); setNeedsSignIn(false)
    api('/api/oauth/request?id=' + encodeURIComponent(id || '')).then(r => {
      setReq(r)
      // What the assistant asked for, among the rows shown, else enough to read the training and plan it.
      const shown = knownCategories(r.categories) || TOKEN_CATEGORIES
      const asked = completeScopes(r.scopes, shown)
      setScopes(Object.values(asked).some(v => v !== 'off') ? asked : completeScopes(OFFERED, shown))
    }).catch(e => { if (e?.status === 401) setNeedsSignIn(true); else setGone(true) })
  }, [id, signedIn, ask])
  // A profile whose session ended signs in again without ever being signed out: `signedIn` stays
  // true, but the passkey or password sign-in sets a new user. While the sign-in is offered, that
  // asks again; once the consent is up, a new user object changes nothing (the choices stay).
  useEffect(() => { if (needsSignIn && user) setAsk(n => n + 1) }, [user]) // eslint-disable-line react-hooks/exhaustive-deps

  // A guest signs in from Settings, which can leave this page (the Cloud account screen, a trip to
  // a sign-in server). The route is kept for this tab, and App comes back to it once there is a
  // signed-in profile (lib/connect-resume.js). A profile whose session ended uses the passkey here.
  const signIn = () => {
    if (signedIn) { signInAgain(); return }
    keepConnect('/connect/' + (id || ''))
    nav('/settings/account')
  }

  const cats = knownCategories(req?.categories) || TOKEN_CATEGORIES
  const answer = async yes => {
    if (yes && cats.every(c => scopes[c.id] === 'off')) { setProblem(t('Pick at least one thing it may see.')); return }
    setBusy(true); setProblem(null)
    try {
      const r = await api(yes ? '/api/oauth/approve' : '/api/oauth/deny', { method: 'POST', body: JSON.stringify(yes ? { id, scopes: completeScopes(scopes, cats), days } : { id }) })
      window.location.assign(r.redirect)
    } catch (e) { setProblem(e?.message || t('Something went wrong')); setBusy(false) }
  }

  if (needsSignIn) return <div className="narrow connect">
    <h1>{t('Sign in to answer the assistant')}</h1>
    <p className="intg-lead">{t('An assistant asked to use your openGym. Sign in, and this page opens again so you can answer it.')}</p>
    <div className="intg-btns">
      <Button variant="primary" onClick={signIn}>{t('Sign in')}</Button>
      <Button onClick={() => nav('/home')}>{t('Back to openGym')}</Button>
    </div>
  </div>
  if (gone) return <div className="narrow connect">
    <h1>{t('This sign-in has expired')}</h1>
    <p className="intg-lead">{t('Start it again from the assistant. It only waits ten minutes.')}</p>
    <Button onClick={() => nav('/home')}>{t('Back to openGym')}</Button>
  </div>
  if (!req || !scopes) return <div className="narrow connect"><p className="intg-lead">{t('Loading…')}</p></div>

  return <div className="narrow connect">
    <div className="connect-head">
      <span className="connect-i"><Icon name="plug" /></span>
      <h1>{t('{0} wants to use your openGym', req.client)}</h1>
      <p className="intg-lead">{t('After you say yes, it goes back to {0}. Only say yes if you just started this there.', req.redirectHost)}</p>
      {req.loopback && <p className="intg-problem" role="note">{t('This goes back to a program on this computer, not to a website. Only allow it if you started it there yourself just now.')}</p>}
    </div>
    <ScopePicker scopes={scopes} categories={cats} onChange={next => { setScopes(next); setProblem(null) }} />
    <Section footer={t('It shows up under Settings → API tokens, where you can revoke it any time.')}>
      <SelectRow icon="clock" iconTint="var(--grey)" title={t('Ends')} value={days}
        options={TOKEN_DAYS.map(d => ({ value: d, label: d === 365 ? t('After a year') : d ? t('After {0} days', d) : t('When you revoke it') }))} onChange={setDays} />
    </Section>
    {problem && <div className="intg-problem" role="alert">{problem}</div>}
    <div className="intg-btns">
      <Button variant="primary" icon="check" disabled={busy} onClick={() => answer(true)}>{t('Allow')}</Button>
      <Button disabled={busy} onClick={() => answer(false)}>{t('Not now')}</Button>
    </div>
  </div>
}
