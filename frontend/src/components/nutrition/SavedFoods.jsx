// The favourites and recipes cards of the nutrition diary (lib/nutrition/foods.js). Using a
// favourite opens the entry sheet prefilled: nothing reaches the diary until it is saved there.
// A recipe is logged through its own preview. Removing a favourite here and deleting a recipe
// offer Undo, which holds only while the account, the module, the deletion and the record are all
// still as they were; an Undo that no longer holds says so. Focus never falls to the page: it
// moves to the next row, the list's heading, the Undo button or the row brought back.
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../../store/useStore.js'
import { useUI } from '../../store/useUI.js'
import { t } from '../../lib/i18n.js'
import { isOn } from '../../lib/modules.js'
import { formatNutrition } from '../../lib/nutrition/format.js'
import { FOODS_KEY, visibleFavourites, visibleRecipes, unsupportedFoods, deleteFood, undoFood, canUndoFood } from '../../lib/nutrition/foods.js'
import FavouriteToggle from './FavouriteToggle.jsx'
import RecipeSheet, { portionText } from './RecipeSheet.jsx'
import RecipeLogSheet from './RecipeLogSheet.jsx'

const search = (label, query, set, name) => <label className="nutrition-field"><span>{label}</span>
  <input type="search" name={name} value={query} onChange={e => set(e.target.value)} /></label>

// Focus to move once the next render is on screen: a selector inside `root`, or the first that exists.
function useFocusAfterRender(root) {
  const want = useRef(null)
  useEffect(() => {
    if (!want.current || !root.current) return
    const targets = want.current
    want.current = null
    for (const sel of targets) {
      const el = root.current.querySelector(sel)
      if (el) { el.focus(); return }
    }
  })
  return (...selectors) => { want.current = selectors }
}

// An Undo of removed saved foods: `items` are { id, stamp, record }, all restored or none.
function undoRemoval(removed) {
  const store = useStore.getState()
  if (!removed || (store.user?.id ?? null) !== removed.owner || !isOn(store.S, 'nutrition')) return false
  // The store joins pending same-owner saves before checking the deletion this Undo owns.
  store.update(s => { for (const x of removed.items) undoFood(s, x.id) }, true, { guard: ({ S, user }) =>
    (user?.id ?? null) === removed.owner && isOn(S, 'nutrition') && removed.items.every(x => canUndoFood(S, x)) })
  const del = useStore.getState().S.deleted?.[FOODS_KEY] || {}
  return removed.items.every(x => !(del[x.id] > 0))
}

function UndoBar({ removed, owner, text, onUndo }) {
  if (!removed || removed.owner !== owner) return null
  if (removed.refused) return <p role="status" className="ss">{t('Could not undo. It changed on another device, or the account changed.')}</p>
  return <div role="status" className="nutrition-header"><span>{text}</span>
    <button type="button" className="btn" data-undo onClick={onUndo}>{t('Undo')}</button></div>
}

export function Favourites({ owner, onUse }) {
  const S = useStore(s => s.S)
  const [query, setQuery] = useState('')
  const [removed, setRemoved] = useState(null)
  const root = useRef(null)
  const focusAfter = useFocusAfterRender(root)
  const all = visibleFavourites(S), shown = query.trim() ? visibleFavourites(S, { query }) : all
  const unreadable = unsupportedFoods(S)
  const heading = '#nutrition-favourites-title'
  const removedFrom = (f, i) => items => {
    setRemoved({ owner, items })
    const next = shown[i + 1] || shown[i - 1]
    focusAfter(...(next ? [`[data-favourite="${next.id}"] .nutrition-pick`] : []), heading)
  }
  const undo = () => {
    const ok = undoRemoval(removed)
    setRemoved(ok ? null : { ...removed, refused: true })
    focusAfter(...(ok ? removed.items.map(x => `[data-favourite="${x.id}"] .nutrition-pick`) : []), heading)
  }
  return <section className="card" aria-labelledby="nutrition-favourites-title" ref={root}>
    <h2 id="nutrition-favourites-title" tabIndex={-1}>{t('Favourites')}</h2>
    <UndoBar removed={removed} owner={owner} text={t('Favourite removed')} onUndo={undo} />
    {all.length === 0 ? <p className="ss">{t('No favourites yet. Save one from a diary entry or a food lookup.')}</p> : <>
      {search(t('Search favourites'), query, setQuery, 'favouriteSearch')}
      {shown.length === 0 ? <p className="ss" role="status">{t('Nothing matches this search.')}</p>
        : <ul className="nutrition-list">{shown.map((f, i) => <li key={f.id} data-favourite={f.id}>
          <button type="button" className="btn nutrition-pick" onClick={() => onUse(f)}><strong>{f.label}</strong> <span className="ss">{portionText(f)}</span></button>
          <FavouriteToggle food={f} owner={owner} name={f.label} onRemoved={removedFrom(f, i)} />
        </li>)}</ul>}
    </>}
    {unreadable > 0 && <p className="ss">{t('Saved foods this app cannot read, kept unchanged: {0}', unreadable)}</p>}
  </section>
}

