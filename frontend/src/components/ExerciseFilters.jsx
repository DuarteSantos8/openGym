import { useRef, useState } from 'react'
import { useUI } from '../store/useUI.js'
import { BODYPARTS, togglePick } from '../lib/exercises.ts'
import { capFirst } from '../lib/format.ts'
import { t, exerciseNameFor } from '../lib/i18n.js'
import { tappable, useRevealActiveChip } from '../lib/use-sheet-keyboard.js'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'

/* What the Exercises tab and the exercise picker (sheets.jsx) share above and under their lists. */

/**
 * One row of filters (redesign 1.4.5, P7), where there were three: Filters opens the sheet with the
 * kind of exercise and the equipment, any choice made there sits beside it as a chip you can clear,
 * then the list's own chips (`children`: the picker's Favourites, Chosen and Same muscle) and the
 * body parts. Nothing is filled while nothing is chosen, and a chosen chip is a neutral fill, not
 * the accent. Tapping the chosen body part again shows them all (the old "All" chip).
 *
 * `cat` / `eq` are the picks, `catOn` / `eqOn` those that count in this view (a pick the search or
 * the body part narrowed away is ignored, not forgotten), `optionsFor(cat, eq)` what the sheet
 * offers, `onFilters(cat, eq)` takes the new picks.
 */
export function ExerciseFilterRow({ cat, eq, catOn, eqOn, optionsFor, onFilters, bp, onPart, children }) {
  const strip = useRef(null)
  // The chosen one, not Filters or a chip you can clear: those are filled too, and first in the row,
  // so with a filter set every tap on a body part threw the row back to its start.
  useRevealActiveChip(strip, bp, '.chip[aria-pressed="true"]')
  const n = catOn.length + eqOn.length
  const open = () => useUI.getState().openSheet(close => <ExerciseFiltersSheet close={close} cat={cat} eq={eq} optionsFor={optionsFor} onChange={onFilters} />)
  const clear = (x, next) => <button key={x} type="button" className="chip on ichip" aria-label={t('Clear') + ': ' + t(x)} onClick={next}>{capFirst(t(x))}<Icon name="xmark" /></button>
  return <div className="chips lib-filters" ref={strip}>
    <button type="button" className={'chip nocap ichip lib-fbtn' + (n ? ' on' : '')} aria-haspopup="dialog" onClick={open}>
      <Icon name="slider" />{t('Filters')}{n ? <span className="lib-fn">{n}</span> : null}
    </button>
    {catOn.map(x => clear(x, () => onFilters(cat.filter(y => y !== x), eq)))}
    {eqOn.map(x => clear(x, () => onFilters(cat, eq.filter(y => y !== x))))}
    {children}
    {BODYPARTS.map(b => <button key={'b' + b} type="button" className={'chip' + (bp === b ? ' on ichip' : '')} aria-pressed={bp === b}
      onClick={() => onPart(bp === b ? '' : b)}>{capFirst(t(b))}{bp === b && <Icon name="xmark" />}</button>)}
  </div>
}

// The kind of exercise and the equipment, as wrapping chips. Every tap filters the list behind the
// sheet at once; Done only closes.
function ExerciseFiltersSheet({ close, cat, eq, optionsFor, onChange }) {
  const [c, setC] = useState(cat)
  const [e, setE] = useState(eq)
  const { catOpts, catOn, eqOpts, eqOn } = optionsFor(c, e)
  const set = (nc, ne) => { setC(nc); setE(ne); onChange(nc, ne) }
  return <div className="lib-fsheet">
    <h3>{t('Filters')}</h3>
    {catOpts.length > 1 && <>
      <h4 className="sec">{t('Exercise type')}</h4>
      <div className="chips wrap">
        <button type="button" className={'chip nocap' + (!catOn.length ? ' on' : '')} aria-pressed={!catOn.length} onClick={() => set([], e)}>{t('Any type')}</button>
        {catOpts.map(x => <button type="button" key={x} className={'chip' + (catOn.includes(x) ? ' on' : '')} aria-pressed={catOn.includes(x)} onClick={() => set(togglePick(c, x), e)}>{capFirst(t(x))}</button>)}
      </div>
    </>}
    {eqOpts.length > 1 && <>
      <h4 className="sec">{t('Equipment')}</h4>
      <div className="chips wrap">
        <button type="button" className={'chip nocap' + (!eqOn.length ? ' on' : '')} aria-pressed={!eqOn.length} onClick={() => set(c, [])}>{t('Any equipment')}</button>
        {eqOpts.map(x => <button type="button" key={x} className={'chip' + (eqOn.includes(x) ? ' on' : '')} aria-pressed={eqOn.includes(x)} onClick={() => set(c, togglePick(e, x))}>{capFirst(t(x))}</button>)}
      </div>
    </>}
    <div style={{ height: 16 }} />
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
    {(catOn.length > 0 || eqOn.length > 0) && <Button variant="ghost" className="dim" style={{ marginTop: 6 }} onClick={() => set([], [])}>{t('Clear filters')}</Button>}
  </div>
}

/** What you typed, as the name for a new exercise, or '' when a result already has exactly that name:
 *  offering it again right under it only invites a second one. */
export const newExerciseName = (found, q) => {
  const name = q.trim(), low = name.toLowerCase()
  return low && found.some(e => e.n.toLowerCase() === low || exerciseNameFor(e).toLowerCase() === low) ? '' : name
}

/** The way to an exercise of your own, at the end of a list and where a search found nothing: with
    a search typed it says the name it would get. */
export function CreateExerciseRow({ name, onCreate }) {
  return <div className="item ex-new" {...tappable(onCreate)}>
    <div className="thumb thumb-x"><Icon name="plusCircle" /></div>
    <div className="grow"><div className="tt" dir={name ? 'auto' : undefined}>{name ? t('Create “{0}”', name) : t('Create your own exercise')}</div>
      <div className="ss">{t('name + body part, and a photo or video if you like')}</div></div><Icon name="plus" className="chev" />
  </div>
}
