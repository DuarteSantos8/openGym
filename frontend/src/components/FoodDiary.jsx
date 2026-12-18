// The food diary card of the Extension Lab (lib/nutrition-diary.js holds every rule). One day at a
// time: its totals, its entries by meal, and a form to log a food by hand. A barcode lookup logs
// into the same day through the parent's `onLog`.
//
// The form writes into the canonical diary (lib/nutrition/diary.js, S.nutritionEntries): the rows
// of the old diary are read and never written any more.
import { useEffect, useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { todayISO } from '../lib/format.js'
import { MEALS, removeFood, restoreFood, nutrientsOf, dayRows, dayTotalsFor } from '../lib/nutrition-diary.js'
import { deleteEntry, undoEntry, addEntry } from '../lib/nutrition/diary.js'
import { manualEntry } from '../lib/nutrition/manual-entry.js'
import { formatNutrition, noneKnown } from '../lib/nutrition/format.js'
import { t, tn, dateLocale } from '../lib/i18n.js'

export const MEAL_LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' }

/** `d` moved by `n` days, as an ISO date. Calendar arithmetic in UTC, so no DST skips a day. */
export const shiftDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)

const fmt = (v, unit) => v == null ? t('Not given') : `${formatNutrition(v)} ${unit}`
const dayLabel = (d, today) => d === today ? t('Today') : d === shiftDay(today, -1) ? t('Yesterday')
  : new Date(d + 'T12:00:00Z').toLocaleDateString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

function Totals({ totals }) {
  const gaps = Object.entries(totals.missing).filter(([, n]) => n > 0)
  // A total no entry of the day gave is unknown ('–'), not an intake of zero.
  const shown = (k, unit) => noneKnown(totals.missing[k], totals.entries) ? '–' : `${formatNutrition(totals[k])} ${unit}`
  return <div className="diary-totals" aria-live="polite">
    <div className="addon-metrics diary-metrics">
      <div className="addon-metric"><span className="addon-metric-label">{t('Energy')}</span><strong>{shown('kcal', 'kcal')}</strong></div>
      <div className="addon-metric"><span className="addon-metric-label">{t('Protein')}</span><strong>{shown('proteinG', 'g')}</strong></div>
      <div className="addon-metric"><span className="addon-metric-label">{t('Carbs')}</span><strong>{shown('carbohydrateG', 'g')}</strong></div>
      <div className="addon-metric"><span className="addon-metric-label">{t('Fat')}</span><strong>{shown('fatG', 'g')}</strong></div>
    </div>
    {gaps.length > 0 && <p className="addon-footnote" data-gaps>
      {t('Totals leave out values the label did not give: {0}.', gaps.map(([k, n]) => tn('{1} on {0} entry', '{1} on {0} entries', n, t({ kcal: 'energy', proteinG: 'protein', carbohydrateG: 'carbs', fatG: 'fat' }[k]))).join(', '))}
    </p>}
  </div>
}

const blank = { name: '', amount: '100', basis: 'g', meal: 'breakfast', kcal: '', proteinG: '', carbohydrateG: '', fatG: '' }

function ManualForm({ day, onDone }) {
  const update = useStore(s => s.update)
  const [f, setF] = useState(blank)
  const [error, setError] = useState('')
  const set = k => e => { setF(v => ({ ...v, [k]: e.target.value })); setError('') }
  const submit = ev => {
    ev.preventDefault()
    const input = { d: day, meal: f.meal, name: f.name, amount: f.amount === '' ? NaN : Number(f.amount), basis: f.basis,
      per100: { kcal: f.kcal, proteinG: f.proteinG, carbohydrateG: f.carbohydrateG, fatG: f.fatG } }
    // The diary the app writes now: one entry, with the totals of the amount that was typed.
    try {
      const record = manualEntry(input)
      update(s => { addEntry(s, record) })
      setF({ ...blank, meal: f.meal }); onDone?.()
    } catch (err) { setError(t(err?.message || 'Could not log this food')) }
  }
  const field = (k, label) => <label className="diary-field"><span>{label}</span>
    <input name={k} type="text" inputMode="decimal" autoComplete="off" value={f[k]} onChange={set(k)} /></label>
  return <form className="diary-form" onSubmit={submit} aria-label={t('Log a food by hand')}>
    <label className="diary-field diary-wide"><span>{t('Food')}</span>
      <input name="name" type="text" maxLength={80} autoComplete="off" value={f.name} onChange={set('name')} placeholder={t('Greek yogurt')} /></label>
    <label className="diary-field"><span>{t('Amount')}</span>
      <input name="amount" type="text" inputMode="decimal" autoComplete="off" value={f.amount} onChange={set('amount')} /></label>
    <label className="diary-field"><span>{t('Unit')}</span>
      <select name="basis" value={f.basis} onChange={set('basis')}><option value="g">g</option><option value="ml">mL</option></select></label>
    <label className="diary-field"><span>{t('Meal')}</span>
      <select name="meal" value={f.meal} onChange={set('meal')}>{MEALS.map(m => <option key={m} value={m}>{t(MEAL_LABEL[m])}</option>)}</select></label>
    <fieldset className="diary-per100">
      <legend>{t('Per 100 {0}, from the label (leave blank if not given)', f.basis === 'ml' ? 'mL' : 'g')}</legend>
      {field('kcal', 'kcal')}{field('proteinG', t('Protein g'))}{field('carbohydrateG', t('Carbs g'))}{field('fatG', t('Fat g'))}
    </fieldset>
    {error && <p className="addon-error" role="alert">{error}</p>}
    <div className="diary-actions"><button type="submit" className="diary-primary" data-log-manual>{t('Log food')}</button></div>
  </form>
}

