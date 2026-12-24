import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn, exerciseNameClass, useLang, getWordsVersion } from '../lib/i18n.js'
import { todayISO } from '../lib/format.ts'
import { exOr } from '../lib/exercises.ts'
import { WorkoutRow, DayNoteRow, workoutDetailSheet, logPastWorkoutSheet, menuSheet } from '../sheets.jsx'
import { Button, openSelectSheet } from '../components/ui.jsx'
import { DatesSheet, datesLabel } from '../components/DatesSheet.jsx'
import Icon from '../components/Icon.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { dayNoteOf } from '../lib/day-notes.js'
import { reportSheet } from '../components/ReportSheet.jsx'
import { recoverySessionsOf } from '../lib/recovery-sessions.js'
import { recoverySheet, RecoveryRow } from '../components/RecoverySheet.jsx'
import { activitiesOf } from '../lib/activities.js'
import { ActivityRow } from '../components/ActivitySheet.jsx'
import { filterHistoryRows, historyFilterOn, loggedExercises, matchLogged, namesAndNotes } from '../lib/history-filter.ts'

// Newest first: every workout, and in between them the days off you left a note on (#261) and the
// recovery sessions (sauna, ice bath, lib/recovery-sessions.js). A note on a day that has a workout
// too stays in the day sheet; the workout speaks for that day. A recovery session is always its own row,
// and so is an activity (a run, a match: lib/activities.js).
export function historyRows(S) {
  const trained = new Set((S.workouts || []).map(w => w?.d))
  const notes = Object.keys(S.dayNotes || {}).filter(d => !trained.has(d)).map(d => ({ d, note: dayNoteOf(S, d) })).filter(x => x.note)
  const rows = [...(S.workouts || []).map(w => ({ d: w.d, w })), ...notes, ...recoverySessionsOf(S).map(r => ({ d: r.d, rec: r })), ...activitiesOf(S).map(a => ({ d: a.d, act: a }))]
  // Stable, so workouts keep the order they are stored in (by day, then start) within a day.
  return rows.map((r, i) => [r, i]).sort((a, b) => (a[0].d < b[0].d ? 1 : a[0].d > b[0].d ? -1 : b[1] - a[1])).map(([r]) => r)
}

// One row, drawn again only when its own workout, note or session, the words or the day (it says
// "Today") change: 60 more of them no longer redraw the ones already there. What a row reads from
// the profile it subscribes to itself.
const HistoryRow = memo(function HistoryRow({ r, tour }) {
  return r.w ? <WorkoutRow w={r.w} tour={tour} onClick={() => workoutDetailSheet(r.w)} />
    : r.rec ? <RecoveryRow r={r.rec} />
    : r.act ? <ActivityRow a={r.act} />
    : <DayNoteRow iso={r.d} note={r.note} />
})
const rowKey = r => (r.w ? r.w.id : r.rec ? 'rec-' + r.rec.id : r.act ? 'act-' + r.act.id : 'note-' + r.d)

// The list grows as it is scrolled: the first PAGE rows, then PAGE more whenever its end comes
// within a screen or so. A 400-workout history rendered every row (some 1500 components) on each
// open. How far it had grown is kept for the session, so coming back (the back button, the edge
// swipe) renders the same rows and the page lands where it was scrolled to.
export const HISTORY_PAGE = 60
let grownTo = HISTORY_PAGE

