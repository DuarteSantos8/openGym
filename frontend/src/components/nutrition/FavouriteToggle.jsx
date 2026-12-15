// Saves a food as a favourite, or removes it, in one press (lib/nutrition/foods.js). The pressed
// state is the saved state: the same content saved anywhere shows as saved here too. The account
// and the module are checked at the press, as every nutrition write does. `onRemoved` hears of a
// removal with what an Undo needs: each copy removed, its deletion stamp and the record as it was.
import { useStore } from '../../store/useStore.js'
import { useUI } from '../../store/useUI.js'
import { t } from '../../lib/i18n.js'
import { isOn } from '../../lib/modules.js'
import { FOODS_KEY, isFavourite, saveFavourite, removeFavourite } from '../../lib/nutrition/foods.js'

export default function FavouriteToggle({ food, owner, name, onRemoved }) {
  const saved = useStore(s => isFavourite(s.S, food))
  const toggle = () => {
    const store = useStore.getState()
    if ((store.user?.id ?? null) !== owner || !isOn(store.S, 'nutrition')) return
    const removing = isFavourite(store.S, food)
    const before = store.S.deleted?.[FOODS_KEY] || {}
    try {
      store.update(s => { if (isFavourite(s, food)) removeFavourite(s, food); else saveFavourite(s, food) })
    } catch { useUI.getState().toast?.(t('Could not save food')); return }
    if (!removing || !onRemoved) return
    const after = useStore.getState().S
    const stamps = after.deleted?.[FOODS_KEY] || {}
    const items = (after[FOODS_KEY] || [])
      .filter(r => r?.id && stamps[r.id] > 0 && stamps[r.id] !== before[r.id])
      .map(r => ({ id: r.id, stamp: stamps[r.id], record: r }))
    if (items.length) onRemoved(items)
  }
  return <button type="button" className="btn nutrition-fav" aria-pressed={saved} onClick={toggle}
    aria-label={name ? `${t('Favourite')}: ${name}` : undefined}>
    <span aria-hidden="true">{saved ? '★' : '☆'}</span> {t('Favourite')}
  </button>
}
