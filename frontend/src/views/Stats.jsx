import { useEffect, useMemo, useRef, useState } from 'react'
import { scrollToTop } from '../lib/scroll-top.js'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { countedS } from '../lib/counted-log.js'
import { dayPhotosOf, serverTakesDayPhotos } from '../lib/day-photos.js'
import { EXIDX, matchExercise, betterWeight, isAssisted } from '../lib/exercises.ts'
import { lastBW, setLabel, modeOf, effortOf, entriesForExercise, metricModeForEntry, bestWeightForEntry, completedRepsOf, workoutDay, workoutAt, lifetimeVolume } from '../lib/history.ts'
import { fmtNum, fmtDate, fmtVol, fmtDur, todayISO, isoOf, weekKey, weekStartOf, exerciseNameText, setCount, rangeLabel } from '../lib/format.ts'
import { entryTimes, exerciseTimeRows } from '../lib/exercise-time.js'
import { speedUnitOf, speedLabel, toSpeed } from '../lib/speed.js'
import { t, tn, exerciseNameFor, exerciseNameClass, useLang, getWordsVersion } from '../lib/i18n.js'
import { exerciseCurrents, metricDataOf } from '../lib/exercise-current.ts'
import { Arranged, CustomizeLink } from '../components/PageLayout.jsx'
import { calmStats, statsCardDue } from '../lib/calm-home.ts'
import CardHead from '../components/CardHead.jsx'
import { arrange, groupHidden, linkShown, sortSections } from '../lib/page-layout.js'
import { nameIn } from '../lib/a11y-name.js'
import { lifetimeTotals, likenessOf } from '../lib/lifetime.js'
import { LB_KG } from '../lib/units.js'
import CardioWeekCard from '../components/CardioWeek.jsx'
import { bwSheet, goalSheet, calendarSheet, dayOverrideSheet, workoutDetailSheet, exerciseHistorySheet, WorkoutRow, bwDeltaColor, weighInsSheet, starterPlanSheet } from '../sheets.jsx'
import LineChart from '../components/LineChart.jsx'
import WeightRate from '../components/WeightRate.jsx'
import Heatmap from '../components/Heatmap.jsx'
import { SeasonDeco } from '../components/Seasonal.jsx'
import Icon from '../components/Icon.jsx'
import { StreakCard } from '../components/Streak.jsx'
import { ChallengesStatsCard } from '../components/Challenges.jsx'
import { wrappedYears } from '../lib/wrapped.js'
import { openWrapped, openMonthStory } from '../lib/wrapped-ui.js'
import { useStatsPick } from '../lib/stats-pick.ts'
import DailyFormCard from '../components/DailyFormCard.jsx'
import { offeredMonth, monthLabel } from '../lib/month-story.js'
import { streakInfo } from '../lib/streak.ts'
import { reportSheet } from '../components/ReportSheet.jsx'
import { muscleTargetsSheet } from '../components/WeeklySets.jsx'
import { TARGET_MUSCLES, targetOf, statusOf } from '../lib/muscle-targets.js'
import { BarRow, StackBar, ChartLegend } from '../components/StatBars.jsx'
import RecordsCard from '../components/Records.jsx'
import { liftRecords } from '../lib/lift-records.ts'
import { StrengthLevelsCard } from '../components/StrengthLevel.jsx'
import { strengthLevels } from '../lib/strength-level.js'
import BodyMap, { BodyMapLegend } from '../components/BodyMap.jsx'
import { loadOfWeeklyPlan, loadOfWorkouts, muscleBalanceWindow, rankOf, MUSCLES, MUSCLE_NAME, musclesOf } from '../lib/muscles.ts'
import { fatigueOf, strengthOf, STRENGTH_FLOOR, LB_TO_KG } from '../lib/recovery.ts'
import { strengthExerciseRowsForMuscle } from '../lib/strength-exercises.js'
import { fatigueStateOf, fatigueRecoveryMs, fmtRecoveryIn, recoveryEtas, fmtRecoveryShort, fmtReadyAt } from '../lib/recovery-view.js'
import { useGymPlace } from '../components/GymPlaces.jsx'
import { e1rmSeries, best1RM, formulaOf, e1rmSpread } from '../lib/onerm.ts'
import { currentDbLoad } from '../lib/dumbbells.ts'
import { maxRepsSeries } from '../lib/pyramid.js'
import { weighInAt } from '../lib/bodyweight.js'
import { perSetSessions, perSetLines, dropOffSet } from '../lib/per-set.js'
import { relativeSeries } from '../lib/relative-strength.js'
import {
  hasEffort, hasEstimableEffort, displayScale, scaleName, toScale, avgRir, effortSummary, effortWeeks,
  effortHistogram, isHardSet, HARD_RIR, rirOf, readsRatingsOnly
} from '../lib/effort.ts'
import { anchorsForWindow, resolveSetRir } from '../lib/recovery.ts'
import { Button, Segmented, SelectRow, MultiSelectRow, Row, MenuButton } from '../components/ui.jsx'
import { keyLiftsOf, keyLiftsFirst, toggleKeyLift, setKeyLifts, KEY_LIFTS_MAX } from '../lib/key-lifts.ts'
import { tappable } from '../lib/use-sheet-keyboard.js'
import { isWarmupRow } from '../lib/workout-model.ts'
import { exView, exUnitOf, shownWeight } from '../lib/ex-unit.js'
import { isOn } from '../lib/modules.js'
import { activityStimuli } from '../lib/activities.js'
import { isoRun, ltrRun } from '../lib/bidi.js'

// Set 1 to 5 on the per-set chart — system colours, so each line keeps its hue in dark mode.
const SET_COLORS = ['var(--blue)', 'var(--green)', 'var(--orange)', 'var(--purple)', 'var(--pink)']

// The date range buttons under Body weight, and since issue #511 under Exercise progress too.
// In days, 0 = everything; a function because the labels follow the current language.
const rangeOptions = () => [{ value: 30, label: rangeLabel(1, 'month') }, { value: 90, label: rangeLabel(3, 'month') }, { value: 365, label: rangeLabel(1, 'year') }, { value: 0, label: t('All') }]
// Where a range starts, in ms. Worked out once per pick rather than from each render's clock, so
// the memoised chart arrays below keep their identity (LineChart drops its hover on a new one).
const rangeStart = days => (days ? Date.now() - days * 86400000 : 0)
// The two lists that read every set of every lift, kept for as long as the profile stands: every
// change makes a new one, so coming back to Stats from another tab works neither out again.
const standing = new WeakMap()
const keptFor = (profile, key, make) => {
  if (!standing.has(profile)) standing.set(profile, new Map())
  const m = standing.get(profile)
  if (!m.has(key)) m.set(key, make())
  return m.get(key)
}
// Recent workouts right under the numbers: three, then History has them all.
const RECENT_ROWS = 3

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
   balance", "Sets per muscle this week", weekly volume). The map on top, then one bar per
   main muscle against its target range (lib/muscle-targets.js): Completed counts the sets you did
   (a week, or the weekly average of a longer window), Planned the sets your plan programs in a
   week. This week's plan rides along on the Completed bars as a tick, so the old "11/11 · 100%"
   is still there to read. Fatigue and Strength stay one tap away in the same card. */
