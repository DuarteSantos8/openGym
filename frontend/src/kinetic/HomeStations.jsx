import { useNavigate } from 'react-router-dom'
import { fmtDate } from '../lib/format.js'
import { t } from '../lib/i18n.js'
import { workoutAt } from '../lib/history.js'
import { shortcutState } from './directions.js'
import { StationTile } from './Station.jsx'
import Icon from '../components/Icon.jsx'

export function HomeStations({ routines, planned, done }) {
  const nav = useNavigate()
  const plan = view => nav('/plan', { state: shortcutState(view) })
  return <nav className="iv-stations iv-home-stations" aria-label={t('Home')}>
    <StationTile name="notebook" label={t('Routines')} onClick={() => plan('routines')}
      detail={routines[0]?.name || t('No routines yet.')} />
    <StationTile name="rack" label={t('Exercises')} onClick={() => nav('/library')} detail={t('By muscle') + ' · ' + t('Equipment')} />
    <StationTile name="calendar" label={t('Schedule')} detail={t('This week')} onClick={() => plan('schedule')} />
    <StationTile name="plates" label={t('Progress')} onClick={() => nav('/stats')}
      detail={planned ? done + ' / ' + planned + ' · ' + t('this week') : t('Records & history')} />
  </nav>
}

export function LastSession({ workouts, onView, onRepeat }) {
  const nav = useNavigate()
  const recent = workouts.reduce((last, w) => {
    if (!w?.d || !Number.isFinite(workoutAt(w))) return last
    return !last || workoutAt(w) >= workoutAt(last) ? w : last
  }, null)
  if (!recent) return null
  return <section className="iv-recent" aria-labelledby="iv-last-session">
    <div><h2 id="iv-last-session">{t('Last workout')}</h2>
      <button type="button" onClick={() => nav('/history')}>{t('History')} <Icon name="chevronRight" /></button></div>
    <div>
      <button type="button" onClick={() => onView(recent)} aria-haspopup="dialog">
        <span><strong>{recent.name || t('Freestyle')}</strong><span>{fmtDate(recent.d, true)}</span></span>
      </button>
      {onRepeat && recent.entries?.length > 0 && <button type="button" className="btn tinted" onClick={() => onRepeat(recent)}>
        {t('Repeat today')}
      </button>}
    </div>
  </section>
}
