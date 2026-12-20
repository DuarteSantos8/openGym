// A set row's weight or reps on a touch screen, set without the keyboard (#1722): a tap on the
// number opens this sheet instead of the number pad. The wheel (DurationWheel's WheelColumn)
// holds the same steps as the row's − and + (lib/step-ladder.ts), and the field under it still
// takes a number typed by hand. Every change lands on the row at once, so swiping the sheet away
// keeps it; Done only closes. The sheet reaches half the screen, so the wheel sits about where
// the thumb is.
import { useMemo, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.ts'
import { useUI } from '../store/useUI.js'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.js'
import { stepLadder, nearestRung } from '../lib/step-ladder.ts'
import { WheelColumn } from './DurationWheel.jsx'
import { Button, NumberField } from './ui.jsx'

function NumberSheet({ title, value, next, decimal, onChange, close }) {
  // The ladder is laid out once, round the value the sheet opened at, so the rows do not shift
  // under the finger while it turns.
  const ladder = useMemo(() => stepLadder(+value || 0, next), [])
  const [v, setV] = useState(+value || 0)
  // A typed number turns the wheel to the step nearest it.
  const [nonce, setNonce] = useState(0)
  const set = n => { setV(n); onChange(n) }
  const field = useRef(null)
  const onFieldFocus = useSheetKeyboard(field)
  const shown = fmtNum(+v || 0)
  return <div className="nsheet">
    <h3>{title}</h3>
    <div className="dw nsheet-wheel" data-nodrag="" dir="ltr">
      <span className="dw-band" aria-hidden="true" />
      <WheelColumn count={ladder.length} index={nearestRung(ladder, +v || 0)} nonce={nonce} step={4}
        onPick={i => { const n = ladder[i]; if (n != null && n !== v) set(n) }}
        label={title} format={i => fmtNum(ladder[i] ?? 0)} valueText={shown} />
    </div>
    <div ref={field} className="stp nsheet-field" onFocus={onFieldFocus}>
      <span className="val"><NumberField value={v} decimal={decimal} onChange={n => { set(n ?? 0); setNonce(k => k + 1) }} aria-label={title} /></span>
    </div>
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
    <div style={{ height: 8 }} />
  </div>
}

/** `next(v, ±1)` is the row's own step; `onChange(v)` runs on every change, in the unit on screen. */
export function numberSheet({ title, value, next, decimal = true, onChange }) {
  return useUI.getState().openSheet(close =>
    <NumberSheet title={title} value={value} next={next} decimal={decimal} onChange={onChange} close={close} />)
}
