import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { copyText } from '../lib/clipboard.js'
import { fmtAgo } from '../lib/format.js'
import {
  listTokens, createToken, revokeToken, mcpAddress, tokenLine, TOKEN_CATEGORIES, TOKEN_DAYS, endsLabel,
  fullAccess, isFullAccess, completeScopes, knownCategories, levelOptions, fullAccessLine,
} from '../lib/api-tokens.js'
import { categoryLabel } from '../lib/sharing-api.js'
import { confirmSheet } from '../sheets.jsx'
import { Section, Row, SelectRow, Switch, Button, TextField } from '../components/ui.jsx'
import TokenActivity from '../components/TokenActivity.jsx'

/* Settings → Integrations → API tokens (docs/API_TOKENS.md): a token per program (an AI assistant
   over MCP, a planner, a script), each seeing and changing only what is ticked, revoked here. The
   server keeps only a hash, so a new token is shown once. */

export const MCP_REMOTE_DOCS = 'https://github.com/DuarteSantos8/openGym/blob/main/docs/MCP_REMOTE.md'
export const ICON = { workouts: 'dumbbell', plans: 'calendar', bodyweight: 'scale', measurements: 'ruler', notes: 'pencil', settings: 'gear' }
export const TINT = { workouts: 'var(--green)', plans: 'var(--orange)', bodyweight: 'var(--teal)', measurements: 'var(--indigo)', notes: 'var(--yellow)', settings: 'var(--grey)' }
const sheet = render => useUI.getState().openSheet(render)
const errText = e => e?.message || t('Something went wrong')

export default function ApiTokensPage() {
  const config = useStore(s => s.config)
  const toast = useUI(s => s.toast)
  const [data, setData] = useState(null)
  const [error, setError] = useState(false)
  // Only a loaded list speaks for the server's connector address; a token change sends just tokens.
  const [listed, setListed] = useState(false)
  const load = useCallback(() => listTokens().then(d => { setData(d); setListed(true); setError(false) }).catch(() => setError(true)), [])
  useEffect(() => { load() }, [load])
  const mcp = data?.mcp ?? !!config?.mcp
  // A fresh list with no custom address uses the regular server address.
  const address = (listed ? data : config)?.mcpAddress || mcpAddress()
  const tokens = data?.tokens || []
  // The categories the server holds, when it says (a newer server than this app has more of them).
  const categories = knownCategories(data?.categories) || TOKEN_CATEGORIES

  const open = tok => sheet(close => <TokenDetail tok={tok} close={close} onRevoked={d => { setData(cur => ({ ...cur, tokens: d.tokens })); toast(t('Token revoked')) }} />)
  const add = () => sheet(close => <NewToken close={close} defaultDays={data?.defaultDays || 90} categories={categories} onMade={d => setData(cur => ({ ...cur, tokens: d.tokens }))} />)
  const activity = () => sheet(close => <ActivitySheet close={close} />)
  const revokeAll = () => confirmSheet({
    title: t('Revoke all tokens?'), message: t('Every program using one stops getting in right away.'), confirmText: t('Revoke all'), danger: true,
    onConfirm: () => revokeToken(null).then(d => { setData(cur => ({ ...cur, tokens: d.tokens })); toast(t('Token revoked')) }).catch(e => toast(errText(e))),
  })

  return <>
    <p className="sect-f intg-intro">{t('A token lets one program, like an AI assistant, see or change only what you tick. Never more than you can, and only your own profile.')}</p>
    {error && <Section><Row icon="warning" iconTint="var(--orange)" title={t('Could not reach your server')} subtitle={t('Tap to try again')} onClick={load} /></Section>}
    {mcp && <Section title={t('MCP address')} footer={t('Add it as a custom connector in Claude or ChatGPT and sign in with openGym when it asks. Other assistants take a token from below.')}>
      <Row icon="plug" iconTint="var(--purple)" title={<span translate="no" className="tok-url">{address}</span>} accessory="none"
        onClick={async () => { if (await copyText(address)) toast(t('Copied')) }} value={t('Copy')} />
      <Row icon="chat" iconTint="var(--acc)" title={t('Step by step for Claude, ChatGPT and Gemini')} accessory="chevron" onClick={() => { window.location.hash = '#/assistants' }} />
    </Section>}
    <Section title={t('Your tokens')} footer={tokens.length ? null : t('No tokens yet. Make one for each program, so you can revoke them one by one.')}>
      {tokens.map(tok => <Row key={tok.id} icon="key" iconTint="var(--purple)" title={tok.name} accessory="chevron" onClick={() => open(tok)}
        subtitle={[tokenLine(tok.scopes, tok.kind), tok.used ? t('Used {0}', fmtAgo(tok.used)) : t('Never used')].join(' · ')} />)}
      <Row icon="plus" iconTint="var(--acc)" title={t('New token')} onClick={add} />
    </Section>
    <Section>
      <Row icon="history" iconTint="var(--grey)" title={t('Recent activity')} accessory="chevron" onClick={activity} />
    </Section>
    {tokens.length > 1 && <Section><Row icon="trash" danger title={t('Revoke all tokens')} onClick={revokeAll} /></Section>}
    <p className="sect-f">{t('How to connect an assistant:')} <a href={MCP_REMOTE_DOCS} target="_blank" rel="noopener noreferrer">docs/MCP_REMOTE.md</a></p>
  </>
}

