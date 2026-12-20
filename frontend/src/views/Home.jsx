import TrainingHeader from '../kinetic/TrainingHeader.jsx'
import TrainerNotice from '../components/TrainerNotice.jsx'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { effectiveRoutines, effectiveRoutineIds, nextTrainingDay, lastBW, setsDoneActive } from '../lib/history.js'
import { streakInfo } from '../lib/streak.js'
import { StreakFlame, StreakMeta, StreakParty } from '../components/Streak.jsx'
import Anniversary from '../components/Anniversary.jsx'
import FavLifts from '../components/FavLifts.jsx'
import { StreakRuleWelcome } from '../components/StreakRule.jsx'
import { fmtNum, fmtDate, todayISO, isoOf, weekStartOf, weekDayOffset, DAYS, DAYN } from '../lib/format.js'
import { t, tn, dateLocale } from '../lib/i18n.js'
import { bwSheet, goalSheet, dayOverrideSheet, calendarSheet, starterPlanSheet, bwDeltaColor, weighInsSheet, workoutDetailSheet, exerciseHistorySheet } from '../sheets.jsx'
import { startOrPreview, startPickerSheet } from '../components/StartSheets.jsx'
import { daySessionsStatus } from '../lib/day-sessions.js'
import { deriveSessionName } from '../lib/session-merge.js'
import LineChart from '../components/LineChart.jsx'
import Icon from '../components/Icon.jsx'
import AskCoach from '../components/AskCoach.jsx'
import CardHead from '../components/CardHead.jsx'
import MetricCard from '../components/MetricCard.jsx'
import QueueRow from '../components/QueueRow.jsx'
import MiniBodyMap from '../components/MiniBodyMap.jsx'
import { queueOf, queueView, weekTally, pinState } from '../lib/queue.js'
import { workoutsLeft } from '../lib/week-left.js'
import { WeeklySetsHomeLine } from '../components/WeeklySets.jsx'
import { RecapHomeCard } from '../components/Recap.jsx'
import { scheduleModeOf } from '../lib/rotation.js'
import { useConnectionTrouble } from '../components/SyncBanner.jsx'
import { Button } from '../components/ui.jsx'
import FirstWins from '../components/FirstWins.jsx'
import BackupNudge from '../components/BackupNudge.jsx'
import { experienceOf } from '../lib/experience.js'
import { tappable } from '../lib/use-sheet-keyboard.js'
import { glyphOf } from '../lib/glyphs.js'
import { dayNoteOf } from '../lib/day-notes.js'
import { weighInAt, trendLines } from '../lib/bodyweight.js'
import WeightRate from '../components/WeightRate.jsx'
import WeighInsights from '../components/WeighInsights.jsx'
import { unusualReadings } from '../lib/weigh-insights.js'
import { programmeChip } from '../lib/programmes.js'
import { SeasonDeco } from '../components/Seasonal.jsx'
import { WrappedHomeCard } from '../components/WrappedEntry.jsx'
import { DeloadCard } from '../components/DeloadCard.jsx'
import RecoveryHint from '../components/RecoveryHint.jsx'
import { FastingLine } from '../components/SisterApps.jsx'
import { ChallengesCard } from '../components/Challenges.jsx'
import BodyFocus from '../components/BodyFocus.jsx'
import { isOn } from '../lib/modules.js'
import { dailyTotals, nutritionDays } from '../lib/nutrition/diary.js'
import { localDay } from '../lib/nutrition/entry.js'
import { formatNutrition } from '../lib/nutrition/format.js'
import { targetsOf, withTarget } from '../lib/nutrition/targets.js'

// FE-5: the beginner-path reminder's dismissal is local to this device (like the tour and the
// live-widget switch), never synced: it is a hint about this screen, not a fact about the profile.
const BEGINNER_DISMISS_KEY = 'gym_beginner_dismissed'
const beginnerDismissed = () => { try { return localStorage.getItem(BEGINNER_DISMISS_KEY) === '1' } catch { return false } }