function MusclesCard({ S, planFocus = false }) {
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
  const lang = getWordsVersion()
  const workouts = S.workouts
  const bodyweightKg = useMemo(() => profileBodyweightKg(S), [S.bodyweight, S.unit])
  // Runs and matches (lib/activities.js) load the muscles they use, next to the workouts.
  const fatigue = useMemo(() => fatigueOf(workouts, now, { bodyweightKg, unit: S.unit, exGym: S.exGym, activities: activityStimuli(S, now) }), [workouts, S.exGym, now, bodyweightKg, S.unit, S.activities, S.activityRecovery]) // eslint-disable-line react-hooks/exhaustive-deps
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
  const rated = inWin.some(w => w.entries.some(e => e.sets.some(s => s.done && isHardSet(s))))
  const on = !planned && !weekly && hard && rated
  const done = loadOfWorkouts(inWin, on ? isHardSet : null)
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
    const label = [name + ': ' + setCount(r.v)]
    if (r.range) label.push(t('Target range') + ' ' + r.range[0] + '–' + r.range[1], SET_STATUS[status]())
    if (r.plan != null) label.push(t('Planned') + ' ' + setCount(r.plan))
    return <BarRow key={r.m} data-muscle-volume={r.m} className={sel === r.m ? 'on' : ''}
      label={name} tone={status || 'neutral'} fill={r.v / top}
      band={r.range ? [r.range[0] / top, r.range[1] / top] : null}
      tick={r.plan > 0 ? r.plan / top : null}
      value={<><b>{fmtNum(r.v)}</b>{r.range && <span className="sbar-of"> / {r.range[0]}–{r.range[1]}</span>}</>}
      ariaLabel={label.join(', ')} />
  }
  const periodOpts = [{ value: 7, label: t('Week') }, { value: 30, label: rangeLabel(30, 'day') }, { value: 90, label: rangeLabel(90, 'day') }, { value: 0, label: t('All') }]

  return <div className="card muscles-card" id="weekly-volume" data-muscles>
    <h2>{t('Muscles')}</h2>
    <Segmented className="seg-range" of={t('Muscles')} value={view} onChange={v => { setView(v); setMore(false) }}
      options={[{ value: 'sets', label: t('Sets') }, { value: 'fatigue', label: t('Fatigue') }, { value: 'strength', label: t('Strength') }]} />
    {view === 'sets' ? <div data-weekly-volume-comparison data-mode={mode} data-week={weekly && !planned ? selectedWeek : undefined}>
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
            <span className="small">{t('Week of {0}', fmtDate(selectedWeek))}</span>
            <button className="iconbtn sm" aria-label={t('Next week')} disabled={weekOffset === 0}
              onClick={() => { setWeekOffset(offset => Math.min(0, offset + 1)); reset() }}><Icon name="chevronRight" /></button>
          </div>
          : <div className="mus-cap row between">
            <span className="small dim">{on ? t('by hard sets') : t('Average sets a week')}</span>
            {rated && <Button size="sm" icon="gauge" aria-pressed={on} className={on ? 'mus-hard on' : 'mus-hard'}
              onClick={() => { setHard(h => !h); setSel(null) }}>{on ? t('Hard') : t('All')}</Button>}
          </div>}
      <BodyMap className="tappable" load={planned ? plan : done} body={S.body} selected={sel} onMuscle={toggleSel} />
      <BodyMapLegend />
      {empty
        ? <div className="muted small">{planned ? t('No muscle volume planned.') : t('No workouts in this period yet.')}</div>
        : <>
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
          <span>{on ? t('No hard sets in this period') : t('Not trained in this period')}</span>
          <span className="mus-miss-n">{missed.length}</span>
          <Icon name={missOpen ? 'chevronUp' : 'chevronDown'} className="chev" />
        </button>
        {missOpen && <div className="mchips">{missed.map(m => <button type="button" key={m} className="mchip miss" data-muscle={m}
          aria-label={t('Exercises for {0}', t(MUSCLE_NAME[m]))} onClick={() => openMuscle(m)}>{t(MUSCLE_NAME[m])}</button>)}</div>}
      </>}
    </div> : view === 'fatigue' ? <>
      <BodyMap className="tappable hm-fatigue" load={fatigue} thresholds={FATIGUE_LEVELS} body={S.body} selected={sel} onMuscle={toggleSel} />
      <FatigueLegend />
      <div className="muted small" style={{ marginTop: 10 }}>{t('Fatigue shows how recently each muscle was trained. High means rest.')}</div>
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
      {sel && <div className="fdetail" style={{ borderTop: 'var(--hair) solid var(--sep)', marginTop: 4, paddingTop: 10 }}>
        <div className="fname"><b>{t(MUSCLE_NAME[sel])}</b></div>
        <FatigueBar value={selFatigue} />
        {selRecovery.toRecoveringMs != null && <div className="small dim" style={{ marginTop: 6 }}>{t('Recovering {0}', fmtRecoveryIn(selRecovery.toRecoveringMs))}</div>}
        {selRecovery.toReadyMs != null && <div className="small dim">{t('Ready {0}', fmtRecoveryIn(selRecovery.toReadyMs))} ({fmtReadyAt(now + selRecovery.toReadyMs, now)})</div>}
      </div>}
    </> : <>
      <BodyMap className="tappable hm-strength" load={strength} thresholds={STRENGTH_LEVELS} body={S.body} selected={sel} onMuscle={toggleSel} />
      <StrengthLegend />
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
              <span className="sbar-l2">{t('Est. 1RM')}: {fmtNum(row.est)} {S.unit}{row.spread && <span className="e1-range"> ({isoRun(fmtNum(row.spread.low) + '–' + fmtNum(row.spread.high))})</span>} · {fmtDate(row.estDate, true)}</span>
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
      value={<>{sets90 ? <b>{setCount(sets90)}</b> : strengthHint(slug)}{sets90 ? <span className="sbar-l2">{strengthHint(slug)}</span> : null}</>} />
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
  const opts = useMemo(() => ({ unit: S.unit, bodyweightKg: profileBodyweightKg(S), exGym: S.exGym }), [S.unit, S.bodyweight, S.exGym])
  // The summary, the weekly curve and the histogram each walk the same sets; a set's reading
  // depends only on the anchors and options, so it is worked out once per set, not three times.
  // The anchors only when the first estimate asks: a period read from its ratings needs none.
  const resolve = useMemo(() => {
    const seen = new WeakMap()
    let anchors = null
    return (s, w, e) => {
      if (seen.has(s)) return seen.get(s)
      anchors ||= anchorsForWindow(S.workouts, win, opts)
      const r = resolveSetRir(s, s, e, w, anchors.get(w), opts)
      seen.set(s, r)
      return r
    }
  }, [S.workouts, win, opts])
  // With enough real ratings in the period the card is those ratings alone; the estimate only
  // stands in for a history with too few, and says what it is (lib/effort.js readsRatingsOnly).
  const enoughRated = readsRatingsOnly(S, win)
  const read = enoughRated ? rirOf : resolve
  const sum = effortSummary(S, win, read)
  const weeks = effortWeeks(S, win, read)
  const hist = effortHistogram(S, win, read)
  const estimated = !enoughRated && sum.est > 0
  // The week's set count rides along in the tooltip, because the pair is the reading:
  // volume up with effort up is fatigue piling up, volume up with effort flat is adaptation.
  const pts = weeks.map(w => ({ t: w.t, y: toScale(kind, w.rir), note: setCount(w.sets) }))
  // Bins run hardest-first in both scales: RIR 0 and RPE 10 are the same set.
  const binLabel = b => kind === 'rpe' ? (b.tail ? '≤ 6' : String(10 - b.rir)) : (b.tail ? b.rir + '+' : String(b.rir))
  const parts = hist.map((b, i) => b.rir <= HARD_RIR
    ? { key: b.rir, label: hd + ' ' + binLabel(b), n: b.n, share: b.pct || 0, color: 'var(--gold-ink)', opacity: EFFORT_RAMP[Math.min(i, 3)] }
    : { key: b.rir, label: hd + ' ' + binLabel(b), n: b.n, share: b.pct || 0, color: 'var(--label-3)' })

  return <div className="card effort-card">
    <h2>{t('Effort')} <span className="dim">· {t('how close to failure')}{estimated ? ' · ' + t('estimated') : ''}</span></h2>
    <Segmented className="seg-range" of={t('Effort')} value={win} onChange={setWin}
      options={[{ value: 30, label: rangeLabel(30, 'day') }, { value: 90, label: rangeLabel(90, 'day') }, { value: 365, label: rangeLabel(1, 'year') }, { value: 0, label: t('All') }]} />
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
      {estimated && <div className="small dim effort-est" data-effort-estimated>
        {t('Estimated from your weights, taking your best set of the last 90 days as all-out. Rate a few sets and this turns into the real thing.')}
      </div>}
      {effortOf(S) === 'none' && <div className="small effort-off">
        {t('Effort per set is off. Turn it on in Settings → Workout to keep rating.')}
      </div>}
      {pts.length > 1 && <>
        <h4 className="sec">{t('Week by week')}</h4>
        {/* Harder is up on either scale, and the axis says so in words: an RIR axis counts down
            as the sets get harder, so its 0 sits at the top. */}
        <div className="chart"><LineChart points={pts} h={140} unit={hd} color="var(--gold-ink)" invert={kind === 'rir'}
          yHint={{ hi: t('Harder') }} tickPrefix={hd + ' '} ariaLabel={t('Week by week')} /></div>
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

// The sticky index over Stats (redesign 1.4.5, P5): Overview, Body, Lifts and, when there is any,
// Effort. A tap scrolls to that part and puts it in the address (#/stats?section=lifts, so the
// part can be linked and comes back on reload); scrolling moves the highlight along. The address
// is rewritten with replaceState, not a router navigation, so the app's own scroll restore for a
// route change never fights the scroll the tap just started.
const sectionOfHash = () => (/[?&]section=([a-z]+)/.exec(typeof window === 'undefined' ? '' : window.location.hash || '') || [])[1] || ''
export function StatsIndex({ sections }) {
  const asked = sectionOfHash()
  // The first part is the top of the page, whichever it is (Customize can move them, #1833).
  const first = sections[0]?.value
  const orderKey = sections.map(x => x.value).join(',')
  const [cur, setCur] = useState(sections.some(x => x.value === asked) ? asked : first)
  const quietUntil = useRef(0)   // the scroll a tap started is not the reader's: hold the spy
  const go = (v, smooth = true) => {
    setCur(v)
    quietUntil.current = Date.now() + 900
    const behavior = smooth ? 'smooth' : 'auto'
    // The same way up as the back-to-top button: a glide WebKit drops is finished as a jump.
    if (v === first) { if (smooth) scrollToTop(); else window.scrollTo?.({ top: 0, behavior }) }
    else document.getElementById('stats-' + v)?.scrollIntoView?.({ block: 'start', behavior })
    try {
      const base = (window.location.hash || '#/stats').split('?')[0]
      window.history.replaceState(window.history.state, '', base + (v === first ? '' : '?section=' + v))
    } catch { /* a sandboxed frame: the scroll is what matters */ }
  }
  useEffect(() => {
    if (!asked || asked === first || !sections.some(x => x.value === asked)) return
    // Once now, and once more when the cards above have drawn their charts and grown: the first
    // jump alone landed a screen short. Not again if the reader has started scrolling by then.
    const frame = window.requestAnimationFrame(() => go(asked, false))
    let moved = false
    const mark = () => { moved = true }
    window.addEventListener('touchstart', mark, { passive: true, once: true })
    window.addEventListener('wheel', mark, { passive: true, once: true })
    const settle = window.setTimeout(() => { if (!moved) go(asked, false) }, 450)
    return () => { window.cancelAnimationFrame(frame); window.clearTimeout(settle); window.removeEventListener('touchstart', mark); window.removeEventListener('wheel', mark) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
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
      let on = first
      for (const x of sections) {
        const el = document.getElementById('stats-' + x.value)
        if (el && el.getBoundingClientRect().top <= line) on = x.value
      }
      // the last part may be too short to reach the line: at the very bottom it is the one read
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) on = sections[sections.length - 1].value
      setCur(c => (c === on ? c : on))
    }
    const onScroll = () => { if (!raf) raf = window.requestAnimationFrame(spy) }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { window.removeEventListener('scroll', onScroll); if (raf) window.cancelAnimationFrame(raf) }
  }, [orderKey]) // eslint-disable-line react-hooks/exhaustive-deps
  return <nav className="stats-index" aria-label={t('Stats')}>
    {/* Long translated labels ("Упражнения", "Übungen", …) must not be squeezed into equal
        fifths: each tab keeps its label width and the row scrolls sideways on a narrow phone. */}
    <Segmented className="stats-index-seg seg-scroll" value={sections.some(x => x.value === cur) ? cur : first} onChange={v => go(v)} options={sections} />
  </nav>
}

