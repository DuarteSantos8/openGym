// A recipe, new or edited (lib/nutrition/foods.js): a name, how many servings it makes, and its
// ingredients, each a snapshot of a favourite, a past diary food or one typed by hand. Changing an
// ingredient's quantity scales its totals in its own unit. Nothing is written until Save, and the
// save checks the account and the module the sheet was opened for, as the entry sheet does.
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../../store/useStore.js'
import { t } from '../../lib/i18n.js'
import { isOn } from '../../lib/modules.js'
import { NUTRIENTS, OPTIONAL_NUTRIENTS } from '../../lib/nutrition/entry.js'
import { foodSuggestions } from '../../lib/nutrition/diary.js'
import { formatNutrition } from '../../lib/nutrition/format.js'
import {
  LIMITS,
  addRecipe, changeRecipe, createRecipe, editRecipe, handIngredient, ingredientFrom, recipePortion, recipeTotals,
  rescaleIngredient, visibleFavourites, visibleRecipes,
} from '../../lib/nutrition/foods.js'
import ErrorState from '../ErrorState.jsx'
import { nutrientLabels } from './DiarySummary.jsx'
import { useReturnFocus } from './useReturnFocus.js'

// How a portion reads: "1.5 × bowl (40 g)", "250 mL", or unknown.
export function portionText(x) {
  if (x?.serving) return `${formatNutrition(x.serving.count)} × ${x.serving.label} (${formatNutrition(x.serving.size)} ${x.serving.unit})`
  if (typeof x?.amountG === 'number') return `${formatNutrition(x.amountG)} g`
  if (typeof x?.amountMl === 'number') return `${formatNutrition(x.amountMl)} mL`
  return t('Amount unknown')
}
const amountOf = i => i.serving ? i.serving.count : i.amountG ?? i.amountMl
const unitOf = i => i.serving ? i.serving.label : i.amountG != null ? 'g' : 'mL'
let rowSeq = 0
const row = ingredient => ({ key: ++rowSeq, base: ingredient, current: ingredient, amount: String(amountOf(ingredient)) })
const blankHand = { label: '', amount: '', unit: 'g', ...Object.fromEntries(NUTRIENTS.map(k => [k, ''])) }

// What to tell the person when a recipe cannot be saved or logged, by the reason foods.js gives.
export function recipeProblem(error, ingredients) {
  const why = error?.message
  if (why === 'ingredients' && ingredients === 0) return t('Add at least one ingredient.')
  if (why === 'servings') return t('Servings must be from {0} to {1}.', formatNutrition(LIMITS.minServings), formatNutrition(LIMITS.servings))
  if (why === 'too-large') return t('One serving of this recipe is more than one diary entry can hold. Make more servings or check the amounts.')
  if (why === 'too-small' || why === 'tiny') return t('One serving of this recipe is too small to have an amount. Make fewer servings or check the amounts.')
  return t('Check the name, servings and amounts. The recipe may have changed on another device.')
}

/** One serving's totals as the sheet shows them: known, unknown, or known in part. */
export function PerServing({ recipe }) {
  const labels = nutrientLabels(), totals = recipeTotals(recipe), n = recipe.ingredients.length
  const keys = [...NUTRIENTS, ...OPTIONAL_NUTRIENTS.filter(k => totals[k].missing < n)]
  return <dl className="nutrition-source-values">{keys.map(k => {
    const { value, missing } = totals[k]
    return <div key={k} data-nutrient={k}><dt>{labels[k]}</dt><dd>{missing === 0 ? formatNutrition(value)
      : missing === n ? t('Unknown') : t('At least {0} (incomplete, ingredients without a value: {1})', formatNutrition(value), missing)}</dd></div>
  })}</dl>
}

