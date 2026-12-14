import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t, tn, exerciseNameFor, exerciseNameSearchText, dateLocale, useLang } from '../lib/i18n.js'
import { exOr, normalizeStr } from '../lib/exercises.ts'
import { exerciseAliases } from '../lib/exercise-aliases.js'
import { fmtDate, todayISO } from '../lib/format.ts'
import { useUI } from '../store/useUI.js'
import DateField from '../components/DateField.jsx'
import { WorkoutRow, DayNoteRow, workoutDetailSheet, logPastWorkoutSheet } from '../sheets.jsx'
import { Button, openSelectSheet } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { dayNoteOf } from '../lib/day-notes.js'
import { reportSheet } from '../components/ReportSheet.jsx'
import { recoverySessionsOf } from '../lib/recovery-sessions.js'
import { recoverySheet, RecoveryRow } from '../components/RecoverySheet.jsx'
import { activitiesOf } from '../lib/activities.js'
import { ActivityRow } from '../components/ActivitySheet.jsx'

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

// The day belongs to the session, not the device time of its start. Keep both endpoints inclusive.
export function filterHistoryRows(rows, { exId, from, to }) {
  if (!exId && !from && !to) return rows
  return rows.filter(r => {
    if ((from && (!r.d || r.d < from)) || (to && (!r.d || r.d > to))) return false
    return !exId || (Array.isArray(r.w?.entries) && r.w.entries.some(e => e?.id === exId))
  })
}

// Saved workouts can outlive a deleted custom exercise. Prefer its latest saved name
// when it no longer has a catalogue row, without changing the stored workout.
export function historyExerciseOptions(rows) {
  const entries = new Map()
  for (const { w } of rows) {
    for (const entry of Array.isArray(w?.entries) ? w.entries : []) {
      const value = entry?.id
      if (typeof value !== 'string' || !value || entries.get(value)) continue
      entries.set(value, typeof entry.n === 'string' ? entry.n.trim() : '')
    }
  }
  return [...entries].map(([value, savedName]) => {
    const ex = exOr(value)
    const label = ex.missing && savedName ? savedName : exerciseNameFor(ex)
    const words = normalizeStr([label, exerciseNameSearchText(ex), ...exerciseAliases(ex)].join(' '))
    return { value, label, words }
  }).sort((a, b) => a.label.localeCompare(b.label, dateLocale()))
}

function HistoryDates({ filter, apply, close }) {
  const [from, setFrom] = useState(filter.from || '')
  const [to, setTo] = useState(filter.to || '')
  const today = todayISO()
  const pick = (from, to) => { apply({ ...filter, from, to }); close() }
  return <>
    <h3>{t('Dates')}</h3>
    <label className="measure-date"><span>{t('From')}</span><DateField value={from} max={to || today} onChange={setFrom} label={t('From')} /></label>
    <label className="measure-date"><span>{t('To')}</span><DateField value={to} min={from || undefined} max={today} onChange={setTo} label={t('To')} /></label>
    <div style={{ height: 8 }} />
    <Button variant="primary" onClick={() => pick(from, to)}>{t('Show these days')}</Button>
    <div style={{ height: 8 }} /><Button variant="ghost" onClick={() => pick('', '')}>{t('Any day')}</Button>
  </>
}

// The list grows as it is scrolled: the first PAGE rows, then PAGE more whenever its end comes
// within a screen or so. A 400-workout history rendered every row (some 1500 components) on each
// open. How far it had grown is kept for the session, so coming back (the back button, the edge
// swipe) renders the same rows and the page lands where it was scrolled to.
export const HISTORY_PAGE = 60
let grownTo = HISTORY_PAGE