// Stats before the first workout of a new profile (lib/calm-home.ts calmStats): what will be here, when
// it comes, and the way to the first of it. The cards themselves wait until they have something to say.
function StatsWelcome({ S, weight }) {
  const nav = useNavigate()
  const plan = S.routines.length > 0 || S.active
  return <div className="card stats-soon" data-stats-soon data-tour="stats-tiles">
    <CardHead icon="chartLine" title={t('Your numbers will live here')} sub={t('Empty charts are dull, so they wait until you have trained.')} />
    <ul>
      <li><Icon name="calendar" /><span><b>{t('After your first workout')}</b>{t('Totals, your activity and the muscles you trained')}</span></li>
      <li><Icon name="chartLine" /><span><b>{t('From the second one on')}</b>{t('A curve for every lift you repeat')}</span></li>
      {weight && <li><Icon name="scale" /><span><b>{t('Once you step on the scale')}</b>{t('Your body weight over time')}</span>
        <Button size="sm" icon="plus" aria-label={nameIn(t('Body weight'), t('Log'))} onClick={() => bwSheet()}>{t('Log')}</Button></li>}
    </ul>
    {plan ? <Button variant="primary" icon="play" onClick={() => nav('/workout')}>{t(S.active ? 'Resume workout' : 'Start workout')}</Button>
      : <Button variant="primary" icon="clipboard" onClick={starterPlanSheet}>{t('Pick a starter plan')}</Button>}
  </div>
}