function TokenDetail({ tok, close, onRevoked }) {
  const toast = useUI(s => s.toast)
  const [busy, setBusy] = useState(false)
  const revoke = () => {
    setBusy(true)
    revokeToken(tok.id).then(d => { close(); onRevoked(d) }).catch(e => { setBusy(false); toast(errText(e)) })
  }
  return <>
    <h3>{tok.name}</h3>
    <p className="intg-lead">{tokenLine(tok.scopes, tok.kind)}</p>
    <Section>
      <Row title={t('Starts with')} value={<span translate="no">ogt_{tok.hint}…</span>} />
      <Row title={t('Made')} value={fmtAgo(tok.created)} />
      <Row title={t('Last used')} value={tok.used ? fmtAgo(tok.used) : t('Never used')} />
      <Row title={t('Ends')} value={endsLabel(tok.exp)} />
    </Section>
    <TokenActivity id={tok.id} />
    <div className="intg-btns">
      <Button variant="danger" icon="trash" disabled={busy} onClick={revoke}>{t('Revoke')}</Button>
      <Button onClick={close}>{t('Done')}</Button>
    </div>
  </>
}

// Every token the profile has made, and what they did: its own sheet, since it outlives the tokens.
function ActivitySheet({ close }) {
  return <>
    <h3>{t('Recent activity')}</h3>
    <TokenActivity title={null} />
    <Button onClick={close}>{t('Done')}</Button>
  </>
}

/** The "It can" rows of a token or of a connector sign-in (views/Connect.jsx), then the Full access
 *  choice under them. `scopes` is a level per category and `onChange` gets the next one. Full
 *  access is never on unless someone turned it on, or every row says so: it is read from the rows,
 *  so lowering any of them takes it off. Turning it off goes back to what the rows said before it
 *  went on, or to See on each if they never said anything else. */
export function ScopePicker({ scopes, onChange, categories = TOKEN_CATEGORIES }) {
  const full = isFullAccess(scopes, categories)
  const before = useRef(null)
  const lineId = useId()
  const toggle = on => {
    if (on) { before.current = scopes; onChange(fullAccess(categories)); return }
    const back = before.current && !isFullAccess(before.current, categories) ? before.current : completeScopes(Object.fromEntries(categories.map(c => [c.id, 'view'])), categories)
    before.current = null
    onChange(back)
  }
  return <>
    <Section title={t('It can')} footer={t('See reads. Change directly also writes, over the exact version it read.')}>
      {categories.map(c => <SelectRow key={c.id} icon={ICON[c.id] || 'key'} iconTint={TINT[c.id] || 'var(--grey)'} title={categoryLabel(c.id)}
        value={scopes[c.id] || 'off'} options={levelOptions(c)} onChange={v => { before.current = null; onChange({ ...scopes, [c.id]: v }) }} />)}
    </Section>
    <Section footer={full ? <span id={lineId}>{fullAccessLine()}</span> : null}>
      <Row icon="bolt" iconTint="var(--orange)" title={t('Full access')}>
        <Switch aria-label={t('Full access')} aria-describedby={full ? lineId : undefined} checked={full} onChange={toggle} />
      </Row>
    </Section>
  </>
}

function NewToken({ close, defaultDays, categories, onMade }) {
  const toast = useUI(s => s.toast)
  const [name, setName] = useState('')
  // What it always started with: Workouts and Plans to see. Settings, like the rest, starts Off.
  const [scopes, setScopes] = useState(() => completeScopes({ workouts: 'view', plans: 'view' }, categories))
  const [days, setDays] = useState(defaultDays)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState(null)
  const [token, setToken] = useState(null)
  const nameRef = useRef(null)
  const make = async () => {
    if (categories.every(c => scopes[c.id] === 'off')) { setProblem(t('Pick at least one thing it may see.')); return }
    setBusy(true); setProblem(null)
    try {
      const d = await createToken({ name: name.trim() || t('API token'), scopes: completeScopes(scopes, categories), days })
      setToken(d.token)
      onMade(d)
    } catch (e) { setProblem(errText(e)) }
    setBusy(false)
  }
  if (token) return <>
    <h3>{t('Your new token')}</h3>
    <p className="intg-lead">{t('Copy it now: this is the only time openGym shows it. Treat it like a password.')}</p>
    <div className="intg-secret" role="group" aria-label={t('Your new token')} translate="no">{token}</div>
    <div className="intg-btns">
      <Button variant="tinted" icon="copy" onClick={async () => { if (await copyText(token)) toast(t('Copied')) }}>{t('Copy')}</Button>
      <Button variant="primary" onClick={close}>{t('Done')}</Button>
    </div>
  </>
  return <>
    <h3>{t('New token')}</h3>
    <div className="intg-field">
      <label className="intg-label" htmlFor="tok-name">{t('Name')}</label>
      <TextField ref={nameRef} id="tok-name" name="token-name" autoComplete="off" placeholder={t('For example: Claude')} value={name}
        onChange={e => setName(e.target.value)} maxLength={40} />
    </div>
    <ScopePicker scopes={scopes} categories={categories} onChange={next => { setScopes(next); setProblem(null) }} />
    <Section>
      <SelectRow icon="clock" iconTint="var(--grey)" title={t('Ends')} value={days}
        options={TOKEN_DAYS.map(d => ({ value: d, label: d === 365 ? t('After a year') : d ? t('After {0} days', d) : t('When you revoke it') }))} onChange={setDays} />
    </Section>
    {problem && <div className="intg-problem" role="alert">{problem}</div>}
    <Button variant="primary" disabled={busy} onClick={make}>{busy ? t('Making…') : t('Make token')}</Button>
  </>
}
