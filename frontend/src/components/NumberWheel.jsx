// The number wheel for a set's weight and reps (#1722): Settings → Workout → Set rows → Number wheel, off by
// default. With it on, a tap on the number on a touch screen opens this sheet instead of the
// keyboard: one wheel through the same numbers the − and + walk, and the number above it still takes
// typing. It is the duration wheel's drum (DurationWheel.jsx), so it feels like the rest timer's.
// Nothing changes until Done, and Done writes to the set it was opened on (lib/set-ref.ts).
import { useMemo, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtPlate } from '../lib/format.ts'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { stepLadder, nearestRow } from '../lib/step-ladder.ts'
import { setRefOf, findSetRef } from '../lib/set-ref.ts'
import { needsSetIds, ensureSetIds } from '../lib/watch-sync.ts'
import { WheelColumn } from './DurationWheel.jsx'
import { Button, NumberField } from './ui.jsx'

/** Whether a tap on a set's number opens the wheel: switched on, and a finger rather than a mouse. */
export function wheelOn(S) {
  if (S?.numberWheel !== true) return false
  try { return !!globalThis.matchMedia?.('(pointer: coarse)')?.matches } catch { return false }
}

export function NumberWheelSheet({ title, value, step, decimal = true, onDone, close }) {
  const start = Number(value) || 0
  const [v, setV] = useState(start)
  // What the wheel's rows are counted from: a number typed off the grid becomes a row of its own.
  const [from, setFrom] = useState(start)
  const ladder = useMemo(() => stepLadder(from, step), [from])
  const row = useRef(null)
  // Typed last: the wheel is still rolling to that number, so Done takes the number, not the row
  // passing under the band. A touch on the wheel hands it back.
  const typed = useRef(false)
  const spun = () => { typed.current = false }
  const done = () => {
    const now = typed.current || !row.current ? v : ladder[row.current()] ?? v
    close()
    if (now !== start) onDone(now)
  }
  return <>
    <h3>{title}</h3>
    <div className="dw-read nw-read">
      <NumberField fit value={v} decimal={decimal} aria-label={title}
        onChange={n => { typed.current = true; setV(n); setFrom(n) }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); done() } }} />
    </div>
    <div className="dw nw" data-nodrag="" dir="ltr" onPointerDown={spun} onTouchStart={spun} onWheel={spun} onKeyDown={spun}>
      <span className="dw-band" aria-hidden="true" />
      <WheelColumn count={ladder.length} index={nearestRow(ladder, v)} nonce={from} step={5} rowRef={row}
        onPick={i => setV(ladder[i])} format={i => fmtPlate(ladder[i])} label={title} valueText={fmtPlate(v)} />
    </div>
    <Button variant="primary" onClick={done}>{t('Done')}</Button>
    <div style={{ height: 8 }} />
  </>
}

/**
 * The wheel for one number of set `i` of exercise `idx`. `step(v, dir)` is what − and + do there;
 * `write(i, v)` stores the number, at the row the set sits in by then.
 */
export function openSetWheel({ idx, i, write, ...sheet }) {
  const active = () => useStore.getState().S.active
  if (needsSetIds(active())) useStore.getState().update(s => { ensureSetIds(s.active) }, false)
  const ref = setRefOf(active(), idx, i)
  if (!ref) return
  useUI.getState().openSheet(close => <NumberWheelSheet {...sheet} close={close} onDone={v => {
    const at = findSetRef(active(), ref)
    if (at < 0) useUI.getState().toast(t('Too late, that one’s gone'))
    else write(at, v)
  }} />)
}
