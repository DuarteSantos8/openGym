import { Suspense, lazy, useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { useNavigate } from 'react-router-dom'
import Icon from '../components/Icon.jsx'
import { useStore } from '../store/useStore.js'
import { api } from '../lib/api.js'
import { todayISO } from '../lib/format.js'
import { pathBefore } from '../lib/nav.js'
import { workoutDay, sessionVolume } from '../lib/history.js'
import { trainingVolumeSeries } from '../lib/addon-trends.js'
import { previewActivityFile, activityFromPreview } from '../lib/addon-activity.js'
import { mergeImportedActivities, SPORT_LABEL } from '../lib/activities.js'
import { MEALS } from '../lib/nutrition-diary.js'
import { createEntry } from '../lib/nutrition/entry.js'
import { addEntry } from '../lib/nutrition/diary.js'
import { addonProduct, lookupInput, sourceFingerprint, sourceSnapshot, validateBarcode } from '../lib/nutrition/food-source.js'
import FoodDiary, { MEAL_LABEL } from '../components/FoodDiary.jsx'
import NutriTraceCard from '../components/NutriTraceCard.jsx'
import ProgressionLab from '../components/ProgressionLab.jsx'
import MovementLab from '../components/MovementLab.jsx'
import AnatomyViewer from '../components/AnatomyViewer.jsx'
import { StationTile } from '../kinetic/Station.jsx'
import './addons.css'
import './utility-jumps.css'
import { t } from '../lib/i18n.js'

const TrendChart = lazy(() => import('../components/AddonTrendChart.jsx'))

const formatMetric = (value, unit) => value == null ? t('Not reported') : `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${unit}`

function Metric({ label, value, unit }) {
  return <div className="addon-metric">
    <span className="addon-metric-label">{label}</span>
    <strong>{formatMetric(value, unit)}</strong>
  </div>
}

const BASIS = { '100g': 'Values per 100 g, as the label states.', '100ml': 'Values per 100 mL, as the label states.' }

// After a lookup: how much of it, at which meal, into the diary's day.
function LogFromLookup({ food, fetchedAt, day }) {
  const update = useStore(s => s.update)
  const [amount, setAmount] = useState('100')
  const [meal, setMeal] = useState('snack')
  const [state, setState] = useState({ done: false, error: '' })
  const unit = food.basis === '100ml' ? 'mL' : 'g'
  const log = ev => {
    ev.preventDefault()
    try {
      // The entry the food lookup writes: the product's own source snapshot, the amount the
      // person chose, and the totals of that amount. Nothing is logged without this button.
      const snapshot = sourceSnapshot(addonProduct(food, { fetchedAt }))
      const input = lookupInput(snapshot, amount === '' ? Number.NaN : Number(amount), unit)
      const record = createEntry({ ...input, day, meal }, {
        source: snapshot.source, externalId: snapshot.externalId,
        contentFingerprint: sourceFingerprint(snapshot), sourceSnapshot: snapshot,
      })
      update(s => { addEntry(s, record) })
      setState({ done: true, error: '' })
    } catch (err) {
      setState({ done: false, error: err?.message === 'barcode' ? t('Enter a valid barcode.') : t('Could not log this food') })
    }
  }
  if (state.done) return <p className="diary-logged" role="status">{t('Logged {0} {1} of {2} to {3}.', amount, unit, food.name, t(MEAL_LABEL[meal]).toLocaleLowerCase())}</p>
  return <form className="diary-quick" onSubmit={log} aria-label={t('Add to food diary')}>
    <label className="diary-field"><span>{t('Amount ({0})', unit)}</span>
      <input name="log-amount" type="text" inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value); setState({ done: false, error: '' }) }} /></label>
    <label className="diary-field"><span>{t('Meal')}</span>
      <select name="log-meal" value={meal} onChange={e => setMeal(e.target.value)}>{MEALS.map(m => <option key={m} value={m}>{t(MEAL_LABEL[m])}</option>)}</select></label>
    <button type="submit" className="diary-primary" data-log-lookup>{t('Add to diary')}</button>
    {state.error && <p className="addon-error" role="alert">{state.error}</p>}
  </form>
}

