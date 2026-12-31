// Which gym's numbers a page shows, for an exercise kept per gym (#988, lib/gym-split.js): the
// history sheet and Exercise progress in Stats. It opens on the gym you are at, or while nothing
// was done there on the last one, and "All gyms" puts them all on one line again.
import { useMemo, useState } from 'react'
import { t } from '../lib/i18n.js'
import { gymStandingView, isGymSplit, lastPlaceKey, onlyPlace, placeKey, placesOf } from '../lib/gym-split.js'
import Icon from './Icon.jsx'

/** `{ S, chooser }`: the state read at the chosen place, and the chips to choose with (null without a choice). */
export function useGymPlace(full, exId) {
  const [picked, setPicked] = useState({ exId, key: null })
  const { places, some, here, hereKey } = useMemo(() => {
    if (!isGymSplit(full, exId)) return { places: [], some: false, here: full, hereKey: null }
    const here = gymStandingView(full, exId)
    // Sessions from before any gym was set up are only in "All gyms", so one place is a choice too.
    const some = (full.workouts || []).some(w => (w?.entries || []).some(e => e?.id === exId && !placeKey(w, e)))
    return { places: placesOf(full, exId), some, here, hereKey: lastPlaceKey(here, exId) }
  }, [full, exId])
  // A choice is for the exercise it was made on; '' is all gyms, null not chosen yet.
  const chosen = picked.exId === exId && (picked.key === '' || places.some(p => p.key === picked.key)) ? picked.key : null
  const on = chosen ?? (hereKey || '')
  const S = useMemo(() => (chosen == null && hereKey ? here : onlyPlace(full, exId, on)), [full, exId, chosen, here, hereKey, on])
  const pick = key => setPicked({ exId, key: key === hereKey ? null : key })
  const chooser = places.length > 1 || (places.length && some) ? <div className="chips" role="group" aria-label={t('Gym')} style={{ marginBottom: 8 }}>
    <button type="button" className={'chip nocap' + (!on ? ' on' : '')} aria-pressed={!on} onClick={() => pick('')}>{t('All gyms')}</button>
    {places.map(p => <button key={p.key} type="button" className={'chip ichip nocap' + (on === p.key ? ' on' : '')} aria-pressed={on === p.key} onClick={() => pick(p.key)}>
      <Icon name="mapPin" />{p.label || t('My gym')}</button>)}
  </div> : null
  return { S, chooser }
}
