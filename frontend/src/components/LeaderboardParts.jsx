// The pieces of the friends' leaderboard (views/Leaderboard.jsx): the ranking, one card per
// competitor with what changed for them, the latest records of everyone, and one person's page.
// Everything here renders numbers the server already built; the formatting is lib/leaderboard.ts.
import { t, tn } from '../lib/i18n.js'
import { fmtDaysAgo, fmtNum, todayISO } from '../lib/format.js'
import { exName } from '../lib/trainer-api.js'
import { rankRows, metricText, kgText, signedPct, latestRecords, highlights } from '../lib/leaderboard.ts'
import { Avatar } from './TrainerMember.jsx'
import Icon from './Icon.jsx'

export const METRIC_LABEL = {
  workouts: 'Workouts', progress: 'Progress', volumeKg: 'Volume', streak: 'Streak', prs: 'PRs', minutes: 'Training time', ratio: 'Strength ratio',
}

/** A clap on someone's record: the count, filled once you gave one. Not on your own records. */
export function Kudos({ row, rec, onKudos }) {
  const n = rec.kudos || 0
  if (row.me) return n ? <span className="lb-kudos mine-rec" aria-label={tn('{0} kudos', '{0} kudos', n)}><Icon name="heart" />{n}</span> : null
  return <button type="button" className={'lb-kudos' + (rec.mine ? ' on' : '')} aria-pressed={!!rec.mine}
    aria-label={rec.mine ? t('Take back kudos') : t('Give kudos')} onClick={e => { e.stopPropagation(); onKudos(row, rec, !rec.mine) }}>
    <Icon name="heart" />{n > 0 && n}
  </button>
}
// Names for the lifts a row mentions: the person's custom exercises from the server, else the catalogue.
export const liftName = (row, id) => exName(id, Object.entries(row.names || {}).map(([cid, name]) => ({ id: cid, name })))
const who = row => (row.me ? t('You') : row.name)
const tone = n => (n > 0 ? ' up' : n < 0 ? ' down' : '')

export function Ranking({ rows, metric, unit, onOpen }) {
  return <ol className="lb-rows">
    {rankRows(rows, metric).map(({ row, rank, value }) => <li key={row.id} className={'lb-row' + (row.me ? ' me' : '')}>
      <button type="button" className="lb-row-b" onClick={() => onOpen(row)}>
        <span className={'lb-rank' + (rank === 1 ? ' top' : '')}>{rank || ''}</span>
        <Avatar id={row.id} name={row.name} size={36} />
        <span className="lb-name">{who(row)}</span>
        <span className="lb-val">{metricText(metric, value, unit, t, fmtNum)}</span>
      </button>
    </li>)}
  </ol>
}

/** One competitor: the headline numbers, then the biggest lift changes and body weight. */
export function PersonCard({ row, unit, onOpen }) {
  const hs = highlights(row, 3)
  return <button type="button" className={'card lb-card' + (row.me ? ' me' : '')} onClick={() => onOpen(row)}>
    <div className="lb-card-h">
      <Avatar id={row.id} name={row.name} size={40} />
      <div className="lb-card-t">
        <div className="lb-name">{who(row)}</div>
        <div className="sub">{[tn('{0} workout', '{0} workouts', row.workouts), row.streak ? t('{0} wk streak', row.streak) : null].filter(Boolean).join(' · ')}</div>
      </div>
      {row.progress != null && <span className={'lb-pill' + tone(row.progress)}>{signedPct(row.progress, fmtNum)}</span>}
    </div>
    {(hs.length > 0 || row.weight) && <ul className="lb-hl">
      {hs.map(l => <li key={l.id}><span>{liftName(row, l.id)}</span>
        <span className={'lb-delta' + tone(l.pct)}>{signedPct(l.pct, fmtNum)} · {kgText(l.before, unit, fmtNum)} → {kgText(l.now, unit, fmtNum)}</span></li>)}
      {row.weight && <li><span>{t('Body weight')}</span><span className="lb-delta">{kgText(row.weight.delta, unit, fmtNum, true)}</span></li>}
    </ul>}
  </button>
}

/** Everyone's latest records in one feed, newest first. */
export function RecordsFeed({ rows, onOpen, onKudos, limit = 12 }) {
  const today = todayISO()
  const items = latestRecords(rows, limit)
  if (!items.length) return <p className="sect-f">{t('No records yet')}</p>
  return <ul className="lb-feed">
    {items.map((it, i) => <li key={it.row.id + it.d + it.id + i} className="lb-feed-k">
      <button type="button" onClick={() => onOpen(it.row)}>
        <Avatar id={it.row.id} name={it.row.name} size={28} />
        <span className="lb-feed-t"><b>{who(it.row)}</b> · {liftName(it.row, it.id)}</span>
        <span className="sub">{fmtDaysAgo(it.d, today)}</span>
      </button>
      <Kudos row={it.row} rec={it} onKudos={onKudos} />
    </li>)}
  </ul>
}

/** One person on the board: every number, every lift, the records. */
export function PersonDetail({ row, unit, onKudos }) {
  const today = todayISO()
  const tiles = [
    ['Workouts', fmtNum(row.workouts)], ['Active days', fmtNum(row.activeDays)],
    ['Progress', metricText('progress', row.progress, unit, t, fmtNum)], ['Volume', metricText('volumeKg', row.volumeKg, unit, t, fmtNum)],
    ['Streak', metricText('streak', row.streak, unit, t, fmtNum)], ['PRs', fmtNum(row.prs)],
    ['Training time', metricText('minutes', row.minutes, unit, t, fmtNum)], ['Sets', fmtNum(row.sets)],
    ...(row.ratio != null ? [['Strength ratio', metricText('ratio', row.ratio, unit, t, fmtNum)]] : []),
  ]
  return <>
    <div className="tiles lb-tiles">
      {tiles.map(([l, v]) => <div key={l} className="tile"><div className="l">{t(l)}</div><div className="v v-sm">{v}</div></div>)}
      {row.weight && <div className="tile"><div className="l">{t('Body weight')}</div><div className="v v-sm">{kgText(row.weight.delta, unit, fmtNum, true)}</div></div>}
    </div>
    <h4 className="sec">{t('Estimated 1RM')}</h4>
    {row.lifts?.length ? <ul className="lb-lifts">
      {row.lifts.map(l => <li key={l.id}>
        <div className="lb-lift-t"><span>{liftName(row, l.id)}</span><span className="sub">{tn('{0} session', '{0} sessions', l.sessions)}</span></div>
        <div className="lb-lift-v">{l.before != null && <span className="sub">{kgText(l.before, unit, fmtNum)} →</span>} <b>{kgText(l.now, unit, fmtNum)}</b>
          {l.pct != null ? <span className={'lb-delta' + tone(l.pct)}>{signedPct(l.pct, fmtNum)}</span> : <span className="lb-delta">{t('New')}</span>}</div>
      </li>)}
    </ul> : <p className="sect-f">{t('Nothing to compare yet')}</p>}
    <h4 className="sec">{t('Records')}</h4>
    {row.prList?.length ? <ul className="lb-feed">
      {row.prList.map((p, i) => <li key={p.d + p.id + i} className="lb-feed-k"><div className="lb-feed-row"><Icon name="trophy" />
        <span className="lb-feed-t">{liftName(row, p.id)}</span><span className="sub">{fmtDaysAgo(p.d, today)}</span></div>
        <Kudos row={row} rec={p} onKudos={onKudos} /></li>)}
    </ul> : <p className="sect-f">{t('No records yet')}</p>}
  </>
}
