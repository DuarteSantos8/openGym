import { Fragment, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtDuration } from '../lib/duration.js'
import { anchorValues, depthText, type StretchPlan, type StretchRatings } from '../lib/stretch.ts'
import { isWarmupRow } from '../lib/workout-model.ts'
import type { SetRow } from '../types/model.ts'

type Props = {
  plan: StretchPlan
  row: SetRow
  previous?: SetRow
  onChange: (ratings: StretchRatings) => void
}

type Metric = keyof StretchRatings

function Scale({ plan, metric, value, choose }: {
  plan: StretchPlan
  metric: Metric
  value?: number
  choose: (value?: number) => void
}) {
  const intensity = metric === 'intensity'
  const depth = metric === 'depth'
  const milestones = depth && plan.depth === 'milestone'
  const low = intensity ? t('None') : t('Difficult')
  const high = intensity ? t('Intense') : t('Easy')
  const max = milestones ? plan.labels.length : depth || intensity ? 10 : 5
  const min = intensity ? 0 : 1
  const hints = new Map<number, string | undefined>(depth
    ? anchorValues.map((n, i) => [n, plan.labels[i]] as const)
    : [[min, low], [max, high]])

  return <>
    <div className={'sr-choices' + (milestones ? ' milestones' : intensity ? ' intensity' : '')}>
      {Array.from({ length: max - min + 1 }, (_, i) => {
        const n = i + min
        const hint = hints.get(n)
        return <button key={n} type="button" aria-pressed={value === n}
          aria-label={!milestones && hint ? n + ', ' + hint : undefined}
          onClick={() => choose(n)}>{milestones ? depthText(plan, n) : n}</button>
      })}
    </div>
    {!milestones && <div className={depth ? 'sr-anchors' : 'sr-ends'} aria-hidden="true">
      {[...hints].map(([n, text]) => text && <span key={n}>{depth && <b>{n} </b>}{text}</span>)}
    </div>}
    {value != null && <button className="sr-clear" type="button" onClick={() => choose()}>{t('Clear')}</button>}
  </>
}

// Only expand one scale at a time so each set stays compact, even for alternating sides.
export function StretchRatingsPanel({ plan, row, previous, onChange }: Props) {
  const [open, setOpen] = useState<Metric | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const metrics: [Metric, string][] = [
    ['depth', t('Depth')], ['entry', t('Ease of entry')], ['hold', t('Ease of holding')],
    ['intensity', t('Stretch intensity')],
  ]

  function change(key: Metric, value?: number) {
    const next = { ...row.stretch }
    if (value == null) delete next[key]
    else next[key] = value
    onChange(next)
  }

  function close() {
    setOpen(null)
    trigger.current?.focus({ preventScroll: true })
  }

  return <table className="stretch-ratings" onKeyDown={e => {
    if (open && e.key === 'Escape') { e.stopPropagation(); close() }
  }}>
    <thead><tr><th /><th scope="col">{t('Previous')}</th><th scope="col">{t('Today')}</th></tr></thead>
    <tbody>
      <tr>
        <th scope="row">{t('Hold duration')}</th>
        <td>{previous?.sec == null ? '–' : fmtDuration(previous.sec)}</td>
        <td>{row.sec == null ? '–' : fmtDuration(row.sec)}</td>
      </tr>
      {!isWarmupRow(row) && metrics.map(([key, label]) => {
        if (key === 'depth' && plan.depth === 'off') return null
        const unit = key !== 'depth' ? null : plan.depth === 'cm' ? 'cm' : plan.depth === 'deg' ? '°' : null
        const past = previous?.stretch?.[key]
        const current = row.stretch?.[key]
        const format = (n: number) => key === 'depth' ? depthText(plan, n) : n + (key === 'intensity' ? '/10' : '/5')
        const today = current == null ? t('Rate it') : format(current)
        return <Fragment key={key}>
          <tr>
            <th scope="row">{label}</th>
            <td><bdi>{past == null ? '–' : format(past)}</bdi></td>
            <td>{unit ? <label className="sr-number" dir="ltr">
              <input type="number" step="any" inputMode="decimal" aria-label={label + ' (' + unit + ')'}
                value={current ?? ''} placeholder="–" onFocus={() => setOpen(null)}
                onChange={e => {
                  const n = e.currentTarget.valueAsNumber
                  change(key, Number.isFinite(n) ? n : undefined)
                }} />
              {unit}
            </label> : <button type="button" className="sr-rate" aria-expanded={open === key}
              aria-label={label + ', ' + t('Today') + ', ' + today}
              onClick={e => {
                trigger.current = e.currentTarget
                setOpen(open === key ? null : key)
              }}><bdi>{today}</bdi></button>}</td>
          </tr>
          {!unit && open === key && <tr><td colSpan={3}>
            <div role="group" aria-label={label}>
              <Scale plan={plan} metric={key} value={current}
                choose={n => { change(key, n); close() }} />
            </div>
          </td></tr>}
        </Fragment>
      })}
    </tbody>
  </table>
}
