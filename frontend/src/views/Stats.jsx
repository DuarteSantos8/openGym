import ScreenGlossary from '../components/ScreenGlossary.jsx'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { countedS, trainingS } from '../lib/counted-log.js'
import { excludedTotals } from '../lib/stats-exclude.js'
import { dayPhotosOf, serverTakesDayPhotos } from '../lib/day-photos.js'
import { EXIDX, matchExercise, betterWeight, isAssisted } from '../lib/exercises.js'
import { ObjectArt, StationTile } from '../kinetic/Station.jsx'
import MetricCard from '../components/MetricCard.jsx'
import './StatsWeight.css'
import { lastBW, setLabel, modeOf, effortOf, entriesForExercise, metricEntriesForExercise, metricModeForEntry, bestWeightForEntry, completedRepsOf, workoutDay, workoutAt, lifetimeVolume } from '../lib/history.js'
import { fmtNum, fmtDate, fmtVol, fmtDur, fmtClock, todayISO, isoOf, weekKey, weekStartOf, exerciseNameText } from '../lib/format.js'
import { entryTimes, exerciseTimeRows } from '../lib/exercise-time.js'
import { exerciseVolumeSeries } from '../lib/exercise-volume.js'
import { timeOfDay, DAYPARTS, MIN_TIMED_WORKOUTS } from '../lib/time-of-day.js'
import { speedUnitOf, speedLabel, toSpeed } from '../lib/speed.js'
import { mUnitOf, toLen, lenLabel } from '../lib/distance.js'
import { t, tn, exerciseNameFor, exerciseNameClass, getLang } from '../lib/i18n.js'
import { nameIn } from '../lib/a11y-name.js'
import { lifetimeTotals, likenessOf } from '../lib/lifetime.js'
import { LB_KG } from '../lib/units.js'
import CardioWeekCard from '../components/CardioWeek.jsx'
import PeriodGoalsCard from '../components/PeriodGoals.jsx'
import Rack from '../kinetic/Rack.jsx'
import { asLogged } from '../lib/record-plates.js'
import { bwSheet, goalSheet, calendarSheet, dayOverrideSheet, workoutDetailSheet, exerciseHistorySheet, WorkoutRow, bwDeltaColor, weighInsSheet } from '../sheets.jsx'
import LineChart from '../components/LineChart.jsx'
import WeightRate from '../components/WeightRate.jsx'
import WeighInsights from '../components/WeighInsights.jsx'
import { unusualReadings } from '../lib/weigh-insights.js'
import Heatmap from '../components/Heatmap.jsx'
import { SeasonDeco } from '../components/Seasonal.jsx'
import Icon from '../components/Icon.jsx'
import { StreakCard } from '../components/Streak.jsx'
import ConsistencyCard from '../components/ConsistencyCard.jsx'
import { ChallengesStatsCard } from '../components/Challenges.jsx'
import { openWrapped, openMonthStory } from '../lib/wrapped-ui.js'
import { wrappedYears } from '../lib/wrapped.js'
import DailyFormCard from '../components/DailyFormCard.jsx'
import { offeredMonth, monthLabel } from '../lib/month-story.js'
import { streakInfo } from '../lib/streak.js'
import { reportSheet } from '../components/ReportSheet.jsx'
import { muscleTargetsSheet } from '../components/WeeklySets.jsx'
import { TARGET_MUSCLES, targetOf, statusOf, hardSetsOnly } from '../lib/muscle-targets.js'
import { BarRow, StackBar, ChartLegend } from '../components/StatBars.jsx'
import { StrengthLevelsCard } from '../components/StrengthLevel.jsx'
import { PlateausCard } from '../components/PlateausCard.jsx'
import { AnatomyMap } from '../components/AnatomyViewer.jsx'
import './addons.css'
import './muscle-board.css'
import BodyMap, { BodyMapLegend } from '../components/BodyMap.jsx'
import { levelsOf, loadOfWeeklyPlan, loadOfWorkouts, muscleBalanceWindow, rankOf, MUSCLES, MUSCLE_NAME, musclesOf } from '../lib/muscles.js'
import { fatigueOf, strengthOf, STRENGTH_FLOOR, LB_TO_KG } from '../lib/recovery.js'
import { strengthExerciseRowsForMuscle } from '../lib/strength-exercises.js'
import { fatigueStateOf, fatigueRecoveryMs, fmtRecoveryIn, recoveryEtas, fmtRecoveryShort, fmtReadyAt } from '../lib/recovery-view.js'
import { e1rmSeries, best1RM, formulaOf } from '../lib/onerm.js'
import { currentDbLoad, workoutAs } from '../lib/dumbbells.js'
import { maxRepsSeries } from '../lib/pyramid.js'
import { weighInAt, trendLines } from '../lib/bodyweight.js'
import { perSetSessions, perSetLines, dropOffSet } from '../lib/per-set.js'
import { relativeSeries } from '../lib/relative-strength.js'
import {
  hasEffort, hasEstimableEffort, displayScale, scaleName, toScale, avgRir, effortSummary, effortWeeks,
  effortHistogram, isHardSet, countsAsHardSet, HARD_RIR, rirOf
} from '../lib/effort.js'
import { anchorsByWorkout, resolveSetRir } from '../lib/recovery.js'
import { Button, Segmented, SelectRow, Row, MenuButton } from '../components/ui.jsx'
import { tappable } from '../lib/use-sheet-keyboard.js'
import { isWarmupRow } from '../lib/workout-model.js'
import { exView, exUnitOf, shownWeight } from '../lib/ex-unit.js'
import { isOn } from '../lib/modules.js'
import { activityStimuli } from '../lib/activities.js'
import { isoRun } from '../lib/bidi.js'
import './Stats.css'

// Set 1 to 5 on the per-set chart — system colours, so each line keeps its hue in dark mode.
const SET_COLORS = ['var(--blue)', 'var(--green)', 'var(--orange)', 'var(--purple)', 'var(--pink)']

// The date range buttons under Body weight, and since issue #511 under Exercise progress too.
// In days, 0 = everything; a function because the labels follow the current language.
const rangeOptions = () => [{ value: 7, label: '1W' }, { value: 30, label: '1M' }, { value: 90, label: '3M' }, { value: 365, label: '1Y' }, { value: 0, label: t('All') }]
// Where a range starts, in ms. Worked out once per pick rather than from each render's clock, so
// the memoised chart arrays below keep their identity (LineChart drops its hover on a new one).
const rangeStart = days => (days ? Date.now() - days * 86400000 : 0)
// Recent workouts on Overview: three, then History has them all.
const RECENT_ROWS = 3

// Month-to-date, not a rolling 30 days. Consistency is the share of elapsed calendar weeks with
// at least one logged workout; unknown imported durations contribute to the count, not to Time.
export function monthData(workouts, today = todayISO(), weekStart = 1) {
  const first = today.slice(0, 7) + '-01'
  // Use the first in-month date of each week, so tapping a partial first week
  // always opens this month in the calendar, even when it starts on a Sunday.
  const elapsed = new Map()
  const cursor = new Date(first + 'T12:00:00')
  const end = new Date(today + 'T12:00:00')
  while (cursor <= end) {
    const date = isoOf(cursor)
    const key = weekKey(date, weekStart)
    if (!elapsed.has(key)) elapsed.set(key, { date, count: 0 })
    cursor.setDate(cursor.getDate() + 1)
  }
  let count = 0, activeMs = 0
  for (const w of workouts || []) {
    const date = workoutDay(w)
    if (!date || date < first || date > today) continue
    const week = elapsed.get(weekKey(date, weekStart))
    if (!week) continue
    week.count++
    count++
    if (Number.isFinite(w.start) && Number.isFinite(w.end) && w.end > w.start) activeMs += w.end - w.start
  }
  const weeks = [...elapsed.values()]
  const trained = weeks.filter(w => w.count).length
  const consistency = weeks.length ? Math.round(trained / weeks.length * 100) : 0
  return { summary: { workouts: count, activeMs, consistency }, weeks }
}

export function monthSummary(...args) {
  return monthData(...args).summary
}

function WeekChart({ weeks }) {
  const max = Math.max(1, ...weeks.map(w => w.count))
  return <div className="iv-stats-weeks">
    <h3>{t('Workouts per week')}</h3>
    {weeks.map(({ date, count }) => <button key={date} type="button" aria-haspopup="dialog"
      aria-description={t('Calendar')}
      onClick={() => calendarSheet(date)}>
      <time dateTime={date}>{fmtDate(date)}</time>
      <span className="iv-track" aria-hidden="true"><span style={{ width: (100 * count / max) + '%' }} /></span>
      <strong>{tn('{0} workout', '{0} workouts', count)}</strong>
    </button>)}
  </div>
}

// Which muscles the training in a window actually hit — and, the point of the card,
// which ones it keeps missing. Shading is relative within the window (lib/muscles.js).
function latestMuscleTraining(workouts) {
  const latest = {}
  for (const workout of workouts || []) {
    const timestamp = workoutAt(workout)
    if (!Number.isFinite(timestamp)) continue
    for (const entry of workout.entries || []) {
      if (!(entry.sets || []).some(set => set?.done === true && !isWarmupRow(set))) continue
      const exercise = EXIDX[entry.id] || entry.exercise || entry
      for (const slug of Object.keys(musclesOf(exercise))) {
        if (latest[slug] == null || timestamp > latest[slug]) latest[slug] = timestamp
      }
    }
  }
  return latest
}

export const FATIGUE_LEVELS = [
  { at: 0, level: 0 },
  { at: 0.15, level: 1 },
  { at: 0.25, level: 2 },
  { at: 0.4, level: 3 },
  { at: 0.55, level: 4, exclusive: true },
]

export const STRENGTH_LEVELS = [
  { at: STRENGTH_FLOOR, level: 0 },
  { at: 0.625, level: 1 },
  { at: 0.75, level: 2 },
  { at: 0.875, level: 3 },
  { at: 1, level: 4 },
]

// The time the fatigue and strength figures are worked out for: taken again once a minute (they
// decay with it) and whenever the data they read changes, but not on every render. It used to be
// Date.now() of each render, so every useMemo below that depends on it ran again on any tap on
// this screen (a chip, a week arrow): the whole history walked twice per tap. Hidden, the minute
// is not counted; shown again, it is taken at once.
function useNow(...data) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const onTick = () => { if (!document.hidden) setTick(n => n + 1) }
    const iv = setInterval(onTick, 60000)
    document.addEventListener('visibilitychange', onTick)
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', onTick) }
  }, [])
  return useMemo(() => Date.now(), [tick, ...data])
}

/**
 * Return the whole weeks since a completed muscle-training timestamp.
 *
 * @param {number} now Current render-time timestamp in milliseconds.
 * @param {number} lastTrained Timestamp of the latest completed training event.
 * @returns {number} Non-negative whole weeks, including zero for ages under seven days.
 */
export function weeksSinceTraining(now, lastTrained) {
  return Math.max(0, Math.floor((now - lastTrained) / 86400000 / 7))
}

function FatigueLegend() {
  return <div className="hm-legend hm-fatigue" aria-label={t('Fatigue')}>
    <span>{t('Fatigued')}</span><div className="hm-c l4" />
    <span>{t('Recovering')}</span><div className="hm-c l2" />
    <span>{t('Ready')}</span><div className="hm-c l0" />
  </div>
}

/* The three map bands as one zone bar: a marker at the selected muscle's value with the
   percentage above it, the 0–100% endpoints below, and each band's name under its own
   zone. Zones are the legend's own ramp (grey ready, yellow recovering, red fatigued) and
   their boundaries match fatigueStateOf, so the bar and the map shade never disagree. */