function FoodLookup({ enabled, day, onManual }) {
  const [barcode, setBarcode] = useState('')
  const [food, setFood] = useState(null)
  const [fetchedAt, setFetchedAt] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const lookup = async ev => {
    ev.preventDefault()
    if (!enabled || loading) return
    const code = barcode.trim()
    // One barcode rule, the one the diary uses: digits and a right check digit. A barcode that
    // fails it never reaches the network, and the food can still be logged by hand.
    if (!validateBarcode(code)) { setFood(null); setError(t('Enter a valid barcode.')); return }
    setLoading(true); setFood(null); setError('')
    try {
      const response = await api('/api/addons/food?barcode=' + encodeURIComponent(code))
      if (!response?.food) throw new Error('Product not found')
      setFood(response.food); setFetchedAt(new Date().toISOString())
    } catch (err) {
      setError(t(err?.message || 'Food lookup unavailable'))
    } finally { setLoading(false) }
  }
  return <section className="addon-card" aria-labelledby="addon-food-title">
    <div className="addon-headline">
      <div><span className="addon-kicker">{t('Nutrition · read only')}</span><h2 id="addon-food-title">{t('Nutrition lookup')}</h2></div>
      <span className="addon-state">{enabled ? t('Available') : t('Off by default')}</span>
    </div>
    <p>{t('Look up a product’s published nutrition per 100 g or mL using its barcode.')}</p>
    {!enabled && <p className="addon-note">{t('Needs a signed-in profile on a server with the nutrition lookup turned on (ADDON_NUTRITION=1).')}</p>}
    <form onSubmit={lookup} className="addon-form">
      <label htmlFor="addon-barcode">{t('Product barcode')}</label>
      <div className="addon-input-row">
        <input id="addon-barcode" name="barcode" type="text" inputMode="numeric" autoComplete="off"
          placeholder="3017620422003" maxLength={14} value={barcode} disabled={!enabled || loading}
          onChange={e => { setBarcode(e.target.value); setFood(null); setError('') }} />
        <button type="submit" data-lookup disabled={!enabled || loading}>{loading ? t('Looking up…') : t('Look up')}</button>
      </div>
    </form>
    {error && <p className="addon-error" role="alert">{error}</p>}
    {error && onManual && <button type="button" className="diary-secondary" data-manual-entry onClick={onManual}>{t('Log a food by hand')}</button>}
    {food && <div className="addon-food" aria-live="polite">
      <div className="addon-food-name"><strong>{food.name}</strong><span>{[food.brand, food.quantity].filter(Boolean).join(' · ')}</span></div>
      <div className="addon-metrics">
        <Metric label={t('Energy')} value={food.per100?.kcal} unit="kcal" />
        <Metric label={t('Protein')} value={food.per100?.proteinG} unit="g" />
        <Metric label={t('Carbs')} value={food.per100?.carbohydrateG} unit="g" />
        <Metric label={t('Fat')} value={food.per100?.fatG} unit="g" />
      </div>
      <p className="addon-footnote" data-basis>{t(BASIS[food.basis] || 'Per 100 g or mL, as the label states.')}</p>
      {food.allergens?.length > 0 && <p>{t('Reported allergens: {0}', food.allergens.join(', '))}</p>}
      <LogFromLookup key={food.barcode} food={food} fetchedAt={fetchedAt} day={day} />
      <p className="addon-footnote">{t('Source: Open Food Facts (ODbL database). Product data may be incomplete; check the label.')}</p>
    </div>}
    <p className="addon-footnote">{t('Nothing is sent on page load. Only the barcode you submit is looked up; no workout history is shared.')}</p>
  </section>
}

