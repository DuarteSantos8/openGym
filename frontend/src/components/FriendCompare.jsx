// Head-to-head comparison between you and a friend (docs/FRIENDS.md).
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { fmtNum, todayISO } from '../lib/format.ts'
import { exName } from '../lib/trainer-api.js'
import { getFriendCompare, buildCompareChartData, friendError } from '../lib/friends-api.ts'
import LineChart from './LineChart.jsx'
import { Section, SelectRow } from './ui.jsx'

function CompareRow({ label, me, friend, unit = '' }) {
  const meWin = me > friend
  const frWin = friend > me
  const fmt = v => `${fmtNum(v)}${unit ? ' ' + unit : ''}`
  return <div className="fr-cmp-row">
    <span className={'fr-cmp-v' + (meWin ? ' win' : '')}>{fmt(me)}</span>
    <span className="fr-cmp-l">{label}</span>
    <span className={'fr-cmp-v end' + (frWin ? ' win' : '')}>{fmt(friend)}</span>
  </div>
}

export default function FriendCompare({ friend, onData }) {
  const lang = useStore(s => s.S?.lang)
  const onDataRef = useRef(onData)
  onDataRef.current = onData
  const [data, setData] = useState(null)
  const [err, setErr] = useState(null)
  const [liftId, setLiftId] = useState('')

  useEffect(() => {
    let gone = false
    setData(null)
    setLiftId('')
    setErr(null)
    getFriendCompare(friend.id, todayISO())
      .then(d => {
        if (gone) return
        setData(d)
        onDataRef.current?.(d)
        if (d.commonLifts?.length) setLiftId(d.commonLifts[0].id)
      })
      .catch(e => { if (!gone) setErr(friendError(e)) })
    return () => { gone = true }
  }, [friend.id])

  const activeLift = useMemo(
    () => (data?.commonLifts || []).find(l => l.id === liftId) || data?.commonLifts?.[0] || null,
    [data, liftId],
  )
  const chart = useMemo(
    () => (activeLift ? buildCompareChartData(activeLift, t('You'), friend.name, data?.unit || '') : null),
    [activeLift, friend.name, data?.unit, lang],
  )

  if (err) return <p className="tr-empty">{err}</p>
  if (!data) return <p className="muted small">{t('Loading…')}</p>
  const me = data.summary?.me
  const fr = data.summary?.friend
  if (!me || !fr) return <p className="tr-empty">{t('Share key numbers or workouts to compare.')}</p>
  return <div className="fr-cmp">
    <div className="tr-card">
      <div className="fr-cmp-head">
        <span className="fr-cmp-name me">{t('You')}</span>
        <span className="fr-cmp-vs">{t('Last 30 days')}</span>
        <span className="fr-cmp-name peer">{friend.name}</span>
      </div>
      {me.streak != null && fr.streak != null && <CompareRow label={t('Streak')} me={me.streak} friend={fr.streak} unit={t('wk')} />}
      {me.sessions30d != null && fr.sessions30d != null && <CompareRow label={t('Workouts')} me={me.sessions30d} friend={fr.sessions30d} />}
      {me.sessionsWeek != null && fr.sessionsWeek != null && <CompareRow label={t('This week')} me={me.sessionsWeek} friend={fr.sessionsWeek} />}
      {me.volume30d != null && fr.volume30d != null && <CompareRow label={t('Volume')} me={me.volume30d} friend={fr.volume30d} unit={data.unit} />}
      {me.prs30d != null && fr.prs30d != null && <CompareRow label={t('PRs')} me={me.prs30d} friend={fr.prs30d} />}
    </div>

    {data.commonLifts?.length > 0 ? <div className="tr-card">
      <div className="tr-card-t">{t('Common lifts (est. 1RM)')}</div>
      <Section>
        <SelectRow
          title={t('Exercise')}
          value={activeLift?.id || ''}
          onChange={setLiftId}
          options={data.commonLifts.map(l => ({ value: l.id, label: exName(l.id, data.customEx) }))}
        />
      </Section>
      {chart && <div className="chart">
        <LineChart points={chart.points} series={chart.series} h={160} unit={data.unit} ariaLabel={t('Estimated 1RM comparison')} />
      </div>}
      {activeLift && <div className="fr-cmp-best">
        <span className="me">{t('You')}: {fmtNum(activeLift.me.best)} {data.unit}</span>
        <span className="peer">{friend.name}: {fmtNum(activeLift.friend.best)} {data.unit}</span>
      </div>}
    </div> : <p className="tr-empty">{data.shared?.includes('workouts') ? t('No shared exercises logged in the last 6 months yet.') : t('Share workouts to compare common lifts.')}</p>}
  </div>
}
