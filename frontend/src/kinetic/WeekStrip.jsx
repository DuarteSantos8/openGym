// The week on Home in the Blocks look (kinetic/blocks.css): one tile a day, coloured by the kind
// of day (lib/split.js) and always named too, filled with a tick once trained, taller today.
import { dateLocale, t } from '../lib/i18n.js'
import { isoOf, startOfWeek, todayISO, weekStartOf } from '../lib/format.js'
import { effectiveRoutines } from '../lib/history.js'
import { splitOf } from '../lib/split.js'
import Icon from '../components/Icon.jsx'

const WORD = { push: 'Push', pull: 'Pull', legs: 'Legs', mixed: 'Full body', rest: 'Rest' }

export default function WeekStrip({ S }) {
  const today = todayISO()
  const first = startOfWeek(today, weekStartOf(S))
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(first); d.setDate(d.getDate() + i)
    const iso = isoOf(d)
    const routines = effectiveRoutines(S, iso)
    return { d, iso, kind: routines.length ? splitOf(routines) : 'rest', names: routines.map(r => r.name).join(' + '),
      done: S.workouts.some(w => w.d === iso) }
  })
  return <ol className="iv-week" aria-label={t('This week')}>
    {days.map(({ d, iso, kind, names, done }) => <li key={iso} data-kind={kind} data-done={done || undefined} aria-current={iso === today ? 'date' : undefined}>
      <b aria-hidden="true">{d.toLocaleDateString(dateLocale(), { weekday: 'short' })}</b>
      <small aria-hidden="true">{t(WORD[kind])}</small>
      {done && <Icon name="check" />}
      <span className="vh">{d.toLocaleDateString(dateLocale(), { weekday: 'long' })}, {names || t('Rest day')}{done ? ', ' + t('Done') : ''}</span>
    </li>)}
  </ol>
}
