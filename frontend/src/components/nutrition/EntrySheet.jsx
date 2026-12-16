import { useEffect, useRef, useState } from 'react'
import { useStore } from '../../store/useStore.js'
import { t } from '../../lib/i18n.js'
import { createEntry, MEALS, NUTRIENTS, OPTIONAL_NUTRIENTS, rescaledNutrients, nutrientChanged } from '../../lib/nutrition/entry.js'
import { addEntry, changeEntry, copyEntry } from '../../lib/nutrition/diary.js'
import { visibleOptionalEntries } from '../../lib/sync-merge.js'
import { isOn } from '../../lib/modules.js'
import DateField from '../DateField.jsx'
import ErrorState from '../ErrorState.jsx'
import { nutrientLabels } from './DiarySummary.jsx'
import SourceSnapshot from './SourceSnapshot.jsx'
import FavouriteToggle from './FavouriteToggle.jsx'
import { useReturnFocus } from './useReturnFocus.js'
export const mealLabels = () => ({ breakfast: t('Breakfast'), lunch: t('Lunch'), dinner: t('Dinner'), snack: t('Snack') })
export default function EntrySheet({ entry, prefill, day, owner, close }) {
  const currentOwner = useStore(s => s.user?.id || null)
  const enabled = useStore(s => isOn(s.S, 'nutrition'))
  const allowed = enabled && currentOwner === owner
  useEffect(() => { if (!allowed) close() }, [allowed, close])
  useReturnFocus()
  const source = entry || prefill
  const [values, setValues] = useState(() => ({
    label: source?.label || '', meal: source?.meal || 'snack',
    amount: source?.serving?.count ?? source?.amountG ?? source?.amountMl ?? '',
    unit: source?.serving ? 'serving' : source?.amountMl != null ? 'mL' : 'g',
    servingLabel: source?.serving?.label || '', servingSize: source?.serving?.size ?? '', servingUnit: source?.serving?.unit || 'g',
    ...Object.fromEntries(NUTRIENTS.map(k => [k, source?.[k] ?? ''])),
    ...Object.fromEntries(OPTIONAL_NUTRIENTS.map(k => [k, source?.[k] ?? ''])),
  }))
  const [dirty, setDirty] = useState(new Set())
  const [error, setError] = useState(false)
  // Where a copy of this entry would land: another day, another meal.
  const [copyDay, setCopyDay] = useState(entry?.day || day)
  const [copyMeal, setCopyMeal] = useState(entry?.meal || 'snack')
  const submitting = useRef(false)
  const set = (key, value) => { setValues(v => ({ ...v, [key]: value })); setDirty(d => new Set([...d, key])); setError(false) }
  // Changing the amount of a reused food scales its totals with it. The numbers come from the
  // food that was reused, so a total it does not know stays unknown. A total the person typed or
  // cleared is theirs: the scaling leaves it as they left it.
  const setAmount = (key, value) => {
    set(key, value)
    if (!prefill) return
    const pick = k => (key === k ? value : values[k])
    const scaled = rescaledNutrients(prefill, { amount: pick('amount'), unit: pick('unit'), servingSize: pick('servingSize'), servingUnit: pick('servingUnit') })
    if (!scaled) return
    for (const k of dirty) delete scaled[k]
    setValues(v => ({ ...v, ...scaled }))
  }
  const labels = nutrientLabels(), meals = mealLabels()
  const save = event => {
    event.preventDefault()
    if (submitting.current) return
    const current = useStore.getState()
    if (!isOn(current.S, 'nutrition') || (current.user?.id || null) !== owner) { close(); return }
    submitting.current = true
    try {
      if (entry) {
        const patch = Object.fromEntries([...dirty].map(k => [k, values[k]]))
        const amountKeys = ['amount', 'unit', 'servingLabel', 'servingSize', 'servingUnit']
        if (amountKeys.some(k => dirty.has(k))) for (const k of amountKeys) patch[k] = values[k]
        useStore.getState().update(s => {
          if (!visibleOptionalEntries(s, 'nutritionEntries').some(e => e.id === entry.id)) throw new Error('deleted')
          changeEntry(s, entry.id, patch)
        })
      } else {
        // EP-05b seam: pass a confirmed snapshot and creation-only provenance here.
        const record = createEntry({ ...values, day }, prefill ? { source: prefill.source, externalId: prefill.externalId, contentFingerprint: prefill.contentFingerprint, sourceSnapshot: prefill.sourceSnapshot } : undefined)
        // A reused food carries the source's numbers. When the person changes one of them the
        // numbers are theirs, not the source's, and the new entry says so: the same rule editEntry
        // uses. A food that was already corrected keeps saying so.
        if (prefill?.sourceSnapshot !== undefined && (prefill.editedFromSource === true || nutrientChanged(prefill, values, dirty)))
          record.editedFromSource = true
        useStore.getState().update(s => addEntry(s, record))
      }
      close()
    } catch { submitting.current = false; setError(true) }
  }
  const field = (key, title, numeric = false, change = set) => <label className="nutrition-field" key={key}>
    <span>{title}</span><input name={key} value={values[key]} onChange={e => change(key, e.target.value)}
      type={numeric ? 'number' : 'text'} inputMode={numeric ? 'decimal' : undefined} min={numeric ? 0 : undefined}
      max={numeric ? 1000000 : undefined} step={numeric ? 'any' : undefined} maxLength={numeric ? undefined : 200}
      required={key === 'label'} autoFocus={key === 'label'} />
  </label>
  // A copy is a new entry: it is written only here, and it is undone like any added food.
  const copy = () => {
    if (submitting.current) return
    const current = useStore.getState()
    if (!isOn(current.S, 'nutrition') || (current.user?.id || null) !== owner) { close(); return }
    submitting.current = true
    try {
      const record = copyEntry(current.S, entry.id, { day: copyDay, meal: copyMeal })
      useStore.getState().update(s => addEntry(s, record))
      close()
    } catch { submitting.current = false; setError(true) }
  }
  if (!allowed) return null
  return <form className="nutrition-form" onSubmit={save}>
    <h2>{entry ? t('Edit food') : t('Add food')}</h2>
    {source?.sourceSnapshot !== undefined && <SourceSnapshot value={source.sourceSnapshot} />}
    {source?.editedFromSource && <p className="ss">{t('You changed these totals. The source stays as it was.')}</p>}
    {/* The food as it was saved or reused, not the form: a favourite is saved content. */}
    {source && <FavouriteToggle food={source} owner={owner} />}
    {field('label', t('Food name'))}
    <label className="nutrition-field"><span>{t('Meal')}</span><select name="meal" value={values.meal} onChange={e => set('meal', e.target.value)}>
      {MEALS.map(m => <option key={m} value={m}>{meals[m]}</option>)}
    </select></label>
    <div className="nutrition-pair">{field('amount', t('Amount'), true, setAmount)}
      <label className="nutrition-field"><span>{t('Unit')}</span><select name="unit" value={values.unit} onChange={e => setAmount('unit', e.target.value)}>
        <option value="g">g</option><option value="mL">mL</option><option value="serving">{t('Serving')}</option>
      </select></label>
    </div>
    {values.unit === 'serving' && <>
      {field('servingLabel', t('Serving name'))}
      <div className="nutrition-pair">{field('servingSize', t('Amount per serving'), true, setAmount)}
        <label className="nutrition-field"><span>{t('Serving unit')}</span><select name="servingUnit" value={values.servingUnit} onChange={e => setAmount('servingUnit', e.target.value)}><option value="g">g</option><option value="mL">mL</option></select></label>
      </div>
    </>}
    <fieldset><legend>{t('Totals for this entry')}</legend>
      <p className="ss">{prefill ? t('Leave unknown values blank. Changing the amount scales these totals.') : t('Leave unknown values blank. Changing the amount does not change these totals.')}</p>
      <div className="nutrition-pair">{NUTRIENTS.map(k => field(k, labels[k], true))}</div>
    </fieldset>
    <fieldset><legend>{t('Optional totals')}</legend>
      <div className="nutrition-pair">{OPTIONAL_NUTRIENTS.map(k => field(k, labels[k], true))}</div>
    </fieldset>
    {entry && <fieldset><legend>{t('Copy to')}</legend>
      <div className="nutrition-datepair">
        <DateField value={copyDay} onChange={setCopyDay} label={t('Date')} />
        <label className="nutrition-field"><span>{t('Meal')}</span><select name="copyMeal" value={copyMeal} onChange={e => setCopyMeal(e.target.value)}>
          {MEALS.map(m => <option key={m} value={m}>{meals[m]}</option>)}
        </select></label>
      </div>
      <button className="btn" type="button" onClick={copy}>{t('Copy to')}</button>
    </fieldset>}
    {error && <ErrorState title={t('Could not save food')} text={t('Check the name, units and numbers. The entry may have changed on another device.')} />}
    <div className="nutrition-pair"><button className="btn" type="button" onClick={close}>{t('Cancel')}</button><button className="btn primary" type="submit">{t('Save')}</button></div>
  </form>
}
