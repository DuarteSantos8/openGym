import { useLayoutEffect, useRef, useState } from 'react'
import { animate } from 'motion/react'
import { lowMotion, release } from './motion.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { sessionGymView } from '../lib/gym-inventory.js'
import { exView } from '../lib/ex-unit.js'
import { inventoryFor, baseWeightFor, loadKindFor, rowLoad } from '../lib/plates.js'
import { isSideSet, isWarmupRow } from '../lib/workout-model.js'
import { exOr, isAssisted } from '../lib/exercises.js'
import { latinDigits } from '../lib/number-input.js'
import { fmtPlate } from '../lib/format.js'
import { t, exerciseNameFor } from '../lib/i18n.js'
import { Button } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'

export const canRack = (row, cfg) => !!row && !row.done && !isSideSet(row) && !isAssisted(cfg)

// The row and its inventory are in the exercise's unit. Never write a sheet's old
// number into a new gym, another set, or one that's now been logged on a watch.
function snapshot(S, entryIdx, i) {
  const entry = S.active.entries[entryIdx]
  const cfg = { ...entry.target, id: entry.id }
  const inv = inventoryFor(S)
  const kind = loadKindFor(S, cfg)
  const base = baseWeightFor(S, entry.id)
  const signature = JSON.stringify([S.active.id, entry.id, entry.sets, cfg, S.unit, inv, kind, base])
  return { signature, inv, kind, base, unit: S.unit, name: exerciseNameFor(exOr(entry.id)), initial: entry.sets[i].w || base }
}

export function loadBarSheet(S, entryIdx, i, onField, settings) {
  const rack = snapshot(S, entryIdx, i)
  const sets = S.active.entries[entryIdx].sets
  const warm = isWarmupRow(sets[i])
  const n = sets.slice(0, i + 1).filter(row => isWarmupRow(row) === warm).length
  const set = warm ? t('Warm-up {0}', n) : t('Set {0}', n)
  return useUI.getState().openSheet(close => <LoadBar {...rack} set={set}
    settings={() => { close(); settings() }}
    apply={weight => {
      const live = useStore.getState().S
      const entry = live.active?.entries[entryIdx]
      close()
      if (!entry?.sets[i] || live.active.editingWorkoutId ||
          snapshot(exView(sessionGymView(live), entry.id), entryIdx, i).signature !== rack.signature) {
        useUI.getState().toast(t('Something went wrong. Try again.'))
        return
      }
      onField(i, 'w', weight)
    }} />)
}

// Only the sleeves move. Buttons stay under the thumb even through rapid taps.
// The full counts below remain authoritative for stacks wider than the drawing.
function Sleeve({ plates, max, side }) {
  const sleeve = useRef(null)
  const previous = useRef(plates.length)
  useLayoutEffect(() => {
    const delta = plates.length - previous.current
    previous.current = plates.length
    if (!delta || lowMotion()) return
    const controls = animate(sleeve.current, {
      transform: ['translateX(' + side * (delta > 0 ? 16 : -6) + 'px)', 'translateX(0px)'],
    }, release)
    return () => controls.stop()
  }, [plates.length, side])
  return <span ref={sleeve} className={'iv-sleeve' + (side < 0 ? ' left' : '')}>
    {plates.slice(0, 12).map((w, n) => <i key={n} style={{ height: (38 + 62 * Math.sqrt(w / max)) + '%' }} />)}
  </span>
}

const round = n => Math.round(n * 100) / 100

function LoadBar({ kind, base, initial, name, inv, unit, set, apply, settings }) {
  const pairs = kind === 'pairs'
  const factor = pairs ? 2 : 1
  const [draft, setDraft] = useState(String(initial))
  // Typed totals use the existing bounded inventory solver. Manual plate choices
  // stay explicit during editing, even when two 5s could be replaced by one 10.
  const [picked, setPicked] = useState(null)
  const digits = latinDigits(draft).replace(/٫/g, '.')
  const target = /^(?:\d+(?:[.,]\d{0,2})?|[.,]\d{1,2})$/.test(digits) ? Number(digits.replace(',', '.')) : NaN
  const plates = picked ?? (Number.isFinite(target) && rowLoad(kind, target, base, inv)?.plates || [])
  const total = stack => round(base + factor * stack.reduce((sum, w) => sum + w, 0))
  const weight = total(plates)
  const exact = weight === target
  const label = w => fmtPlate(w) + ' ' + unit
  const side = pairs ? t('Per side') : t('Single stack')
  function choose(stack) {
    setPicked(stack)
    setDraft(String(total(stack)))
  }
  return <form className="iv-loader" onSubmit={e => { e.preventDefault(); if (exact) apply(weight) }}>
    <h3>{t('Plate loading')}</h3>
    <div className="dim small">{name} · {set}</div>
    <div className={'iv-bar' + (pairs ? '' : ' single')} aria-hidden="true" dir="ltr">
      {pairs && <Sleeve side={-1} plates={plates} max={inv[0]?.w} />}
      <Sleeve side={1} plates={plates} max={inv[0]?.w} />
    </div>
    <div className="iv-loader-total">
      <label>{t('Weight ({0})', unit)}
        <input inputMode="decimal" value={draft} maxLength={9} aria-invalid={!exact}
          onChange={e => { setPicked(null); setDraft(e.target.value) }} onFocus={e => e.target.select()} />
      </label>
      <button type="button" onClick={settings}>
        {t('Base weight ({0})', unit)}<strong>{fmtPlate(base)} <Icon name="chevronRight" /></strong>
      </button>
    </div>
    {!exact && <button type="button" className="iv-loader-fit" onClick={() => choose(plates)}>
      {weight < target && <>{t('{0} short', label(round(target - weight)))} · </>}{t('Load {0}', label(weight))}
    </button>}
    <fieldset><legend>{side} · {unit}</legend>
      <div className="iv-loader-stock">
        {inv.map(({ w, n }) => {
          const count = plates.filter(p => p === w).length
          return <div key={w}>
            <button type="button" aria-label={t('Remove {0}', label(w))} disabled={!count}
              onClick={() => choose(plates.filter((_, idx) => idx !== plates.indexOf(w)))}><Icon name="minus" /></button>
            <span><strong>{fmtPlate(w)}</strong><small>{count} / {n * (pairs ? 1 : 2)}</small></span>
            <button type="button" aria-label={t('Add {0}', label(w))} disabled={count >= n * (pairs ? 1 : 2)}
              onClick={() => choose([...plates, w].sort((a, b) => b - a))}><Icon name="plus" /></button>
          </div>
        })}
      </div>
    </fieldset>
    <div className="iv-loader-apply">
      <Button type="button" icon="reset" onClick={() => choose([])}>{t('Reset')}</Button>
      <Button type="submit" variant="primary" disabled={!exact}><span aria-live="polite">{t('Load {0}', label(weight))}</span></Button>
    </div>
  </form>
}