function FatigueBar({ value }) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100)
  const at = `clamp(0px, calc(${pct}% - 1.5px), calc(100% - 3px))`
  const atValue = `clamp(16px, ${pct}%, calc(100% - 16px))`
  return <>
    <div className="fbarwrap">
      <div className="fbar" role="img" aria-label={`${t('Fatigue')}: ${pct}% · ${fatigueLabel(value)}`}>
        <span className="zone ready" />
        <span className="zone recovering" />
        <span className="zone fatigued" />
      </div>
      <span className="knob" style={{ insetInlineStart: at }} />
      <span className="fval" style={{ insetInlineStart: atValue }}>{pct}%</span>
    </div>
    <div className="fends"><span>0%</span><span>100%</span></div>
    <div className="fzones">
      <span className="z ready">{t('Ready')}</span>
      <span className="z recovering">{t('Recovering')}</span>
      <span className="z fatigued">{t('Fatigued')}</span>
    </div>
  </>
}

function StrengthLegend() {
  return <div className="hm-legend hm-strength" aria-label={t('Strength')}>
    <span>1 <span className="dim">{t('full')}</span></span><div className="hm-c l4" /><div className="hm-c l3" /><div className="hm-c l2" />
    <div className="hm-c l1" /><div className="hm-c l0" /><span>{fmtNum(STRENGTH_FLOOR)} <span className="dim">{t('floor')}</span></span>
  </div>
}

function fatigueLabel(value) {
  const state = fatigueStateOf(value)
  return t(state === 'ready' ? 'Ready' : state === 'recovering' ? 'Recovering' : 'Fatigued')
}

// The user's own last registered bodyweight, in kg: the body-mass part of a bodyweight
// exercise's load for fatigue and for estimated effort, so both read the same set the same way.
function profileBodyweightKg(S) {
  const entries = S.bodyweight || []
  if (!entries.length) return null
  const last = entries.slice().sort((a, b) => String(a.d).localeCompare(String(b.d))).at(-1)
  if (!last || !(last.w > 0)) return null
  return S.unit === 'lb' ? last.w * LB_TO_KG : last.w
}

// The weeks a window spans, so a 30-day, 90-day or all-time window reads as sets a week and can sit
// against the same weekly target range as this week does. All time runs from the first workout.
function weeksIn(win, workouts, now) {
  if (win) return win / 7
  const first = Math.min(...(workouts || []).map(workoutAt).filter(Number.isFinite))
  return Number.isFinite(first) ? Math.max(1, (now - first) / (7 * 86400000)) : 1
}
const round1 = n => Math.round((Number(n) || 0) * 10) / 10
const MUSCLE_ROWS = 5
const SET_STATUS = { below: () => t('room for more'), in: () => t('in range'), above: () => t('above range') }

/* Muscles (stats redesign): one card where there were three lists of sets per muscle ("Muscle
   balance", "Sets per muscle this week", "Weekly muscle volume"). The map on top, then one bar per
   main muscle against its target range (lib/muscle-targets.js): Completed counts the sets you did
   (a week, or the weekly average of a longer window), Planned the sets your plan programs in a
   week. This week's plan rides along on the Completed bars as a tick, so the old "11/11 · 100%"
   is still there to read. Fatigue and Strength stay one tap away in the same card. */
