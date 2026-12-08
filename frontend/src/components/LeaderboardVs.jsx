// Head to head on the friends' leaderboard (views/Leaderboard.jsx): you and one other person, each
// number side by side with who leads it, and every lift you both trained. Built from the two rows
// the board already has (lib/leaderboard.ts headToHead), nothing fetched.
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.js'
import { headToHead, metricText, kgText, signedPct } from '../lib/leaderboard.ts'
import { Avatar } from './TrainerMember.jsx'
import { METRIC_LABEL, liftName } from './LeaderboardParts.jsx'

const LABEL = { ...METRIC_LABEL, activeDays: 'Active days' }

export default function LeaderboardVs({ me, them, unit }) {
  const { metrics, lifts, score } = headToHead(me, them)
  const cell = (side, lead, text) => <span className={'lb-vs-v' + (lead === side ? ' lead' : '')}>{text}</span>
  const metricOf = m => (m === 'activeDays' ? 'workouts' : m)
  return <>
    <div className="card lb-vs-top">
      <div className="lb-vs-p"><Avatar id={me.id} name={me.name} size={48} /><b>{t('You')}</b></div>
      <div className="lb-vs-score" aria-label={t('{0} to {1}', score.a, score.b)}><b>{score.a}</b><span>:</span><b>{score.b}</b></div>
      <div className="lb-vs-p"><Avatar id={them.id} name={them.name} size={48} /><b>{them.name}</b></div>
    </div>
    <ul className="lb-vs">
      {metrics.map(x => <li key={x.metric}>
        {cell('a', x.lead, metricText(metricOf(x.metric), x.a, unit, t, fmtNum))}
        <span className="lb-vs-l">{t(LABEL[x.metric])}</span>
        {cell('b', x.lead, metricText(metricOf(x.metric), x.b, unit, t, fmtNum))}
      </li>)}
    </ul>
    <h4 className="sec">{t('Lifts you both trained')}</h4>
    {lifts.length ? <ul className="lb-vs">
      {lifts.map(x => <li key={x.id}>
        {cell('a', x.lead, <>{kgText(x.a.now, unit, fmtNum)}{x.a.pct != null && <small> {signedPct(x.a.pct, fmtNum)}</small>}</>)}
        <span className="lb-vs-l">{liftName(me, x.id)}</span>
        {cell('b', x.lead, <>{kgText(x.b.now, unit, fmtNum)}{x.b.pct != null && <small> {signedPct(x.b.pct, fmtNum)}</small>}</>)}
      </li>)}
    </ul> : <p className="sect-f">{t('Nothing to compare yet')}</p>}
    <p className="sect-f">{t('Estimated 1RM, best in this period, with the change against before it.')}</p>
  </>
}