export default function FoodDiary({ day, setDay, openManual = false }) {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const toast = useUI(s => s.toast)
  const [adding, setAdding] = useState(false)
  const today = todayISO()
  // A barcode that failed the check sends the person here: the form opens by hand. `openManual`
  // counts the presses (views/Addons.jsx), so each one opens the form, also after a save.
  useEffect(() => { if (openManual) setAdding(true) }, [openManual])
  // The day as it is written now (the canonical diary) and the rows of the old diary.
  const entries = useMemo(() => dayRows(S, day), [S, day])
  const totals = useMemo(() => dayTotalsFor(S, day), [S, day])
  const remove = entry => {
    const name = entry.supported === false ? t('Unsupported entry') : entry.name
    // An entry of the canonical diary is removed from there, and undone like any added food.
    if (entry.canonical) {
      update(s => { deleteEntry(s, entry.id) })
      toast?.(t('Removed {0}', name), { action: t('Undo'), onAction: () => update(s => { undoEntry(s, entry.id) }) })
      return
    }
    const stored = S.foodLog?.[entry.id]
    update(s => { removeFood(s, entry.id) })
    toast?.(t('Removed {0}', name), { action: t('Undo'), onAction: () => update(s => { restoreFood(s, entry.id, stored) }) })
  }
  return <section className="addon-card diary" aria-labelledby="diary-title">
    <div className="addon-headline">
      <div><span className="addon-kicker">{t('Nutrition · synced diary')}</span><h2 id="diary-title">{t('Food diary')}</h2></div>
      <div className="diary-daynav" role="group" aria-label={t('Day')}>
        <button type="button" onClick={() => setDay(shiftDay(day, -1))} aria-label={t('Previous day')}>‹</button>
        <span data-day={day}>{dayLabel(day, today)}</span>
        <button type="button" onClick={() => setDay(shiftDay(day, 1))} disabled={day >= today} aria-label={t('Next day')}>›</button>
      </div>
    </div>
    <Totals totals={totals} />
    {entries.length === 0
      ? <p className="addon-empty">{day === today ? t('Nothing logged for today. Look up a barcode or log a food by hand.') : t('Nothing logged for this day. Look up a barcode or log a food by hand.')}</p>
      : MEALS.filter(m => entries.some(e => e.meal === m)).map(m => <div key={m} className="diary-meal">
        <h3>{t(MEAL_LABEL[m])}</h3>
        <ul>{entries.filter(e => e.meal === m).map(e => {
          const n = nutrientsOf(e)
          const name = e.supported === false ? t('Unsupported entry') : e.name
          return <li key={e.key} className="diary-entry" data-entry={e.id}>
            <div className="diary-entry-main"><strong>{name}</strong>
              <span>{e.supported === false ? t('Kept unchanged. Use a compatible app to edit this entry.') : <>{e.amount == null ? t('Amount unknown') : `${formatNutrition(e.amount)} ${e.basis === 'ml' ? 'mL' : 'g'}`}{e.brand ? ` · ${e.brand}` : ''}{e.src.kind === 'off' ? ' · Open Food Facts' : ''}</>}</span></div>
            <div className="diary-entry-kcal">{fmt(n.kcal, 'kcal')}</div>
            <button type="button" className="diary-remove" onClick={() => remove(e)} aria-label={t('Remove {0}', name)}>×</button>
          </li>
        })}</ul>
      </div>)}
    {adding ? <ManualForm day={day} onDone={() => setAdding(false)} />
      : <button type="button" className="diary-secondary" onClick={() => setAdding(true)} data-open-manual>{t('Log a food by hand')}</button>}
    <p className="addon-footnote">{t('Saved in your profile and synced like your workouts. Nothing here is sent to Open Food Facts.')}</p>
  </section>
}
