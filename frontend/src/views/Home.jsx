import TrainerNotice from '../components/TrainerNotice.jsx'
import { lookOnStart } from '../components/WhatsNew.jsx'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { effectiveRoutines, effectiveRoutineIds, nextTrainingDay, dayOverridden, lastBW, setsDoneActive } from '../lib/history.ts'
import { streakInfo } from '../lib/streak.ts'
import { StreakFlame, StreakMeta, StreakParty } from '../components/Streak.jsx'
import { StreakRuleWelcome } from '../components/StreakRule.jsx'
import { fmtNum, fmtDate, todayISO, isoOf, weekStartOf, weekDayOffset, dayHead, weekdayInText } from '../lib/format.ts'
import { t, tn, dateLocale } from '../lib/i18n.js'
import { bwSheet, goalSheet, dayOverrideSheet, calendarSheet, starterPlanSheet, bwDeltaColor, weighInsSheet, workoutDetailSheet } from '../sheets.jsx'
import { startOrPreview, startPickerSheet } from '../components/StartSheets.jsx'
import { anyDayEdited, editDay } from '../components/DayEdit.jsx'
import { routineOnDay } from '../lib/day-edit.ts'
import { daySessionsStatus } from '../lib/day-sessions.js'
import { deriveSessionName } from '../lib/session-merge.js'
import LineChart from '../components/LineChart.jsx'
import Icon from '../components/Icon.jsx'
import CardHead from '../components/CardHead.jsx'
import QueueRow from '../components/QueueRow.jsx'
import MiniBodyMap from '../components/MiniBodyMap.jsx'
import { queueOf, queueView, weekTally } from '../lib/queue.ts'
import { workoutsLeft } from '../lib/week-left.js'
import { WeeklySetsHomeLine } from '../components/WeeklySets.jsx'
import { RecapHomeCard } from '../components/Recap.jsx'
import { scheduleModeOf } from '../lib/rotation.js'
import { useConnectionTrouble } from '../components/SyncBanner.jsx'
import { Button } from '../components/ui.jsx'
import { tappable } from '../lib/use-sheet-keyboard.js'
import { glyphOf } from '../lib/glyphs.js'
import { dayNoteOf } from '../lib/day-notes.js'
import { activityDays, dayActivities } from '../lib/activities.js'
import { distText } from '../components/ActivitySheet.jsx'
import { recoveryDays } from '../lib/recovery-sessions.js'
import { weighInAt } from '../lib/bodyweight.js'
import WeightRate from '../components/WeightRate.jsx'
import { programmeChip } from '../lib/programmes.js'
import { SeasonDeco } from '../components/Seasonal.jsx'
import { WrappedHomeCard } from '../components/WrappedEntry.jsx'
import { DeloadCard } from '../components/DeloadCard.jsx'
import RecoveryHint from '../components/RecoveryHint.jsx'
import { FastingLine } from '../components/SisterApps.jsx'
import { ChallengesCard } from '../components/Challenges.jsx'
import { MeasurementsCard } from '../components/MeasurementsCard.jsx'
import LockerLine from '../components/LockerLine.jsx'
import { isOn } from '../lib/modules.js'
import { beforeFirstWorkout, homeCardDue, streakRuleDue } from '../lib/calm-home.ts'
import { Arranged, CustomizeLink } from '../components/PageLayout.jsx'