export default function Stats() {
  const nav = useNavigate()
  useLang()                         // drawn again when a language pack lands
  const words = getWordsVersion()
  const today = todayISO()
  // Exercises kept out of progression are kept out of the statistics too (lib/counted-log.js).
  // What only says you trained that day, the Activity heatmap by time and Recent workouts, reads
  // the log as it is, like History and the calendar: a workout kept out of progression was still
  // a workout (Discord 2026-11-22: it vanished from both).
  const logS = useStore(s => s.S)
  const S = countedS(logS)
  const logged = logS.workouts || []
  const photoUser = useStore(s => s.user)
  const photoConfig = useStore(s => s.config)
  const [range, setRange] = useState(90)
  // /stats?focus=weekly-volume (Plan had a row for it until 1.4.9) lands here: the Muscles card
  // opens on Planned and scrolls into view. The router is a HashRouter, so the query sits in the
  // hash; the scroll waits a frame for the page's own scroll-to-top on navigation to happen first.
  const [planFocus] = useState(() => /[?&]focus=weekly-volume\b/.test(typeof window === 'undefined' ? '' : window.location.hash || ''))
  useEffect(() => {
    if (!planFocus) return
    const frame = window.requestAnimationFrame(() => document.getElementById('weekly-volume')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }))
    return () => window.cancelAnimationFrame(frame)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Which exercise, chart and period the Exercise progress card shows. Held outside the screen
  // (lib/stats-pick.ts) so they survive leaving Stats and coming back.
  const exId = useStatsPick(s => s.id)
  const exMetric = useStatsPick(s => s.metric)
  // What the Body weight view measures the lift by: 'e1rm' (default) or the heaviest set.
  const relBasis = useStatsPick(s => s.basis)
  // Exercise progress over a date range (issue #511), All by default. Only the chart follows it:
  // "Best:" and the recent sessions under it stay all-time.
  const exRange = useStatsPick(s => s.range)
  const pickEx = useStatsPick(s => s.pick)
  const setExId = id => pickEx({ id })
  const setExMetric = metric => pickEx({ metric })
  const setRelBasis = basis => pickEx({ basis })
  const setExRange = range => pickEx({ range })
  const exFrom = useMemo(() => rangeStart(exRange), [exRange])
  const inExRange = p => p.t >= exFrom
  const now = Date.now()
  const kind = useMemo(() => displayScale(S), [logS]) // eslint-disable-line react-hooks/exhaustive-deps
  const hd = scaleName(kind)
  // Settings → Modules (lib/modules.js): a module switched off takes its parts of Stats with it.
  const on = id => isOn(S, id)
  const effortOn = on('effort'), bodyOn = on('body'), motivationOn = on('motivation')

  const bwPts = S.bodyweight.filter(b => range === 0 || weighInAt(b) > now - range * 86400000)
    .map(b => ({ t: weighInAt(b), y: b.w, d: b.d }))
  const bw30 = S.bodyweight.filter(b => weighInAt(b) > now - 30 * 86400000)
  const bwDelta30 = bw30.length > 1 ? bw30[bw30.length - 1].w - bw30[0].w : null
  const workouts = S.workouts
  // What walks the whole log is kept until the profile, the words or the day change. The profile as
  // a whole on purpose, not a list of the fields each sum happens to read: every change makes a new
  // one (store/useStore.js update), so a tap on a range draws no old number and works nothing out
  // again. `S` is made from `logS` and changes with it. (@cubetes had the idea and a first
  // version in #2149.)
  const { monthW, lifetime, totals, streak } = useMemo(() => ({
    monthW: workouts.filter(w => workoutDay(w)?.slice(0, 7) === today.slice(0, 7)).length,
    lifetime: lifetimeVolume(S),
    totals: lifetimeTotals(S),
    // The streak with its best run, freezes and badges (lib/streak.js).
    streak: streakInfo(logS, today),
  }), [logS, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const likeness = likenessOf(S.unit === 'lb' ? lifetime * LB_KG : lifetime)

  // Cardio is charted and ranked in the profile's speed unit; the sets keep km/h (lib/speed.js).
  const speedUnit = speedUnitOf(S)
  // Every logged exercise with its oldest entry, and what it stands at now (lib/exercise-current.ts).
  const { first: firstEntry, current: currents } = useMemo(() => exerciseCurrents(S, speedUnit), [logS]) // eslint-disable-line react-hooks/exhaustive-deps
  const entryOf = id => firstEntry.get(id)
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
  const currentOf = id => {
    const c = currents.get(id)
    if (!c) return { mx: 0, unit: S.unit }
    // Sorted by the stored weight, labelled in the exercise's own unit (#657).
    if (c.of === 'load') return { mx: c.mx, shown: shownWeight(S, id, c.mx), unit: exUnitOf(S, id) }
    return { mx: c.mx, unit: c.of === 'cardio' ? speedLabel(speedUnit) : c.of === 'distance' ? 'm' : c.of === 'time' ? 's' : t('reps') }
  }
  const { exHist, exCurrent } = useMemo(() => {
    const ids = [...firstEntry.keys()].filter(id => EXIDX[id] || nameOf(id) !== id)
    const now = Object.fromEntries(ids.map(id => [id, currentOf(id)]))
    ids.sort((a, b) => now[b].mx - now[a].mx || nameOf(a).localeCompare(nameOf(b)))
    return { exHist: ids, exCurrent: now }
  }, [logS, words]) // eslint-disable-line react-hooks/exhaustive-deps
  // Your key lifts (lib/key-lifts.ts) lead the list and the card opens on the first of them;
  // without any it opens on the heaviest, as it always did.
  const keyLifts = keyLiftsOf(S).filter(id => exHist.includes(id))
  const exOrder = keyLiftsFirst(exHist, keyLifts)
  const curEx = exId && exHist.includes(exId) ? exId : exOrder[0] || null
  const exLabel = id => (EXIDX[id] ? exerciseNameText(EXIDX[id]) : nameOf(id))
  const exSearch = {
    placeholder: t('Search…'),
    label: t('Search…'),
    emptyLabel: t('No match'),
    match: (option, query) => matchExercise(matcherOf(option.value), query),
  }
  const toggleKey = id => useStore.getState().update(s => { setKeyLifts(s, toggleKeyLift(keyLiftsOf(s), id)) })
  // A completed reps work row is authoritative for strength metrics, even when the parent
  // target also contains timed/cardio work. Entries without reps rows use their selected mode.
  // The chosen exercise is charted in its own weight unit when it has one (#657, lib/ex-unit.js):
  // its history read as it sees it. The tiles and totals above stay in the profile's unit.
  // One kept per gym is charted a gym at a time (components/GymPlaces.jsx).
  const { S: XS, chooser: placeChips } = useGymPlace(exView(S, curEx), curEx)
  const xw = XS.workouts
  // Dumbbell weights are read in the exercise's current meaning (lib/dumbbells.js), so the
  // chart and its best compare like with like across a switch between per bell and total.
  const meant = useMemo(() => (curEx ? currentDbLoad(S, curEx) : null), [logS, curEx]) // eslint-disable-line react-hooks/exhaustive-deps
  const curMode = useMemo(() => curEx ? (() => {
    for (let i = xw.length - 1; i >= 0; i--) {
      const data = metricDataOf(xw[i], curEx, meant)
      if (data.mode) return data.mode
      const entries = entriesForExercise(xw[i], curEx)
      for (let j = entries.length - 1; j >= 0; j--) {
        const mode = metricModeForEntry(entries[j])
        if (mode) return mode
      }
    }
    return modeOf({ id: curEx })
  })() : 'reps', [logS, curEx, xw]) // eslint-disable-line react-hooks/exhaustive-deps
  const curCardio = curMode === 'cardio'
  const curTimed = curMode === 'time'
  // A sprint, or anything else done over a distance and never with a weight: its progress is the
  // metres, as a pull-up's is the reps (repsOnly below). A loaded carry is charted by its weight.
  const curDistance = useMemo(() => curMode === 'distance' && !xw.some(w =>
    entriesForExercise(w, curEx).some(en => bestWeightForEntry(en) > 0)), [logS, curEx, xw]) // eslint-disable-line react-hooks/exhaustive-deps
  // A pull-up or a push-up carries no weight, so its "best weight" is 0 — and dropping every
  // zero point left the card reading "No data yet" for exercises with a full history behind
  // them (issue #5). When nothing in an exercise's history was ever loaded, the progress IS
  // the rep count, so plot that. Add a weighted set later and it switches back to weight on
  // its own, which is also the honest reading: that is when load became the thing improving.
  const repsOnly = useMemo(() => curEx && curMode === 'reps' && !xw.some(w =>
    entriesForExercise(w, curEx).some(en => bestWeightForEntry(en) > 0)), [logS, curEx, xw]) // eslint-disable-line react-hooks/exhaustive-deps
  const metric = s => curCardio ? toSpeed(s.speed || 0, speedUnit) : curTimed ? (s.sec || 0) : curDistance ? (s.m || 0) : (s.w || 0)
  const exUnit = curCardio ? speedLabel(speedUnit) : curTimed ? 's' : curDistance ? 'm' : repsOnly ? t('reps') : XS.unit
  const { exPts, exBest } = useMemo(() => {
    const exPts = []
    let exBest = 0
    if (curEx) xw.forEach(w => {
      const data = metricDataOf(w, curEx, meant)
      if (data.mode === curMode) {
        const doneSets = data.rows
        const representative = data.entries.at(-1)?.entry
        const mx = curMode === 'reps'
          ? (repsOnly ? Math.max(0, ...doneSets.map(completedRepsOf)) : data.best)
          : Math.max(0, ...doneSets.map(metric))
        if (mx > 0) {
          exPts.push({ t: workoutAt(w), y: mx, d: w.d, sets: doneSets, target: representative?.target })
          // Weighted work on an assistance machine reads the other way: the smallest load is the
          // best (issue #232). Reps, duration and speed are always "more is better".
          const better = curMode === 'reps' && !repsOnly ? betterWeight(curEx, exBest || mx, mx) : Math.max(exBest, mx)
          exBest = exBest > 0 ? better : mx
        }
      }
    })
    return { exPts, exBest }
  }, [logS, curEx, xw]) // eslint-disable-line react-hooks/exhaustive-deps
  const exList = exPts.slice(-5).reverse()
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
  const e1Best = useMemo(() => (curEx && curMode === 'reps' ? best1RM(XS, curEx) : null), [XS, curEx, curMode])
  const e1Spread = e1rmSpread(e1Best, formulaOf(XS))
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
  // The words, for the names the per-set series carry: the legend under the chart renames itself on
  // every render, so a name left in the old language would disagree with it.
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
      series: lines.map(l => ({ n: l.n, points: l.points, color: SET_COLORS[l.n - 1], label: t('Set {0}', l.n) })),
      anchors: sessions.map(s => ({
        t: s.t, d: s.d, y: Math.max(...s.sets.map(x => x.y)),
        note: s.sets.filter(x => shown.has(x.n)).map(x => x.n + ': ' + (repsOnly ? x.r : fmtNum(x.w) + '×' + x.r)).join(' · '),
      })),
      ns: lines.map(l => l.n),
      hidden,
      metric,
      drop: dropOffSet(sessions),
    }
  }, [xw, curEx, curMode, repsOnly, oneRmFormula, words])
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
  const topPts = exPts.map((p, i) => ({
    t: p.t, y: p.y, d: p.d,
    // 0 RIR (nothing left) is a full dot, 4+ a faint one; unrated sessions keep the plain line.
    m: exRir[i] == null ? null : 1 - Math.min(4, Math.max(0, exRir[i])) / 4,
    note: exRir[i] == null ? undefined : hd + ' ' + fmtNum(toScale(kind, exRir[i]))
  })).filter(inExRange)
  const chartPts = onSets ? perSetChart.anchors : onRel ? relChartPts : onMax ? maxChartPts : onEff ? effPts : onE1 ? e1ChartPts : topPts
  // A line needs two workouts. A range that holds fewer says so, instead of a lone dot or an empty box.
  const rangeTooShort = exRange !== 0 && chartPts.length < 2
  // The chart menu (stats redesign): the metrics were a segmented control of five or six options
  // that ran past the card ("Bod…") with a second one under it for the body weight basis. Now it is
  // one row that opens a sheet, and the basis is two entries of the same list.
  const relBoth = canRelE1 && canRelTop
  const exOpts = [{ value: 'top', label: t('Top set') }]
  if (perSet) exOpts.push({ value: 'sets', label: t('Per set') })
  if (showE1) exOpts.push({ value: 'e1rm', label: t('Est. 1RM') })
  if (showEff) exOpts.push({ value: 'effort', label: t('Effort') })
  if (showMax) exOpts.push({ value: 'max', label: t('Max reps') })
  if (relBoth) exOpts.push({ value: 'bw-e1rm', label: t('Bodyweight') + ' · ' + t('Est. 1RM') }, { value: 'bw-top', label: t('Bodyweight') + ' · ' + t('Top set') })
  else if (showRel) exOpts.push({ value: 'bodyweight', label: t('Bodyweight') })
  const exMetricValue = onRel ? (relBoth ? 'bw-' + relUsed : 'bodyweight') : onMax ? 'max' : onEff ? 'effort' : onE1 ? 'e1rm' : onSets ? 'sets' : 'top'
  // The chart is named for the curve the picker says it is, so the name and the choice cannot drift apart.
  const exChartName = (exOpts.find(o => o.value === exMetricValue) || exOpts[0]).label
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

  // The cards that work the log out for themselves. Kept as drawn while nothing they are given
  // changes: React then leaves them alone when a range or an exercise is picked on this page.
  const hm = S.heatmapMetric === 'vol' ? 'vol' : 'time'
  const kept = useMemo(() => {
    const some = workouts.length > 0
    const levels = some && on('strength') ? keptFor(logS, 'levels ' + today, () => strengthLevels(S)) : []
    return {
      hasPlanned: Object.keys(loadOfWeeklyPlan(S)).length > 0,
      time: workouts.some(w => entryTimes(w).length) && <ExerciseTimeCard S={S} />,
      effort: (hasEffort(S) || hasEstimableEffort(S)) && <EffortCard S={S} />,
      muscles: <MusclesCard S={S} planFocus={planFocus} />,
      // Beginner to Elite for the main lifts (lib/strength-level.js); hidden without a weigh-in.
      strength: levels.length > 0 && <StrengthLevelsCard S={S} rows={levels} />,
      streak: logged.length > 0 && motivationOn && <StreakCard info={streak} onHelp={() => calendarSheet(undefined, { help: true })} />,
      // The month's challenges and the trophy shelf (lib/challenges.js), folded to one line.
      challenges: some && motivationOn && <ChallengesStatsCard S={S} />,
      // Cardio minutes a week, with a goal if you set one (D#84).
      cardio: some && <CardioWeekCard S={S} />,
      heatmap: <Heatmap S={hm === 'vol' ? S : logS} metric={hm}
        onMetricChange={metric => useStore.getState().update(s => { s.heatmapMetric = metric })}
        onDay={iso => { const ws = logged.filter(w => workoutDay(w) === iso); if (ws.length === 1) workoutDetailSheet(ws[0]); else if (ws.length) calendarSheet(iso); else dayOverrideSheet(iso) }} />,
      // The whole log, as the exercise page and its history read it, not the counted one.
      records: keptFor(logS, 'records', () => liftRecords(logS)),
      wrapped: motivationOn ? wrappedYears(S) : [],
      // Your month (v1.4.5): last month's story once it is over, this month's so far before that.
      storyMonth: motivationOn ? offeredMonth(S, today) : null,
    }
  }, [logS, words, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const effortCard = effortOn && kept.effort
  const timeCard = kept.time
  // With Effort off the time per exercise moves to the end of Lifts, so no part is a lone card.
  // Hidden in Customize: a part whose cards are all hidden goes with them (Body and Lifts are
  // asked what they draw, further down, since their list of pages can be switched off too).
  const gone = g => groupHidden(S, 'stats', g)
  // Asked what it draws, like Body and Lifts (QA 12-13): with Effort hidden and no time per
  // exercise logged yet, nothing is left, so the heading and its index tab go too.
  const hasEffortSect = arrange(S, 'stats', [effortCard && 'effort', effortOn && timeCard && 'time'].filter(Boolean)).length > 0
  const recent = [...logged].reverse().slice(0, RECENT_ROWS)
  const { wrapped, storyMonth } = kept
  // What a lift is called is only known for one still in the library or logged with its name.
  const recordRows = kept.records.filter(r => exHist.includes(r.id) || EXIDX[r.id])
  const thisYear = new Date().getFullYear()
  const exLegend = onSets && !rangeTooShort && perSetChart.ns.length > 0
  // The pages behind Stats as one grouped list (stats redesign): they were four cards with a
  // paragraph and an Open button each, dressed as content. Under Body, where two of them live;
  // with the Body module off, at the end of Lifts, without the two that are Body's.
  // Each row can be switched off in Customize, and the whole list hidden there (lib/page-layout.js).
  const keep = id => linkShown(S, id)
  const linkRows = [
    keep('measurements') && bodyOn && <Row key="m" title={t('Body measurements')} accessory="chevron" tour="stats-measure" className="stats-link"
      value={(S.measurements || []).length ? fmtDate(S.measurements[S.measurements.length - 1].d, true) : null}
      onClick={() => nav('/measurements')} />,
    // Also before the first workout wherever a photo can be filed under a day: else the gallery,
    // and its camera, could not be reached to add the very first one.
    keep('photos') && bodyOn && (workouts.length > 0 || dayPhotosOf(S).length > 0 || serverTakesDayPhotos(photoUser, photoConfig)) && <Row key="p" title={t('Progress photos')} accessory="chevron" className="stats-link" onClick={() => nav('/progress-photos')} />,
    keep('balance') && workouts.length > 0 && <Row key="b" title={t('Structural balance')} subtitle={t('See which lift is holding back the rest.')} accessory="chevron" className="stats-link" onClick={() => nav('/structural-balance')} />,
    // Every note in one feed (views/Journal.jsx): workouts, sets, exercises, check-ins, days off.
    keep('journal') && <Row key="j" title={t('Journal')} subtitle={t('Every note you wrote, in one place.')} accessory="chevron" className="stats-link" onClick={() => nav('/journal')} />,
    keep('tools') && <Row key="t" title={t('Tools')} subtitle={t('1RM table, RPE load, DOTS, BMI, body fat, pace.')} accessory="chevron" className="stats-link" onClick={() => nav('/tools')} />,
    keep('month') && storyMonth && <Row key="month" title={t('Your month')} value={storyMonth === todayISO().slice(0, 7) ? t('So far') : monthLabel(storyMonth)} accessory="chevron"
      className="stats-link month-story" onClick={() => openMonthStory(storyMonth)} />,
    ...(keep('year') ? wrapped : []).map(y => <Row key={y} title={t('Your year')} value={y === thisYear ? t('So far') : String(y)} accessory="chevron"
      className="stats-link" onClick={() => openWrapped(y)} />),
  ].filter(Boolean)
  const statsLinks = linkRows.length > 0 && <div>
    <h4 className="sec">{t('More to explore')}</h4>
    <div className="sect-b stats-links" data-stats-links>{linkRows}</div>
  </div>

  // The cards of Body and Lifts, ahead of the parts so the index knows which parts draw anything.
  const bodyItems = [{ id: 'bodyweight', node: <div className="card">
      <div className="row between bw-head" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>{t('Body weight')}</h2>
        <div className="row" style={{ gap: 8 }}>
          <Button size="sm" icon="target" style={S.targetW ? { color: 'var(--gold-ink)' } : undefined} onClick={goalSheet}>{S.targetW ? fmtNum(S.targetW) : t('Goal')}</Button>
          <Button size="sm" icon="plus" onClick={() => bwSheet()}>{t('Log')}</Button>
        </div>
      </div>
      {/* no weigh-in yet: one line, not a range to pick for an empty chart */}
      {S.bodyweight.length > 0 ? <>
        <Segmented className="seg-range" of={t('Body weight')} value={range} onChange={setRange}
          options={rangeOptions()} />
        <div className="chart"><LineChart points={bwPts} h={160} unit={S.unit} goal={S.targetW} ariaLabel={t('Body weight')} /></div>
      </> : <div className="muted small">{t('No data yet')}</div>}
      {/* the weekly rate and, with one set, how it sits in its corridor (#759) */}
      {S.bodyweight.length > 0 && <WeightRate S={S} />}
      {/* every weigh-in, week by week with its average (Discord 'Weight') */}
      {S.bodyweight.length > 0 && <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
        <Button size="sm" variant="ghost" trailingIcon="chevronRight" onClick={weighInsSheet}>{t('All weigh-ins')}</Button>
      </div>}
      <SeasonDeco spot="stats-web" />
    </div> },
      { id: 'links', node: statsLinks }]
  const liftsItems = [
      { id: 'progress', node: <div className="card">
      <SeasonDeco spot="stats-peek" />
      <h2>{t('Exercise progress')}</h2>
      {exHist.length ? <>
        {/* What to chart, as one grouped list: the exercise, then the chart of it. */}
        <div className="sect-b ex-pick">
          <SelectRow title={t('Exercise')} sheetTitle={t('Exercise progress')} value={curEx} onChange={setExId} stackedValue
            options={exOrder.map(id => ({ value: id, label: exLabel(id) + (exCurrent[id].mx ? ' · ' + fmtNum(exCurrent[id].shown ?? exCurrent[id].mx) + ' ' + exCurrent[id].unit : '') }))}
            search={exSearch} />
          {exOpts.length > 1 && <SelectRow title={t('Chart')} value={exMetricValue} onChange={pickMetric} options={exOpts} />}
          <MultiSelectRow title={t('Key lifts')} className="key-lifts-row" values={keyLifts} onToggle={toggleKey}
            options={exOrder.map(id => ({ value: id, label: exLabel(id) }))} search={exSearch}
            noneLabel={t('Heaviest first')} summary={String(keyLifts.length)} doneLabel={t('Done')} max={KEY_LIFTS_MAX}
            hint={t('Pick up to {0} lifts you care about. The card opens on them, and they come first.', KEY_LIFTS_MAX)} />
        </div>
        {/* The key lifts as chips, one tap from each other. */}
        {keyLifts.length > 1 && <div className="chips key-lifts" role="group" aria-label={t('Key lifts')}>
          {keyLifts.map(id => <button key={id} type="button" className={'chip nocap' + (id === curEx ? ' on' : '')} aria-pressed={id === curEx}
            onClick={() => setExId(id)}>{exLabel(id)}</button>)}
        </div>}
        {placeChips}
        <Segmented className="seg-range" of={t('Exercise progress')} value={exRange} onChange={setExRange} options={rangeOptions()} />
        <div className="chart">
          {rangeTooShort
            ? <div className="empty small">{t('Fewer than two workouts in this period. Pick a longer one.')}</div>
            : onSets
            ? <LineChart points={perSetChart.anchors} series={perSetChart.series} h={150} unit={perSet.metric === 'reps' ? t('reps') : XS.unit} ariaLabel={exChartName} />
            : onRel
            ? <LineChart points={relChartPts} h={150} unit="% BW" ariaLabel={exChartName} />
            : onMax
            ? <LineChart points={maxChartPts} h={150} unit={t('reps')} ariaLabel={exChartName} />
            : onEff
            ? <LineChart points={effPts} h={150} unit={hd} color="var(--gold-ink)" invert={kind === 'rir'} yHint={{ hi: t('Harder') }} tickPrefix={hd + ' '} ariaLabel={exChartName} />
            : <LineChart points={chartPts} h={150} unit={exUnit} ariaLabel={exChartName} />}
        </div>
        {exLegend && <ChartLegend className="ex-legend" items={perSetChart.ns.map(n => ({ key: n, mark: 'dot', color: SET_COLORS[n - 1], label: t('Set {0}', n) }))} />}
        <div className="small ex-cap">
          <span className="dim">{onSets ? (perSet.metric === 'reps' ? t('Reps in each working set, one line per set number') : t('Estimated 1RM of each working set, one line per set number')) : onRel ? (relUsed === 'top' ? t('Heaviest set as a share of body weight, per workout') : t('Estimated 1RM as a share of body weight, per workout')) : onMax ? t('Most reps in a Max set per workout') : onEff ? t('Average effort per workout') : onE1 ? t('Estimated 1RM per workout') : curCardio ? t('Top speed per workout') : curTimed ? t('Longest hold per workout') : curDistance ? t('Distance') : repsOnly ? t('Most reps in a set per workout') : t('Best set weight per workout')}</span>
          {onRel ? <> · {t('Best:')}{' '}<b>{fmtNum(Math.max(0, ...relPts.map(p => p.y * 100)))} % BW</b></>
            : onMax ? <> · {t('Best:')}{' '}<b>{maxBest} {t('reps')}</b></>
            : onEff || onSets ? '' : <> · {t('Best:')}{' '}<b>{fmtNum(onE1 ? e1Best.est : exBest)} {onE1 ? XS.unit : exUnit}</b>
              {/* How far the formulas disagree about it (onerm.ts estimate1RMRange), muted beside it. */}
              {onE1 && e1Spread && <span className="dim e1-range"> ({isoRun(fmtNum(e1Spread.low) + '–' + fmtNum(e1Spread.high))})</span>}</>}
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
            <span className="ex-day-s">{top ? setLabel(curEx, strip(top), p.target, speedUnit) : ''}</span>
            <span className="ex-day-e">{rir != null && <span className="ex-eff" style={{ '--m': 1 - Math.min(4, Math.max(0, rir)) / 4 }}>{hd} {fmtNum(toScale(kind, rir))}</span>}</span>
          </div>
        })}</div>
      </> : <div className="muted small">{t('Finish your first workout and your progress curves will show up here.')}</div>}
    </div> },
      { id: 'records', node: recordRows.length > 0 && <RecordsCard records={recordRows} nameOf={exLabel} match={(id, q) => matchExercise(matcherOf(id), q)} /> },
      { id: 'muscles', node: (workouts.length > 0 || kept.hasPlanned) && kept.muscles },
      { id: 'strength', node: kept.strength },
      { id: 'time', node: !effortOn && timeCard },
      { id: 'links', node: !bodyOn && statsLinks },
    ]
  // A part with nothing left to draw (every card hidden in Customize, the More rows all off, or
  // no data yet) loses its heading and its index tab (#1914, idea and first version by
  // @faizan200991 in #1940). Its cards still tell Customize which ones have nothing today.
  const draws = items => arrange(S, 'stats', items.filter(x => x.node).map(x => x.id)).length > 0
  const bodyDraws = bodyOn && draws(bodyItems), liftsDraws = draws(liftsItems)
  // In the order Customize gave the parts (#1833, lib/page-layout.js statsSectionOrder).
  const sectionList = [
    ...(gone('overview') ? [] : [{ value: 'overview', label: t('Overview') }]),
    ...(bodyDraws ? [{ value: 'body', label: t('Body') }] : []),
    ...(liftsDraws ? [{ value: 'lifts', label: t('Lifts') }] : []),
    ...(hasEffortSect ? [{ value: 'effort', label: t('Effort') }] : []),
  ]
  const sections = sortSections(S, sectionList.map(x => x.value)).map(v => sectionList.find(x => x.value === v))

  const activityCard = <div className="card">
    <SeasonDeco spot="stats-heatmap" />
    <h2>{t('Activity (last 12 months)')}</h2>
    {kept.heatmap}
  </div>

  // A new profile's page: no index and no parts, there is nothing to find your way through yet.
  if (calmStats(logS) && !planFocus) {
    const weighed = statsCardDue(S, 'bodyweight')
    return <>
      <div className="hdr"><SeasonDeco spot="stats-hdr" /><div><h1>{t('Stats')}</h1><div className="sub">{t('Progress & history')}</div></div>
        <button className="iconbtn" data-tour="stats-history" onClick={() => nav('/history')} aria-label={t('History')}><Icon name="history" /></button></div>
      <StatsWelcome S={logS} weight={bodyOn && !weighed} />
      {statsCardDue(S, 'activity') && activityCard}
      {on('health') && <DailyFormCard S={S} />}
      {bodyOn && weighed && bodyItems[0].node}
      {statsLinks}
    </>
  }

  // The parts of the page, drawn in the order of the index above them (#1833).
  const parts = {
    overview: <section key="overview" className="stats-sect" id="stats-overview" data-stats-sect="overview" aria-label={t('Overview')}>
    {/* The headline numbers as one divided card: three across, the lifetime total under them at
        full width (a few hundred sessions make a long number). The week streak is not a tile any
        more: it is the card right below, once. */}
    {/* The cards of each part are yours to arrange (Customize at the end of the page,
        components/PageLayout.jsx); a card stays in its own part. */}
    <Arranged page="stats" S={S} items={[
      { id: 'totals', node: <div className={'kpis' + (bodyOn ? '' : ' two')} data-tour="stats-tiles">
      <div className="tile"><div className="l">{t('Workouts')}</div><div className="v">{workouts.length}</div></div>
      <div className="tile"><div className="l">{t('This month')}</div><div className="v">{monthW}</div></div>
      {bodyOn && <div className="tile"><div className="l">{t('Weight 30d')}</div><div className="v" style={{ color: bwDelta30 === null ? 'inherit' : bwDeltaColor(bwDelta30, (lastBW(S) || {}).w || 0) }}>{bwDelta30 === null ? '–' : ltrRun((bwDelta30 > 0 ? '+' : '') + fmtNum(bwDelta30) + ' ' + S.unit)}</div></div>}
      {/* Everything ever lifted (Discord): imports included, warm-ups only when the profile
          counts them (#719). */}
      {/* With the rest of the all-time sums under it (Discord, 10-22), and a size to picture. */}
      {lifetime > 0 && <div className="tile wide" data-lifetime-volume><SeasonDeco spot="stats-tile" /><div className="l">{t('Lifted in total')}</div><div className="v">{fmtVol(Math.round(lifetime), S.unit)}</div>
        <div className="small muted lifetime-sub" data-lifetime-totals>{[tn('{0} workout', '{0} workouts', totals.workouts), tn('{0} set', '{0} sets', totals.sets), ...(totals.hours >= 1 ? [t('{0} h', fmtNum(Math.round(totals.hours)))] : [])].join(' · ')}</div>
        {likeness && <div className="small lifetime-like">{likeness}</div>}
      </div>}
    </div> },
      { id: 'recent', node: logged.length > 0 && <div className="stats-recent">
      <div className="row between stats-list-h">
        <h4 className="sec" style={{ margin: 0 }}>{t('Recent workouts')}</h4>
        <Button size="sm" variant="ghost" trailingIcon="chevronRight" onClick={() => nav('/history')}>{t('All')} {logged.length}</Button>
      </div>
      <div className="list">{recent.map(w => <WorkoutRow key={w.id} w={w} onClick={() => workoutDetailSheet(w)} />)}</div>
    </div> },
      { id: 'streak', node: kept.streak },
      { id: 'challenges', node: kept.challenges },
      // Daily form (v1.4.5): vitals from the phone's health store and what the check-ins say.
      { id: 'dailyform', node: on('health') && <DailyFormCard S={S} /> },
      { id: 'cardio', node: kept.cardio },
      { id: 'activity', node: activityCard },
    ]} />

    </section>,
    body: <section key="body" className="stats-sect" id="stats-body" data-stats-sect="body" aria-labelledby="stats-h-body">
      <h2 className="stats-sect-h" id="stats-h-body">{t('Body')}</h2>
    <Arranged page="stats" S={S} items={bodyItems} />
    </section>,
    lifts: <section key="lifts" className="stats-sect" id="stats-lifts" data-stats-sect="lifts" aria-labelledby="stats-h-lifts">
      <h2 className="stats-sect-h" id="stats-h-lifts">{t('Lifts')}</h2>
    <Arranged page="stats" S={S} items={liftsItems} />
    </section>,
    effort: <section key="effort" className="stats-sect" id="stats-effort" data-stats-sect="effort" aria-labelledby="stats-h-effort">
      <h2 className="stats-sect-h" id="stats-h-effort">{t('Effort')}</h2>
    <Arranged page="stats" S={S} items={[
      { id: 'effort', node: effortCard },
      { id: 'time', node: timeCard },
    ]} />
    </section>,
  }

  return <>
    <div className="hdr"><SeasonDeco spot="stats-hdr" /><div><h1>{t('Stats')}</h1><div className="sub">{t('Progress & history')}</div></div>
      <div className="row" style={{ gap: 8 }}>
        <button className="iconbtn" onClick={reportSheet} aria-label={t('Performance report')} title={t('Performance report')}><Icon name="note" /></button>
        <button className="iconbtn" data-tour="stats-history" onClick={() => nav('/history')} aria-label={t('History')}><Icon name="history" /></button>
      </div></div>

    {/* The page in four parts (redesign 1.4.5, P5), each with its own heading, and a sticky index
        that jumps to them and follows the scroll. It is still one page: every card is where a
        scroll finds it. /stats?section=lifts (and body, effort) opens on that part. */}
    {sections.length > 0 && <StatsIndex sections={sections} />}

    {sections.map(x => parts[x.value])}
    {/* A part left out still has its cards report that they draw nothing, so Customize can say so.
        Every card of it is hidden or empty, so this draws nothing itself. */}
    {bodyOn && !bodyDraws && <Arranged page="stats" S={S} items={bodyItems} />}
    {!liftsDraws && <Arranged page="stats" S={S} items={liftsItems} />}
    <CustomizeLink page="stats" />
  </>
}