// `training`: the log with the exercises left out of statistics still in it (lib/counted-log.js
// trainingS). Fatigue reads it: a lift left out of the numbers still tired the muscles (R10).
function MusclesCard({ S, training = S, planFocus = false }) {
  const nav = useNavigate()
  const [view, setView] = useState('sets')
  const [mode, setMode] = useState(planFocus ? 'planned' : 'done')
  const [win, setWin] = useState(7)
  const [weekOffset, setWeekOffset] = useState(0)
  const [hard, setHard] = useState(false)
  const [sel, setSel] = useState(null)
  const [more, setMore] = useState(false)
  const [missOpen, setMissOpen] = useState(false)
  const now = useNow(S)
  const lang = getLang()
  const workouts = S.workouts
  const bodyweightKg = useMemo(() => profileBodyweightKg(S), [S.bodyweight, S.unit])
  // Runs and matches (lib/activities.js) load the muscles they use, next to the workouts.
  const trainedWorkouts = training.workouts
  const fatigue = useMemo(() => fatigueOf(trainedWorkouts, now, { bodyweightKg, unit: S.unit, activities: activityStimuli(S, now) }), [trainedWorkouts, now, bodyweightKg, S.unit, S.activities, S.activityRecovery]) // eslint-disable-line react-hooks/exhaustive-deps
  const strength = useMemo(() => strengthOf(workouts, now, { bodyweightKg, unit: S.unit }), [workouts, now, bodyweightKg, S.unit])
  const muscleExercises = useMemo(() => (sel ? strengthExerciseRowsForMuscle(S, now, sel) : []), [S, now, sel, lang])
  const lastTrained = useMemo(() => latestMuscleTraining(workouts), [workouts])
  const strengthHint = slug => {
    if (lastTrained[slug] == null) return t('not trained')
    const weeks = weeksSinceTraining(now, lastTrained[slug])
    return t('Weeks since training: {0}', weeks)
  }
  const toggleSel = m => setSel(s => (s === m ? null : m))
  const reset = () => { setSel(null); setMore(false) }
  // The exercises for a muscle (#553): the untrained chips, and an untrained muscle picked.
  const openMuscle = m => nav('/muscles?m=' + encodeURIComponent(m), { state: { from: '/stats' } })
  const findExercises = m => <button type="button" className="mchip mfind" data-find-exercises={m}
    aria-label={t('Exercises for {0}', t(MUSCLE_NAME[m]))} onClick={() => openMuscle(m)}>{t('Exercises')}<Icon name="chevronRight" /></button>
  const selFatigue = sel ? (fatigue[sel] || 0) : 0
  const selRecovery = sel ? fatigueRecoveryMs(selFatigue, sel) : { toRecoveringMs: null, toReadyMs: null }
  const etas = useMemo(() => recoveryEtas(fatigue, now), [fatigue, now])

  const ws = weekStartOf(S)
  const currentWeek = weekKey(todayISO(), ws)
  const selectedWeekDate = new Date(currentWeek + 'T12:00:00')
  selectedWeekDate.setDate(selectedWeekDate.getDate() + weekOffset * 7)
  const selectedWeek = isoOf(selectedWeekDate)
  const weekly = win === 7
  const planned = mode === 'planned'
  const inWin = weekly
    ? workouts.filter(workout => workoutDay(workout) && weekKey(workoutDay(workout), ws) === selectedWeek)
    : muscleBalanceWindow(workouts, win, now, todayISO(), ws)
  // Counting only the sets taken near failure turns the bars from "where did the volume go" into
  // "where did the stimulus go". Offered only when the window holds ratings at all, since with
  // none the hard view would just be empty and read as "you trained nothing".
  const rated = inWin.some(w => (w.entries || []).some(e => (e.sets || []).some(s => s.done && isHardSet(s))))
  const on = !planned && !weekly && hard && rated
  // The week against its target ranges follows Settings → Weekly sets per muscle → Count only hard
  // sets (#771), the same count the Home line and the ranges sheet use (muscle-targets.js).
  const weekHard = !planned && weekly && hardSetsOnly(S)
  const done = loadOfWorkouts(inWin, on ? isHardSet : weekHard ? countsAsHardSet : null)
  const plan = loadOfWeeklyPlan(S)
  const hasPlan = Object.values(plan).some(v => v > 0)
  const weeks = weekly ? 1 : weeksIn(win, inWin, now)
  const tickOn = !planned && weekly && weekOffset === 0 && hasPlan
  const rowOf = m => ({ m, v: round1(planned ? plan[m] : (done[m] || 0) / weeks), range: targetOf(S, m), plan: tickOn ? round1(plan[m]) : null })
  // The ten main muscles (they have a target range), most sets first, and any other muscle that got
  // or is planned sets after them. Five rows until Show more; a muscle not trained and not on a row
  // is a chip under the bars, so each muscle shows up once.
  const byLoad = (a, b) => b.v - a.v || (b.plan || 0) - (a.plan || 0) || MUSCLES.indexOf(a.m) - MUSCLES.indexOf(b.m)
  const main = TARGET_MUSCLES.map(rowOf).sort(byLoad)
  const extra = MUSCLES.filter(m => !TARGET_MUSCLES.includes(m)).map(rowOf).filter(r => r.v > 0 || r.plan > 0).sort(byLoad)
  const all = [...main, ...extra]
  // One scale for every row, so a longer bar is more sets wherever it sits.
  const top = Math.max(1, ...all.map(r => Math.max(r.v, r.plan || 0, r.range ? r.range[1] : 0))) * 1.08
  const rows = sel ? [rowOf(sel)] : more ? all : all.slice(0, MUSCLE_ROWS)
  const onRows = new Set(rows.map(r => r.m))
  const missed = planned ? [] : MUSCLES.filter(m => !(done[m] > 0) && !onRows.has(m))
  const empty = planned ? !hasPlan : !inWin.length && !tickOn
  const selFind = sel && !planned && !(done[sel] > 0)

  const barRow = r => {
    const name = t(MUSCLE_NAME[r.m])
    const status = r.range ? statusOf(r.v, r.range) : null
    const label = [name + ': ' + t('{0} sets', fmtNum(r.v))]
    if (r.range) label.push(t('Target range') + ' ' + r.range[0] + '–' + r.range[1], SET_STATUS[status]())
    if (r.plan != null) label.push(t('Planned') + ' ' + t('{0} sets', fmtNum(r.plan)))
    return <BarRow key={r.m} data-muscle-volume={r.m} onClick={() => toggleSel(r.m)} aria-pressed={sel === r.m} className={sel === r.m ? 'on' : ''}
      label={name} tone={status || 'neutral'} fill={r.v / top}
      band={r.range ? [r.range[0] / top, r.range[1] / top] : null}
      tick={r.plan > 0 ? r.plan / top : null}
      value={<><b>{fmtNum(r.v)}</b>{r.range && <span className="sbar-of"> / {r.range[0]}–{r.range[1]}</span>}</>}
      ariaLabel={label.join(', ')} />
  }
  const periodOpts = [{ value: 7, label: t('Week') }, { value: 30, label: '30d' }, { value: 90, label: '90d' }, { value: 0, label: t('All') }]

  const load = view === 'sets' ? (planned ? plan : done) : view === 'fatigue' ? fatigue : strength
  const thresholds = view === 'sets' ? undefined : view === 'fatigue' ? FATIGUE_LEVELS : STRENGTH_LEVELS
  const palette = 'hm-' + view
  const reading = !sel ? null
    : view === 'sets' ? t('{0} sets', fmtNum(rowOf(sel).v))
    : view === 'fatigue' ? fatigueLabel(selFatigue) + ' · ' + Math.round(selFatigue * 100) + '%'
    : lastTrained[sel] == null ? t('not trained') : Math.round(strength[sel] * 100) + '%'

  return <div className="card muscles-card" id="weekly-volume" data-tour="stats-body" data-muscles>
    <div className="muscle-head">
    <h2>{t('Muscles')}</h2>
    <Segmented className="seg-range" of={t('Muscles')} value={view} onChange={v => { setView(v); setMore(false) }}
      options={[{ value: 'sets', label: t('Sets') }, { value: 'fatigue', label: t('Fatigue') }, { value: 'strength', label: t('Strength') }]} />
    </div>
    {view === 'sets' && <div data-weekly-volume-comparison data-mode={mode} data-week={weekly && !planned ? selectedWeek : undefined}>
      {/* One line of controls: what to count, and over which stretch. */}
      <div className="mus-ctl">
        <Segmented className="seg-inline mus-mode" value={mode} onChange={v => { setMode(v); reset() }}
          options={[{ value: 'done', label: t('Completed') }, { value: 'planned', label: t('Planned') }]} />
        {!planned && <MenuButton title={t('Period')} value={win} options={periodOpts} onChange={v => { setWin(v); setWeekOffset(0); reset() }} />}
      </div>
      {planned
        ? <div className="mus-cap small dim">{t('Planned sets per week, from your plan.')}</div>
        : weekly
          ? <div className="mus-week">
            <button className="iconbtn sm" aria-label={t('Previous week')} onClick={() => { setWeekOffset(offset => offset - 1); reset() }}><Icon name="chevronLeft" /></button>
            <span className="small">{weekHard ? t('Week of {0}, hard sets', fmtDate(selectedWeek)) : t('Week of {0}', fmtDate(selectedWeek))}</span>
            <button className="iconbtn sm" aria-label={t('Next week')} disabled={weekOffset === 0}
              onClick={() => { setWeekOffset(offset => Math.min(0, offset + 1)); reset() }}><Icon name="chevronRight" /></button>
          </div>
          : <div className="mus-cap row between">
            <span className="small dim">{on ? t('by hard sets') : t('Average sets a week')}</span>
            {rated && <Button size="sm" icon="gauge" aria-pressed={on} className={on ? 'mus-hard on' : 'mus-hard'}
              onClick={() => { setHard(h => !h); setSel(null) }}>{on ? t('Hard') : t('All')}</Button>}
          </div>}
    </div>}
    <div className="muscle-board">
      <div className={'anatomy-card ' + palette}>
        <AnatomyMap reading={reading} levels={levelsOf(load, thresholds)} palette={palette} selected={sel}
          onMuscle={m => m ? toggleSel(m) : setSel(null)}
          fallback={<BodyMap className={'tappable ' + palette} load={load} thresholds={thresholds}
            body={S.body} selected={sel} onMuscle={toggleSel} />}>
          <select aria-label={t('Muscles')} value={sel || ''} onChange={e => setSel(e.target.value || null)}>
            <option value="">{t('All')}</option>
            {MUSCLES.map(m => <option key={m} value={m}>{t(MUSCLE_NAME[m])}</option>)}
          </select>
        </AnatomyMap>
        {view === 'sets' ? <BodyMapLegend /> : view === 'fatigue' ? <FatigueLegend /> : <StrengthLegend />}
      </div>
      <div className="muscle-readout">
      {view === 'sets' ? <>
      {empty
        ? <div className="muted small">{planned ? t('No muscle volume planned.') : t('No workouts in this period yet.')}</div>
        : <>
          <div className="volume-head">
            <h3>{t('Weekly sets per muscle')}</h3>
            <span>{t('Muscle groups')} <b>{MUSCLES.filter(m => load[m] > 0).length}</b></span>
          </div>
          <div className="sbar-list">{rows.map(barRow)}</div>
          {selFind && <div className="sbar-find">{findExercises(sel)}</div>}
          {!sel && all.length > MUSCLE_ROWS && <Button className="weekly-volume-toggle" trailingIcon={more ? 'chevronUp' : 'chevronDown'} aria-expanded={more} aria-label={nameIn(t('Muscles'), t(more ? 'Show less' : 'Show more'))}
            onClick={() => setMore(v => !v)}>{t(more ? 'Show less' : 'Show more')}</Button>}
          <div className="mus-key">
            {/* The fill is the figure at the end of its row; the key names the two marks that
                are not written out: the range and the plan. */}
            <ChartLegend items={[
              { key: 'r', mark: 'band', label: t('Target range') },
              ...(tickOn ? [{ key: 'p', mark: 'tick', label: t('Planned') }] : []),
            ]} />
            <Button size="sm" variant="ghost" icon="slider" onClick={muscleTargetsSheet}>{t('Ranges')}</Button>
          </div>
        </>}
      {!sel && missed.length > 0 && inWin.length > 0 && <>
        {/* Folded to one line with its count, the chips a tap away; a chip opens the exercises
            for that muscle (#553). A muscle on a row above is not repeated here. */}
        <button type="button" className="mus-miss" aria-expanded={missOpen} onClick={() => setMissOpen(o => !o)}>
          <span>{on || weekHard ? t('No hard sets in this period') : t('Not trained in this period')}</span>
          <span className="mus-miss-n">{missed.length}</span>
          <Icon name={missOpen ? 'chevronUp' : 'chevronDown'} className="chev" />
        </button>
        {missOpen && <div className="mchips">{missed.map(m => <button type="button" key={m} className="mchip miss" data-muscle={m}
          aria-label={t('Exercises for {0}', t(MUSCLE_NAME[m]))} onClick={() => openMuscle(m)}>{t(MUSCLE_NAME[m])}</button>)}</div>}
      </>}
    </> : view === 'fatigue' ? <>
      <div className="muted small" style={{ marginTop: 10 }}>{t('Fatigue shows how recently each muscle was trained. High means rest.')}</div>
      {sel && <div className="fdetail" style={{ borderTop: 'var(--hair) solid var(--sep)', marginTop: 4, paddingTop: 10 }}>
        <div className="fname"><b>{t(MUSCLE_NAME[sel])}</b></div>
        <FatigueBar value={selFatigue} />
        {selRecovery.toRecoveringMs != null && <div className="small dim" style={{ marginTop: 6 }}>{t('Recovering {0}', fmtRecoveryIn(selRecovery.toRecoveringMs))}</div>}
        {selRecovery.toReadyMs != null && <div className="small dim">{t('Ready {0}', fmtRecoveryIn(selRecovery.toReadyMs))} ({fmtReadyAt(now + selRecovery.toReadyMs, now)})</div>}
      </div>}
      {/* Recovery in hours (gm-live 1.4.5): when each tired muscle is ready again, from the same
          half-life model, assuming you rest it. Soonest first; a tap shows it on the map. */}
      {etas.length > 0 && <div className="rec-etas" data-recovery-etas>
        <div className="rec-etas-h">{t('Ready again')}</div>
        {etas.map(e => <button type="button" key={e.slug} className={'rec-eta' + (sel === e.slug ? ' on' : '')} data-eta={e.slug} aria-pressed={sel === e.slug}
          aria-label={t('{0} ready in {1} ({2})', t(MUSCLE_NAME[e.slug]), fmtRecoveryShort(e.ms), fmtReadyAt(e.at, now))} onClick={() => toggleSel(e.slug)}>
          <span className={'rec-dot ' + e.state} aria-hidden="true" />
          <span className="rec-n">{t(MUSCLE_NAME[e.slug])}</span>
          <span className="rec-t">{fmtRecoveryShort(e.ms)}</span>
          <span className="rec-at">{fmtReadyAt(e.at, now)}</span>
        </button>)}
      </div>}
    </> : <>
      <div className="muted small" style={{ marginTop: 10 }}>{t('Strength shows retained muscle strength. Train again to reset it.')}</div>
      {sel && <>
        <h4 className="sec" style={{ marginTop: 14 }}>{t('Exercises')} · {t(MUSCLE_NAME[sel])}</h4>
        {/* A row quotes the exercise's estimated 1RM, so a tap opens the exercise history
            sheet: the curve behind that number plus the last sessions set by set. */}
        {muscleExercises.length ? <div className="sbar-list">{muscleExercises.map(row => (
          <BarRow key={row.id} className="sbar-2l" fill={Math.round(row.decay * 100) / 100}
            label={<>
              <span className="sbar-l1"><span className={EXIDX[row.id] ? exerciseNameClass(EXIDX[row.id]) : undefined}>{row.name}</span>
                <span className="sbar-tag">{row.primary === sel ? t('primary') : t('secondary')}</span></span>
              <span className="sbar-l2">{t('Est. 1RM')}: {fmtNum(row.est)} {S.unit} · {fmtDate(row.estDate, true)}</span>
            </>}
            value={<><b>{fmtNum(row.current)} {S.unit}</b><span className="sbar-of"> · {Math.round(row.decay * 100)}%</span></>}
            onClick={() => exerciseHistorySheet(row.id)} />
        ))}</div> : <div className="muted small">{t('No exercises with an estimated 1RM yet.')}</div>}
      </>}
      {!sel && <div className="muted small" style={{ marginTop: 10 }}>{t('Tap a muscle to see its exercises.')}</div>}
      {/* Detrained muscles: the bar is retained strength, the value says how long ago the muscle
          was last trained, with its sets in the last 90 days when there are any. */}
      {detrainedRows(strength, workouts, now, strengthHint)}
    </>}
      </div>
    </div>
  </div>
}

function detrainedRows(strength, workouts, now, strengthHint) {
  const { worked } = rankOf(strength)
  const detrained = worked.filter(slug => strength[slug] < 1)
  if (!detrained.length) return null
  const vol90 = loadOfWorkouts(workouts.filter(w => workoutAt(w) > now - 90 * 86400000), null)
  return <div className="sbar-list" style={{ marginTop: 8 }}>{detrained.map(slug => {
    const sets90 = round1(vol90[slug])
    return <BarRow key={slug} className={sets90 ? 'sbar-2l' : ''} fill={strength[slug]}
      label={t(MUSCLE_NAME[slug])}
      value={<>{sets90 ? <b>{t('{0} sets', fmtNum(sets90))}</b> : strengthHint(slug)}{sets90 ? <span className="sbar-l2">{strengthHint(slug)}</span> : null}</>} />
  })}</div>
}


