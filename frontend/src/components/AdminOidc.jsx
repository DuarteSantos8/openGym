// Admin → "Sign in with your identity provider": what the server was told (OIDC_*) and what it
// found at the provider, with a button that asks again. Renders nothing on an instance without
// OIDC. Uses the admin locale packs; English is the fallback.
import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { useStore } from '../store/useStore.js'
import { oidcOn } from '../lib/oidc.js'
import { Button } from './ui.jsx'
import { adminT } from '../lib/admin-i18n.js'
import { dateLocale, useLang } from '../lib/i18n.js'

const when = ts => (ts ? new Date(ts).toLocaleString(dateLocale()) : adminT('never'))
const yes = v => adminT(v ? 'on' : 'off')

export default function AdminOidc() {
  useLang()
  const config = useStore(s => s.config)
  const on = oidcOn(config)
  const [st, setSt] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (on) api('/api/admin/oidc').then(setSt, e => setErr(e.message)) }, [on])
  if (!on) return null
  const check = () => {
    setBusy(true)
    api('/api/admin/oidc/check', { method: 'POST', body: '{}' }).then(r => { setSt(r); setErr(null) }, e => setErr(e.message)).finally(() => setBusy(false))
  }
  const ok = st && st.reachable && st.keys > 0
  const rows = st ? [
    [adminT('Provider'), st.issuer, 'provider'],
    [adminT('Client'), st.clientId + adminT(st.confidential ? ' (with a secret)' : ' (public, PKCE only)'), 'client'],
    [adminT('Redirect URI'), st.redirectUri, 'redirect-uri'],
    [adminT('Scopes'), st.scopes.join(' '), 'scopes'],
    [adminT('Groups claim'), st.groupsClaim, 'groups-claim'],
    [adminT('Who may sign up'), st.allowedGroups.length ? adminT('members of {0}', st.allowedGroups.join(', ')) : st.roleRules ? adminT('whoever an access= rule lets in') : adminT('anyone your provider signs in'), 'who-may-sign-up'],
    [adminT('Role map rules'), String(st.roleRules), 'role-map-rules'],
    [adminT('Provider only'), st.only ? adminT('on: passkeys and passwords sign in admins only') : adminT('off'), 'provider-only'],
    [adminT('Link by verified e-mail'), yes(st.linkByEmail), 'link-by-email'],
    [adminT('Provider logout'), st.logout ? adminT('on') : st.logoutAsked ? adminT('asked for, but the provider has no end_session_endpoint') : adminT('off'), 'provider-logout'],
    [adminT('Signing keys'), st.keys + (st.algs.length ? ' (' + st.algs.join(', ') + ')' : ''), 'signing-keys'],
    [adminT('Linked profiles'), String(st.linked), 'linked-profiles'],
    [adminT('Last good answer'), when(st.lastOk), 'last-good-answer']
  ] : []
  return <div className="card">
    <div className="row between"><h2 style={{ margin: 0 }}>{adminT('Identity provider')}</h2>
      <Button size="sm" icon="reset" onClick={check} disabled={busy}>{busy ? adminT('Checking…') : adminT('Check now')}</Button></div>
    <div className="adm-lead">
      {!st ? (err || adminT('Loading…'))
        : ok ? adminT('Sign-in with {0} is working: the provider answered and its signing keys are loaded.', st.label)
          : adminT('The provider has not answered properly yet, so nobody can sign in with {0}. The last error says why.', st.label)}
    </div>
    {st && st.lastError && <div className="small" role="alert" style={{ color: 'var(--red)', marginBottom: 10 }}>
      {adminT('Last error ({0}): {1}', when(st.lastErrorAt), st.lastError)}
    </div>}
    {st && st.plainHttp && <div className="small" style={{ color: 'var(--orange)', marginBottom: 10 }}>
      {adminT('The provider is on plain http. Fine for a test, but tokens cross the network readable.')}
    </div>}
    {rows.map(([k, v, id]) => <div key={id} className="row between" style={{ padding: '6px 0', borderBottom: 'var(--hair) solid var(--sep)', gap: 12 }}>
      <span className="dim small">{k}</span><span className="small" style={{ textAlign: 'end', overflowWrap: 'anywhere' }}>{v}</span>
    </div>)}
  </div>
}
