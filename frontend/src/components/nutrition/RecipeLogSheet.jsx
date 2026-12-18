// Log servings of a recipe (lib/nutrition/foods.js recipeEntry): how many, on which day and in
// which meal, with a preview of the entry it makes. Nothing is written until the person confirms.
// The entry is a snapshot: it never changes when the recipe does. The preview reads the recipe
// as it is now, so an edit made meanwhile on another device shows before anything is logged.
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../../store/useStore.js'
import { t } from '../../lib/i18n.js'
import { isOn } from '../../lib/modules.js'
import { MEALS, NUTRIENTS, OPTIONAL_NUTRIENTS } from '../../lib/nutrition/entry.js'
import { addEntry } from '../../lib/nutrition/diary.js'
import { formatNutrition } from '../../lib/nutrition/format.js'
import { recipeEntry, recipePortion, visibleRecipes } from '../../lib/nutrition/foods.js'
import DateField from '../DateField.jsx'
import ErrorState from '../ErrorState.jsx'
import { nutrientLabels } from './DiarySummary.jsx'
import { mealLabels } from './EntrySheet.jsx'
import { portionText, recipeProblem } from './RecipeSheet.jsx'
import { useReturnFocus } from './useReturnFocus.js'

export default function RecipeLogSheet({ id, day, owner, close }) {
  const currentOwner = useStore(s => s.user?.id || null)
  const enabled = useStore(s => isOn(s.S, 'nutrition'))
  const live = useStore(s => visibleRecipes(s.S).find(r => r.id === id) || null)
  const allowed = enabled && currentOwner === owner
  useEffect(() => { if (!allowed) close() }, [allowed, close])
  useReturnFocus()
  const [count, setCount] = useState('1')
  const [logDay, setLogDay] = useState(day)
  const [meal, setMeal] = useState('snack')
  const [error, setError] = useState(false)
  const submitting = useRef(false)
  if (!allowed) return null
  let preview = null, previewError = null
  if (live) try { preview = recipeEntry(live, { count, day: logDay, meal }) } catch (e) { previewError = e }
  const deleted = <ErrorState title={t('Recipe deleted')} text={t('This recipe was deleted, here or on another device. Nothing was logged.')} />
  const confirm = event => {
    event.preventDefault()
    if (submitting.current) return
    const current = useStore.getState()
    if (!isOn(current.S, 'nutrition') || (current.user?.id || null) !== owner) { close(); return }
    submitting.current = true
    try {
      useStore.getState().update(s => {
        // A recipe deleted meanwhile, here or on another device, is not logged.
        const recipe = visibleRecipes(s).find(r => r.id === id)
        if (!recipe) throw new Error('deleted')
        addEntry(s, recipeEntry(recipe, { count, day: logDay, meal }))
      })
      close()
    } catch (e) { submitting.current = false; setError(e?.message === 'deleted' ? 'deleted' : true) }
  }
  const labels = nutrientLabels(), meals = mealLabels()
  const keys = [...NUTRIENTS, ...OPTIONAL_NUTRIENTS.filter(k => preview && preview[k] !== undefined)]
  return <form className="nutrition-form" onSubmit={confirm} aria-labelledby="recipe-log-title">
    <h2 id="recipe-log-title">{t('Log recipe')}</h2>
    {!live ? deleted : <>
      <p><strong>{live.label}</strong></p>
      <label className="nutrition-field"><span>{t('Servings to log')}</span>
        <input name="count" type="number" inputMode="decimal" min="0" max="100" step="any" value={count} required autoFocus
          aria-invalid={!preview} onChange={e => { setCount(e.target.value); setError(false) }} /></label>
      <div className="nutrition-datepair">
        <DateField value={logDay} onChange={v => { setLogDay(v); setError(false) }} label={t('Date')} />
        <label className="nutrition-field"><span>{t('Meal')}</span><select name="meal" value={meal} onChange={e => setMeal(e.target.value)}>
          {MEALS.map(m => <option key={m} value={m}>{meals[m]}</option>)}
        </select></label>
      </div>
      <section aria-live="polite"><h3>{t('Totals for this entry')}</h3>
        {preview ? <>
          <p className="ss">{portionText(preview)}</p>
          {!preview.serving && recipePortion(live).mixed && <p className="ss">{t('The ingredients mix grams and millilitres, so this entry has no amount. Add the cooked total to the recipe to log one.')}</p>}
          <dl className="nutrition-source-values">{keys.map(k => <div key={k} data-nutrient={k}><dt>{labels[k]}</dt><dd>{preview[k] === undefined ? t('Unknown') : formatNutrition(preview[k])}</dd></div>)}</dl>
          {keys.some(k => preview[k] === undefined) && <p className="ss">{t('Nutrients an ingredient does not know are left out.')}</p>}
        </> : <p role="status">{previewError?.message === 'tiny' ? recipeProblem(previewError) : t('Check the amount and calculated totals.')}</p>}
      </section>
    </>}
    {error && live && error !== 'deleted' && <ErrorState title={t('Could not save food')} text={t('Check the name, servings and amounts. The recipe may have changed on another device.')} />}
    <div className="nutrition-pair"><button className="btn" type="button" onClick={close}>{t('Cancel')}</button>
      <button className="btn primary" type="submit" disabled={!preview}>{t('Log food')}</button></div>
  </form>
}