// How hard the training was: the half of the picture a volume chart cannot show. Everything
// is computed in RIR (lib/effort.js) and converted to whichever scale this profile reads.
// Every number carries how much of the training it speaks for: rating is optional and off by
// default, so a partly rated history is the normal case, and an average without its
// denominator would quietly speak for sets that were never rated.
// The bins of the stacked bar, hardest first, as one ordered ramp of the effort colour: the
// harder the set, the more ink (dataviz: ordered categories take one hue, light to dark). Steps of
// opacity on the one ink, so the ramp needs no colour-mix fallback. Sets past the hard line are
// grey, as their bars were.
const EFFORT_RAMP = [1, 0.72, 0.5, 0.34]
function EffortCard({ S }) {
  const [win, setWin] = useState(90)
  const kind = displayScale(S)
  const hd = scaleName(kind)
  // Every set without a logged rating is estimated (the same precedence fatigue scoring uses:
  // logged effort first, Epley-inverse estimate against the 90-day anchor second), so the
  // average always speaks for the whole training, not just the rated subset. Estimates never
  // override a real rating, so a fully rated window still reads exactly its logged numbers.
  const opts = useMemo(() => ({ unit: S.unit, bodyweightKg: profileBodyweightKg(S) }), [S.unit, S.bodyweight])
  const anchors = useMemo(
    () => anchorsByWorkout(S.workouts, opts),
    [S.workouts, opts],
  )
  // The summary, the weekly curve and the histogram each walk the same sets; a set's reading
  // depends only on the anchors and options, so it is worked out once per set, not three times.
  const resolve = useMemo(() => {
    const seen = new WeakMap()
    return (s, w, e) => {
      if (seen.has(s)) return seen.get(s)
      const r = resolveSetRir(s, s, e, w, anchors.get(w), opts)
      seen.set(s, r)
      return r
    }
  }, [anchors, opts])
  const sum = effortSummary(S, win, resolve)
  const weeks = effortWeeks(S, win, resolve)
  const hist = effortHistogram(S, win, resolve)
  const estimated = sum.est > 0
  // The week's set count rides along in the tooltip, because the pair is the reading:
  // volume up with effort up is fatigue piling up, volume up with effort flat is adaptation.
  const pts = weeks.map(w => ({ t: w.t, y: toScale(kind, w.rir), note: t('{0} sets', w.sets) }))
  // Bins run hardest-first in both scales: RIR 0 and RPE 10 are the same set.
  const binLabel = b => kind === 'rpe' ? (b.tail ? '≤ 6' : String(10 - b.rir)) : (b.tail ? b.rir + '+' : String(b.rir))
  const parts = hist.map((b, i) => b.rir <= HARD_RIR
    ? { key: b.rir, label: hd + ' ' + binLabel(b), n: b.n, share: b.pct || 0, color: 'var(--gold-ink)', opacity: EFFORT_RAMP[Math.min(i, 3)] }
    : { key: b.rir, label: hd + ' ' + binLabel(b), n: b.n, share: b.pct || 0, color: 'var(--label-3)' })

  return <div className="card effort-card">
    <h2>{t('Effort')} <span className="dim">· {t('how close to failure')}{estimated ? ' · ' + t('estimated') : ''}</span></h2>
    <Segmented className="seg-range" of={t('Effort')} value={win} onChange={setWin}
      options={[{ value: 30, label: '30d' }, { value: 90, label: '90d' }, { value: 365, label: '1Y' }, { value: 0, label: t('All') }]} />
    {sum.rated === 0 && sum.est === 0 ? <div className="muted small">{t('No rated sets in this period.')}</div> : <>
      {/* One figure leads (the average); the share of hard sets is its sentence, in ink, not a
          second headline in yellow competing with it. */}
      <div className="effort-head">
        <span className="stat-v">{sum.avg == null ? '–' : fmtNum(toScale(kind, sum.avg)) + ' ' + hd}</span>
        <span className="small dim">{t('average effort')}</span>
      </div>
      <div className="small effort-sub">
        {sum.hardPct != null && <><b>{Math.round(sum.hardPct * 100)}%</b> {t('at {0} {1} or harder', hd, fmtNum(toScale(kind, HARD_RIR)))} · </>}
        <span className="dim">{estimated
          ? t('{0} rated · {1} estimated of {2} sets', sum.rated, sum.est, sum.done)
          : t('{0} of {1} finished sets rated', sum.rated, sum.done)}</span>
      </div>
      {effortOf(S) === 'none' && <div className="small effort-off">
        {t('Effort per set is off. Turn it on in Settings → Workout to keep rating.')}
      </div>}
      {pts.length > 1 && <>
        <h4 className="sec">{t('Week by week')}</h4>
        {/* Harder is up on either scale, and the axis says so in words: an RIR axis counts down
            as the sets get harder, so its 0 sits at the top. */}
        <div className="chart"><LineChart points={pts} h={140} unit={hd} color="var(--gold-ink)" invert={kind === 'rir'}
          yHint={{ hi: t('Harder') }} tickPrefix={hd + ' '} /></div>
      </>}
      <h4 className="sec">{t('Where the sets land')}</h4>
      <StackBar parts={parts} ariaLabel={t('Where the sets land')}
        fmtValue={p => (p.n ? p.n + ' · ' + Math.round(p.share * 100) + '%' : '–')} />
      <div className="small dim effort-foot">
        {t('Most working sets belong close to failure, not at it. Half at the floor and half at the top still average out to a healthy-looking middle.')}
      </div>
    </>}
  </div>
}

// How long each exercise takes, on average a session, from when its sets were ticked
// (lib/exercise-time.js): the rest before a set and the setup count, so it is what an exercise
// costs in a workout. Only workouts with tick times count; imported history has none.
const TIME_ROWS = 6
export function ExerciseTimeCard({ S }) {
  const [win, setWin] = useState(90)
  const [all, setAll] = useState(false)
  const rows = useMemo(() => exerciseTimeRows(S.workouts, rangeStart(win)), [S.workouts, win])
  const shown = all ? rows : rows.slice(0, TIME_ROWS)
  const max = rows.length ? rows[0].avg : 0
  const nameOf = id => (EXIDX[id] ? exerciseNameFor(EXIDX[id]) : id)
  return <div className="card" data-exercise-time>
    <h2>{t('Time per exercise')} <span className="dim">· {t('Average time a session, counted from when its sets were ticked.')}</span></h2>
    <Segmented className="seg-range" of={t('Time per exercise')} value={win} onChange={v => { setWin(v); setAll(false) }} options={rangeOptions()} />
    {rows.length ? <div className="sbar-list">{shown.map(r => <BarRow key={r.id} fill={max ? r.avg / max : 0}
      label={nameOf(r.id)} labelClass={exerciseNameClass(EXIDX[r.id])}
      value={fmtDur(Math.max(r.avg, 60000))}
      onClick={() => exerciseHistorySheet(r.id)} />)}</div> : <div className="muted small">{t('No timed sets in this period.')}</div>}
    {rows.length > TIME_ROWS && <Button className="sbar-more" trailingIcon={all ? 'chevronUp' : 'chevronDown'} aria-expanded={all} aria-label={nameIn(t('Time per exercise'), t(all ? 'Show less' : 'Show more'))}
      onClick={() => setAll(v => !v)}>{t(all ? 'Show less' : 'Show more')}</Button>}
  </div>
}

// When you train (R2, lib/time-of-day.js): finished workouts by the hour they started, on this
// device's clock, and by Wrapped's parts of the day. Counts only, no verdict on a better hour.
// Hidden until a handful of workouts have a start time; imports with only a date have none.
const DAYPART_NAME = { morning: () => t('Morning'), midday: () => t('Midday'), afternoon: () => t('Afternoon'), evening: () => t('Evening'), night: () => t('Night') }
const DAYPART_MOST = {
  morning: () => t('Most often in the morning.'), midday: () => t('Most often around midday.'), afternoon: () => t('Most often in the afternoon.'),
  evening: () => t('Most often in the evening.'), night: () => t('Most often at night.'),
}
const hourText = h => fmtClock(new Date(2000, 0, 1, h).getTime())
export function TimeOfDayCard({ S }) {
  const [win, setWin] = useState(90)
  const enough = useMemo(() => timeOfDay(S.workouts).total >= MIN_TIMED_WORKOUTS, [S.workouts])
  const tod = useMemo(() => timeOfDay(S.workouts, rangeStart(win)), [S.workouts, win])
  if (!enough) return null
  const top = Math.max(1, ...tod.hours)
  const most = Math.max(1, ...DAYPARTS.map(p => tod.parts[p]))
  const count = n => tn('{0} workout', '{0} workouts', n)
  return <div className="card" data-time-of-day>
    <h2>{t('When you train')} <span className="dim">· {t('Workouts by the hour they started, in local time.')}</span></h2>
    <Segmented className="seg-range" of={t('When you train')} value={win} onChange={setWin} options={rangeOptions()} />
    {tod.total ? <>
      <div className="cardio-bars tod-bars" role="img"
        aria-label={t('When you train') + ': ' + tod.hours.map((n, h) => (n ? hourText(h) + ' ' + count(n) : '')).filter(Boolean).join(', ')}>
        {tod.hours.map((n, h) => <span key={h} className="cardio-bar" style={{ '--h': n / top }} aria-hidden="true" />)}
      </div>
      <div className="small muted cardio-axis tod-axis" aria-hidden="true">{[0, 6, 12, 18].map(h => <span key={h}>{hourText(h)}</span>)}</div>
      <div className="sbar-list">{DAYPARTS.map(p => <BarRow key={p} tone="acc" fill={tod.parts[p] / most}
        label={DAYPART_NAME[p]()} value={tod.parts[p]} ariaLabel={DAYPART_NAME[p]() + ': ' + count(tod.parts[p])} />)}</div>
      {tod.top && <div className="small tod-most">{DAYPART_MOST[tod.top]()}</div>}
    </> : <div className="muted small">{t('No workouts with a start time in this period.')}</div>}
  </div>
}

// The sticky index over Stats (redesign 1.4.5, P5): Overview, Body, Lifts and, when there is any,
// Effort. A tap scrolls to that part and puts it in the address (#/stats?section=lifts, so the
// part can be linked and comes back on reload); scrolling moves the highlight along. The address
// is rewritten with replaceState, not a router navigation, so the app's own scroll restore for a
// route change never fights the scroll the tap just started.
const sectionOfHash = () => (/[?&]section=([a-z]+)/.exec(typeof window === 'undefined' ? '' : window.location.hash || '') || [])[1] || ''
function jumpToStatsSection(section, behavior) {
  document.getElementById('stats-' + section)?.scrollIntoView?.({ block: 'start', behavior })
  try {
    const base = (window.location.hash || '#/stats').split('?')[0]
    let state = window.history.state
    if (section !== 'body' && state?.usr?.section === 'body') {
      state = { ...state, usr: { ...state.usr } }
      delete state.usr.section
    }
    window.history.replaceState(state, '', base + (section === 'overview' ? '' : '?section=' + section))
  } catch { /* a sandboxed frame: the scroll is what matters */ }
}

export function StatsIndex({ sections, entryKey }) {
  const asked = sectionOfHash()
  const [cur, setCur] = useState(sections.some(x => x.value === asked) ? asked : 'overview')
  const quietUntil = useRef(0)   // the scroll a tap started is not the reader's: hold the spy
  const go = (v, smooth = true) => {
    setCur(v)
    quietUntil.current = Date.now() + 900
    jumpToStatsSection(v, smooth ? 'smooth' : 'auto')
  }
  useEffect(() => {
    if (!asked || !sections.some(x => x.value === asked)) return
    // Once now, and once more when the cards above have drawn their charts and grown: the first
    // jump alone landed a screen short. Not again if the reader has started scrolling by then.
    let moved = false
    const mark = () => { moved = true }
    const jump = () => { if (sectionOfHash() === asked) go(asked, false) }
    const adjust = () => { if (!moved) jump() }
    const frame = window.requestAnimationFrame(jump)
    const byKey = event => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Enter', 'Tab'].includes(event.key)) mark()
    }
    window.addEventListener('keydown', byKey)
    window.addEventListener('pointerdown', mark, { once: true })
    window.addEventListener('touchstart', mark, { passive: true, once: true })
    window.addEventListener('wheel', mark, { passive: true, once: true })
    const done = () => {
      window.removeEventListener('keydown', byKey)
      window.removeEventListener('pointerdown', mark)
      window.removeEventListener('touchstart', mark)
      window.removeEventListener('wheel', mark)
    }
    const settle = window.setTimeout(() => { done(); adjust() }, 450)
    return () => { window.cancelAnimationFrame(frame); window.clearTimeout(settle); done() }
  // A shortcut can target Progress again without remounting the route.
  }, [entryKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let raf = 0
    const spy = () => {
      raf = 0
      if (Date.now() < quietUntil.current) return
      // A sheet pins the body (Modals.jsx): scrollY is 0 and the page as tall as the screen, which
      // read as "at the very bottom" and moved the highlight to Effort behind every sheet opened
      // from Stats (Ranges, About you). The pinned page has not moved; leave the highlight.
      if (document.body.style.position === 'fixed') return
      const bar = document.querySelector('.stats-index')
      const line = (bar ? bar.getBoundingClientRect().bottom : 0) + 24
      let on = 'overview'
      // Display order (Overview, Body, Lifts, Effort) is not document order after Lifts moved
      // above More. The last preceding section in the document is the one being read.
      const targets = [...document.querySelectorAll('[data-stats-sect]')].filter(el => sections.some(x => x.value === el.dataset.statsSect))
      for (const el of targets) if (el.getBoundingClientRect().top <= line) on = el.dataset.statsSect
      // the last part may be too short to reach the line: at the very bottom it is the one read
      if (targets.length && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) on = targets[targets.length - 1].dataset.statsSect
      setCur(c => (c === on ? c : on))
    }
    const onScroll = () => { if (!raf) raf = window.requestAnimationFrame(spy) }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { window.removeEventListener('scroll', onScroll); if (raf) window.cancelAnimationFrame(raf) }
  }, [sections.length]) // eslint-disable-line react-hooks/exhaustive-deps
  return <nav className="stats-index" aria-label={t('Progress')}>
    <Segmented className="stats-index-seg" value={cur} onChange={v => go(v)} options={sections} />
  </nav>
}

