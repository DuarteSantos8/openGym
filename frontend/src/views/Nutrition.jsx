import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { formatNutrition, formatTotal } from '../lib/nutrition/format.js'
import { isOn } from '../lib/modules.js'
import { MEALS, NUTRIENTS, localDay } from '../lib/nutrition/entry.js'
import { addDays, nutritionDays, deleteEntry, undoEntry, foodSuggestions, mealTotals, optionalTotals, weekTotals } from '../lib/nutrition/diary.js'
import Icon from '../components/Icon.jsx'
import { removeFood, restoreFood } from '../lib/nutrition-diary.js'
import DateField from '../components/DateField.jsx'
import Skeleton from '../components/Skeleton.jsx'
import DiarySummary, { nutrientLabels } from '../components/nutrition/DiarySummary.jsx'
import HydrationCard from '../components/nutrition/HydrationCard.jsx'
import FoodTargets from '../components/nutrition/FoodTargets.jsx'
import EntrySheet, { mealLabels } from '../components/nutrition/EntrySheet.jsx'
import OntImport from '../components/nutrition/OntImport.jsx'
import FoodLookup from '../components/nutrition/FoodLookup.jsx'
import FavouriteToggle from '../components/nutrition/FavouriteToggle.jsx'
import { Favourites, Recipes } from '../components/nutrition/SavedFoods.jsx'
import '../components/nutrition/nutrition.css'