export default function History() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  useLang()
  const words = getWordsVersion(), today = todayISO()
  const all = useMemo(() => historyRows(S), [S])
  // One exercise, some days, or both (#2024). It ends with the page: coming back shows everything.
  const [filter, setFilter] = useState({})
  const filtered = historyFilterOn(filter)
  const rows = useMemo(() => filterHistoryRows(all, filter), [all, filter])
  const logged = useMemo(() => loggedExercises(S.workouts), [S.workouts, S.customEx, S.exAliases, S.exShownName, words]) // eslint-disable-line react-hooks/exhaustive-deps
  const exLabel = e => <span className={exerciseNameClass(exOr(e.id))}>{e.name}</span>
  const picked = filter.exId && logged.find(e => e.id === filter.exId)
  // One pick at a time: an exercise, or what a search finds after them, a workout name or a note.
  const what = filter.exId ? 'ex:' + filter.exId : filter.name ? 'name:' + filter.name : filter.note ? 'note:' + filter.note : ''
  const whatLabel = picked ? exLabel(picked) : filter.exId ? t('Exercise') : filter.name ? <bdi>{filter.name}</bdi> : filter.note ? t('Notes with “{0}”', filter.note) : t('Any exercise')
  const pickExercise = () => openSelectSheet({
    title: t('Exercise'), value: what,
    options: [{ value: '', label: t('Any exercise') }, ...logged.map(e => ({ value: 'ex:' + e.id, label: exLabel(e), subtitle: tn('{0} workout', '{0} workouts', e.count), e }))],
    onChange: v => setFilter(({ from, to }) => {
      const at = v.indexOf(':'), rest = v.slice(at + 1)
      return { from, to, ...(at < 0 ? {} : { [{ ex: 'exId', name: 'name', note: 'note' }[v.slice(0, at)]]: rest }) }
    }),
    search: {
      placeholder: t('Exercise, workout or note…'), emptyLabel: t('No match'), match: (o, q) => (o.e ? matchLogged(o.e, q) : !q.trim()),
      more: q => {
        const { names, notes } = namesAndNotes(all, q), typed = q.trim()
        return [...names.map(n => ({ value: 'name:' + n.name, label: <bdi>{n.name}</bdi>, subtitle: t('Workout name') + ' · ' + tn('{0} workout', '{0} workouts', n.count) })),
          ...(notes ? [{ value: 'note:' + typed, label: t('Notes with “{0}”', typed), subtitle: tn('{0} result', '{0} results', notes) }] : [])]
      },
    },
  })
  const pickDates = () => useUI.getState().openSheet(close => <DatesSheet filter={filter} onChange={setFilter} close={close} />)
  const [shown, setShown] = useState(() => Math.max(HISTORY_PAGE, grownTo))
  const end = useRef(null)
  const more = rows.length > shown
  useEffect(() => { grownTo = Math.max(grownTo, shown) }, [shown])
  useEffect(() => {
    if (!more) return
    const IO = typeof window !== 'undefined' ? window.IntersectionObserver : undefined
    // Without an observer (an old engine) the list is simply whole, as before.
    if (typeof IO !== 'function') { setShown(Infinity); return }
    const io = new IO(es => { if (es.some(e => e.isIntersecting)) setShown(n => n + HISTORY_PAGE) }, { rootMargin: '0px 0px 1200px 0px' })
    if (end.current) io.observe(end.current)
    return () => io.disconnect()
  }, [more, shown])
  // The header's one menu, with words: a sauna or an ice bath (components/RecoverySheet.jsx) is logged
  // from here and listed below with the workouts, and the report prints what is there.
  const openMenu = () => menuSheet({ title: t('History'), items: [
    { icon: 'recovery', label: t('Log recovery'), sub: t('Sauna, ice bath, massage, mobility'), onClick: () => recoverySheet() },
    { icon: 'note', label: t('Performance report'), sub: t('Print / Save as PDF'), disabled: !S.workouts.length, onClick: reportSheet },
  ] })
  return <>
    <div className="hdr hdr-wrap"><button className="iconbtn" data-back="/stats" data-tour="history-back" onClick={() => nav('/stats')} aria-label={t('Stats')}><Icon name="chevronLeft" /></button>
      <div className="hdr-main"><h1>{t('History')}</h1><div className="sub" aria-live="polite">{tn('{0} workout', '{0} workouts', filtered ? rows.filter(r => r.w).length : S.workouts.length)}</div></div>
      {all.length > 0 && <div className="hdr-actions"><button className="iconbtn" onClick={openMenu} aria-haspopup="dialog" aria-label={t('More options')} title={t('More options')}><Icon name="more" /></button></div>}</div>
    {all.length > 0 && <Button icon="plus" data-tour="history-add" onClick={logPastWorkoutSheet} style={{ marginBottom: 12 }}>{t('Log a past workout')}</Button>}
    {all.length > 0 && <div className="chips jn-filters" role="toolbar" aria-label={t('Filter')} style={{ marginBottom: 8 }}>
      {logged.length > 0 && <button type="button" className={'chip nocap ichip' + (what ? ' on' : '')} aria-haspopup="dialog" onClick={pickExercise}>
        <Icon name={filter.note ? 'note' : 'dumbbell'} />{whatLabel}<Icon name="chevronDown" /></button>}
      <button type="button" className={'chip nocap ichip' + (filter.from || filter.to ? ' on' : '')} aria-haspopup="dialog" onClick={pickDates}>
        <Icon name="calendar" />{datesLabel(filter)}<Icon name="chevronDown" /></button>
      {filtered && <button type="button" className="chip nocap ichip" onClick={() => setFilter({})}><Icon name="xmark" />{t('Clear filters')}</button>}
    </div>}
    {rows.length ? <><div className="list">{(more ? rows.slice(0, shown) : rows).map((r, i) =>
      <HistoryRow key={rowKey(r)} r={r} tour={i === 0 && r.w ? 'history-row' : undefined} words={words} today={today} />)}</div>
      {more && <div ref={end} aria-hidden="true" style={{ height: 1 }} />}</>
      : filtered ? <EmptyState icon="history" text={t('No match')}>
        <Button variant="tinted" onClick={() => setFilter({})}>{t('Clear filters')}</Button>
      </EmptyState>
      : <EmptyState icon="history" text={t('No workouts yet. Your first one will land here.')}>
        <Button variant="tinted" icon="plus" data-tour="history-add" onClick={logPastWorkoutSheet}>{t('Log a past workout')}</Button>
        <div style={{ height: 8 }} />
        <Button variant="ghost" icon="recovery" onClick={() => recoverySheet()}>{t('Log recovery')}</Button>
      </EmptyState>}
  </>
}