// The current reading and goal stay visible even if the selected chart
// window excludes the last weigh-in. The range changes this card alone.
function WeightSection({ S, now }) {
  const [range, setRange] = useState(90)
  const latest = lastBW(S)
  const previous = S.bodyweight.at(-2)
  const delta = latest && previous ? latest.w - previous.w : 0
  const remaining = latest && S.targetW ? S.targetW - latest.w : null
  // The smoothed trend under the weigh-ins (N2), its value in each dot's tooltip.
  const bwShown = S.bodyweight.filter(b => range === 0 || weighInAt(b) > now - range * 86400000)
  const bwTrend = trendLines(S.bodyweight, bwShown)
  // Its tooltip also says when a weigh-in looks unusual (N17, lib/weigh-insights.js).
  const bwOdd = useMemo(() => new Set(unusualReadings(S.bodyweight).map(x => x.d)), [S.bodyweight])
  const bwNote = d => {
    const note = [bwTrend.byDay.has(d) ? t('trend {0}', fmtNum(Math.round(bwTrend.byDay.get(d) * 10) / 10)) : '', bwOdd.has(d) ? t('Unusual') : ''].filter(Boolean).join(' · ')
    return note ? { note } : {}
  }
  const bwPts = bwShown.map(b => ({ t: weighInAt(b), y: b.w, d: b.d, ...bwNote(b.d) }))

  return <section className="stats-sect stats-weight" id="stats-body" data-stats-sect="body" aria-labelledby="stats-h-body">
    <div className="card">
      <div className="stats-weight-info">
        <div className="stats-weight-head">
          <ObjectArt name="scale" />
          <h2 className="stats-sect-h" id="stats-h-body">{t('Body weight')}</h2>
        </div>
        {latest ? <div className="stats-weight-reading">
          <MetricCard hideLabel label={t('Body weight')} value={fmtNum(latest.w)} unit={S.unit} delta={delta}
            deltaText={delta ? (delta > 0 ? '+' : '\u2212') + fmtNum(Math.abs(delta)) : undefined}
            deltaColor={delta ? bwDeltaColor(delta, latest.w, true) : undefined} />
          <time className="muted small" dateTime={latest.d}>{fmtDate(latest.d, true)}</time>
        </div> : <div className="muted small">{S.weighIn === false
          ? t('No weigh-ins yet. Log your weight to start the curve.')
          : t("No weigh-ins yet. Log your weight to start the curve (we also ask before every workout).")}</div>}
        {S.targetW > 0 && <div className="stats-weight-goal">
          {t('Goal {0} {1}', fmtNum(S.targetW), S.unit)}
          {remaining != null && <> · {Math.abs(remaining) < 0.05 ? t('reached!')
            : t(remaining > 0 ? '{0} to gain' : '{0} to lose', fmtNum(Math.abs(remaining)) + ' ' + S.unit)}</>}
        </div>}
        <div className="stats-weight-actions">
          <Button variant="primary" icon="plus" aria-haspopup="dialog" onClick={() => bwSheet()}>{t('Log')}</Button>
          <Button icon="target" aria-haspopup="dialog" onClick={() => goalSheet()}>{t('Goal')}</Button>
          <Button variant="ghost" trailingIcon="chevronRight" aria-haspopup="dialog" data-tour="stats-weighins"
            onClick={() => weighInsSheet()}>{t('All weigh-ins')}</Button>
        </div>
      </div>
      {latest && <div className="stats-weight-chart">
        <Segmented className="seg-range" of={t('Body weight')} value={range} onChange={setRange} options={rangeOptions()} />
        <div className="chart"><LineChart points={bwPts} h={160} unit={S.unit} goal={S.targetW} trend={bwTrend.segs} /></div>
        <WeightRate S={S} />
        <WeighInsights S={S} onOpen={weighInsSheet} />
      </div>}
      <SeasonDeco spot="stats-web" />
    </div>
  </section>
}