// Home = what to do now + a quick glance. Deep charts & history live in Stats.
export default function Home() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  // The banner switched off and the sync stuck: a dot on the gear (Settings → Show connection status).
  const trouble = useConnectionTrouble()
  const [weekOffset, setWeekOffset] = useState(0)
  // Once per app start: What's new after an update, or that a newer APK is out (components/WhatsNew.jsx).
  // Only once the profile is in: before that an upgrade looks like a fresh install and its notes are lost.
  const ready = useStore(s => s.ready)
  useEffect(() => { if (ready) lookOnStart(useStore.getState().S, () => nav('/settings/about')) }, [ready])

  const today = new Date()
  // A weekday can hold several routines. `todayRoutines` is the whole day; `routine` is the
  // first, kept for the one-routine glyph. The derived session name joins them (§9).
  // As they start today: a routine edited for today only (lib/day-edit.ts) with that day's exercises.
  const todayRoutines = effectiveRoutines(S, todayISO()).map(r => routineOnDay(S, r, todayISO()))
  const routine = todayRoutines[0] || null
  const todayName = todayRoutines.map(r => r.name).join(' + ')
  // A fulfilled pin (a coach session pinned to today and since done) reads as no override.
  const todayOvr = dayOverridden(S, todayISO(), todayISO())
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
  const actDays = useMemo(() => activityDays(S), [S.activities]) // eslint-disable-line react-hooks/exhaustive-deps
  const recDays = useMemo(() => recoveryDays(S), [S.recoverySessions]) // eslint-disable-line react-hooks/exhaustive-deps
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
  // Nothing planned and nothing lifted, but a match or a run logged (#1942): not a rest day. The
  // row names it, done, and opens the day sheet as the rest day did, to add or change one.
  const sportToday = !S.active && !doneToday && !routine ? dayActivities(S, todayISO(), t, km => distText(S, km)) : null
  // Without a routine there is no day to rest from.
  const noPlan = !S.routines.length
  const calm = beforeFirstWorkout(S)
  const strip = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(wkStart); d.setDate(wkStart.getDate() + i)
    const iso = isoOf(d)
    const eff = effectiveRoutineIds(S, iso).length > 0, ovr = S.dayPlan[iso] !== undefined, done = doneDays.has(iso)
    // A day off with a note (#261) reads as excused, not as a plan that went by.
    // Activities (blue) and recovery sessions (teal) match the month calendar (sheets.jsx).
    const dot = done ? ' done' : dayNoteOf(S, iso) ? ' noted' : actDays.has(iso) ? ' sport' : recDays.has(iso) ? ' recov' : ovr && eff ? ' ovr' : eff ? ' plan' : ''
    strip.push(<div key={i} className={'wday' + (iso === todayISO() ? ' today' : '')} {...tappable(() => dayOverrideSheet(iso))}>
      <div className="lbl">{dayHead(d.getDay())}</div><div className="num">{d.getDate()}</div><div className={'dot' + dot} /></div>)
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
  const loop = rotating && !!queue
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
  // The streak card's fraction: the days of this week's plan done over the days it holds, or,
  // in a coach week, the queue's sessions and your own days together (lib/queue.js weekTally).
  const tally = weekTally(S, todayISO())
  const { done: doneThisWeek, planned: plannedPerWeek } = tally
  const left = workoutsLeft(S, todayISO())
  // The streak with its best run and freezes (lib/streak.js), read back from the workouts.
  const todayKey = todayISO()
  const streak = useMemo(() => streakInfo(S, todayKey), [S.workouts, S.weekStart, S.streakRule, S.recoverySessions, S.recoveryStreak, S.activities, S.activityStreak, todayKey]) // eslint-disable-line react-hooks/exhaustive-deps
  // Settings → Modules (lib/modules.js): what a module switched off hides here.
  const on = id => isOn(S, id)
  const bwPoints = S.bodyweight.slice(-30).map(b => ({ t: weighInAt(b), y: b.w, d: b.d }))

  // today's session shown right under the week strip
  // Once today is done, a tap opens what you did (Discord), and a second session is one more
  // tap from there (Start another session) instead of starting the routine over by accident.
  const againOpts = () => todayRoutines.length ? { again: () => startOrPreview(effectiveRoutineIds(useStore.getState().S, todayISO())) } : {}
  const onToday = () => {
    if (S.active) nav('/workout')
    else if (doneToday) workoutDetailSheet(doneToday, againOpts())
    else if (todayRoutines.length) startOrPreview(effectiveRoutineIds(S, todayISO()))
    // Nothing to put on the day yet: the plans, not a day sheet with an empty list (1.4.9).
    else if (noPlan && !sportToday) starterPlanSheet()
    else dayOverrideSheet(todayISO())
  }
  // A chip on the coach week's progress row starts that one routine, in any order. A session
  // already in progress wins, as on the today row — starting another would overwrite it.
  const progChip = programmeChip(S)
  const progLine = progChip && <button type="button" className="chip ichip prog-chip" onClick={() => nav('/plan/programmes')}><Icon name="calendar" /><span>{progChip}</span></button>
  const onQueueStart = id => { if (S.active) nav('/workout'); else startOrPreview([id]) }
  // A weekday trained separately (#908): each of its sessions gets a row of its own below, with
  // its own Start and its own Done. Only while nothing runs; a running one is the row above.
  const apartSessions = S.active ? [] : daySessionsStatus(S, todayISO()).filter(x => x.routines.length)
  const splitDay = apartSessions.length > 1
  // Two or more sessions done today (#1538): each gets its row, in the order you did them, and
  // opens its own workout. The row used to name only the last one, so the first looked lost.
  // What "Edit for today" offers: today's routines not trained yet.
  const editableToday = S.active ? [] : splitDay ? apartSessions.filter(x => !x.done).flatMap(x => x.ids) : doneToday ? [] : todayRoutines.map(r => r.id)
  const todayEdited = anyDayEdited(S, todayISO(), todayRoutines.map(r => r.id))
  const doneRows = !S.active && !splitDay && doneToday && loggedToday.length > 1
    ? [...loggedToday].sort((a, b) => (a.start || 0) - (b.start || 0)) : null

  // Once today's session is logged the row stops asking for it. The week strip already
  // knew (its dot goes 'done'); this row did not, so a finished day kept showing the
  // routine name behind a green Start tag and read as still outstanding (issue #4).
  // An in-progress session still wins — that one is happening right now. Tapping a done
  // row opens that workout, with Start another session there for a second one.
  const todayRows = splitDay ? apartSessions.map((x, i) => {
    const name = deriveSessionName(x.routines.map(r => r.name))
    return <div key={x.ids.join('+')} className="today-row today-split" data-tour={i ? undefined : 'today'} {...tappable(() => startOrPreview(x.ids))}>
      <div className="row" style={{ gap: 9, minWidth: 0 }}>
        <span className="lrow-i" style={{ background: x.done ? 'var(--surface-3)' : 'var(--acc)' }}>
          <Icon name={x.done ? 'checkCircle' : glyphOf(x.routines[0].emoji)} style={x.done ? { color: 'var(--acc-ink)' } : undefined} />
        </span>
        <div style={{ minWidth: 0 }}>
          <div className="lbl2">{t('Today')} · {t('{0} of {1}', String(i + 1), String(apartSessions.length))}</div>
          <div className="ttl">{x.done ? t('{0} (done)', name) : name}</div>
          {!x.done && anyDayEdited(S, todayISO(), x.ids) && <div className="ss day-edited">{t('edited for today')}</div>}
        </div>
      </div>
      {x.done ? <span className="tag today-done-tag">{t('Done')}</span>
        : <span className="row" style={{ gap: 8 }}><MiniBodyMap routines={x.routines} body={S.body} /><span className="tag acc">{t('Start')}</span></span>}
    </div>
  }) : doneRows ? doneRows.map((w, i) => <div key={w.id} className="today-row today-split" data-tour={i ? undefined : 'today'} {...tappable(() => workoutDetailSheet(w, againOpts()))}>
      <div className="row" style={{ gap: 9, minWidth: 0 }}>
        <span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="checkCircle" style={{ color: 'var(--acc-ink)' }} /></span>
        <div style={{ minWidth: 0 }}>
          <div className="lbl2">{t('Today')} · {t('{0} of {1}', String(i + 1), String(doneRows.length))}</div>
          <div className="ttl">{w.name ? t('{0} (done)', w.name) : t('Workout done')}</div>
        </div>
      </div>
      <span className="tag today-done-tag">{t('Done')}</span>
    </div>) : <div className="today-row" data-tour="today" {...tappable(onToday)}>
    <div className="row" style={{ gap: 9, minWidth: 0 }}>
      <span className="lrow-i" style={{ background: S.active ? 'var(--orange)' : doneToday ? 'var(--surface-3)' : routine ? 'var(--acc)' : sportToday ? 'var(--blue)' : 'var(--surface-3)',
        // the rest day's moon on the grey square: white on #e3e3e8 vanished in the light theme
        ...(!S.active && !doneToday && !routine && !sportToday ? { color: 'var(--label-2)' } : {}) }}>
        <Icon name={S.active ? (editingSaved ? 'pencil' : 'play') : doneToday ? 'checkCircle' : routine ? glyphOf(routine.emoji) : sportToday ? sportToday.icon : noPlan ? 'clipboard' : 'moon'}
          style={doneToday && !S.active ? { color: 'var(--acc-ink)' } : undefined} />
      </span>
      <div style={{ minWidth: 0 }}>
        {/* "rescheduled" rides on the label line: after two routines' names it was the part
            the title's two-line clamp cut off (he at 390, QA 1.4.7). */}
        <div className="lbl2">{t('Today')}{todayOvr && routine && !doneToday ? ' · ' + t('rescheduled') : ''}</div>
        <div className="ttl">{S.active ? (editingSaved ? S.active.name : t('{0} (in progress)', S.active.name))
          : doneToday ? (doneToday.name ? t('{0} (done)', doneToday.name) : t('Workout done'))
          : routine ? todayName : sportToday ? t('{0} (done)', sportToday.line) : noPlan ? t('No plan yet') : t('Rest day')}</div>
        {/* On a line of its own: behind a long name the title's clamp cut it off (QA 1.4.8). */}
        {!S.active && routine && !doneToday && todayEdited && <div className="ss day-edited">{t('edited for today')}</div>}
        {next && !doneToday && <div className="ss">{t('Next session: {0}, {1}', weekdayInText(next.weekday), next.routine.name)}</div>}
      </div>
    </div>
    {S.active ? <span className="tag" style={{ color: 'var(--orange-ink)', background: 'color-mix(in srgb,var(--orange) 16%,transparent)' }}>{editingSaved ? t('Edit') : t('Resume')}</span>
      : doneToday ? <span className="tag today-done-tag">{t('Done')}</span>
      : routine ? <span className="row" style={{ gap: 8 }}><MiniBodyMap routines={todayRoutines} body={S.body} /><span className="tag acc">{t('Start')}</span></span>
      : <Icon name="plus" className="chev" />}
  </div>

  const cards = [
      // Monday: Your week; the 1st: Your month (lib/recap.js). Off in Settings → Look & Home.
      { id: 'recap', node: <RecapHomeCard S={S} /> },
      // What has rested and what is still recovering, kindly (lib/recovery-hint.js).
      { id: 'recovery', node: on('health') && <RecoveryHint S={S} /> },
      // A deload week now or next, or a lighter week suggested (lib/deload-cycle.js).
      { id: 'deload', node: <DeloadCard S={S} /> },
      // This month's three challenges and how far you are (lib/challenges.js).
      { id: 'challenges', node: <ChallengesCard S={S} /> },
      // Jump to the gym check-in cards (QR membership codes). Shown here as a quick tap on
      // arrival at the gym; folds away per user via the "Gym check-in" switch in Settings.
      { id: 'checkin', node: on('checkin') && (
        <div className="card tap-host checkin-card">
          <CardHead icon="qr" tint="var(--blue)" eyebrow={t('At the gym')} title={t('Check in')} open={{ onClick: () => nav('/checkin') }}
            action={<Icon name="chevronRight" className="chev" />} />
          <LockerLine />
        </div>
      ) },
      { id: 'bodyweight', node: on('body') && <div className="card">
      {/* one trailing action, Log; the goal lives with the goal line and the weigh-ins below (P2) */}
      <CardHead icon="scale" tint="var(--teal)" title={t('Body weight')} className="bw-head"
        action={<Button size="sm" icon="plus" onClick={() => bwSheet()}>{t('Log')}</Button>} />
      {bw ? <>
        <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
          <div className="big">{fmtNum(bw.w)} <span className="muted" style={{ fontSize: 'var(--fs-callout)' }}>{S.unit}</span></div>
          {/* only when it actually moved — an unchanged weight used to read as "− 0" */}
          {!!delta && (
            <span className="small row" style={{ gap: 2, fontWeight: 500, color: bwDeltaColor(delta, bw.w) }}>
              <Icon name={delta > 0 ? 'arrowUp' : 'arrowDown'} style={{ fontSize: 'var(--fs-caption)' }} />
              {fmtNum(Math.abs(delta))}
            </span>
          )}
          <span className="dim small" style={{ marginInlineStart: 'auto' }}>{fmtDate(bw.d, true)}</span>
        </div>
        {S.targetW && (
          <div className="small row" style={{ color: 'var(--gold-ink)', marginTop: 4, gap: 5 }}>
            <Icon name="target" style={{ fontSize: 'var(--fs-footnote)' }} />
            <span>{t('Goal')} {fmtNum(S.targetW)} {S.unit} · {Math.abs(S.targetW - bw.w) < 0.05 ? t('reached!') : t(S.targetW > bw.w ? '{0} to gain' : '{0} to lose', fmtNum(Math.abs(S.targetW - bw.w)) + ' ' + S.unit)}</span>
          </div>
        )}
        <div className="chart" style={{ marginTop: 8 }}><LineChart points={bwPoints} h={130} unit={S.unit} goal={S.targetW} ariaLabel={t('Body weight')} /></div>
        {/* the weekly rate and, with one set, how it sits in its corridor (#759) */}
        <WeightRate S={S} />
        {/* every weigh-in, week by week with its average (Discord 'Weight') */}
        <div className="row between" style={{ marginTop: 4 }}>
          <Button size="sm" variant="ghost" icon="target" className="bw-goal" style={S.targetW ? { color: 'var(--gold-ink)' } : undefined} onClick={goalSheet}>{S.targetW ? fmtNum(S.targetW) : t('Goal')}</Button>
          <Button size="sm" variant="ghost" trailingIcon="chevronRight" data-tour="home-weighins" onClick={weighInsSheet}>{t('All weigh-ins')}</Button>
        </div>
      </> : <>
        <div className="muted small">{S.weighIn === false
          ? t('No weigh-ins yet. Log your weight to start the curve.')
          : t("No weigh-ins yet. Log your weight to start the curve. The first workout of the day asks too.")}</div>
        <Button size="sm" variant="ghost" icon="target" className="bw-goal" style={{ marginTop: 6, ...(S.targetW ? { color: 'var(--gold-ink)' } : {}) }} onClick={goalSheet}>{S.targetW ? fmtNum(S.targetW) : t('Goal')}</Button>
      </>}
    </div> },
      // The measurements you track, last reading and a small line each (components/MeasurementsCard.jsx).
      { id: 'measurements', node: on('body') && <MeasurementsCard S={S} /> },
      { id: 'streak', node: on('motivation') ? <div className="card tap-host streak-card">
      <SeasonDeco spot="home-streak" />
      {/* in season, a Santa hat on the flame (components/Seasonal.jsx) */}
      <CardHead className="streak-head" glyph={<span className="streak-flame-wrap"><StreakFlame lit={streak.current > 0} /><SeasonDeco spot="streak-flame" /></span>}
        title={t('{0} week streak', streak.current)} open={{ onClick: () => calendarSheet(), haspopup: 'dialog' }}
        sub={<>{doneThisWeek}{plannedPerWeek ? ' / ' + plannedPerWeek : ''} {t('this week')} · {tn('{0} workout total', '{0} workouts total', S.workouts.length)}</>}
        action={<Icon name="calendar" className="chev" style={{ fontSize: 'var(--fs-title3)' }} />} />
      {(streak.best > 0 || streak.freezes > 0) && <div className="muted small card-head-indent streak-meta-line"><StreakMeta info={streak} /></div>}
      <StreakParty S={S} info={streak} tally={tally} />
      {/* Settings → Look & Home → Weekly sets on Home (lib/muscle-targets.js): the muscle with
          the most room this week, one tap from the Stats card. */}
      {/* Straight to Stats → Lifts, where the card is, not to the top of Overview (P5 deep link). */}
      {S.homeMuscleSets === true && <WeeklySetsHomeLine S={S} onOpen={() => nav('/stats?section=lifts')} />}
    </div>
      // Motivation off: no streak card, but the weekly sets line it carried keeps a card of its own.
      : S.homeMuscleSets === true && <div className="card wsets-solo"><WeeklySetsHomeLine S={S} onOpen={() => nav('/stats?section=lifts')} /></div> },
  ].map(c => homeCardDue(S, c.id) ? c : { id: c.id, node: null })

  // No plan yet: the way to one. On a profile started from nothing it comes before the seasonal card,
  // which pushed its button off a small phone's screen; an older profile keeps its order (lib/calm-home.ts).
  const welcome = noPlan && !S.active && (
    <div className="card">
      <CardHead icon="calendar" title={t('Welcome!')} sub={t('Set up your weekly routine to get going, or grab a ready-made starter plan.')} />
      <Button variant="primary" icon="clipboard" onClick={starterPlanSheet}>{t('Pick a starter plan')}</Button>
      <div style={{ height: 8 }} /><Button onClick={() => nav('/plan')}>{t('Build my own plan')}</Button>
    </div>
  )
  const welcomeFirst = S.calmHome === true

  return <div className="narrow">
    <div className="hdr">
      <SeasonDeco spot="header-bats" />
      <div><h1>{user ? t('Hi {0}', user.name) : 'openGym'}</h1><div className="sub">{today.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' })}</div></div>
      <button className="iconbtn" data-tour="settings-gear" onClick={() => nav('/settings')} aria-label={trouble ? t('Settings') + ', ' + t('Connection problem') : t('Settings')}><Icon name="gear" />{trouble && <span className="tab-dot" aria-hidden="true" />}</button>
    </div>
    <TrainerNotice />

    <div className="card">
      {/* A running programme (lib/programmes.js) wrote this week's plan: where it stands, one tap from its screen. */}
      {!loop && progLine}
      {/* A loop or a coach week runs by order, not by weekday: today's workout comes first (#1975),
          then what follows it in one line, with the whole list a tap away (components/QueueRow.jsx).
          The queue's next session reaches the today row through effectiveRoutineIds like any
          planned routine. */}
      {loop ? <>
        {todayRows}
        <QueueRow S={S} today={todayISO()} onStart={onQueueStart} managed={managedQueue}
          shown={S.active ? S.active.routineIds || [S.active.routineId] : todayRoutines.map(r => r.id)} />
        {progLine}
      </> : rotating ? <div className="empty">
        {t('No rotation yet. Add routines to it in Plan.')}
        <div style={{ marginTop: 10 }}><Button size="sm" variant="tinted" onClick={() => nav('/plan')}>{t('Set up in Plan')}</Button></div>
      </div> : <>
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
      {!loop && todayRows}
      {/* openNutrition's fasting window (lib/sister-nutrition.js), when this device is linked. */}
      <FastingLine />
      {/* The row above starts today's plan in one tap, and so does the Start button in the tab
          bar — which is the whole problem when you want something else. Both jump straight into
          the planned session whenever there is one, so the Start screen (a freestyle session,
          and your other routines) is only reachable on a day with nothing planned. The one other
          way in, "Choose a different workout" on the weigh-in sheet, does not exist when the
          weigh-in is switched off. This is that door, and it starts nothing on its own.
          A new profile without a plan has nothing to be different from: the plan card is its next step. */}
      {!S.active && !(calm && noPlan) && <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
        <Button size="sm" variant="ghost" className="dim" icon="swap" onClick={startPickerSheet}>
          {t('Choose a different workout')}
        </Button>
        {/* Rotation mode has no week strip, and the today row starts what is planned, so a day
            changed for today had no way back to its day sheet (#1974). This is that way. */}
        {/* Today's exercises changed for today only, the routine left alone (lib/day-edit.ts). */}
        {editableToday.length > 0 && <Button size="sm" variant="ghost" className="dim" icon="pencil" onClick={() => editDay(todayISO(), editableToday)}>
          {t('Edit for today')}
        </Button>}
        {rotating && todayOvr && <Button size="sm" variant="ghost" className="dim" icon="calendar" onClick={() => dayOverrideSheet(todayISO())}>
          {t('Change today’s plan')}
        </Button>}
      </div>}
      <SeasonDeco spot="home-hero" />
    </div>

    {welcomeFirst && welcome}

    {/* Christmas (lib/seasonal.js): the advent calendar's card, 1 to 24 December, from the theme's chunk. */}
    <SeasonDeco spot="home-advent" />

    {/* December and January: the year in openGym is ready (lib/wrapped.js homeCardYear). */}
    {on('motivation') && <WrappedHomeCard S={S} />}

    {!welcomeFirst && welcome}

    {/* A new profile picks how forgiving its streak is, once, after its third workout
        (components/StreakRule.jsx, lib/calm-home.ts). */}
    {on('motivation') && streakRuleDue(S) && <StreakRuleWelcome />}

    {/* The streak opens its calendar from its text (CardHead open); the weekly-sets line and the
        party banner are buttons of their own beside it, not inside a card that is a button. */}
    {/* The cards below the plan are yours to arrange: Customize at the end of the page
        (components/PageLayout.jsx). Each keeps its own rule for when it has something to say, and
        on a new profile lib/calm-home.ts holds them back until there is a reason for them. */}
    <Arranged page="home" S={S} items={cards} />
    {(!calm || cards.some(c => c.node)) && <CustomizeLink page="home" />}
  </div>
}