export function ActivityPreview() {
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState('')
  const pick = async ev => {
    const file = ev.target.files?.[0]
    if (!file) return
    setBusy(true); setResult(null); setError(''); setSaved('')
    try { setResult(await previewActivityFile(file)) }
    catch (err) { setError(t(err?.message || 'Could not read this activity')) }
    finally { setBusy(false); ev.target.value = '' }
  }
  const addToHistory = () => {
    const record = activityFromPreview(result)
    if (!record) return
    let added = 0
    useStore.getState().update(s => { added = mergeImportedActivities(s, [record]) })
    setSaved(added ? t('Added to history.') : t('Already in your history.'))
  }
  const record = result ? activityFromPreview(result) : null
  return <section className="addon-card" aria-labelledby="addon-activity-title">
    <div className="addon-headline">
      <div><span className="addon-kicker">{t('Training · on this device')}</span><h2 id="addon-activity-title">{t('Activity file preview')}</h2></div>
      <span className="addon-state">{t('No upload')}</span>
    </div>
    <p>{t('Inspect a FIT, TCX, or GPX activity file on this device before deciding what to do with it.')}</p>
    <label className="addon-picker">
      {busy ? t('Reading…') : t('Choose a GPX, TCX or FIT file')}
      <input type="file" accept=".gpx,.tcx,.fit" disabled={busy} onChange={pick} aria-label={t('Choose an activity file')} />
    </label>
    {error && <p role="alert" className="addon-error">{error}</p>}
    {result && <div className="addon-file-summary" aria-live="polite">
      <strong>{result.filename}</strong><span>{result.kind}</span>
      <div className="addon-metrics">
        <Metric label={t('Distance')} value={result.distanceKm} unit="km" />
        <Metric label={t('Duration')} value={result.durationMinutes} unit="min" />
        <Metric label={t('Sport')} value={t(SPORT_LABEL[result.sport] || 'Other sport')} unit="" />
      </div>
      {result.activityCount > 1 && <p className="ss" data-activity-count>{t('{0} activities found. Only the first one is added to your history.', result.activityCount)}</p>}
      {record ? <button className="btn primary" onClick={addToHistory}>{t('Add to history')}</button>
        : <p className="ss" role="status">{t('Unsupported entry')}</p>}
      {saved && <p role="status">{saved}</p>}
    </div>}
    <p className="addon-footnote">{t('The file stays on your device. Confirm to add it as an activity in your history.')}</p>
  </section>
}

function TrainingInsights({ S, workouts, unit }) {
  // The same volume as Stats and the heatmap: from the logged sets, with the profile's warm-up and
  // bodyweight settings (sessionVolume), not a cached total that may predate an edit.
  const rows = useMemo(() => trainingVolumeSeries(workouts, {
    end: todayISO(), days: 14, dayOf: workoutDay, volumeOf: w => sessionVolume(w, S)
  }), [workouts, S])
  const total = rows.reduce((sum, row) => sum + row.volume, 0)
  return <section className="addon-card addon-trends" aria-labelledby="addon-trends-title">
    <div className="addon-headline"><div>
      <span className="addon-kicker">{t('Insights · your data')}</span>
      <h2 id="addon-trends-title">{t('Training volume')}</h2>
    </div><span className="addon-state">{t('Last 14 days')}</span></div>
    {workouts.length ? <>
      <p>{t('{0} of recorded training volume across this window.', `${Math.round(total).toLocaleString()} ${unit}`)}</p>
      <Suspense fallback={<p>{t('Preparing chart…')}</p>}><TrendChart rows={rows} unit={unit} /></Suspense>
    </> : <p className="addon-empty">{t('Complete a workout to see a real training-volume chart. No sample data is shown.')}</p>}
  </section>
}

const ROADS = [
  { name: 'NutriTrace food library', status: 'Server opt-in', detail: 'Log from your own NutriTrace foods once the server admin adds nutritrace to INTEGRATIONS. Sending workouts to NutriTrace waits on measured calories.' },
  { name: 'Recipes and meal plans', status: 'Not connected', detail: 'Mealie can be connected as a separate recipe service.' },
  { name: 'Advanced progression', status: 'Simulation', detail: 'Liftosaur-style rules run in an isolated evaluator and are compared with the built-in progression above; applying one to a routine comes later.' },
  { name: 'Endurance activities', status: 'Not connected', detail: 'FitTrackee is optional once activity previews prove useful.' },
  { name: 'Camera coaching', status: 'Lab preview', detail: 'The Movement lab above counts squats on this device; other movements and real-device testing come next. Bluetooth sensors come later.' },
  { name: '3D anatomy explorer', status: 'Lab preview', detail: 'The 3D muscle map above uses a simplified Z-Anatomy model (CC BY-SA 4.0) and the same levels as the 2D map.' },
  { name: 'Automations and AI', status: 'Existing integrations first', detail: 'Use the built-in webhooks and MCP server before adding Node-RED or LangGraph.' },
]

function Roadmap() {
  return <section className="addon-card" aria-labelledby="addon-roadmap-title">
    <div className="addon-headline"><div>
      <span className="addon-kicker">{t('Integrations · transparency')}</span><h2 id="addon-roadmap-title">{t('Extension roadmap')}</h2>
    </div></div>
    <p>{t('These systems are not connected by this prototype. Adding a name here does not grant access to external services.')}</p>
    <div className="addon-roadmap">
      {ROADS.map(item => <div key={item.name} className="addon-roadmap-row"><div>
        <strong>{t(item.name)}</strong><p>{t(item.detail)}</p>
      </div><small>{t(item.status)}</small></div>)}
    </div>
  </section>
}

