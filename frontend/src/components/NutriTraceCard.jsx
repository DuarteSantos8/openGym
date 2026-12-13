// The Extension Lab's NutriTrace card: connect the profile's own NutriTrace (an address and an API
// token with read:foods, sealed on the server), then search its food library and log a food into
// the diary's day. Talks only to openGym's /api/integrations routes; the server calls NutriTrace.
//
// A food logged here goes into the canonical diary (lib/nutrition/diary.js, S.nutritionEntries),
// with the provider's own id and the food's id in that library, so the same food imported again
// is recognised and does not become a second row.
import { useCallback, useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { api } from '../lib/api.js'
import { MEALS, nutriTraceProblem } from '../lib/nutrition-diary.js'
import { NUTRITRACE_SOURCE, addProviderEntry, nutriTraceEntry, providerEntryLogged } from '../lib/nutrition/provider-entry.js'
import { MEAL_LABEL } from './FoodDiary.jsx'
import { t } from '../lib/i18n.js'

const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body) })
const unitLabel = basis => (basis === '100ml' ? 'mL' : 'g')

function ConnectForm({ onConnected }) {
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async ev => {
    ev.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      const out = await post('/api/integrations/connect', { provider: 'nutritrace', url: url.trim(), token: token.trim() })
      setToken('')
      onConnected(out?.connection || null)
    } catch (err) { setError(t(err?.message || 'Could not connect')) }
    finally { setBusy(false) }
  }
  return <form className="diary-form nt-connect" onSubmit={submit} aria-label={t('Connect NutriTrace')}>
    <label className="diary-field diary-wide"><span>{t('NutriTrace address')}</span>
      <input name="nt-url" type="url" inputMode="url" autoComplete="off" placeholder="https://nutritrace.example.com" value={url} onChange={e => { setUrl(e.target.value); setError('') }} /></label>
    <label className="diary-field diary-wide"><span>{t('API token')}</span>
      <input name="nt-token" type="password" autoComplete="off" spellCheck={false} placeholder="nt_pat_..." value={token} onChange={e => { setToken(e.target.value); setError('') }} /></label>
    <p className="addon-footnote diary-wide">{t('Make one in NutriTrace under Settings, API Tokens, with the read:foods scope. openGym keeps it sealed on its server and never shows it again.')}</p>
    {error && <p className="addon-error" role="alert">{error}</p>}
    <div className="diary-actions"><button type="submit" className="diary-primary" disabled={busy} data-nt-connect>{busy ? t('Connecting…') : t('Connect')}</button></div>
  </form>
}

function Result({ food, day, meal }) {
  const update = useStore(s => s.update)
  // The diary itself says whether this food is already there: the row is true after a reload,
  // and a food logged in another meal is offered again.
  const added = useStore(s => providerEntryLogged(s.S, { source: NUTRITRACE_SOURCE, externalId: String(food.id), day, meal }))
  const [amount, setAmount] = useState(food.portion > 0 ? String(food.portion) : '100')
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const problem = nutriTraceProblem(food)
  const unit = unitLabel(food.basis)
  // The first press only asks. Nothing is written before the second one says yes.
  const ask = () => { setError(''); setConfirming(true) }
  const cancel = () => { setConfirming(false); setError('') }
  const add = () => {
    try {
      const record = nutriTraceEntry(food, { day, meal, amount: amount === '' ? Number.NaN : Number(amount) })
      if (!record) throw new Error('Could not log this food')
      update(s => { addProviderEntry(s, record) })
      setConfirming(false); setError('')
    } catch (err) {
      setConfirming(false)
      setError(err?.message === 'duplicate' ? t('Already in your diary.') : t(err?.message || 'Could not log this food'))
    }
  }
  const kcal = food.perPortion?.kcal
  return <li className="nt-result" data-nt-food={food.id}>
    <div className="diary-entry-main"><strong>{food.name}</strong>
      <span>{[food.brand, food.portion != null && food.unit ? `${food.portion} ${food.unit}` : '', kcal != null ? `${kcal} kcal` : ''].filter(Boolean).join(' · ')}</span>
      {confirming && <span>{t('Log {0} {1} of {2}?', amount, unit, food.name)}</span>}</div>
    {added ? <span className="nt-added" role="status">{t('Added')}</span>
      : !problem ? confirming
        ? <div className="nt-tools">
            <button type="button" className="btn primary" onClick={add} data-nt-confirm>{t('Add to diary')}</button>
            <button type="button" className="btn ghost dim" onClick={cancel} data-nt-cancel>{t('Cancel')}</button>
          </div>
        : <div className="nt-add">
            <input className="nt-amount" type="text" inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value); setError(''); setConfirming(false) }} aria-label={t('Amount of {0} in {1}', food.name, unit)} />
            <span className="nt-unit">{unit}</span>
            <button type="button" className="diary-primary" onClick={ask} data-nt-add>{t('Add')}</button>
          </div>
      : problem === 'implausible'
        ? <span className="addon-footnote nt-cannot">{t('Its values per 100 are ones no food can have. Check this food in NutriTrace.')}</span>
        : <span className="addon-footnote nt-cannot">{t('Measured in {0}: only g or mL can go into the diary.', food.unit || t('servings'))}</span>}
    {error && <p className="addon-error" role="alert">{error}</p>}
  </li>
}