export default function Nutrition() {
  const S = useStore(s => s.S), ready = useStore(s => s.ready)
  const owner = useStore(s => s.user?.id ?? null)
  const nav = useNavigate()
  const [day, setDay] = useState(localDay)
  const [query, setQuery] = useState(''), [order, setOrder] = useState('recent')
  const [removed, setRemoved] = useState(null)
  if (!isOn(S, 'nutrition')) return null
  if (!ready) return <Skeleton label={t('Loading…')} />
  const days = nutritionDays(S, { from: day, to: day }), rows = days[day] || [], meals = mealLabels()
  const labels = nutrientLabels()
  const week = weekTotals(S, day)
  // A number the diary knows, and how many entries did not say. An unknown value is never
  // shown as a zero, and a total none of the `entries` entries gave is unknown as a whole. The
  // optional totals of a meal join the line only when an entry of that meal has them.
  const totalsLine = (totals, optional = {}, entries = 0) => [...NUTRIENTS, ...Object.keys(optional)].map(k => {
    const total = totals[k] || optional[k], { unknown } = total
    return `${labels[k]} ${formatTotal(total, entries)}${unknown ? ` (${tn('{0} entry unknown', '{0} entries unknown', unknown)})` : ''}`
  }).join(' · ')
  const weekEntries = (week.days || []).reduce((n, d) => n + d.entries, 0)
  const open = (entry, prefill) => {
    const owner = useStore.getState().user?.id || null
    useUI.getState().openSheet(close => <EntrySheet entry={entry} prefill={prefill} day={day} owner={owner} close={close} />)
  }
  const remove = row => {
    const store = useStore.getState()
    if ((store.user?.id ?? null) !== owner || !isOn(store.S, 'nutrition')) return
    const removed = { id: row.id, kind: row.kind, owner, entry: store.S.foodLog?.[row.id] }
    let tombstone
    store.update(s => {
      if (row.kind === 'legacy') {
        removeFood(s, row.id)
        tombstone = s.foodLog?.[row.id]
      } else deleteEntry(s, row.id)
    })
    if (row.kind === 'legacy') {
      // update() stamps this object before joining another tab's saved state. Retain our own
      // deletion's stamp, and offer Undo only if that deletion survives the join.
      removed.stamp = tombstone?._ts
      const current = useStore.getState().S.foodLog?.[row.id]
      if (!current || current._ts !== removed.stamp || Object.keys(current).length !== 1) { setRemoved(null); return }
    }
    setRemoved(removed)
  }
  const undo = () => {
    const store = useStore.getState()
    if (!removed || (store.user?.id ?? null) !== removed.owner || !isOn(store.S, 'nutrition')) return
    if (removed.kind === 'legacy') {
      // The store joins pending same-owner saves before checking the deletion this Undo owns.
      store.update(s => restoreFood(s, removed.id, removed.entry), true, { guard: ({ S, user }) => {
        const current = S.foodLog?.[removed.id]
        return (user?.id ?? null) === removed.owner && isOn(S, 'nutrition') &&
          !!current && current._ts === removed.stamp && Object.keys(current).length === 1
      } })
    } else store.update(s => undoEntry(s, removed.id))
    setRemoved(null)
  }
  return <div className="narrow nutrition">
    <header className="nutrition-header hdr">
      <button type="button" className="iconbtn" data-back="/home" aria-label={t('Back')} onClick={() => nav('/home')}><Icon name="chevronLeft" /></button>
      <h1>{t('Nutrition diary')}</h1>
      <button type="button" className="btn primary" onClick={() => open()}>{t('Add food')}</button>
    </header>
    <div className="iv-nutrition-day">
      <DateField label={t('Date')} value={day} onChange={setDay} />
      <div role="group" aria-label={t('Date')}>
        <button type="button" className="btn" aria-label={t('Previous day')} onClick={() => setDay(addDays(day, -1))}><Icon name="chevronLeft" /></button>
        <button type="button" className="btn tinted" onClick={() => setDay(localDay())}>{t('Today')}</button>
        <button type="button" className="btn" aria-label={t('Next day')} onClick={() => setDay(addDays(day, 1))}><Icon name="chevronRight" /></button>
      </div>
    </div>
    <DiarySummary S={S} day={day} />
    {week.loggedDays > 0 && <p className="card ss nutrition-week-totals">{t('This week')}: {t('Days logged')} {week.loggedDays} · {t('Weekly average')}: {totalsLine(week.averages, {}, weekEntries)}</p>}
    {removed && removed.owner === owner && <div role="status" className="nutrition-header card"><span>{t('Food deleted')}</span><button className="btn" onClick={undo}>{t('Undo')}</button></div>}
    {!rows.length && <p className="card muted">{t('No food logged for this day.')}</p>}
    {[...MEALS, 'undated'].map(meal => {
      const entries = meal === 'undated' ? days[''] || [] : rows.filter(row => row.meal === meal)
      if (!entries.length) return null
      return <section className="card" key={meal}><h2>{meal === 'undated' ? t('Undated entries') : meals[meal]}</h2>
        {meal !== 'undated' && <p className="ss nutrition-meal-totals">{totalsLine(mealTotals(S, day, meal), optionalTotals(S, day, meal), entries.length)}</p>}
        <ul className="nutrition-list">
        {entries.map(row => {
          const { entry: e, supported, kind } = row
          const name = supported ? kind === 'legacy' ? e.name : e.label : t('Unsupported entry')
          return <li key={row.key} data-entry-kind={kind} data-entry-id={row.id}>
            <div className="nutrition-entry"><strong>{name}</strong>
              {supported && <span className="ss">{kind === 'legacy' ? formatNutrition(e.amount) + (e.basis === 'ml' ? ' mL' : ' g') : e.amountG != null ? formatNutrition(e.amountG) + ' g' : e.amountMl != null ? formatNutrition(e.amountMl) + ' mL' : t('Amount unknown')}
                {e.serving && ` · ${formatNutrition(e.serving.count)} × ${e.serving.label} (${formatNutrition(e.serving.size)} ${e.serving.unit})`}</span>}
              {kind === 'legacy' && <span className="ss">{t('Nutrition · read only')}</span>}
              {!supported && <span className="ss">{t('Kept unchanged. Use a compatible app to edit this entry.')}</span>}
            </div>
            <div className="nutrition-actions">{supported && kind === 'canonical' && <FavouriteToggle food={e} owner={owner} name={name} />}{supported && kind === 'canonical' && <button className="btn" onClick={() => open(e)}>{t('Edit')}</button>}<button className="btn" aria-label={`${t('Delete')}: ${name}`} onClick={() => remove(row)}>{t('Delete')}</button></div>
          </li>
        })}
      </ul></section>
    })}
    <HydrationCard day={day} />
    <FoodLookup key={day} day={day} />
    <FoodTargets />
    <section className="card"><h2>{t('Your foods')}</h2><p className="ss">{t('Choose an earlier entry to prefill a new one.')}</p>
      <label className="nutrition-field"><span>{t('Search your foods')}</span><input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <label className="nutrition-field"><span>{t('Order')}</span><select value={order} onChange={e => setOrder(e.target.value)}><option value="recent">{t('Recent')}</option><option value="frequent">{t('Frequent')}</option></select></label>
      <div className="nutrition-suggestions">{foodSuggestions(S, { query, order }).map(e => <button className="btn" key={e.id} onClick={() => open(null, e)}>{e.label}</button>)}</div>
    </section>
    <Favourites owner={owner} onUse={f => open(null, f)} />
    <Recipes owner={owner} day={day} />
    <OntImport key={owner ?? 'guest'} owner={owner} />
  </div>
}