export default function RecipeSheet({ recipe, owner, close }) {
  const currentOwner = useStore(s => s.user?.id || null)
  const enabled = useStore(s => isOn(s.S, 'nutrition'))
  const S = useStore(s => s.S)
  const allowed = enabled && currentOwner === owner
  useEffect(() => { if (!allowed) close() }, [allowed, close])
  useReturnFocus()
  const [name, setName] = useState(recipe?.label || '')
  const [servings, setServings] = useState(recipe ? String(recipe.servings) : '1')
  const [rows, setRows] = useState(() => (recipe?.ingredients || []).map(row))
  const [prepared, setPrepared] = useState(recipe?.preparedTotal ? String(recipe.preparedTotal.amount) : '')
  const [preparedUnit, setPreparedUnit] = useState(recipe?.preparedTotal?.unit || 'g')
  const [query, setQuery] = useState('')
  const [hand, setHand] = useState(null)
  const [error, setError] = useState(null), [handError, setHandError] = useState(false)
  // A new ingredient takes the focus: its amount field, labelled with its name.
  const focusRow = useRef(null)
  useEffect(() => {
    if (focusRow.current == null) return
    const el = document.querySelector(`[name="ingredient-${focusRow.current}"]`)
    focusRow.current = null
    el?.focus()
  })
  const [dirty, setDirty] = useState(new Set())
  const submitting = useRef(false)
  const touch = k => { setDirty(d => new Set([...d, k])); setError(null) }
  const labels = nutrientLabels()

  const setAmount = (key, value) => {
    touch('ingredients')
    setRows(rs => rs.map(r => {
      if (r.key !== key) return r
      let current = null
      try { current = rescaleIngredient(r.base, value) } catch { /* not a quantity this ingredient can have */ }
      return { ...r, amount: value, current }
    }))
  }
  const add = food => {
    try { const r = row(ingredientFrom(food)); touch('ingredients'); setRows(rs => [...rs, r]); focusRow.current = r.key } catch (e) { setError(e) }
  }
  const addHand = () => {
    try { const r = row(handIngredient(hand)); touch('ingredients'); setRows(rs => [...rs, r]); setHand(null); setHandError(false); focusRow.current = r.key } catch { setHandError(true) }
  }
  const remove = key => { touch('ingredients'); setRows(rs => rs.filter(r => r.key !== key)) }

  // What the recipe would be with the form as it stands, for the summary; null while incomplete.
  const input = () => ({
    label: name, servings: servings.trim() ? Number(servings) : NaN,
    ingredients: rows.map(r => r.current),
    preparedTotal: prepared.trim() ? { amount: Number(prepared), unit: preparedUnit } : null,
  })
  let draft = null
  try { draft = createRecipe(input()) } catch { /* shown as incomplete */ }
  const mixed = rows.length > 0 && rows.every(r => r.current) && recipePortion({ ingredients: rows.map(r => r.current) }).mixed

  const save = event => {
    event.preventDefault()
    if (submitting.current) return
    const current = useStore.getState()
    if (!isOn(current.S, 'nutrition') || (current.user?.id || null) !== owner) { close(); return }
    submitting.current = true
    try {
      const all = input()
      if (recipe) {
        // Only what the person changed is written: a change made meanwhile on another device to a
        // field this sheet left alone stays.
        const patch = {}
        if (dirty.has('label')) patch.label = all.label
        if (dirty.has('servings')) patch.servings = all.servings
        if (dirty.has('ingredients')) patch.ingredients = all.ingredients
        if (dirty.has('preparedTotal')) patch.preparedTotal = all.preparedTotal
        useStore.getState().update(s => {
          const live = visibleRecipes(s).find(r => r.id === recipe.id)
          if (!live) throw new Error('deleted')
          changeRecipe(s, recipe.id, editRecipe(live, patch))
        })
      } else {
        const record = createRecipe(all)
        useStore.getState().update(s => addRecipe(s, record))
      }
      close()
    } catch (e) { submitting.current = false; setError(e) }
  }
  if (!allowed) return null
  // A favourite without an amount cannot be an ingredient: it is not offered.
  const favourites = visibleFavourites(S, { query }).filter(f => f.amountG != null || f.amountMl != null)
  const past = foodSuggestions(S, { query, limit: 8 }).filter(e => e.amountG != null || e.amountMl != null)
  const pick = (title, foods) => foods.length > 0 && <div><h4 className="nutrition-subhead">{title}</h4>
    <ul className="nutrition-list">{foods.map(f => <li key={f.id}>
      <button type="button" className="btn nutrition-pick" onClick={() => add(f)}><strong>{f.label}</strong> <span className="ss">{portionText(f)}</span></button>
    </li>)}</ul></div>
  return <form className="nutrition-form" onSubmit={save} aria-labelledby="recipe-sheet-title">
    <h2 id="recipe-sheet-title">{recipe ? t('Edit recipe') : t('New recipe')}</h2>
    <label className="nutrition-field"><span>{t('Recipe name')}</span>
      <input name="recipeName" value={name} maxLength={200} required autoFocus onChange={e => { setName(e.target.value); touch('label') }} /></label>
    <label className="nutrition-field"><span>{t('Servings it makes')}</span>
      <input name="servings" type="number" inputMode="decimal" min="0" max="1000" step="any" value={servings} required onChange={e => { setServings(e.target.value); touch('servings') }} /></label>
    <fieldset><legend>{t('Ingredients')}</legend>
      {rows.length === 0 ? <p className="ss">{t('Add at least one ingredient.')}</p>
        : <ul className="nutrition-list nutrition-ingredients">{rows.map(r => <li key={r.key}>
          <div className="nutrition-entry"><strong>{r.base.label}</strong>{r.current && <span className="ss">{portionText(r.current)}</span>}</div>
          <label className="nutrition-field nutrition-qty"><span>{t('Amount')} ({unitOf(r.base)})</span>
            <input name={`ingredient-${r.key}`} type="number" inputMode="decimal" min="0" step="any" value={r.amount}
              aria-invalid={!r.current} aria-label={`${t('Amount')}: ${r.base.label} (${unitOf(r.base)})`} onChange={e => setAmount(r.key, e.target.value)} /></label>
          <button type="button" className="btn" aria-label={t('Remove {0}', r.base.label)} onClick={() => remove(r.key)}>×</button>
        </li>)}</ul>}
    </fieldset>
    <fieldset><legend>{t('Add an ingredient')}</legend>
      <label className="nutrition-field"><span>{t('Search your foods')}</span>
        <input type="search" name="ingredientSearch" value={query} onChange={e => setQuery(e.target.value)} /></label>
      {pick(t('Favourites'), favourites)}
      {pick(t('Your foods'), past)}
      {!favourites.length && !past.length && query && <p className="ss">{t('Nothing matches this search.')}</p>}
      {hand ? <div className="nutrition-hand">
        <label className="nutrition-field"><span>{t('Food name')}</span><input name="handLabel" maxLength={200} value={hand.label} onChange={e => setHand(h => ({ ...h, label: e.target.value }))} /></label>
        <div className="nutrition-pair">
          <label className="nutrition-field"><span>{t('Amount')}</span><input name="handAmount" type="number" inputMode="decimal" min="0" step="any" value={hand.amount} onChange={e => setHand(h => ({ ...h, amount: e.target.value }))} /></label>
          <label className="nutrition-field"><span>{t('Unit')}</span><select name="handUnit" value={hand.unit} onChange={e => setHand(h => ({ ...h, unit: e.target.value }))}><option value="g">g</option><option value="mL">mL</option></select></label>
        </div>
        <p className="ss">{t('Totals for this amount. Leave unknown values blank.')}</p>
        <div className="nutrition-pair">{NUTRIENTS.map(k => <label className="nutrition-field" key={k}><span>{labels[k]}</span>
          <input name={`hand-${k}`} type="number" inputMode="decimal" min="0" max="1000000" step="any" value={hand[k]} onChange={e => setHand(h => ({ ...h, [k]: e.target.value }))} /></label>)}</div>
        {handError && <p className="addon-error" role="alert">{t('Check the amount and calculated totals.')}</p>}
        <button type="button" className="btn" onClick={addHand}>{t('Add ingredient')}</button>
      </div> : <button type="button" className="btn" onClick={() => setHand(blankHand)}>{t('Add by hand')}</button>}
    </fieldset>
    <fieldset><legend>{t('Cooked total (optional)')}</legend>
      {mixed && <p className="ss">{t('Needed for a serving amount when the ingredients mix grams and millilitres.')}</p>}
      <div className="nutrition-pair">
        <label className="nutrition-field"><span>{t('Amount')}</span><input name="preparedTotal" type="number" inputMode="decimal" min="0" step="any" value={prepared} onChange={e => { setPrepared(e.target.value); touch('preparedTotal') }} /></label>
        <label className="nutrition-field"><span>{t('Unit')}</span><select name="preparedUnit" value={preparedUnit} onChange={e => { setPreparedUnit(e.target.value); touch('preparedTotal') }}><option value="g">g</option><option value="mL">mL</option></select></label>
      </div>
    </fieldset>
    {draft && <section aria-live="polite"><h3>{t('Per serving')}</h3><PerServing recipe={draft} /></section>}
    {error && <ErrorState title={t('Could not save recipe')} text={recipeProblem(error, rows.length)} />}
    <div className="nutrition-pair"><button className="btn" type="button" onClick={close}>{t('Cancel')}</button><button className="btn primary" type="submit">{t('Save')}</button></div>
  </form>
}