export default function Stats({ entryKey }) {
  const nav = useNavigate()
  // Exercises kept out of progression are kept out of the statistics too (lib/counted-log.js), and
  // so are the ones left out of statistics (R10, lib/stats-exclude.js), except from fatigue.
  const raw = useStore(s => s.S)
  const S = countedS(raw)
  const training = trainingS(raw)
  const photoUser = useStore(s => s.user)
  const photoConfig = useStore(s => s.config)
  // Plan's "Weekly muscle volume" row lands here (/stats?focus=weekly-volume): the Muscles card
  // opens on Planned and scrolls into view. The router is a HashRouter, so the query sits in the
  // hash; the scroll waits a frame for the page's own scroll-to-top on navigation to happen first.
  const [planFocus] = useState(() => /[?&]focus=weekly-volume\b/.test(typeof window === 'undefined' ? '' : window.location.hash || ''))
  // Home's logged-week summary and Plan's planned-volume row share a card, not a mode.
  const [muscleFocus] = useState(() => /[?&]focus=weekly-muscle\b/.test(typeof window === 'undefined' ? '' : window.location.hash || ''))
  const [sectionFocus] = useState(() => /[?&]section=(?:overview|effort)\b/.test(typeof window === 'undefined' ? '' : window.location.hash || ''))
  // Keep advanced analytics open across the lazy-shell remount that can follow a sheet. Deep
  // links into a folded section force it open so their target is visible and scrollable.
  const moreOpen = useUI(s => !!s.statsMoreOpen) || planFocus || muscleFocus || sectionFocus
  useEffect(() => {
    if (!planFocus && !muscleFocus) return
    const frame = window.requestAnimationFrame(() => document.getElementById('weekly-volume')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }))
    return () => window.cancelAnimationFrame(frame)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [exId, setExId] = useState(null)
  // Lead with estimated 1RM when the logged exercise supports it; other modes still fall back
  // to their existing top-set chart and keep every metric choice in the Chart picker.
  const [exMetric, setExMetric] = useState('e1rm')
  // What the Body weight view measures the lift by: 'e1rm' (default) or the heaviest set.
  const [relBasis, setRelBasis] = useState('e1rm')
  // Exercise progress over a date range (issue #511), All by default. Only the chart follows it:
  // "Best:" and the recent sessions under it stay all-time.
  const [exRange, setExRange] = useState(0)
  const exFrom = useMemo(() => rangeStart(exRange), [exRange])
  const inExRange = p => p.t >= exFrom
  const now = Date.now()
  const kind = displayScale(S)
  const hd = scaleName(kind)
  // Settings → Modules (lib/modules.js): a module switched off takes its parts of Stats with it.
  const on = id => isOn(S, id)
  const effortOn = on('effort'), bodyOn = on('body'), motivationOn = on('motivation')

  const bw30 = S.bodyweight.filter(b => weighInAt(b) > now - 30 * 86400000)
  const bwDelta30 = bw30.length > 1 ? bw30[bw30.length - 1].w - bw30[0].w : null
  const workouts = S.workouts
  const { summary: month, weeks } = monthData(workouts, todayISO(), weekStartOf(S))
  const monthW = month.workouts
  const lifetime = lifetimeVolume(S)
  const totals = useMemo(() => lifetimeTotals(S), [S.workouts]) // eslint-disable-line react-hooks/exhaustive-deps
  // What the statistics left out of the log (B07): the difference this exclusion makes between
  // History and these numbers, read from the one policy helper rather than worked out here. Read
  // every render: the volume it reports also depends on the profile's warm-up and body-weight
  // settings, which a memo keyed on the log alone would miss.
  const excluded = excludedTotals(raw)
  // Two set counts, because the two screens count differently: the lifetime totals are work sets
  // (lib/lifetime.js), a History row counts every completed set (lib/history.js setsDone). Each line
  // reconciles with the surface it sits on.
  const leftOutLine = (x, setsOf = x.sets) => [t('Left out of statistics'), ...(setsOf > 0 ? [tn('{0} set', '{0} sets', setsOf)] : []), ...(x.volume > 0 ? [fmtVol(x.volume, S.unit)] : [])].join(' · ')
  const likeness = likenessOf(S.unit === 'lb' ? lifetime * LB_KG : lifetime)
  // The streak with its best run, freezes and badges (lib/streak.js).
  const streak = streakInfo(S)

  // Dumbbell weights are read in each exercise's current meaning (lib/dumbbells.js), so the
  // chart and its best compare like with like across a switch between per bell and total.
  const meantIn = {}
  const metricDataOf = (workout, id) => {
    const entries = metricEntriesForExercise(workoutAs(workout, id, meantIn[id] ??= currentDbLoad(S, id)), id)
    const mode = entries.at(-1)?.mode || null
    const sameMode = entries.filter(item => item.mode === mode)
    const best = mode === 'reps' ? sameMode.reduce((value, item) => {
      const candidate = bestWeightForEntry(item.entry)
      if (!(candidate > 0)) return value
      return value > 0 ? betterWeight(id, value, candidate) : candidate
    }, 0) : 0
    return { mode, entries: sameMode, rows: sameMode.flatMap(item => item.rows), best }
  }
  const entryOf = id => workouts.flatMap(w => w.entries || []).find(e => e.id === id)
  const listOf = value => Array.isArray(value) ? value : value == null || value === '' ? [] : [value]
  const firstAvailable = (...values) => {
    for (const value of values) {
      const list = listOf(value)
      if (list.length) return list
    }
    return []
  }
  const nameOf = id => {
    if (EXIDX[id]) return exerciseNameFor(EXIDX[id])
    const entry = entryOf(id)
    return entry?.muscleSnapshot?.n || entry?.n || id
  }
  const matcherOf = id => {
    if (EXIDX[id]) return EXIDX[id]
    const entry = entryOf(id)
    const snapshot = entry?.muscleSnapshot || {}
    const primaries = firstAvailable(snapshot.primaries, entry?.primaries)
    const secondaries = firstAvailable(
      snapshot.sm, snapshot.secondaries, snapshot.muscleGroups,
      entry?.sm, entry?.secondaries, entry?.muscleGroups,
    )
    return {
      n: snapshot.n || entry?.n || id,
      bp: snapshot.bp || entry?.bp || '',
      tg: primaries[0] || snapshot.tg || entry?.tg || '',
      sm: secondaries,
      eq: snapshot.eq || entry?.eq || '',
      desc: snapshot.desc || entry?.desc || '',
    }
  }
  // Cardio is charted and ranked in the profile's speed unit; the sets keep km/h (lib/speed.js).
  const speedUnit = speedUnitOf(S)
  // A carry or a sled (N18) reads in the unit its exercise is shown in, metres or yards, the way
  // the workout, its history and its records show it (lib/distance.js mUnitOf): the one on its
  // latest session's target, which the exercise's setting is copied onto. The sets keep metres.
  const lenUnitOf = id => {
    for (let i = workouts.length - 1; i >= 0; i--) {
      const withTarget = entriesForExercise(workouts[i], id).filter(e => e?.target)
      if (withTarget.length) return mUnitOf(withTarget[withTarget.length - 1].target)
    }
    return 'm'
  }
  const currentOf = id => {
    for (let i = workouts.length - 1; i >= 0; i--) {
      const data = metricDataOf(workouts[i], id)
      if (!data.mode) continue
      const mode = data.mode
      const rows = data.rows
      const mx = mode === 'reps'
        ? data.best
        : Math.max(0, ...rows.map(s => mode === 'cardio' ? toSpeed(s.speed || 0, speedUnit) : mode === 'time' ? (s.sec || 0) : mode === 'distance' ? (s.m || 0) : (s.w || 0)))
      if (mx > 0 && mode === 'distance') { const u = lenUnitOf(id); return { mx, shown: toLen(mx, u), unit: lenLabel(u) } }
      if (mx > 0) return mode === 'cardio' || mode === 'time' ? { mx, unit: mode === 'cardio' ? speedLabel(speedUnit) : 's' }
        // Sorted by the stored weight, labelled in the exercise's own unit (#657).
        : { mx, shown: shownWeight(S, id, mx), unit: exUnitOf(S, id) }
      // Unloaded reps work still has a current figure — its rep count. Without this the whole
      // picker label went blank and the exercise sorted to the bottom as if it had no history.
      if (mode === 'reps') {
        const reps = Math.max(0, ...rows.map(completedRepsOf))
        if (reps > 0) return { mx: reps, unit: t('reps') }
      }
    }
    return { mx: 0, unit: S.unit }
  }
  const exHist = [...new Set(workouts.flatMap(w => (w.entries || []).map(e => e.id)))].filter(id => EXIDX[id] || nameOf(id) !== id)
  const exCurrent = Object.fromEntries(exHist.map(id => [id, currentOf(id)]))
  exHist.sort((a, b) => exCurrent[b].mx - exCurrent[a].mx || nameOf(a).localeCompare(nameOf(b)))
  const curEx = exId && exHist.includes(exId) ? exId : exHist[0] || null
  // A completed reps work row is authoritative for strength metrics, even when the parent
  // target also contains timed/cardio work. Entries without reps rows use their selected mode.
  // The chosen exercise is charted in its own weight unit when it has one (#657, lib/ex-unit.js):
  // its history read as it sees it. The tiles and totals above stay in the profile's unit.
  const XS = exView(S, curEx)
  const xw = XS.workouts
  const curMode = curEx ? (() => {
    for (let i = xw.length - 1; i >= 0; i--) {
      const data = metricDataOf(xw[i], curEx)
      if (data.mode) return data.mode
      const entries = entriesForExercise(xw[i], curEx)
      for (let j = entries.length - 1; j >= 0; j--) {
        const mode = metricModeForEntry(entries[j])
        if (mode) return mode
      }
    }
    return modeOf({ id: curEx })
  })() : 'reps'
  const curCardio = curMode === 'cardio'
  const curTimed = curMode === 'time'
  const curDistance = curMode === 'distance'
  const curLen = curDistance ? lenUnitOf(curEx) : 'm'
  // A pull-up or a push-up carries no weight, so its "best weight" is 0 — and dropping every
  // zero point left the card reading "No data yet" for exercises with a full history behind
  // them (issue #5). When nothing in an exercise's history was ever loaded, the progress IS
  // the rep count, so plot that. Add a weighted set later and it switches back to weight on
  // its own, which is also the honest reading: that is when load became the thing improving.
  const repsOnly = curEx && curMode === 'reps' && !xw.some(w =>
    entriesForExercise(w, curEx).some(en => bestWeightForEntry(en) > 0))
  const metric = s => curCardio ? toSpeed(s.speed || 0, speedUnit) : curTimed ? (s.sec || 0) : curDistance ? toLen(s.m || 0, curLen) : (s.w || 0)
  const exUnit = curCardio ? speedLabel(speedUnit) : curTimed ? 's' : curDistance ? lenLabel(curLen) : repsOnly ? t('reps') : XS.unit
  let exPts = [], exList = [], exBest = 0
  if (curEx) {
    xw.forEach(w => {
      const data = metricDataOf(w, curEx)
      if (data.mode === curMode) {
        const doneSets = data.rows
        const representative = data.entries.at(-1)?.entry
        const mx = curMode === 'reps'
          ? (repsOnly ? Math.max(0, ...doneSets.map(completedRepsOf)) : data.best)
          : Math.max(0, ...doneSets.map(metric))
        if (mx > 0) {
          exPts.push({ t: w.start, y: mx, d: w.d, sets: doneSets, target: representative?.target })
          // Weighted work on an assistance machine reads the other way: the smallest load is the
          // best (issue #232). Reps, duration and speed are always "more is better".
          const better = curMode === 'reps' && !repsOnly ? betterWeight(curEx, exBest || mx, mx) : Math.max(exBest, mx)
          exBest = exBest > 0 ? better : mx
        }
      }
    })
    exList = exPts.slice(-5).reverse()
  }
  // Estimated 1RM (issue #18) — only reps-mode training produces one, so cardio and timed
  // work simply have no points and the toggle stays hidden.
  // Both memoised on the same inputs, and it has to start at e1rmSeries: LineChart clears its
  // hover whenever `points` changes identity, so a chart array rebuilt on every render made the
  // tooltip vanish under your finger the moment anything else on this screen re-rendered.
  // Memoising only the .map() would not have helped — its dependency was itself rebuilt each time.
  const e1Pts = useMemo(
    () => (curEx && curMode === 'reps' ? e1rmSeries(XS, curEx) : []),
    [XS, curEx, curMode],
  )
  const e1ChartPts = useMemo(() => e1Pts.filter(p => p.t >= exFrom).map(p => ({ t: p.t, y: p.y, d: p.d })), [e1Pts, exFrom])
  const e1Best = curEx && curMode === 'reps' ? best1RM(XS, curEx) : null
  const showE1 = e1Pts.length > 0
  // Effort on this exercise, per session. It rides on the top-set curve as well as having a
  // curve of its own, because the two only mean something together: the same weight moved
  // with more left in the tank is progress a weight-only chart draws as a flat line.
  const exRir = exPts.map(p => avgRir(p.sets))
  const showEff = effortOn && exRir.filter(v => v != null).length >= 3
  const effPts = exPts.map((p, i) => (exRir[i] == null ? null : { t: p.t, y: toScale(kind, exRir[i]), d: p.d })).filter(p => p && inExRange(p))
  // Pyramid sets' Max sets: the most reps in one, per workout — the point of a Max set is seeing
  // that number climb, which the top-set weight line does not show.
  const maxPts = useMemo(
    () => (curEx && curMode === 'reps' ? maxRepsSeries(xw, curEx).map(p => ({ t: p.t, y: p.y, d: p.d, note: p.w > 0 ? fmtNum(p.w) + ' ' + XS.unit : undefined })) : []),
    [xw, curEx, curMode, XS.unit],
  )
  const showMax = maxPts.length > 0
  const maxBest = showMax ? Math.max(...maxPts.map(p => p.y)) : 0
  const maxChartPts = useMemo(() => maxPts.filter(p => p.t >= exFrom), [maxPts, exFrom])
  // Per set (issue #145): one line per set number, to see which set you drop off on — often not
  // the last. Offered once two sessions are logged and one of them has two sets or more.
  // Memoised like e1Pts: LineChart drops its hover whenever `points` changes identity.
  // Loaded work is drawn as each set's estimated 1RM, so straight sets at one weight still part
  // where reps were lost. Reps instead for unloaded work, an assistance machine (where a 1RM
  // reads backwards), or a history of sets all past the estimate's rep cap.
  const oneRmFormula = formulaOf(S)
  const perSet = useMemo(() => {
    if (!curEx || curMode !== 'reps') return null
    const usable = list => list.length >= 2 && list.some(s => s.sets.length >= 2)
    let metric = repsOnly || isAssisted(curEx) ? 'reps' : 'e1rm'
    let sessions = perSetSessions(xw, curEx, { metric, formula: oneRmFormula })
    if (metric === 'e1rm' && !usable(sessions)) sessions = perSetSessions(xw, curEx, { metric: metric = 'reps' })
    if (!usable(sessions)) return null
    const { lines, hidden } = perSetLines(sessions)
    const shown = new Set(lines.map(l => l.n))
    return {
      series: lines.map(l => ({ n: l.n, points: l.points, color: SET_COLORS[l.n - 1] })),
      anchors: sessions.map(s => ({
        t: s.t, d: s.d, y: Math.max(...s.sets.map(x => x.y)),
        note: s.sets.filter(x => shown.has(x.n)).map(x => x.n + ': ' + (repsOnly ? x.r : fmtNum(x.w) + '×' + x.r)).join(' · '),
      })),
      ns: lines.map(l => l.n),
      hidden,
      metric,
      drop: dropOffSet(sessions),
    }
  }, [xw, curEx, curMode, repsOnly, oneRmFormula])
  // The same sessions cut to the range; a set number with nothing left in it drops out of the legend.
  const perSetChart = useMemo(() => {
    if (!perSet) return null
    const series = perSet.series.map(s => ({ ...s, points: s.points.filter(p => p.t >= exFrom) })).filter(s => s.points.length)
    return { anchors: perSet.anchors.filter(p => p.t >= exFrom), series, ns: series.map(s => s.n) }
  }, [perSet, exFrom])
  // Progress against body weight: the lift's effective load (body weight included for bodyweight
  // and assisted work) as a share of the body weight at the time, so it only rises when you got
  // stronger for your size. Both bases are memoised on the same inputs as e1Pts, for the same reason.
  // On a top-set basis a bare bodyweight exercise is a flat 100%, so that basis is only offered
  // when it actually varies.
  const relE1 = useMemo(() => (curEx && curMode === 'reps' ? relativeSeries(XS, curEx, { basis: 'e1rm' }) : []), [XS, curEx, curMode])
  const relTop = useMemo(() => (curEx && curMode === 'reps' ? relativeSeries(XS, curEx, { basis: 'top' }) : []), [XS, curEx, curMode])
  const canRelE1 = relE1.length >= 2 && !relE1.some(p => p.assisted)
  const canRelTop = relTop.length >= 2 && relTop.some(p => Math.abs(p.y - relTop[0].y) > 1e-9)
  const relUsed = relBasis === 'top' ? (canRelTop ? 'top' : 'e1rm') : (canRelE1 ? 'e1rm' : 'top')
  const relPts = relUsed === 'top' ? relTop : relE1
  const relChartPts = useMemo(() => relPts.filter(p => p.t >= exFrom).map(p => ({
    t: p.t, y: p.y * 100, d: p.d,
    note: (relUsed === 'e1rm' ? t('Est. 1RM') + ' ' : '') + fmtNum(p.load) + ' ' + XS.unit + ' @ ' + fmtNum(p.bw) + ' ' + XS.unit,
  })), [relPts, relUsed, exFrom, XS.unit])
  const showRel = canRelE1 || canRelTop
  const onRel = showRel && exMetric === 'bodyweight'
  const onSets = !!perSet && exMetric === 'sets'
  const onE1 = showE1 && exMetric === 'e1rm'
  const onEff = showEff && exMetric === 'effort'
  const onMax = showMax && exMetric === 'max'
  // Availability is all-time so an empty selected range can still explain its exclusions.
  // Volume alone uses local calendar-day windows; the existing metrics keep their ranges.
  const allVolume = useMemo(() => {
    if (curMode !== 'reps') return null
    // Like curMode, eligibility follows the latest saved occurrence. Earlier
    // ordinary load stays historical volume; assisted occurrences are filtered.
    const latest = S.workouts.flatMap(w => entriesForExercise(w, curEx)).at(-1)
    return isAssisted(latest || curEx) ? null : exerciseVolumeSeries(S, curEx)
  }, [S, curEx, curMode])
  const showVolume = allVolume?.included > 0
  const onVolume = showVolume && exMetric === 'volume'
  const volume = useMemo(() => onVolume && exRange
    ? exerciseVolumeSeries(S, curEx, { days: exRange }) : allVolume, [S, curEx, exRange, onVolume, allVolume])
  const topPts = exPts.map((p, i) => ({
    t: p.t, y: p.y, d: p.d,
    // 0 RIR (nothing left) is a full dot, 4+ a faint one; unrated sessions keep the plain line.
    m: exRir[i] == null ? null : 1 - Math.min(4, Math.max(0, exRir[i])) / 4,
    note: exRir[i] == null ? undefined : hd + ' ' + fmtNum(toScale(kind, exRir[i]))
  })).filter(inExRange)
  const chartPts = onSets ? perSetChart.anchors : onRel ? relChartPts : onMax ? maxChartPts : onEff ? effPts : onE1 ? e1ChartPts : topPts
  // A line needs two workouts. A range that holds fewer says so, instead of a lone dot or an empty box.
  const rangeTooShort = !onVolume && exRange !== 0 && chartPts.length < 2
  // The chart menu (stats redesign): the metrics were a segmented control of five or six options
  // that ran past the card ("Bod…") with a second one under it for the body weight basis. Now it is
  // one row that opens a sheet, and the basis is two entries of the same list.
  const relBoth = canRelE1 && canRelTop
  const exOpts = [{ value: 'top', label: t('Top set') }]
  if (perSet) exOpts.push({ value: 'sets', label: t('Per set') })
  if (showE1) exOpts.push({ value: 'e1rm', label: t('Est. 1RM') })
  if (showEff) exOpts.push({ value: 'effort', label: t('Effort') })
  if (showMax) exOpts.push({ value: 'max', label: t('Max reps') })
  if (showVolume) exOpts.push({ value: 'volume', label: t('Volume') })
  if (relBoth) exOpts.push({ value: 'bw-e1rm', label: t('Bodyweight') + ' · ' + t('Est. 1RM') }, { value: 'bw-top', label: t('Bodyweight') + ' · ' + t('Top set') })
  else if (showRel) exOpts.push({ value: 'bodyweight', label: t('Bodyweight') })
  const exMetricValue = onVolume ? 'volume' : onRel ? (relBoth ? 'bw-' + relUsed : 'bodyweight') : onMax ? 'max' : onEff ? 'effort' : onE1 ? 'e1rm' : onSets ? 'sets' : 'top'
  const pickMetric = v => {
    if (v.startsWith('bw-')) { setRelBasis(v.slice(3)); setExMetric('bodyweight') } else setExMetric(v)
  }
  // The table under the chart: one row a day, its top set, effort as a small tag beside it
  // instead of "(RIR 3)" after every set (it wrapped on every row). The whole session is a tap
  // away in the exercise's history sheet.
  const strip = s => ({ ...s, rir: undefined, rpe: undefined, sides: s.sides ? { L: { ...s.sides.L, rir: undefined, rpe: undefined }, R: { ...s.sides.R, rir: undefined, rpe: undefined } } : s.sides })
  const topSetOf = sets => {
    let best = null, bv = 0
    for (const s of sets) {
      const v = curMode === 'reps' ? (repsOnly ? completedRepsOf(s) : (s.w || 0)) : metric(s)
      if (!(v > 0)) continue
      // Heavier wins; an assistance machine's lighter load wins (betterWeight, #232); on a tie
      // the set with more reps.
      const wins = !best ? true
        : v === bv ? completedRepsOf(s) > completedRepsOf(best)
          : curMode === 'reps' && !repsOnly ? betterWeight(curEx, bv, v) === v : v > bv
      if (wins) { best = s; bv = v }
    }
    return best || sets[0] || null
  }

  const effortCard = effortOn && (hasEffort(S) || hasEstimableEffort(S))
  const timeCard = workouts.some(w => entryTimes(w).length)
  // With Effort off the time per exercise moves to the end of Lifts, so no part is a lone card.
  const hasEffortSect = effortCard || (effortOn && timeCard)
  const sections = [
    { value: 'overview', label: t('Overview') },
    ...(bodyOn ? [{ value: 'body', label: t('Body') }] : []),
    { value: 'lifts', label: t('Lifts') },
    ...(hasEffortSect ? [{ value: 'effort', label: t('Effort') }] : []),
  ]
  const recent = [...workouts].reverse().slice(0, RECENT_ROWS)
  const wrapped = motivationOn ? wrappedYears(S).slice(0, 4) : []
  // Your month (v1.4.5): last month's story once it is over, this month's so far before that.
  const storyMonth = motivationOn ? offeredMonth(S, todayISO()) : null
  const thisYear = new Date().getFullYear()
  const exLegend = onSets && !rangeTooShort && perSetChart.ns.length > 0
  // The first photo is still reachable before any workout where day photos are supported.
  const showPhotos = bodyOn && (workouts.length > 0 || dayPhotosOf(S).length > 0 || serverTakesDayPhotos(photoUser, photoConfig))

  return <div className="iv-stats">
    <div className="hdr"><SeasonDeco spot="stats-hdr" /><div><h1>{t('Progress')}</h1><div className="sub">{t('Records & history')}</div></div></div>
    <ScreenGlossary ids={['pr', 'volume', '1rm', 'e1rm']} />
    {/* Every workout, one tap from the top of the page. It used to float above the tab bar,
        where it sat over the chart and the session list (and, on a desktop with the sidebar,
        over the middle of the page). */}
    <div className="iv-stats-primary iv-stations">
      <StationTile data-tour="stats-history" className="btn primary" name="journal" label={t('All') + ' ' + t('Workouts')}
        aria-label={t('All') + ' ' + t('Workouts')} onClick={() => nav('/history')} />
      <StationTile name="trophy" label={t('Records')} onClick={() => jumpToStatsSection('lifts', 'auto')} />
    </div>

    {bodyOn && <WeightSection S={S} now={now} />}

    <nav className="stats-shortcuts iv-stations iv-options" aria-label={t('Records & history')}>
      {bodyOn && <StationTile name="profile" data-tour="stats-measure" label={t('Body measurements')} onClick={() => nav('/measurements')} />}
      {showPhotos && <StationTile name="camera" label={t('Progress photos')} onClick={() => nav('/progress-photos')} />}
      <StationTile name="notebook" label={t('Journal')} onClick={() => nav('/journal')} />
      <StationTile name="tools" label={t('Tools')} onClick={() => nav('/tools')} />
      {workouts.length > 0 && <StationTile name="dumbbell" label={t('Structural balance')} onClick={() => nav('/structural-balance')} />}
      {storyMonth && <StationTile name="calendar" onClick={() => openMonthStory(storyMonth)}
        label={t('Your month') + ' · ' + (storyMonth === todayISO().slice(0, 7) ? t('So far') : monthLabel(storyMonth))} />}
      {wrapped.map(y => <StationTile key={y} name="trophy" onClick={() => openWrapped(y)}
        label={t('Your year') + ' · ' + (y === thisYear ? t('So far') : y)} />)}
    </nav>

    <section className="iv-stats-month" aria-labelledby="iv-stats-month-heading">
      <h2 id="iv-stats-month-heading">{t('This month')}</h2>
      <div className="kpis iv-stats-month-grid" data-month-summary>
        <div className="tile"><div className="l">{t('Workouts')}</div><div className="v">{month.workouts}</div></div>
        <div className="tile"><div className="l">{t('Time')}</div><div className="v">{fmtDur(month.activeMs)}</div></div>
        <div className="tile iv-consistency">
          <div className="l">{t('Consistency')}</div>
          <div className="v">{month.consistency}<span className="iv-stats-unit">%</span></div>
          <svg viewBox="0 0 40 40" width="32" height="32" strokeWidth="5" fill="none" aria-hidden="true">
            <circle cx="20" cy="20" r="16" stroke="var(--surface-3)" />
            <circle className="iv-arc" cx="20" cy="20" r="16" pathLength="100" stroke="currentColor" strokeDasharray={month.consistency + ' 100'} />
          </svg>
        </div>
      </div>
      <WeekChart weeks={weeks} />
    </section>

    {/* The rack is drawn from the statistics' view of the log; a plate opens the workout as the log keeps it. */}
    <Rack S={S} onOpen={w => workoutDetailSheet(asLogged(raw, w))} />

    <section className="stats-sect" id="stats-lifts" data-stats-sect="lifts" aria-labelledby="stats-h-lifts">
      <h2 className="stats-sect-h" id="stats-h-lifts">{t('Lifts')}</h2>
    <div className="card" data-tour="stats-records">
      <SeasonDeco spot="stats-peek" />
      <h2>{t('Exercise progress')}</h2>
      {exHist.length ? <>
        {/* What to chart, as one grouped list: the exercise, then the chart of it. */}
        <div className="sect-b ex-pick">
          <SelectRow title={t('Exercise')} sheetTitle={t('Exercise progress')} value={curEx} onChange={setExId} stackedValue
            options={exHist.map(id => ({ value: id, label: (EXIDX[id] ? exerciseNameText(EXIDX[id]) : nameOf(id)) + (exCurrent[id].mx ? ' · ' + fmtNum(exCurrent[id].shown ?? exCurrent[id].mx) + ' ' + exCurrent[id].unit : '') }))}
            search={{
              placeholder: t('Search…'),
              label: t('Search…'),
              emptyLabel: t('No match'),
              match: (option, query) => matchExercise(matcherOf(option.value), query),
            }} />
          {exOpts.length > 1 && <SelectRow title={t('Chart')} value={exMetricValue} onChange={pickMetric} options={exOpts} />}
        </div>
        <Segmented className="seg-range" of={t('Exercise progress')} value={exRange} onChange={setExRange} options={rangeOptions()} />
        <div className="chart">
          {onVolume
            ? volume.points.length
              ? <LineChart points={volume.points} h={150} unit={volume.unit} />
              : <div className="empty small">{t('No exercise volume in this period.')}</div>
            : rangeTooShort
            ? <div className="empty small">{t('Fewer than two workouts in this period. Pick a longer one.')}</div>
            : onSets
            ? <LineChart points={perSetChart.anchors} series={perSetChart.series} h={150} unit={perSet.metric === 'reps' ? t('reps') : XS.unit} />
            : onRel
            ? <LineChart points={relChartPts} h={150} unit="% BW" />
            : onMax
            ? <LineChart points={maxChartPts} h={150} unit={t('reps')} />
            : onEff
            ? <LineChart points={effPts} h={150} unit={hd} color="var(--gold-ink)" invert={kind === 'rir'} yHint={{ hi: t('Harder') }} tickPrefix={hd + ' '} />
            : <LineChart points={chartPts} h={150} unit={exUnit} />}
        </div>
        {onVolume ? <>
          <p className="small dim ex-note">{t('Included {0} sessions; excluded {1}: {2} timed/cardio, {3} without completed reps or positive volume, and {4} without exercise set details.', volume.included, volume.excluded, volume.reasons.timedOrCardio, volume.reasons.noVolume, volume.reasons.missingDetails)}</p>
          <table className="small" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'start', fontVariantNumeric: 'tabular-nums' }}>
            <caption style={{ textAlign: 'start', paddingBlock: 8 }}>{t('Volume per session ({0})', volume.unit)}</caption>
            <thead><tr>
              <th scope="col" style={{ paddingBlock: 8 }}>{t('Date')}</th>
              <th scope="col" style={{ paddingInline: 8 }}>{t('Sets')}</th>
              <th scope="col" style={{ textAlign: 'end' }}>{t('Volume ({0})', volume.unit)}</th>
            </tr></thead>
            <tbody>{volume.points.map((p, i) => <tr key={i} style={{ borderTop: 'var(--hair) solid var(--sep)' }}>
              <th scope="row" style={{ paddingBlock: 10, fontWeight: 'normal' }}>{fmtDate(p.d, true, true)}</th>
              <td style={{ paddingInline: 8 }}>{p.sets}</td>
              <td style={{ textAlign: 'end' }}>{fmtNum(p.y)}</td>
            </tr>)}</tbody>
          </table>
        </> : <>
        {exLegend && <ChartLegend className="ex-legend" items={perSetChart.ns.map(n => ({ key: n, mark: 'dot', color: SET_COLORS[n - 1], label: t('Set {0}', n) }))} />}
        <div className="small ex-cap">
          <span className="dim">{onSets ? (perSet.metric === 'reps' ? t('Reps in each working set, one line per set number') : t('Estimated 1RM of each working set, one line per set number')) : onRel ? (relUsed === 'top' ? t('Heaviest set as a share of body weight, per workout') : t('Estimated 1RM as a share of body weight, per workout')) : onMax ? t('Most reps in a Max set per workout') : onEff ? t('Average effort per workout') : onE1 ? t('Estimated 1RM per workout') : curCardio ? t('Top speed per workout') : curTimed ? t('Longest hold per workout') : curDistance ? t('Longest distance per workout') : repsOnly ? t('Most reps in a set per workout') : t('Best set weight per workout')}</span>
          {onRel ? <> · {t('Best:')}{' '}<b>{fmtNum(Math.max(0, ...relPts.map(p => p.y * 100)))} % BW</b></>
            : onMax ? <> · {t('Best:')}{' '}<b>{maxBest} {t('reps')}</b></>
            : onEff || onSets ? '' : <> · {t('Best:')}{' '}<b>{fmtNum(onE1 ? e1Best.est : exBest)} {onE1 ? XS.unit : exUnit}</b></>}
        </div>
        {onRel && !rangeTooShort && (() => {
          const inRange = relPts.filter(p => p.t >= exFrom)
          const first = inRange[0], last = inRange[inRange.length - 1]
          return <div className="small dim ex-note">
            {t('Body weight over this period: {0} → {1}. Bodyweight and assisted exercises count your body weight as part of the load.', fmtNum(first.bw) + ' ' + XS.unit, fmtNum(last.bw) + ' ' + XS.unit)}
          </div>
        })()}
        {onSets && (perSet.drop || perSet.hidden > 0) && <div className="small dim ex-note">
          {perSet.drop && t('Where you most often drop off: set {0} ({1} of {2} workouts)', perSet.drop.n, perSet.drop.count, perSet.drop.of)}
          {perSet.drop && perSet.hidden > 0 ? ' · ' : ''}
          {perSet.hidden > 0 && t('Only the first {0} sets are drawn.', perSet.ns.length)}
        </div>}
        {onE1 && <div className="small dim ex-note">
          {t('Best estimate from {0} on {1}. An estimate, not a tested max.', isoRun(fmtNum(e1Best.w) + ' ' + XS.unit + ' × ' + e1Best.r), fmtDate(e1Best.d, true))}
        </div>}
        {!onEff && !onE1 && !onMax && !onSets && !onRel && showEff && <div className="small dim ex-note">
          {t('A fuller dot means less left in the tank. The same weight at a lower {0} is progress the line alone doesn’t show.', hd)}
        </div>}
        <div className="ex-days" data-ex-days>{exList.map((p, i) => {
          const top = topSetOf(p.sets)
          const rir = top && effortOn ? rirOf(top) : null
          return <div key={i} className="ex-day" {...tappable(() => exerciseHistorySheet(curEx))}>
            <span className="ex-day-d">{fmtDate(p.d, true)}</span>
            <span className="ex-day-s">{top ? setLabel(curEx, strip(top), curDistance ? { ...(p.target || {}), mUnit: curLen } : p.target, speedUnit) : ''}</span>
            <span className="ex-day-e">{rir != null && <span className="ex-eff" style={{ '--m': 1 - Math.min(4, Math.max(0, rir)) / 4 }}>{hd} {fmtNum(toScale(kind, rir))}</span>}</span>
          </div>
        })}</div>
        </>}
      </> : <div className="muted small">{t('Finish your first workout and your progress curves will show up here.')}</div>}
    </div>
    </section>

    <details className="iv-stats-more" open={moreOpen}
      onToggle={e => useUI.setState({ statsMoreOpen: e.currentTarget.open })}>
      <summary>{t('More')}</summary>
      <div className="iv-stats-more-body">
        <div className="iv-stats-report"><Button variant="tinted" icon="note" onClick={reportSheet}>{t('Performance report')}</Button></div>
    {/* The page in four parts (redesign 1.4.5, P5), each with its own heading, and a sticky index
        that jumps to them and follows the scroll. It is still one page: every card is where a
        scroll finds it. /stats?section=lifts (and body, effort) opens on that part. */}
    <StatsIndex sections={sections} entryKey={entryKey} />

    {(workouts.length > 0 || Object.keys(loadOfWeeklyPlan(S)).length > 0) && <MusclesCard S={S} training={training} planFocus={planFocus} />}
    {/* Beginner to Elite for the main lifts (lib/strength-level.js); hidden without a weigh-in. */}
    {workouts.length > 0 && on('strength') && <StrengthLevelsCard S={S} />}
    {/* Lifts stuck at one weight for three sessions or more (O13, lib/plateaus.js); hidden without any. */}
    {workouts.length > 0 && <PlateausCard S={S} />}
    {!effortOn && timeCard && <ExerciseTimeCard S={S} />}
    <section className="stats-sect" id="stats-overview" data-stats-sect="overview" aria-label={t('Overview')}>
    {/* The headline numbers as one divided card: three across, the lifetime total under them at
        full width (a few hundred sessions make a long number). The week streak is not a tile any
        more: it is the card right below, once. */}
    <div className={'kpis' + (bodyOn ? '' : ' two')} data-tour="stats-tiles">
      <div className="tile"><div className="l">{t('Workouts')}</div><div className="v">{workouts.length}</div></div>
      <div className="tile"><div className="l">{t('This month')}</div><div className="v">{monthW}</div></div>
      {bodyOn && <div className="tile"><div className="l">{t('Weight 30d')}</div><div className="v" style={{ color: bwDelta30 === null ? 'inherit' : bwDeltaColor(bwDelta30, (lastBW(S) || {}).w || 0, true) }}>{bwDelta30 === null ? '–' : (bwDelta30 > 0 ? '+' : '') + fmtNum(bwDelta30) + ' ' + S.unit}</div></div>}
      {/* Everything ever lifted (Discord): imports included, warm-ups only when the profile
          counts them (#719). */}
      {/* With the rest of the all-time sums under it (Discord, 10-22), and a size to picture. */}
      {(lifetime > 0 || excluded.sets > 0 || excluded.volume > 0) && <div className="tile wide" data-lifetime-volume><SeasonDeco spot="stats-tile" /><div className="l">{t('Lifted in total')}</div><div className="v">{fmtVol(Math.round(lifetime), S.unit)}</div>
        <div className="small muted lifetime-sub" data-lifetime-totals>{[tn('{0} workout', '{0} workouts', totals.workouts), tn('{0} set', '{0} sets', totals.sets), ...(totals.hours >= 1 ? [t('{0} h', fmtNum(Math.round(totals.hours)))] : [])].join(' · ')}</div>
        {(excluded.sets > 0 || excluded.volume > 0) && <div className="small dim" data-stats-excluded>{leftOutLine(excluded)}</div>}
        {likeness && <div className="small lifetime-like">{likeness}</div>}
      </div>}
    </div>

    {workouts.length > 0 && motivationOn && <StreakCard info={streak} onHelp={() => calendarSheet(undefined, { help: true })} />}
    {/* A letter per window against the week plan (N12, lib/consistency-grade.js). */}
    {workouts.length > 0 && motivationOn && <ConsistencyCard S={S} />}
    {/* The month's challenges and the trophy shelf (lib/challenges.js), folded to one line. */}
    {workouts.length > 0 && motivationOn && <ChallengesStatsCard S={S} />}
    {/* Daily form (v1.4.5): vitals from the phone's health store and what the check-ins say. */}
    {on('health') && <DailyFormCard S={S} />}
    {/* Cardio minutes a week, with a goal if you set one (D#84). */}
    {workouts.length > 0 && <CardioWeekCard S={S} />}
    {/* Your own goals for a month or a year (R3, lib/period-goals.js). */}
    {workouts.length > 0 && <PeriodGoalsCard S={S} />}
    {/* Workouts by start hour and part of the day (R2), once five have a start time. */}
    <TimeOfDayCard S={S} />

    <div className="card">
      <SeasonDeco spot="stats-heatmap" />
      <h2>{t('Activity (last 12 months)')}</h2>
      <Heatmap
        S={S}
        metric={S.heatmapMetric === 'vol' ? 'vol' : 'time'}
        onMetricChange={metric => useStore.getState().update(s => { s.heatmapMetric = metric })}
        onDay={iso => { const ws = workouts.filter(w => workoutDay(w) === iso); if (ws.length === 1) workoutDetailSheet(ws[0]); else if (ws.length) calendarSheet(iso); else dayOverrideSheet(iso) }}
      />
    </div>

    {workouts.length > 0 && <>
      <div className="row between stats-list-h">
        <h4 className="sec" style={{ margin: 0 }}>{t('Recent workouts')}</h4>
        <Button size="sm" variant="ghost" trailingIcon="chevronRight" onClick={() => nav('/history')}>{t('All')} {workouts.length}</Button>
      </div>
      <div className="list">{recent.map(w => {
        // A workout that lost sets or volume to the exclusion says so beside its row, whatever
        // it kept: the numbers here differ from History's for that workout.
        const logged = raw.workouts.find(x => x.id === w.id)
        const lost = logged ? excludedTotals(raw, [logged]) : null
        return <Fragment key={w.id}>
          <WorkoutRow w={w} onClick={() => workoutDetailSheet(w)} />
          {lost && (lost.setsAll > 0 || lost.volume > 0) && <div className="small dim" data-stats-row-excluded style={{ margin: '2px 0 8px' }}>{leftOutLine(lost, lost.setsAll)}</div>}
        </Fragment>
      })}</div>
    </>}

    </section>

    {hasEffortSect && <section className="stats-sect" id="stats-effort" data-stats-sect="effort" aria-labelledby="stats-h-effort">
      <h2 className="stats-sect-h" id="stats-h-effort">{t('Effort')}</h2>
    {effortCard && <EffortCard S={S} />}
    {timeCard && <ExerciseTimeCard S={S} />}
    </section>}
    </div>
    </details>
  </div>
}