export function Recipes({ owner, day }) {
  const S = useStore(s => s.S)
  const [query, setQuery] = useState('')
  const [removed, setRemoved] = useState(null)
  const root = useRef(null)
  const focusAfter = useFocusAfterRender(root)
  const all = visibleRecipes(S), shown = query.trim() ? visibleRecipes(S, { query }) : all
  const heading = '#nutrition-recipes-title'
  const open = render => {
    const owner = useStore.getState().user?.id || null
    useUI.getState().openSheet(close => render(owner, close))
  }
  const edit = recipe => open((owner, close) => <RecipeSheet recipe={recipe} owner={owner} close={close} />)
  const log = recipe => open((owner, close) => <RecipeLogSheet id={recipe.id} day={day} owner={owner} close={close} />)
  const remove = recipe => {
    const store = useStore.getState()
    if ((store.user?.id ?? null) !== owner || !isOn(store.S, 'nutrition')) return
    store.update(s => deleteFood(s, recipe.id))
    // The Undo belongs to this deletion: its stamp and the record as it was deleted.
    const after = useStore.getState().S
    const stamp = after.deleted?.[FOODS_KEY]?.[recipe.id]
    const record = (after[FOODS_KEY] || []).find(r => r?.id === recipe.id)
    setRemoved(stamp > 0 && record ? { owner, items: [{ id: recipe.id, stamp, record }] } : null)
    focusAfter('[data-undo]', heading)
  }
  const undo = () => {
    const ok = undoRemoval(removed)
    setRemoved(ok ? null : { ...removed, refused: true })
    focusAfter(...(ok ? [`[data-recipe="${removed.items[0].id}"] .btn.primary`] : []), heading)
  }
  return <section className="card" aria-labelledby="nutrition-recipes-title" ref={root}>
    <div className="nutrition-header"><h2 id="nutrition-recipes-title" tabIndex={-1}>{t('Recipes')}</h2>
      <button type="button" className="btn" onClick={() => edit(null)}>{t('New recipe')}</button></div>
    <UndoBar removed={removed} owner={owner} text={t('Recipe deleted')} onUndo={undo} />
    {all.length === 0 ? <p className="ss">{t('No recipes yet.')}</p> : <>
      {search(t('Search recipes'), query, setQuery, 'recipeSearch')}
      {shown.length === 0 ? <p className="ss" role="status">{t('Nothing matches this search.')}</p>
        : <ul className="nutrition-list">{shown.map(r => <li key={r.id} data-recipe={r.id}>
          <div className="nutrition-entry"><strong>{r.label}</strong><span className="ss">{t('Servings: {0}', formatNutrition(r.servings))}</span></div>
          <div className="nutrition-actions">
            <button type="button" className="btn primary" aria-label={`${t('Log recipe')}: ${r.label}`} onClick={() => log(r)}>{t('Log recipe')}</button>
            <button type="button" className="btn" aria-label={`${t('Edit')}: ${r.label}`} onClick={() => edit(r)}>{t('Edit')}</button>
            <button type="button" className="btn" aria-label={`${t('Delete')}: ${r.label}`} onClick={() => remove(r)}>{t('Delete')}</button>
          </div>
        </li>)}</ul>}
    </>}
  </section>
}
