import { useMemo, useState, type ReactElement } from 'react'
import { fmtDate, fmtNum } from '../lib/format.ts'
import { getLang, t } from '../lib/i18n.js'
import { anchorValues, depthText } from '../lib/stretch.ts'
import { stretchHistory } from '../lib/stretch-history.ts'
import { HISTORY_SESSIONS } from '../lib/exercise-history.js'
import type { StretchMetric, StretchSide } from '../lib/stretch-history.ts'
import type { StretchPlan } from '../lib/stretch.ts'
import type { Workout } from '../types/model.ts'
import LineChart from './LineChart.jsx'
import { ChartLegend } from './StatBars.jsx'

function referenceName(plan: StretchPlan) {
  if (plan.depth === 'scale') return '1–10'
  if (plan.depth === 'milestone') return t('Milestones')
  return plan.depth === 'deg' ? '°' : 'cm'
}

function reading(metric: StretchMetric, plan: StretchPlan, y: number) {
  if (metric === 'depth') return depthText(plan, y)
  return fmtNum(y) + (metric === 'sec' ? ' s' : metric === 'intensity' ? '/10' : '/5')
}

export function StretchHistory({ workouts, exId }: { workouts: Workout[]; exId: string }) {
  const [metric, setMetric] = useState<StretchMetric>('sec')
  const [refIndex, setRefIndex] = useState(0)
  const [set, setNumber] = useState(1)
  const metrics: Record<StretchMetric, string> = {
    sec: t('Hold duration'), depth: t('Depth'), entry: t('Ease of entry'),
    hold: t('Ease of holding'), intensity: t('Stretch intensity'),
  }
  const { groups, sets } = useMemo(() => stretchHistory(workouts, exId, metric), [workouts, exId, metric])
  const group = groups[refIndex] ?? groups[0]
  const n = sets.includes(set) ? set : sets[0]
  const lang = getLang()
  const { points, series } = useMemo(() => {
    if (!group) return { points: [], series: [] }
    const rows = group.points.filter(p => p.n === n)
    const sides: { key: StretchSide; color: string; label: string }[] = [
      { key: 'L', color: 'var(--blue)', label: t('Left') },
      { key: 'R', color: 'var(--orange)', label: t('Right') },
      { key: 'both', color: 'var(--acc)', label: t('Both') },
    ]
    const series = sides.map(side => ({
      ...side, mark: 'dot',
      points: rows.flatMap(({ t, d, values }) => {
        const y = values[side.key]
        return y == null ? [] : [{ t, d, y }]
      }),
    })).filter(s => s.points.length)
    // The tooltip and the dated list describe the same readings, including named milestones.
    const points = rows.map(({ id, t, d, values }) => {
      const notes = []
      let y = 0
      for (const { key, label } of series) {
        const value = values[key]
        if (value == null) continue
        y = value
        notes.push((key === 'both' && series.length === 1 ? '' : label + ' ') + reading(metric, group.plan, value))
      }
      return { id, t, d, y, note: notes.join(' · ') }
    })
    return { points, series }
  }, [group, metric, n, lang])
  // LineChart.jsx defaults both optional props to null, which is all TS infers for them.
  const SeriesChart = LineChart as (props: {
    points: typeof points; series?: typeof series | null; ariaLabel?: string | null; h: number; unit: string
  }) => ReactElement
  const plan = group?.plan
  const refs = groups.map(g => referenceName(g.plan))
  const recent = points.slice(-HISTORY_SESSIONS).reverse()
  return <>
    <div className="chips wrap" role="group" aria-label={t('Stretching')}>
      {(Object.keys(metrics) as StretchMetric[]).map(key =>
        <button key={key} type="button" className={'chip nocap' + (metric === key ? ' on' : '')}
          aria-pressed={metric === key} onClick={() => setMetric(key)}>{metrics[key]}</button>)}
    </div>
    {refs.length > 1 && <div className="chips" role="group" aria-label={t('Depth references')} style={{ marginTop: 8 }}>
      {refs.map((name, i) => <button key={i} type="button" className={'chip nocap' + (groups[i] === group ? ' on' : '')}
        aria-pressed={groups[i] === group} onClick={() => setRefIndex(i)}>
        {name}{refs.indexOf(name) !== refs.lastIndexOf(name) && ' · ' + (i + 1)}
      </button>)}
    </div>}
    {metric === 'depth' && plan && (plan.depth === 'scale' || plan.depth === 'milestone') &&
      <div className="small dim" style={{ marginTop: 8, overflowWrap: 'anywhere' }}>
        {plan.labels.map((label, i) => (plan.depth === 'scale' ? anchorValues[i] : i + 1) + ' ' + label).join(' · ')}
      </div>}
    {(sets.length > 1 || (n && n !== 1)) && <div className="chips" role="group" aria-label={t('Sets')} style={{ marginTop: 8 }}>
      {sets.map(num => <button key={num} type="button" className={'chip nocap' + (n === num ? ' on' : '')}
        aria-pressed={n === num} onClick={() => setNumber(num)}>{t('Set {0}', num)}</button>)}
    </div>}
    <div className="chart" style={{ marginTop: 8 }}>
      <SeriesChart points={points} series={series} h={140} ariaLabel={metrics[metric]}
        unit={metric === 'sec' ? 's' : metric === 'depth' && plan && (plan.depth === 'cm' || plan.depth === 'deg') ? referenceName(plan) : ''} />
    </div>
    {series.some(s => s.key !== 'both') && <ChartLegend items={series} />}
    {recent.length > 0 && <>
      <h4 className="sec">{recent.length < points.length ? t('Last {0} sessions', recent.length) : t('Sessions')}</h4>
      <div className="list">
        {recent.map(p => <div key={p.id} className="item">
          <div className="grow">
            <div className="tt">{fmtDate(p.d, true, true)}</div>
            <div className="ss">{p.note}</div>
          </div>
        </div>)}
      </div>
    </>}
  </>
}