export default function NutriTraceCard({ day }) {
  const [conn, setConn] = useState(undefined)   // undefined: loading, null: none
  const [loadError, setLoadError] = useState('')
  const [q, setQ] = useState('')
  const [meal, setMeal] = useState('snack')
  const [results, setResults] = useState(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState({ text: '', error: false })

  const load = useCallback(() => api('/api/integrations').then(d => {
    setConn((d?.connections || []).find(c => c.provider === 'nutritrace') || null); setLoadError('')
  }).catch(err => { setConn(null); setLoadError(t(err?.message || 'Could not load your connections')) }), [])
  useEffect(() => { load() }, [load])

  const search = async ev => {
    ev.preventDefault()
    if (busy) return
    setBusy(true); setNote({ text: '', error: false })
    try { const out = await api('/api/integrations/nutritrace/foods?q=' + encodeURIComponent(q.trim())); setResults(out?.foods || []) }
    catch (err) { setResults(null); setNote({ text: t(err?.message || 'Search failed'), error: true }); load() }
    finally { setBusy(false) }
  }
  const check = async () => {
    setNote({ text: t('Checking…'), error: false })
    try {
      const out = await post('/api/integrations/test', { id: conn.id })
      setNote(out?.ok ? { text: t('Connected, and the token can read your foods.'), error: false } : { text: t(out?.msg || 'The check failed.'), error: true })
      if (out?.connection) setConn(out.connection)
    } catch (err) { setNote({ text: t(err?.message || 'The check failed.'), error: true }) }
  }
  const disconnect = async () => {
    try { await post('/api/integrations/disconnect', { id: conn.id }); setConn(null); setResults(null); setNote({ text: '', error: false }) }
    catch (err) { setNote({ text: t(err?.message || 'Could not disconnect'), error: true }) }
  }

  return <section className="addon-card" aria-labelledby="nt-title">
    <div className="addon-headline">
      <div><span className="addon-kicker">{t('Nutrition · your NutriTrace')}</span><h2 id="nt-title">{t('NutriTrace foods')}</h2></div>
      <span className="addon-state" data-nt-state>{conn === undefined ? t('Loading') : !conn ? t('Not connected') : conn.status === 'attention' ? t('Needs attention') : conn.status === 'paused' ? t('Paused') : t('Connected')}</span>
    </div>
    <p>{t('Log foods from your own NutriTrace library. Only your search text goes to NutriTrace; nothing is written there.')}</p>
    {loadError && <p className="addon-error" role="alert">{loadError}</p>}
    {conn === null && <ConnectForm onConnected={c => { setConn(c); setNote({ text: '', error: false }) }} />}
    {conn && <>
      <p className="addon-note">{conn.info?.host || conn.label}{conn.lastError?.msg ? `: ${conn.lastError.msg}` : ''}</p>
      <form className="diary-quick nt-search" onSubmit={search} aria-label={t('Search your NutriTrace foods')}>
        <label className="diary-field"><span>{t('Search')}</span>
          <input name="nt-q" type="search" autoComplete="off" value={q} onChange={e => setQ(e.target.value)} placeholder="skyr" maxLength={80} /></label>
        <label className="diary-field"><span>{t('Add to')}</span>
          <select name="nt-meal" value={meal} onChange={e => setMeal(e.target.value)}>{MEALS.map(m => <option key={m} value={m}>{t(MEAL_LABEL[m])}</option>)}</select></label>
        <button type="submit" className="diary-primary" disabled={busy} data-nt-search>{busy ? t('Searching…') : t('Search')}</button>
      </form>
      {results && (results.length
        ? <ul className="nt-results" aria-live="polite">{results.map(f => <Result key={`${f.id}|${day}|${meal}`} food={f} day={day} meal={meal} />)}</ul>
        : <p className="addon-empty">{t('No foods in your NutriTrace match that.')}</p>)}
      <div className="nt-tools">
        <button type="button" className="diary-secondary" onClick={check} data-nt-check>{t('Check connection')}</button>
        <button type="button" className="diary-secondary" onClick={disconnect} data-nt-disconnect>{t('Disconnect')}</button>
      </div>
    </>}
    {note.text && <p className={note.error ? 'addon-error' : 'addon-footnote'} role={note.error ? 'alert' : 'status'}>{note.text}</p>}
  </section>
}
