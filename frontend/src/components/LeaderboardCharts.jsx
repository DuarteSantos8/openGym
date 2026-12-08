// The leaderboard's charts (views/Leaderboard.jsx, docs/LEADERBOARD.md): everyone on one chart, a
// line per person in their own colour, so you see who is where and who is catching up. Running
// workouts, running volume, one lift's best estimated 1RM, or the body weight change of those
// who share it. The numbers come from GET /api/leaderboard/series.
import { useEffect, useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.js'
import { tintOf } from '../lib/trainer-api.js'
import { getSeries, boardLifts, CHART_KINDS } from '../lib/leaderboard.ts'
import { LB_PER_KG } from '../lib/calculators.js'
import LineChart from './LineChart.jsx'
import { Button } from './ui.jsx'
import { liftName } from './LeaderboardParts.jsx'

const KIND_LABEL = { workouts: 'Workouts', volume: 'Volume', lift: 'Estimated 1RM', weight: 'Body weight' }
const KIND_NOTE = {
  workouts: 'Workouts so far in this period.',
  volume: 'Weight lifted so far in this period.',
  lift: 'Best estimated 1RM so far.',
  weight: 'Change since the start of the period, for those who share it.',
}
// Kept for this visit only, like the board's period and metric.
const memo = { kind: 'workouts', ex: null }
export const _resetChartsForTests = () => Object.assign(memo, { kind: 'workouts', ex: null })

const ms = d => Date.parse(d + 'T12:00:00')

export default function LeaderboardCharts({ period, rows, unit }) {
  const lifts = boardLifts(rows)
  const [kind, setKindState] = useState(memo.kind)
  const [picked, setExState] = useState(memo.ex)
  const [data, setData] = useState(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const setKind = k => { memo.kind = k; setKindState(k) }
  const setEx = id => { memo.ex = id; setExState(id) }
  const needsEx = kind === 'lift'
  // The lift picked, while it is still on the board; else the first one there is.
  const ex = picked && lifts.some(l => l.id === picked) ? picked : lifts[0]?.id || null
  const want = needsEx ? ex : null

  useEffect(() => {
    if (needsEx && !want) { setData(null); return }
    let live = true
    setFailed(false)
    getSeries(period, kind, want).then(d => { if (live) setData(d) }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [period, kind, want, needsEx, attempt])
  // The last answer may be for what was picked before: it shows only once it matches.
  const current = data && data.period === period && data.kind === kind && (data.ex ?? null) === want ? data : null

  // Kilograms from the server; the profile's unit on screen. Counts stay counts.
  const inUnit = y => (kind === 'workouts' || unit !== 'lb' ? y : Math.round(y * LB_PER_KG * 10) / 10)
  const who = s => (rows.find(r => r.id === s.id)?.me ? t('You') : s.name)
  const series = (current?.series || []).map(s => ({
    color: tintOf(s.id), label: who(s), id: s.id,
    points: s.points.map(p => ({ t: ms(p.d), d: p.d, y: inUnit(p.y) })),
  }))
  // The x axis and the hover walk one list of days: every day any line has, once.
  const axis = [...new Map(series.flatMap(s => s.points).map(p => [p.t, p])).values()].sort((a, b) => a.t - b.t)
  // Where each line ends: the legend doubles as the standings of this chart.
  const ends = series.map(s => ({ ...s, last: s.points.at(-1)?.y ?? null })).sort((a, b) => (b.last ?? -Infinity) - (a.last ?? -Infinity))
  const unitText = kind === 'workouts' ? '' : unit

  return <>
    <div className="chips lb-metrics" role="toolbar" aria-label={t('Chart')}>
      {CHART_KINDS.map(k => <button key={k} type="button" className={'chip nocap' + (k === kind ? ' on' : '')}
        aria-pressed={k === kind} onClick={() => setKind(k)}>{t(KIND_LABEL[k])}</button>)}
    </div>
    {needsEx && (lifts.length ? <div className="chips lb-metrics lb-lift-pick" role="toolbar" aria-label={t('Exercise')}>
      {lifts.slice(0, 12).map(l => <button key={l.id} type="button" className={'chip nocap' + (l.id === ex ? ' on' : '')}
        aria-pressed={l.id === ex} onClick={() => setEx(l.id)}>{liftName(l.row, l.id)}</button>)}
    </div> : <p className="sect-f">{t('Nothing to compare yet')}</p>)}

    {failed ? <div className="empty">{t('Could not load')}<p><Button variant="tinted" onClick={() => setAttempt(n => n + 1)}>{t('Try again')}</Button></p></div>
      : !current ? null
      : series.some(s => s.points.length) ? <div className="card lb-chart">
        <LineChart points={axis} series={series} h={200} unit={unitText} ariaLabel={t(KIND_LABEL[kind])} />
        <ol className="lb-legend">
          {ends.map((s, i) => <li key={s.id}>
            <span className="lb-legend-n">{i + 1}</span>
            <i className="lb-dot" style={{ background: s.color }} aria-hidden="true" />
            <span className="lb-name">{s.label}</span>
            <span className="lb-val">{s.last == null ? '–' : (kind === 'weight' && s.last > 0 ? '+' : '') + fmtNum(s.last) + (unitText ? ' ' + unitText : '')}</span>
          </li>)}
        </ol>
      </div> : <p className="sect-f">{t('Nothing to compare yet')}</p>}
    <p className="sect-f">{t(KIND_NOTE[kind])}</p>
  </>
}