export default function Addons() {
  const S = useStore(s => s.S)
  const config = useStore(s => s.config)
  // Signing out keeps the config the session fetched; these two need a signed-in profile (the api
  // answers 401 otherwise), so they follow the user, not the config alone.
  const signedIn = !!useStore(s => s.user)
  const reduceMotion = useReducedMotion()
  const nav = useNavigate()
  // Back to the entry point when there is history, else to Settings → Integrations.
  const canGoBack = (window.history.state?.idx || 0) > 0
  const back = () => (canGoBack ? nav(-1) : nav('/settings/integrations', { replace: true }))
  const backPreview = canGoBack ? pathBefore() || '' : '/settings/integrations'
  const workouts = Array.isArray(S?.workouts) ? S.workouts : []
  const [day, setDay] = useState(todayISO)
  // A barcode that fails the check never reaches the network: the food is logged by hand instead.
  // A count, not a flag: every press opens the form, also after the last one was saved and closed.
  const [manual, setManual] = useState(0)
  const showNutriTrace = signedIn && config?.integrations?.providers?.includes('nutritrace')
  // Keep the cards mounted. Jumping should neither request the camera nor reset a form.
  const jump = event => {
    const button = event.currentTarget
    const heading = button.closest('.addons-page')?.querySelector('#' + button.getAttribute('aria-controls'))
    if (!heading) return
    heading.tabIndex = -1
    heading.focus({ preventScroll: true })
    heading.scrollIntoView?.({ block: 'start' })
  }
  return <div className="addons-page">
    <button type="button" className="sp-back addons-back" data-back={backPreview} onClick={back}><Icon name="chevronLeft" /><span>{canGoBack ? t('Back') : t('Integrations')}</span></button>
    <motion.header className="addons-hero" initial={reduceMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.26 }}>
      <h1>{t('More ways to train')}</h1>
      <p>{t('Optional, isolated additions to the tracker. Existing workout records are not changed here.')}</p>
      <button type="button" className="btn" onClick={() => nav('/tools?repbuddy=addons', { state: { fromRepBuddyLauncher: true } })}>
        <Icon name="camera" /> Rep Buddy · {t('Video')}
      </button>
    </motion.header>
    <div className="iv-addons-jump iv-utility-jumps">
      <fieldset>
        <legend>{t('Training')}</legend>
        <div className="iv-stations">
          <StationTile name="camera" label={t('Movement lab')} aria-controls="addon-move-title" onClick={jump} />
          <StationTile name="profile" label={t('3D muscle map')} aria-controls="addon-anatomy-title" onClick={jump} />
          <StationTile name="plates" label={t('Training volume')} aria-controls="addon-trends-title" onClick={jump} />
          <StationTile name="journal" label={t('Activity file preview')} aria-controls="addon-activity-title" onClick={jump} />
        </div>
      </fieldset>
      <fieldset>
        <legend>{t('Nutrition diary')}</legend>
        <div className="iv-stations">
          <StationTile name="nutrition" label={t('Food diary')} aria-controls="diary-title" onClick={jump} />
          <StationTile name="learn" label={t('Nutrition lookup')} aria-controls="addon-food-title" onClick={jump} />
          {showNutriTrace && <StationTile name="notebook" label={t('NutriTrace foods')} aria-controls="nt-title" onClick={jump} />}
        </div>
      </fieldset>
    </div>
    <div className="addons-layout">
      <MovementLab />
      <AnatomyViewer onExplore={id => nav('/muscles?m=' + id, { state: { from: '/addons' } })} />
      <TrainingInsights S={S} workouts={workouts} unit={S?.unit || 'kg'} />
      <ActivityPreview />
      <FoodDiary day={day} setDay={setDay} openManual={manual} />
      <FoodLookup enabled={signedIn && config?.addons?.nutrition === true} day={day} onManual={() => setManual(n => n + 1)} />
      {showNutriTrace && <NutriTraceCard day={day} />}
      {/* The rule editor and the roadmap are for tinkerers: folded away so the page reads as a few
          clear tools first (release pass). */}
      <details className="addon-card addon-advanced">
        <summary>{t('Advanced: progression rules and roadmap')}</summary>
        <ProgressionLab unit={S?.unit || 'kg'} />
        <Roadmap />
      </details>
    </div>
  </div>
}
