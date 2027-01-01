// The controls of an exercise's settings that no other screen has (sheets.jsx ExConfig): the
// number fields of the plan, the picture cards, a pyramid as a table, and the rests as a timeline.
// They hold no rules: each gets a value and says what was picked.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtRest } from '../lib/duration.js'
import { nameIn } from '../lib/a11y-name.js'
import { PYRAMID_MAX } from '../lib/pyramid.js'
import { NumberField, Stepper } from './ui.jsx'
import Icon from './Icon.jsx'
import SetChart from './SetChart.jsx'

/** "Weight (kg)" as its name and its unit; a label with no short unit at its end has none. */
export function splitUnit(label) {
  const m = /^(.*\S)\s*[(（]([^()（）\s]{1,5})[)）]$/.exec(label)
  return m ? [m[1], m[2]] : [label, '']
}

/**
 * A Stepper whose unit stands beside the number instead of in the label. The label keeps its whole
 * text for a screen reader, so nothing is announced differently.
 */
export function PlanField({ label, ...p }) {
  const [name, unit] = splitUnit(label)
  if (!unit) return <Stepper {...p} label={label} />
  return <Stepper {...p} of={label} unit={unit} fit={/^(kg|lb)$/.test(unit) ? 'steady' : true} label={<>{name}<span className="vh"> ({unit})</span></>} />
}

/**
 * The picture of the plan, held under the sheet's pinned head (icon, name, summary), so a change
 * made further down is seen where it lands. Fields that are new in the numbers below are outlined
 * when those come into view, not before.
 */
export function PlanChart({ chart, units, label }) {
  const ref = useRef(null)
  const known = useRef(null)
  const [away, setAway] = useState(false)
  const awayNow = useRef(false)
  const outline = () => {
    const now = [...(ref.current?.nextElementSibling?.querySelectorAll('.stp-w,.cfg-pyr-r') || [])]
    const old = known.current
    known.current = new Set(now)
    if (old) for (const el of now) if (!old.has(el)) { el.classList.add('cfg-new'); setTimeout(() => el.classList.remove('cfg-new'), 1900) }
  }
  const tall = useRef(null)
  // The head is as high as the exercise's name is long: the picture stops right under it.
  const under = () => {
    const el = ref.current, head = el?.parentElement?.querySelector('.cfg-head')
    if (head) el.parentElement.style.setProperty('--cfg-head', head.offsetHeight + 'px')
  }
  useLayoutEffect(() => {
    under()
    if (!awayNow.current) outline()
    // The numbers above the screen grow or shrink with what is picked below them. The sheet moves
    // along by as much, so the card under the finger stays where it is.
    const h = ref.current?.nextElementSibling?.offsetHeight || 0, sheet = ref.current?.closest('.sheet')
    if (awayNow.current && sheet && tall.current != null && h !== tall.current) sheet.scrollTop += h - tall.current
    tall.current = h
  })
  useEffect(() => {
    const sheet = ref.current?.closest('.sheet')
    if (!sheet) return
    const look = () => {
      const plan = ref.current?.nextElementSibling
      if (!plan) return
      const gone = plan.getBoundingClientRect().top + 70 < ref.current.getBoundingClientRect().bottom
      if (gone === awayNow.current) return
      awayNow.current = gone
      setAway(gone)
      if (!gone) outline()
    }
    sheet.addEventListener('scroll', look, { passive: true })
    window.addEventListener('resize', under)
    return () => { sheet.removeEventListener('scroll', look); window.removeEventListener('resize', under) }
  }, [])
  if (!chart) return null
  return <div ref={ref} className={'cfg-chart' + (away ? ' away' : '')}>
    <SetChart chart={chart} units={units} label={label} />
  </div>
}

// Three little sets each, enough to tell the shapes apart: [x, width, height].
const SHAPES = {
  flat: [[5, 10, 28], [20, 10, 28], [35, 10, 28]],
  backoff: [[5, 10, 28], [20, 10, 19], [35, 10, 19]],
  pyramid: [[5, 10, 14], [20, 10, 21], [35, 10, 28]],
  none: [[5, 10, 28], [20, 10, 28], [35, 10, 28]],
  dropset: [[7, 11, 28], [19.5, 11, 20], [32, 11, 13]],
  restpause: [[6, 20, 28], [28.5, 9, 28], [40, 4, 28]],
  cluster: [[6.5, 8, 28], [16.5, 8, 28], [26.5, 8, 28], [36.5, 8, 28]],
}

