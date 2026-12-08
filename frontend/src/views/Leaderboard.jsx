// The friends' leaderboard (docs/LEADERBOARD.md): everyone on this server who joined, ranked by
// one number at a time. Only for sessions where the server has it on (config.leaderboard); a
// profile that has not joined sees what it is and a Join button, never the board. Stats → More.
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.js'
import { LB_PER_KG } from '../lib/calculators.js'
import { getBoard, joinBoard, rankRows, METRICS } from '../lib/leaderboard.ts'
import { Avatar } from '../components/TrainerMember.jsx'
import { Segmented, Button } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'

const PERIOD_OPTIONS = () => [
  { value: 'week', label: '1W' }, { value: 'month', label: '1M' }, { value: 'year', label: '1Y' }, { value: 'all', label: t('All') },
]
const METRIC_LABEL = {
  workouts: 'Workouts', progress: 'Progress', volumeKg: 'Volume', streak: 'Streak', prs: 'PRs', minutes: 'Training time',
}

function shown(metric, value, unit) {
  if (value == null) return '–'
  switch (metric) {
    case 'progress': return (value > 0 ? '+' : '') + fmtNum(value) + '%'
    case 'volumeKg': return fmtNum(Math.round(unit === 'lb' ? value * LB_PER_KG : value)) + ' ' + unit
    case 'streak': return t('{0} wk streak', value)
    case 'minutes': return t('{0} min', fmtNum(value))
    default: return fmtNum(value)
  }
}

export default function Leaderboard() {
  const nav = useNavigate()
  const toast = useUI(s => s.toast)
  const refreshConfig = useStore(s => s.refreshConfig)
  const unit = useStore(s => s.S?.unit) === 'lb' ? 'lb' : 'kg'
  const [period, setPeriod] = useState('month')
  const [metric, setMetric] = useState('workouts')
  const [board, setBoard] = useState(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    setFailed(false)
    getBoard(period).then(setBoard).catch(() => setFailed(true))
  }, [period])
  useEffect(load, [load])

  const join = yes => {
    setBusy(true)
    joinBoard(yes).then(() => { refreshConfig(); load() })
      .catch(() => toast(t('Something went wrong')))
      .finally(() => setBusy(false))
  }

  const header = <div className="hdr">
    <button className="iconbtn" data-back="/stats" onClick={() => nav('/stats')} aria-label={t('Stats')}><Icon name="chevronLeft" /></button>
    <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{t('Leaderboard')}</h1>
      <div className="sub">{t('Friends on this server, side by side.')}</div></div>
  </div>

  if (failed) return <div className="narrow lb">{header}
    <div className="empty">{t('Could not load')}<p><Button variant="tinted" onClick={load}>{t('Try again')}</Button></p></div>
  </div>
  if (!board) return <div className="narrow lb">{header}</div>

  if (!board.joined) return <div className="narrow lb">{header}
    <section className="card lb-join">
      <p>{t('See who trains the most and who gets stronger fastest. Only people who join are on the board, and only they can see it.')}</p>
      <p className="sub">{t('People on the board: {0}', board.people)}</p>
      <Button variant="primary" disabled={busy} onClick={() => join(true)}>{t('Join')}</Button>
    </section>
  </div>

  const ranked = rankRows(board.rows, metric)
  return <div className="narrow lb">{header}
    <Segmented options={PERIOD_OPTIONS()} value={period} onChange={setPeriod} />
    <div className="chips lb-metrics" role="toolbar" aria-label={t('Leaderboard')}>
      {METRICS.map(m => <button key={m} type="button" className={'chip nocap' + (m === metric ? ' on' : '')}
        aria-pressed={m === metric} onClick={() => setMetric(m)}>{t(METRIC_LABEL[m])}</button>)}
    </div>
    <ol className="lb-rows">
      {ranked.map(({ row, rank, value }) => <li key={row.id} className={'lb-row' + (row.me ? ' me' : '')}>
        <span className={'lb-rank' + (rank === 1 ? ' top' : '')}>{rank || ''}</span>
        <Avatar id={row.id} name={row.name} size={36} />
        <span className="lb-name">{row.me ? t('You') : row.name}</span>
        <span className="lb-val">{shown(metric, value, unit)}</span>
      </li>)}
    </ol>
    {metric === 'progress' && <p className="sect-f">{t('Progress is how much stronger: the median gain in estimated 1RM per exercise, against before this period.')}</p>}
    <p className="lb-leave"><Button variant="ghost" disabled={busy} onClick={() => join(false)}>{t('Leave')}</Button></p>
  </div>
}
