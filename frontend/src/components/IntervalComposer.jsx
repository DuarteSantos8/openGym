// "Compose for me" (O14): Routine → an interval session drawn from the kinds you pick (legs, upper
// body, core, cardio), no kind twice in a row and every move of a kind before one repeats
// (lib/circuit.js composeIntervals). The moves come from lib/interval-pool.js: a short built-in
// list that needs nothing but the floor, plus your own light-kit exercises the active gym has.
// Shuffle deals again from the next seed; Use these hands the ids back to the routine.
import { useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.js'
import { exerciseNameText } from '../lib/format.js'
import { composeIntervals } from '../lib/circuit.js'
import { INTERVAL_KINDS, intervalPool } from '../lib/interval-pool.js'
import { Button, Stepper } from './ui.jsx'

export const KIND_NAME = { legs: () => t('Legs'), upper: () => t('Upper body'), core: () => t('Core'), cardio: () => t('Cardio') }

// `max`: an EMOM runs only as many intervals as it is set to, so it takes no more stations than that.
export function IntervalComposer({ close, onUse, initialRounds = 6, initialSeed, max = 12 }) {
  const S = useStore(s => s.S)
  const top = Math.max(1, Math.min(12, max))
  const [picked, setPicked] = useState(() => new Set(INTERVAL_KINDS))
  const [rounds, setRounds] = useState(Math.min(initialRounds, top))
  const [seed, setSeed] = useState(() => initialSeed ?? (Date.now() % 100000))
  const kinds = INTERVAL_KINDS.filter(k => picked.has(k))
  const pool = intervalPool(S, kinds)
  const stations = composeIntervals({ kinds: pool, rounds, seed })
  const flip = k => setPicked(p => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n })
  return <>
    <h3>{t('Compose for me')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>
      {t('An interval session from the kinds you pick, never the same kind twice in a row.')}
    </div>
    <div className="chips fit" style={{ marginBottom: 12 }} data-compose-kinds>
      {INTERVAL_KINDS.map(k => <button key={k} type="button" className={'chip' + (picked.has(k) ? ' on' : '')}
        aria-pressed={picked.has(k)} data-kind={k} onClick={() => flip(k)}>{KIND_NAME[k]()}</button>)}
    </div>
    <Stepper label={t('Exercises')} ariaLabel={t('Exercises')} value={rounds} min={Math.min(2, top)} max={top} step={1} decimal={false} onChange={setRounds} />
    {stations.length
      ? <ol className="small" style={{ margin: '12px 0', paddingInlineStart: 22, lineHeight: 1.7 }} data-compose-list>
        {stations.map((s, i) => <li key={i} data-id={s.id}>{exerciseNameText(exOr(s.id))} <span className="dim">· {KIND_NAME[s.kind]()}</span></li>)}
      </ol>
      : <div className="muted small" style={{ margin: '12px 0' }} data-compose-empty>
        {t('Nothing to pick from. Turn on a kind, or check the equipment of your active gym.')}
      </div>}
    <Button icon="shuffle" onClick={() => setSeed(n => n + 1)} disabled={!stations.length}>{t('Shuffle')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="primary" disabled={!stations.length} onClick={() => { close(); onUse(stations.map(s => s.id)) }}>{t('Use these')}</Button>
  </>
}

export const intervalComposerSheet = (onUse, { max } = {}) => useUI.getState().openSheet(close => <IntervalComposer close={close} onUse={onUse} max={max} />)