/** One of a few, each with a picture of what it does to the sets. */
export function ShapeCards({ label, value, options, onChange }) {
  return <div className="cfg-cards" role="group" aria-label={label} style={{ '--n': options.length }}>
    {options.map(o => <button key={o.value} type="button" data-shape={o.value} aria-pressed={o.value === value} onClick={() => { if (o.value !== value) onChange(o.value) }}>
      <svg viewBox="0 0 50 32" aria-hidden="true">{SHAPES[o.value].map(([x, w, h]) => <rect key={x} x={x} y={31 - h} width={w} height={h} rx="2" />)}</svg>
      <span>{o.label}</span>
    </button>)}
  </div>
}

/** Which of `count` sets go to failure: a chip each, and one for all of them. */
export function SetChips({ label, count, picked, onToggle, onAll }) {
  const all = picked.length === count
  return <div className="chips failure-chips" role="group" aria-label={label}>
    {Array.from({ length: count }, (_, i) => i + 1).map(k => <button key={k} type="button" className={'chip nocap' + (picked.includes(k) ? ' on' : '')}
      aria-pressed={picked.includes(k)} aria-label={t('Set {0}', k)} onClick={() => onToggle(k)}>{k}</button>)}
    {count > 1 && <button type="button" className={'chip nocap' + (all ? ' on' : '')} aria-pressed={all} onClick={() => onAll(!all)}>{t('All sets')}</button>}
  </div>
}

/**
 * A pyramid, a row per set: reps (or as many as possible), weight and the rest after it.
 * `weights` null is an exercise that asks for none. `pickRest(i)` opens the wheel for a set.
 */
export function PyramidTable({ list, weights, rests, side, unit, onReps, onWeight, onMax, onRemove, pickRest }) {
  const k = side ? 2 : 1
  return <div className={'cfg-pyr' + (weights ? '' : ' no-w')} role="table" aria-label={t('Pyramid sets')}>
    <div className="cfg-pyr-r cfg-pyr-h" role="row">
      <span role="columnheader" aria-label={t('Sets')} />
      <span role="columnheader">{t('Reps')}</span>
      {weights && <span role="columnheader">{t('Weight ({0})', unit)}</span>}
      <span role="columnheader">{t('Rest')}</span>
      <span role="columnheader" aria-label={t('Remove set')} />
    </div>
    {list.map((v, i) => {
      const set = t('Set {0}', i + 1), max = v === PYRAMID_MAX
      return <div key={i} className="cfg-pyr-r" role="row">
        <b role="rowheader">{i + 1}</b>
        <span role="cell" className="cfg-pyr-n">
          {max ? <span className="cfg-pyr-max">{t('Max')}</span>
            : <NumberField value={v / k} decimal={false} step={1} aria-label={nameIn(set, t('Reps'))} onChange={n => onReps(i, Math.max(1, Math.round(n) || 1) * k)} />}
          <button type="button" className="cfg-pyr-m" aria-pressed={max} aria-label={nameIn(set, t('Max'))} onClick={() => onMax(i, !max)}>{max ? '123' : t('Max')}</button>
        </span>
        {weights && <span role="cell"><NumberField value={weights[i] || 0} decimal step={0.5} aria-label={nameIn(set, t('Weight ({0})', unit))} onChange={n => onWeight(i, Math.max(0, n || 0))} /></span>}
        <span role="cell"><button type="button" className="cfg-pyr-t" aria-label={nameIn(set, t('Rest'))} onClick={() => pickRest(i)}>{rests[i] > 0 ? fmtRest(rests[i]) : t('Default')}</button></span>
        <span role="cell">{list.length > 1 && <button type="button" className="cfg-pyr-x" aria-label={nameIn(set, t('Remove set'))} title={t('Remove set')} onClick={() => onRemove(i)}><Icon name="xmark" /></button>}</span>
      </div>
    })}
  </div>
}

/**
 * The rests of an exercise in the order they happen. Tapping a gap shows that rest's own settings
 * underneath. `stops`: { id, from, title, value, body }, `from` the word before the gap.
 */
export function RestTimeline({ stops, end }) {
  const [at, setAt] = useState('work')
  const on = stops.some(s => s.id === at) ? at : 'work'
  return <>
    <div className={'cfg-line' + (stops.length > 3 ? ' wrap' : '')} role="group" aria-label={t('Rest')}>
      {stops.map(s => <span key={s.id} className="cfg-line-p">
        <span className={'cfg-line-n' + (s.id === 'warmup' ? ' warm' : '')} aria-hidden="true">{s.from}</span>
        <button type="button" aria-pressed={s.id === on} aria-label={nameIn(s.title, s.value)} onClick={() => setAt(s.id)}>{s.value}</button>
      </span>)}
      <span className="cfg-line-n end" aria-hidden="true">{end}</span>
    </div>
    {/* All of them stay in the page: a rest set and then folded away is still set. */}
    {stops.map(s => <div key={s.id} hidden={s.id !== on}>{s.body}</div>)}
  </>
}