// FE-5: nutrition gets a real Today card (module opt-in). Today's kcal/protein when anything is
// logged, otherwise one line and a way straight to the diary. The whole card opens the diary; the
// Log food button is a sibling above the tap cover (card dismiss pass), never a button in a button.
function NutritionHomeCard({ S, nav }) {
  const day = localDay()
  const count = (nutritionDays(S, { from: day, to: day, includeUndated: false })[day] || []).length
  const hasFood = count > 0
  const totals = hasFood ? dailyTotals(S, day) : null
  // A nutrient no entry recorded is unknown, not zero: '–' when none recorded it, and the diary's
  // own "{0} entries unknown" note when only some did (DiarySummary.jsx).
  // The person's own target (R8), when set, sits beside the total as plain numbers, never a verdict.
  const targets = targetsOf(S)
  const metric = (label, { value, unknown }, target) => <MetricCard label={label} value={target ? withTarget(unknown >= count ? '–' : formatNutrition(value), target) : unknown >= count ? null : formatNutrition(value)}>
    {unknown > 0 && unknown < count && <span className="muted small">{tn('{0} entry unknown', '{0} entries unknown', unknown)}</span>}
  </MetricCard>
  return <div className="card tap-host nutrition-card">
    <CardHead icon="list" tint="var(--orange)" title={t('Nutrition diary')}
      open={{ onClick: () => nav('/nutrition') }}
      action={hasFood
        ? <Icon name="chevronRight" className="chev" />
        : <Button size="sm" icon="plus" onClick={() => nav('/nutrition')}>{t('Log food')}</Button>} />
    {hasFood
      ? <div className="nutrition-today">
          {metric(t('Energy (kcal)'), totals.energyKcal, targets.energyKcal)}
          {metric(t('Protein (g)'), totals.proteinG, targets.proteinG)}
        </div>
      : <div className="muted small card-head-indent">{t('No food logged for this day.')}</div>}
  </div>
}