export default function History() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const langVersion = useLang()
  const all = useMemo(() => historyRows(S), [S])
  const [filter, setFilter] = useState({})
  const { exId, from, to } = filter
  const active = !!(exId || from || to)
  const rows = useMemo(() => filterHistoryRows(all, filter), [all, filter])
  const workoutsShown = active ? rows.filter(r => r.w).length : S.workouts.length
  const options = useMemo(() => historyExerciseOptions(all), [all, langVersion, S.exAliases, S.exShownName])
  const exerciseLabel = exId ? options.find(o => o.value === exId)?.label ?? exerciseNameFor(exOr(exId)) : t('Any exercise')
  const year = todayISO().slice(0, 4)
  const dateLabel = date => fmtDate(date, false, date.slice(0, 4) !== year)
  const datesLabel = from && to ? t('{0} to {1}', dateLabel(from), dateLabel(to)) : from ? t('Since {0}', dateLabel(from)) : to ? t('Until {0}', dateLabel(to)) : t('Any day')
  const pickExercise = () => {
    openSelectSheet({ title: t('Exercise'), value: exId || '',
      options: [{ value: '', label: t('Any exercise'), words: '' }, ...options],
      onChange: exId => setFilter({ ...filter, exId }),
      search: { placeholder: t('Search…'), emptyLabel: t('No match'),
        match: (o, query) => !query.trim() || normalizeStr(query.trim()).split(/\s+/).every(term => o.words.includes(term)) } })
  }
  const pickDates = () => useUI.getState().openSheet(close => <HistoryDates filter={filter} apply={setFilter} close={close} />)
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
  return <>
    <div className="hdr"><button className="iconbtn" data-back="/stats" data-tour="history-back" onClick={() => nav('/stats')} aria-label={t('Stats')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{t('History')}</h1><div className="sub" aria-live="polite">{tn('{0} workout', '{0} workouts', workoutsShown)}</div></div>
      {/* A sauna, an ice bath (components/RecoverySheet.jsx): logged from here, listed below with the workouts. */}
      {all.length > 0 && <button className="iconbtn" onClick={() => recoverySheet()} aria-label={t('Log recovery')} title={t('Log recovery')} style={{ marginInlineEnd: 8 }}><Icon name="sparkles" /></button>}
      {S.workouts.length > 0 && <button className="iconbtn" onClick={reportSheet} aria-label={t('Performance report')} title={t('Performance report')}><Icon name="note" /></button>}</div>
    {all.length > 0 && <Button icon="plus" data-tour="history-add" onClick={logPastWorkoutSheet} style={{ marginBottom: 12 }}>{t('Log a past workout')}</Button>}
    {all.length > 0 && <div className="chips" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
      {options.length > 0 && <Button size="sm" trailingIcon="chevronDown" aria-haspopup="dialog" aria-label={t('Exercise') + ': ' + exerciseLabel} variant={exId ? 'tinted' : 'plain'} style={{ maxWidth: '100%', whiteSpace: 'normal' }} onClick={pickExercise}>{exerciseLabel}</Button>}
      <Button size="sm" trailingIcon="chevronDown" aria-haspopup="dialog" aria-label={t('Dates') + ': ' + datesLabel} variant={from || to ? 'tinted' : 'plain'} onClick={pickDates}>{datesLabel}</Button>
      {active && <Button size="sm" variant="ghost" onClick={() => setFilter({})}>{t('Clear filters')}</Button>}
    </div>}
    {rows.length ? <><div className="list">{(more ? rows.slice(0, shown) : rows).map((r, i) => r.w
      ? <WorkoutRow key={r.w.id} w={r.w} tour={i === 0 ? 'history-row' : undefined} onClick={() => workoutDetailSheet(r.w)} />
      : r.rec ? <RecoveryRow key={'rec-' + r.rec.id} r={r.rec} />
      : r.act ? <ActivityRow key={'act-' + r.act.id} a={r.act} />
      : <DayNoteRow key={'note-' + r.d} iso={r.d} note={r.note} />)}</div>
      {more && <div ref={end} aria-hidden="true" style={{ height: 1 }} />}</>
      : active ? <EmptyState icon="history" text={t('No match')} />
      : <EmptyState icon="history" text={t('No workouts yet. Your first one will land here.')}>
        <Button variant="tinted" icon="plus" data-tour="history-add" onClick={logPastWorkoutSheet}>{t('Log a past workout')}</Button>
        <div style={{ height: 8 }} />
        <Button variant="ghost" icon="sparkles" onClick={() => recoverySheet()}>{t('Log recovery')}</Button>
      </EmptyState>}
  </>
}
