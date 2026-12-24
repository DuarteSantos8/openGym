// A set's weight, entered by tapping the plates that are on (asked for on Discord): the plate line
// under a set, and the same row in the set's menu, open this sheet. It starts on the plates the
// line shows, a tap on a size puts one on, a tap on a loaded plate takes it off, and the total
// counts the bar and both its sides, or the one stack, the way the line does (lib/plates.ts).
// Nothing changes until Done, and Done writes through the same path as the typed number.
import { useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtPlate } from '../lib/format.ts'
import { isoRun } from '../lib/bidi.js'
import { baseWeightFor, inventoryFor, loadKindFor, plateStock, plateTotal, rowLoad, rowWeight } from '../lib/plates.ts'
import { plateText } from '../lib/plate-text.js'
import { usesBar } from '../lib/bar.ts'
import { isOn } from '../lib/modules.js'
import { setRefOf, findSetRef } from '../lib/set-ref.ts'
import { needsSetIds, ensureSetIds } from '../lib/watch-sync.ts'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'

/** Whether a row's weight can be entered by plates: the module is on and there is one load on it. */
export const canEnterPlates = (S, cfg, row) =>
  isOn(S, 'plates') && loadKindFor(S, cfg) !== 'none' && rowWeight(row) != null

const heaviestFirst = (a, b) => b - a

export function PlateEntrySheet({ title, weight, uneven, kind, base, inv, unit, bar, onDone, onSetup, close }) {
  const start = rowLoad(kind, weight, base, inv)
  const [plates, setPlates] = useState(start?.plates || [])
  // Until a plate moves, the number stays the one on the set: 61 kg that no plates make reads 61.
  const [touched, setTouched] = useState(!(weight > 0))
  const total = touched ? plateTotal(kind, base, plates) : weight
  const put = next => { setPlates(next.sort(heaviestFirst)); setTouched(true) }
  const stock = plateStock(kind, inv)
  const on = w => plates.filter(x => x === w).length
  const kg = w => isoRun(fmtPlate(w) + ' ' + unit)
  const empty = plateTotal(kind, base, [])
  const now = rowLoad(kind, total, base, inv)
  const done = () => {
    close()
    if (total !== weight || uneven) onDone(total)
  }
  return <>
    <h3>{title}</h3>
    <div className="pe-total" role="status">{kg(total)}</div>
    {/* The plates as they were tapped on, not the shortest way to the same weight. */}
    <div className="pe-line">{plateText(now && !now.barOnly ? { ...now, plates } : now, { unit, base, first: true, bar }) || t('No plates yet')}
      {!touched && now?.missing > 0 && <> · <span className="short">{t('{0} short', kg(now.missing))}</span></>}</div>
    <div className="pe-on">
      {plates.map((w, i) => <button type="button" key={i} className="chip on nocap" aria-label={t('Remove {0}', kg(w))}
        onClick={() => put(plates.filter((_, j) => j !== i))}>{fmtPlate(w)} <Icon name="xmark" /></button>)}
    </div>
    <div className="pe-hint">{kind === 'pairs' ? t('Tap a plate to put one on each side.') : t('Tap a plate to put it on.')}</div>
    {stock.length > 0
      ? <div className="pe-grid">
        {stock.map(p => <button type="button" key={p.w} className="pe-plate" aria-label={t('Add {0}', kg(p.w))} disabled={on(p.w) >= p.n}
          onClick={() => put([...plates, p.w])}>{fmtPlate(p.w)}</button>)}
      </div>
      : <div className="pe-hint">{t('Your plate list is empty.')}</div>}
    <Button variant="primary" onClick={done}>{t('Done')}</Button>
    <div className="row pe-foot">
      <Button variant="ghost" className="dim" disabled={!plates.length && total === empty} onClick={() => put([])}>{t('Clear')}</Button>
      {onSetup && <Button variant="ghost" className="dim" onClick={() => { close(); onSetup() }}>{t('Plate loading')}</Button>}
    </div>
  </>
}

/**
 * The plates of set `i` of exercise `idx`. `S` is the state as the exercise sees it (its own unit
 * and today's gym), `row` the set, or one of its drops; `write(i, v)` stores the total where the
 * typed number goes, at the row the set sits in by then.
 */
export function openPlateEntry({ S, idx, i, cfg, row, title, write, onSetup }) {
  const active = () => useStore.getState().S.active
  if (needsSetIds(active())) useStore.getState().update(s => { ensureSetIds(s.active) }, false)
  const ref = setRefOf(active(), idx, i)
  if (!ref) return
  const props = {
    title, onSetup, weight: rowWeight(row) || 0, uneven: !!row.sides && row.sides.L?.w !== row.sides.R?.w,
    kind: loadKindFor(S, cfg), base: baseWeightFor(S, cfg.id), inv: inventoryFor(S), unit: S.unit, bar: usesBar(cfg.id),
  }
  useUI.getState().openSheet(close => <PlateEntrySheet {...props} close={close} onDone={v => {
    const at = findSetRef(active(), ref)
    if (at < 0) useUI.getState().toast(t('Too late, that one’s gone'))
    else write(at, v)
  }} />)
}

/** The sides a weight for the whole bar goes to: the ones still to do, or both of a finished set. */
export const plateSides = row => {
  const open = ['L', 'R'].filter(k => !row?.sides?.[k]?.done)
  return open.length ? open : ['L', 'R']
}