// Home = what to do now + a quick glance. Deep charts & history live in Stats.
export default function Home() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  // The banner switched off and the sync stuck: a dot on the gear (Settings → Show connection status).
  const trouble = useConnectionTrouble()
  const [weekOffset, setWeekOffset] = useState(0)
  // FE-5: the compact beginner-path card, once a routine exists. Dismissal is device-local.
  const [beginnerHidden, setBeginnerHidden] = useState(beginnerDismissed)
  const dismissBeginner = () => { try { localStorage.setItem(BEGINNER_DISMISS_KEY, '1') } catch { /* private mode: not remembered */ } setBeginnerHidden(true) }

  const today = new Date()
  // A weekday can hold several routines. `todayRoutines` is the whole day; `routine` is the
  // first, kept for the one-routine glyph. The derived session name joins them (§9).
  const todayRoutines = effectiveRoutines(S, todayISO())
  const routine = todayRoutines[0] || null
  const todayName = todayRoutines.map(r => r.name).join(' + ')
  // A fulfilled pin (a coach session pinned to today and since done) reads as no override.
  const todayOvr = S.dayPlan[todayISO()] !== undefined && pinState(S, S.dayPlan[todayISO()]) !== 'done'
  // An open editor on a saved workout (lib/session-edit.js) holds S.active too, but it is not a
  // session in progress: the row takes you back to it as an edit, the way the tab bar does.
  const editingSaved = !!S.active?.editingWorkoutId
  const bw = lastBW(S)
  const prevBW = S.bodyweight.length > 1 ? S.bodyweight[S.bodyweight.length - 2] : null
  const delta = bw && prevBW ? bw.w - prevBW.w : null

  const ws = weekStartOf(S)
  // The first day of the shown week. Named for the role, not for Monday — which day that is
  // is the setting.
  const wkStart = new Date(today)
  wkStart.setDate(today.getDate() - weekDayOffset(today.getDay(), ws) + weekOffset * 7)
  const doneDays = new Set(S.workouts.map(w => w.d))
  // The last session logged for today, if any — what the row below reports instead of asking
  // you to start the one you already did. Last wins, so a second session names itself. Only once
  // today's plan is covered, though: a freestyle session on a planned day, or the rotation's
  // first session done when its next one is today's too, leaves the row offering what is still
  // to do, as Start and the progress row already do. A queue session is never "covered" by an
  // earlier workout: the queue only names one it does not count as done yet.
  const loggedToday = S.workouts.filter(w => w.d === todayISO())
  const queueIds = queueOf(S)?.ids || []
  const coveredToday = id => !queueIds.includes(id) && loggedToday.some(w => (Array.isArray(w.routineIds) ? w.routineIds : [w.routineId]).includes(id))
  const doneToday = (todayRoutines.every(r => coveredToday(r.id)) && loggedToday.at(-1)) || null
  const strip = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(wkStart); d.setDate(wkStart.getDate() + i)
    const iso = isoOf(d)
    const eff = effectiveRoutineIds(S, iso).length > 0, ovr = S.dayPlan[iso] !== undefined, done = doneDays.has(iso)
    // A day off with a note (#261) reads as excused, not as a plan that went by.
    const dot = done ? ' done' : dayNoteOf(S, iso) ? ' noted' : ovr && eff ? ' ovr' : eff ? ' plan' : ''
    strip.push(<div key={i} className={'wday' + (iso === todayISO() ? ' today' : '')} {...tappable(() => dayOverrideSheet(iso))}>
      <div className="lbl">{t(DAYS[d.getDay()])}</div><div className="num">{d.getDate()}</div><div className={'dot' + dot} /></div>)
  }
  const wkEnd = new Date(wkStart); wkEnd.setDate(wkStart.getDate() + 6)
  const wkLabel = weekOffset === 0 ? t('This week') : `${wkStart.getDate()} ${wkStart.toLocaleDateString(dateLocale(), { month: 'short' })} – ${wkEnd.getDate()} ${wkEnd.toLocaleDateString(dateLocale(), { month: 'short' })}`

  // A coach week (S.queue) read through the same tolerant reader QueueRow uses, so a malformed
  // queue from another client shows the weekday dots, never an empty card.
  const queue = queueView(S, todayISO())
  // This card shows one thing or the other — QueueRow for a live queue, or Rotation chosen with
  // nothing built yet (S.scheduleMode), in which case there is no queue for QueueRow to render and
  // an empty-state card takes its place. Plan does the same in rotation mode: no weekday grid, only
  // the days that add a routine the loop does not have (Plan.jsx, "Also on fixed days").
  const rotating = scheduleModeOf(S) === 'rotation'
  // A planner-written queue (no rotationId) still names its weekday when it hasn't started yet —
  // that copy predates rotation and stays as it is. Our own rotation has no weekday of its own
  // (lib/rotation.js): naming one here — including on the pass's own one-day empty gap (THE
  // ONE-DAY BOUNDARY, rotation.js) or before a first routine is even added — would be the
  // fixed-week model leaking into a schedule that was never weekday-based.
  const liveQ = queueOf(S)
  const plannerQueue = !!queue && !liveQ?.rotationId
  // Ownership, not mere presence of a rotationId: a stale id left over from a rebuilt rotation
  // would otherwise still read as "this app manages it" (lib/rotation.js).
  const managedQueue = !!liveQ && !!S.rotation && liveQ.rotationId === S.rotation.id
  // On a rest day, saying when you train next beats leaving the row as a full stop.
  const next = !S.active && !todayRoutines.length && !(rotating && !plannerQueue) ? nextTrainingDay(S, todayISO()) : null
  // A planned rest day for a Beginner: there is a plan, nothing is on it today, nothing was trained (EP25).
  const restForBeginner = experienceOf(S) === 'beginner' && S.routines.length > 0 && !S.active && !routine && !doneToday && !!next
  // The streak card's fraction: this calendar week's workouts over the weekdays with a plan, or,
  // in a coach week, the queue's sessions and your own days together (lib/queue.js weekTally).
  const tally = weekTally(S, todayISO())
  const { done: doneThisWeek, planned: plannedPerWeek } = tally
  const left = workoutsLeft(S, todayISO())
  // The streak with its best run and freezes (lib/streak.js), read back from the workouts.
  const todayKey = todayISO()
  const streak = useMemo(() => streakInfo(S, todayKey), [S.workouts, S.weekStart, S.streakRule, S.recoverySessions, S.recoveryStreak, S.activities, S.activityStreak, todayKey]) // eslint-disable-line react-hooks/exhaustive-deps
  // Settings → Modules (lib/modules.js): what a module switched off hides here.
  const on = id => isOn(S, id)
  // The smoothed trend under the weigh-ins (N2), its value in each dot's tooltip.
  const bwShown = S.bodyweight.slice(-30)
  const bwTrend = trendLines(S.bodyweight, bwShown)
  // Its tooltip also says when a weigh-in looks unusual (N17, lib/weigh-insights.js).
  const bwOdd = useMemo(() => new Set(unusualReadings(S.bodyweight).map(x => x.d)), [S.bodyweight])
  const bwNote = d => {
    const note = [bwTrend.byDay.has(d) ? t('trend {0}', fmtNum(Math.round(bwTrend.byDay.get(d) * 10) / 10)) : '', bwOdd.has(d) ? t('Unusual') : ''].filter(Boolean).join(' · ')
    return note ? { note } : {}
  }
  const bwPoints = bwShown.map(b => ({ t: weighInAt(b), y: b.w, d: b.d, ...bwNote(b.d) }))

  // today's session shown right under the week strip
  const onToday = () => { if (S.active) nav('/workout'); else if (todayRoutines.length) startOrPreview(effectiveRoutineIds(S, todayISO())); else dayOverrideSheet(todayISO()) }
  // A chip on the coach week's progress row starts that one routine, in any order. A session
  // already in progress wins, as on the today row — starting another would overwrite it.
  const progChip = programmeChip(S)
  const onQueueStart = id => { if (S.active) nav('/workout'); else startOrPreview([id]) }
  // A weekday trained separately (#908): each of its sessions gets a row of its own below, with
  // its own Start and its own Done. Only while nothing runs; a running one is the row above.
  const apartSessions = S.active ? [] : daySessionsStatus(S, todayISO()).filter(x => x.routines.length)
  const splitDay = apartSessions.length > 1
  const openDay = !S.active && !splitDay && (!routine || doneToday)
  const suggestPlan = !S.active && !S.routines.length
  const canPrep = !S.active && !splitDay && routine && !doneToday && !S.previewStart

  return <div className="narrow iv-home">
    <TrainingHeader name={user?.name} date={today.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' })}
      history={S.workouts.length > 0} done={doneThisWeek} planned={plannedPerWeek} trouble={trouble} />
    <TrainerNotice />

    <div className="card iv-home-training">
      {/* Once today's session is logged the row stops asking for it. The week strip already
          knew (its dot goes 'done'); this row did not, so a finished day kept showing the
          routine name behind a green Start tag and read as still outstanding (issue #4).
          An in-progress session still wins — that one is happening right now. Tapping the
          row keeps working, so a second session in one day is a tap away, just not urged. */}
      {splitDay ? apartSessions.map((x, i) => {
        const name = deriveSessionName(x.routines.map(r => r.name))
        return <div key={x.ids.join('+')} className="today-row today-split" data-tour={i ? undefined : 'today'} {...tappable(() => startOrPreview(x.ids))}>
          <div className="row" style={{ gap: 9, minWidth: 0 }}>
            <span className="lrow-i" style={{ background: x.done ? 'var(--surface-3)' : 'var(--acc)' }}>
              <Icon name={x.done ? 'checkCircle' : glyphOf(x.routines[0].emoji)} style={x.done ? { color: 'var(--green)' } : undefined} />
            </span>
            <div style={{ minWidth: 0 }}>
              <div className="lbl2">{t('Today')} · {t('{0} of {1}', String(i + 1), String(apartSessions.length))}</div>
              <div className="ttl">{x.done ? t('{0} (done)', name) : name}</div>
            </div>
          </div>
          {x.done ? <span className="tag" style={{ color: 'var(--green)', background: 'color-mix(in srgb,var(--green) 16%,transparent)' }}>{t('Done')}</span>
            : <span className="row" style={{ gap: 8 }}><MiniBodyMap routines={x.routines} body={S.body} /><span className="tag acc">{t('Start')}</span></span>}
        </div>
      }) : <div className="today-row" data-tour="today" {...tappable(onToday)}>
        <div className="row" style={{ gap: 9, minWidth: 0 }}>
          <span className="lrow-i" style={{ background: S.active ? 'var(--orange)' : doneToday ? 'var(--surface-3)' : routine ? 'var(--acc)' : 'var(--surface-3)',
            // the rest day's moon on the grey square: white on #e3e3e8 vanished in the light theme
            ...(!S.active && !doneToday && !routine ? { color: 'var(--label-2)' } : {}) }}>
            <Icon name={S.active ? (editingSaved ? 'pencil' : 'play') : doneToday ? 'checkCircle' : routine ? glyphOf(routine.emoji) : 'moon'}
              style={doneToday && !S.active ? { color: 'var(--green)' } : undefined} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="lbl2">{t('Today')}</div>
            <div className="ttl">{S.active ? (editingSaved ? S.active.name : t('{0} (in progress)', S.active.name))
              : doneToday ? (doneToday.name ? t('{0} (done)', doneToday.name) : t('Workout done'))
              : routine ? todayName : t('Rest day')}{todayOvr && routine && !doneToday ? ' · ' + t('rescheduled') : ''}</div>
            {S.active?.entries?.length > 0 && !editingSaved && <div className="ss">{tn('{0} set', '{0} sets', setsDoneActive(S.active))}</div>}
            {!S.active && next && !doneToday && <div className="ss">{t('Next session: {0}, {1}', t(DAYN[next.weekday]), next.routine.name)}</div>}
            {/* A Beginner's rest day says why it is one (EP25): the plan is working, not paused. */}
            {restForBeginner && <div className="ss">{t('Rest is when you get stronger. A walk today helps.')}</div>}
          </div>
        </div>
        {S.active ? <span className="tag" style={{ color: 'var(--orange-ink)' }} data-active-session>{editingSaved ? t('Edit') : t('Resume')}</span>
          : doneToday ? <span className="tag" style={{ color: 'var(--green)', background: 'color-mix(in srgb,var(--green) 16%,transparent)' }}>{t('Done')}</span>
          : routine ? <span className="row" style={{ gap: 8 }}><MiniBodyMap routines={todayRoutines} body={S.body} /><span className="tag acc">{t('Start')}</span></span>
          : <Icon name="plus" className="chev" />}
      </div>}
      {restForBeginner && <div style={{ display: 'flex', justifyContent: 'center', marginTop: 4 }}>
        <Button size="sm" variant="primary" icon="play" data-session="mobility-hips" onClick={async () => {
          const { startLearnSession } = await import('../lib/learn-sessions.js')
          if (startLearnSession('mobility-hips', useStore)) nav('/workout')
        }}>{t('Hip mobility')}</Button>
        <Button size="sm" variant="ghost" icon="moon" data-learn="rest" onClick={() => nav('/learn?g=rest')}>{t('Why rest days matter')}</Button>
      </div>}
      {/* openNutrition's fasting window (lib/sister-nutrition.js), when this device is linked. */}
      <FastingLine />
      {/* The row above starts today's plan in one tap, and so does the Start button in the tab
          bar — which is the whole problem when you want something else. Both jump straight into
          the planned session whenever there is one, so the Start screen (a freestyle session,
          and your other routines) is only reachable on a day with nothing planned. The one other
          way in, "Choose a different workout" on the weigh-in sheet, does not exist when the
          weigh-in is switched off. This is that door, and it starts nothing on its own. */}
      {openDay && !restForBeginner && <Button variant="primary" icon="play" data-quick-log onClick={() => startOrPreview([])}>
        {t('Freestyle workout (pick as you go)')}
      </Button>}
      <div className="iv-home-actions">
        {canPrep && <Button size="sm" variant="ghost" icon="clipboard" data-prep
          onClick={() => startOrPreview(effectiveRoutineIds(S, todayISO()), { preview: true })}>{t('Preview')}</Button>}
        {suggestPlan && <Button size="sm" variant="ghost" icon="sparkles" data-start="quiz" onClick={() => nav('/start')}>{t('Find my plan')}</Button>}
        {!S.active && <Button size="sm" variant="ghost" className="dim" icon="swap" onClick={startPickerSheet}>
          {t('Choose a different workout')}
        </Button>}
        <a className="btn sm tinted" href="./kinelab/index.html#home" aria-label={t('Open KineLab Motion')}>
          <Icon name="camera" /><span>KineLab Motion</span>
        </a>
      </div>
      <div className="iv-week-block">
        {/* A running programme (lib/programmes.js) wrote this week's plan: where it stands, one tap from its screen. */}
        {progChip && <button type="button" className="chip ichip prog-chip nocap" onClick={() => nav('/plan/programmes')}><Icon name="calendar" /><span>{progChip}</span></button>}
        {/* A coach week runs by order, not by weekday, so its progress row stands in for the
            seven dots (components/QueueRow.jsx). The today row below stays as it is: the queue's
            next session reaches it through effectiveRoutineIds like any planned routine. */}
        {rotating ? (queue ? <QueueRow S={S} today={todayISO()} onStart={onQueueStart} managed={managedQueue} /> : <div className="empty">
          {t('No rotation yet. Add routines to it in Plan.')}
          <div style={{ marginTop: 10 }}><Button size="sm" variant="tinted" onClick={() => nav('/plan')}>{t('Set up in Plan')}</Button></div>
        </div>) : <>
          <div className="row between" style={{ marginBottom: 8 }}>
            <button className="iconbtn" style={{ width: 30, height: 30, fontSize: 'var(--fs-subhead)' }} onClick={() => setWeekOffset(w => w - 1)} aria-label={t('Previous week')}><Icon name="chevronLeft" /></button>
            <div className="small muted" style={{ fontWeight: 500 }}>{wkLabel}</div>
            <button className="iconbtn" style={{ width: 30, height: 30, fontSize: 'var(--fs-subhead)' }} onClick={() => setWeekOffset(w => w + 1)} aria-label={t('Next week')}><Icon name="chevronRight" /></button>
          </div>
          <div className="week">{strip}</div>
        </>}
        {/* The week's plan as a countdown (#753, lib/week-left.js): "2 of 4 left this week". */}
        {left && <div className={'small dim wkleft' + (left.left > 0 ? '' : ' done')}>
          {left.left > 0 ? tn('{0} of {1} left this week', '{0} of {1} left this week', left.left, left.of) : t('All done this week. Nice.')}
        </div>}
      </div>
      <SeasonDeco spot="home-hero" />
    </div>

    {isOn(S, 'nutrition') && <NutritionHomeCard S={S} nav={nav} />}

    {/* The quiz is in the session card. Other ways to build a plan follow the training essentials. */}
    {suggestPlan && (
      <div className="card iv-welcome">
        <CardHead icon="calendar" title={t('Plan & schedule')} />
        <div style={{ height: 8 }} /><Button icon="clipboard" onClick={starterPlanSheet}>{t('Load starter plan')}</Button>
        <div style={{ height: 8 }} /><Button onClick={() => nav('/plan')}>{t('Build my own plan')}</Button>
        <div style={{ height: 8 }} /><Button variant="ghost" icon="lightbulb" onClick={() => nav('/learn')}>{t('Learn the basics')}</Button>
      </div>
    )}

    {/* FE-5: once a routine exists the welcome card above is gone, but the beginner path stays
        reachable as a compact, dismissible reminder instead of vanishing. Dismissal is device-local. */}
    {S.routines.length > 0 && !S.active && !beginnerHidden && (
      <div className="card beginner-card">
        <CardHead icon="sparkles" title={t('New to lifting')}
          action={<button type="button" className="iconbtn" aria-label={t('Dismiss')} onClick={dismissBeginner}><Icon name="xmark" /></button>} />
        <div className="beginner-actions">
          <Button size="sm" variant="tinted" icon="sparkles" data-start="quiz-compact" onClick={() => nav('/start')}>{t('Find my plan')}</Button>
          <Button size="sm" variant="ghost" icon="lightbulb" onClick={() => nav('/learn')}>{t('Learn the basics')}</Button>
        </div>
      </div>
    )}

    {/* A guest's workouts are only on this device: a backup, now and then (lib/backup-nudge.js). */}
    {!S.active && <BackupNudge S={S} />}

    <AskCoach level={experienceOf(S)} />
    {isOn(S, 'forge') && <Button variant="ghost" data-forge-entry="true" onClick={() => nav('/forge')}>{t('IronVane Forge')}</Button>}

    {/* Monday: Your week; the 1st: Your month (lib/recap.js). Off in Settings → Look & Home. */}

    <RecapHomeCard S={S} />

    {/* Christmas (lib/seasonal.js): the advent calendar's card, 1 to 24 December, from the theme's chunk. */}
    <SeasonDeco spot="home-advent" />

    {/* December and January: the year in openGym is ready (lib/wrapped.js homeCardYear). */}
    {on('motivation') && <WrappedHomeCard S={S} />}

    {/* What has rested and what is still recovering, kindly (lib/recovery-hint.js). */}
    {on('health') && <RecoveryHint S={S} />}

    {/* A deload week now or next, or a lighter week suggested (lib/deload-cycle.js). */}
    <DeloadCard S={S} />

    {/* This month's three challenges and how far you are (lib/challenges.js). */}
    <ChallengesCard S={S} />

    {/* Jump to the gym check-in cards (QR membership codes). Shown here as a quick tap on
        arrival at the gym; folds away per user via the "Gym check-in" switch in Settings. */}
    {on('checkin') && (
      <div className="card tap-host checkin-card">
        <CardHead icon="qr" tint="var(--blue)" eyebrow={t('At the gym')} title={t('Check in')} open={{ onClick: () => nav('/checkin') }}
          action={<Icon name="chevronRight" className="chev" />} />
      </div>
    )}


    {/* A Beginner's first month (EP25, lib/wins.js): five wins about turning up, gone once all are in. */}
    {on('motivation') && experienceOf(S) === 'beginner' && <FirstWins S={S} />}

    {/* A new profile picks how forgiving its streak is, once (components/StreakRule.jsx), but only
        after its first logged workout: before that there is no streak to be forgiving about, and a
        first visit already has the welcome card to read (release pass). */}
    {on('motivation') && S.streakRuleAsk === true && !S.streakRule && S.workouts.length > 0 && <StreakRuleWelcome />}

    {/* The starred lifts with their best and goal (N5, components/FavLifts.jsx); its switch is in Settings → On Home. */}
    <FavLifts S={S} onOpen={id => exerciseHistorySheet(id)} />

    {on('body') && S.showWeightCard !== false && <div className="card iv-home-body">
      {/* one trailing action, Log; the goal lives with the goal line and the weigh-ins below (P2) */}
      <CardHead icon="scale" tint="var(--teal)" title={t('Body weight')} className="bw-head"
        action={<Button size="sm" icon="plus" onClick={() => bwSheet()}>{t('Log')}</Button>} />
      {bw ? <>
        <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
          {/* only when it actually moved — an unchanged weight used to read as "− 0" */}
          <MetricCard hideLabel label={t('Body weight')} value={fmtNum(bw.w)} unit={S.unit} delta={delta || 0}
            deltaText={delta ? (delta > 0 ? '+' : '\u2212') + fmtNum(Math.abs(delta)) : undefined} deltaColor={delta ? bwDeltaColor(delta, bw.w, true) : undefined} />
          <span className="dim small" style={{ marginInlineStart: 'auto' }}>{fmtDate(bw.d, true)}</span>
        </div>
        {S.targetW && (
          <div className="small row" style={{ color: 'var(--gold-ink)', marginTop: 4, gap: 5 }}>
            <Icon name="target" style={{ fontSize: 'var(--fs-footnote)' }} />
            <span>{t('Goal')} {fmtNum(S.targetW)} {S.unit} · {Math.abs(S.targetW - bw.w) < 0.05 ? t('reached!') : t(S.targetW > bw.w ? '{0} to gain' : '{0} to lose', fmtNum(Math.abs(S.targetW - bw.w)) + ' ' + S.unit)}</span>
          </div>
        )}
        <div className="chart" style={{ marginTop: 8 }}><LineChart points={bwPoints} h={130} unit={S.unit} goal={S.targetW} trend={bwTrend.segs} /></div>
        {/* the weekly rate and, with one set, how it sits in its corridor (#759) */}
        <WeightRate S={S} />
        {/* the weekday pattern and the unusual weigh-ins of the last month (N17) */}
        <WeighInsights S={S} onOpen={weighInsSheet} />
        {/* every weigh-in, week by week with its average (Discord 'Weight') */}
        <div className="row between" style={{ marginTop: 4 }}>
          <Button size="sm" variant="ghost" icon="target" className="bw-goal" style={S.targetW ? { color: 'var(--gold-ink)' } : undefined} onClick={goalSheet}>{S.targetW ? fmtNum(S.targetW) : t('Goal')}</Button>
          <Button size="sm" variant="ghost" trailingIcon="chevronRight" data-tour="home-weighins" onClick={weighInsSheet}>{t('All weigh-ins')}</Button>
        </div>
      </> : <>
        <div className="muted small">{S.weighIn === false
          ? t('No weigh-ins yet. Log your weight to start the curve.')
          : t("No weigh-ins yet. Log your weight to start the curve (we also ask before every workout).")}</div>
        <Button size="sm" variant="ghost" icon="target" className="bw-goal" style={{ marginTop: 6, ...(S.targetW ? { color: 'var(--gold-ink)' } : {}) }} onClick={goalSheet}>{S.targetW ? fmtNum(S.targetW) : t('Goal')}</Button>
      </>}
    </div>}

    {/* The streak opens its calendar from its text (CardHead open); the weekly-sets line and the
        party banner are buttons of their own beside it, not inside a card that is a button. */}
    {on('motivation') ? <div className="card tap-host streak-card">
      <SeasonDeco spot="home-streak" />
      {/* in season, a Santa hat on the flame (components/Seasonal.jsx) */}
      <CardHead className="streak-head" glyph={<span className="streak-flame-wrap"><StreakFlame lit={streak.current > 0} /><SeasonDeco spot="streak-flame" /></span>}
        title={t('{0} week streak', streak.current)} open={{ onClick: () => calendarSheet(), haspopup: 'dialog' }}
        sub={<>{doneThisWeek}{plannedPerWeek ? ' / ' + plannedPerWeek : ''} {t('this week')} · {tn('{0} workout total', '{0} workouts total', S.workouts.length)}</>}
        action={<Icon name="calendar" className="chev" style={{ fontSize: 'var(--fs-title3)' }} />} />
      {(streak.best > 0 || streak.freezes > 0) && <div className="muted small card-head-indent streak-meta-line"><StreakMeta info={streak} /></div>}
      <StreakParty S={S} info={streak} tally={tally} />
      {/* A moment from a year or more ago this week (N6, lib/anniversaries.js), opening that workout. */}
      <Anniversary S={S} onOpen={w => workoutDetailSheet(w)} />
      {/* Settings → Look & Home → Weekly sets on Home (lib/muscle-targets.js): the muscle with
          the most room this week, one tap from the Stats card. */}
      {/* Straight to the logged-week muscle card under More, not Planned or Exercise progress. */}
      {S.homeMuscleSets === true && <WeeklySetsHomeLine S={S} onOpen={() => nav('/stats?focus=weekly-muscle')} />}
    </div>
      // Motivation off: no streak card, but the weekly sets line it carried keeps a card of its own.
      : S.homeMuscleSets === true && <div className="card wsets-solo"><WeeklySetsHomeLine S={S} onOpen={() => nav('/stats?focus=weekly-muscle')} /></div>}

    {/* Exploration follows today's training and its feedback. The same optional picker and
        personal photo controls remain available, without pushing the dashboard below the fold. */}
    {on('bodyfocus') && <BodyFocus />}
  </div>
}
