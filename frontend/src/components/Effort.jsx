// Showing up, counted (docs/SOCIAL.md "Streak and points"): the day streak and this week's effort
// points, for you on the Feed, a friend on their page, and the workout just finished. Ranks say
// how strong you are; this says you came. The numbers come from api/social/effort.js, which the
// server runs for friends and the board and the finish screen runs here.
import { t } from '../lib/i18n.js'
import { fmtDate, todayISO } from '../lib/format.js'
import { effortOf, pointsByWorkout, STREAK_GAP } from '../../../api/social/effort.js'
import Icon from './Icon.jsx'
import './Effort.css'

/** What to do about the streak today. */
export function streakLine(streak, today = todayISO()) {
  if (!streak?.days) return t('No streak right now. A workout starts one.')
  if (!streak.until || streak.until <= today) return t('Train today to keep your streak.')
  return t('Train by {0} to keep your streak.', fmtDate(streak.until))
}

/** How the points and the streak work, in one line. */
export const effortRules = () => t('A streak ends after {0} days in a row without a workout. Points: 10 for showing up, 1 for each set and up to 50 for the volume.', String(STREAK_GAP))

/** `effort`: `{ streak, points }`; `gained`: what the workout just finished earned. */
export function EffortCard({ effort, gained, today = todayISO(), mine = true, className = '' }) {
  if (!effort) return null
  const s = effort.streak || {}
  return <div className={'card eff ' + className}>
    <div className="eff-top">
      <span className={'eff-flame' + (s.days ? ' lit' : '')} aria-hidden="true"><Icon name="flame" /></span>
      <span className="eff-grow">
        <b className="eff-big">{t('{0} day streak', String(s.days || 0))}</b>
        {mine && <span className="small dim">{streakLine(s, today)}</span>}
      </span>
      {gained > 0 && <b className="eff-gain">{t('+{0} points', String(gained))}</b>}
    </div>
    <div className="eff-tiles">
      <span><b>{effort.points || 0}</b><span className="small dim">{t('Points this week')}</span></span>
      {s.best > 0 && <span><b>{s.best}</b><span className="small dim">{t('Longest streak, days')}</span></span>}
    </div>
  </div>
}

/** The finish screen's card: what this workout earned, and where your streak and week stand. */
export function FinishEffort({ S, w }) {
  const today = todayISO() > (w?.d || '') ? todayISO() : w?.d
  const effort = effortOf(S, today)
  let gained = 0
  for (const [x, p] of pointsByWorkout(S, today)) if (x === w || (w?.id != null && x.id === w.id)) gained = p.total
  if (!gained && !effort.streak.days) return null
  return <EffortCard effort={effort} gained={gained} today={today} className="eff-fin" />
}
