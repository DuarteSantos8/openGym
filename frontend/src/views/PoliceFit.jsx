// Police Prep: the police applicant hub. Hayden's daily briefing, the six physical standards
// with pass/fail tracking, the 12-week beginner/intermediate programme (installed as ordinary
// routines and a programme, so it runs in the normal workout screen), the rep-range rule, and
// the nutrition guides. All logic lives in lib/police/*, each with its test beside it.
//
// Copy here is English only: the programme is written for Australian police applicants. It is
// kept out of t() on purpose so the locale checks do not ask nineteen packs to translate it.
import { todayNow } from '../lib/police/today-now.js'
import { CHIRP_LEVELS, beepVolume, beep } from '../lib/police/bot-voice.js'
import { iconFor } from '../lib/police/emoji-icon.js'
import { HaydenMark } from '../components/HaydenBot.jsx'
import { exerciseNameFor } from '../lib/i18n-core.js'
import { EXIDX } from '../lib/exercises.js'
import { seenPatch, comfort } from '../lib/police/first-steps.js'
import { Thumb } from '../components/Media.jsx'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { DEMO } from '../lib/demo.js'
import { todayISO, localTZ } from '../lib/format.js'
import { lastBW, effectiveRoutineIds } from '../lib/history.js'
import Icon from '../components/Icon.jsx'
import DateField from '../components/DateField.jsx'
import { Button, NumberField, Segmented, Switch, TextField } from '../components/ui.jsx'
import { saveProgramme, startProgramme } from '../lib/programmes.js'
import { isOn } from '../lib/modules.js'
import { MOBILE, syncReminder } from '../lib/mobile.js'
import { pushSupported, enablePush } from '../lib/push.js'
import { MEALS, mealSettings } from '../lib/police/meal-reminders.js'
import { BRAND } from '../lib/police/brand.js'
import { DEFAULT_BEEP_TARGET, DEFAULT_BEEP_GOAL, BEEP_LEVELS, evaluate, readiness, fmtResult, bestResult, parseBeep, standardById, latestResult } from '../lib/police/standards.js'
import { REP_RANGES, rangeById, nextSetAdvice } from '../lib/police/set-advice.js'
import { LEVELS, PHASES, ACADEMY_PHASES, WEEKS, WARMUP, zone2, startForTest, daysUntil, planOptsOf, planWeekOf, planStart, PHASE_WORDS, weekPlan, phaseOf, templateWeek, buildPoliceProgramme, applyPhaseRange } from '../lib/police/programme.js'
import { DIETS, PRINCIPLES, RECOVERY, DISCLAIMER, SUPPLEMENTS, macroTargets, proteinFor, proteinTable, creatineFor } from '../lib/police/nutrition.js'
import { RUN_CARE, RUN_CARE_INTRO, findCare } from '../lib/police/run-care.js'
import { addMeal, removeMeal, dayTotals, lastDays, quickMeals, bodyProgress } from '../lib/police/meals.js'
import { bwSheet, startFlow, confirmSheet } from '../sheets.jsx'
import { deleteRoutine } from '../lib/routines.js'
import { installPlanIn } from '../lib/police/install-plan.js'
import { briefing, setLine, resultLine } from '../lib/police/jarvis.js'
import MusicBar from '../components/MusicBar.jsx'
import { useRun } from '../store/useRun.js'
import { runForRoutine } from '../lib/police/run-routines.js'
import BeepTrainer from '../components/BeepTrainer.jsx'
import { buildPushPlan, nudgeSettings } from '../lib/police/push-plan.js'
import { voiceCheck } from '../lib/police/voice.js'
import TestDay from '../components/TestDay.jsx'
import { testDayResults, retestDue } from '../lib/police/test-day.js'
import { RoundPick, PickRow } from '../components/StartPicker.jsx'
import { shareWin } from '../components/ShareWin.jsx'
import { useCrew, rejoinCrew } from '../components/Crew.jsx'
import { crewDate } from '../lib/police/crew.js'
import { api } from '../lib/api.js'
import { gapText, trendLine } from '../lib/police/pct-progress.js'
import { winText } from '../lib/police/cheer-text.js'
import { CAT_ICON } from '../lib/police/start-picks.js'
import { RUNS, CATEGORIES, runById, runForDay, runMinutes, runsThisWeek } from '../lib/police/runs.js'
import PlanDays from '../components/PlanDays.jsx'
import { isBadgeFit, toSignIn } from '../lib/police/guest.js'
import SwipeAway from '../components/SwipeAway.jsx'
import { KitRail, Commendations } from '../components/KitRail.jsx'
import { lastCheck } from '../lib/police/kit.js'
import { signPatch, hasPledged } from '../lib/police/pledge.js'
import { openPledge } from '../components/Pledge.jsx'
import { STANDARDS_SOURCE } from '../lib/police/why.js'
import { askForReview } from '../lib/police/review-ask.js'
import { bestsOn } from '../lib/police/road.js'
import { openGuide } from '../components/PocketGuide.jsx'
import { openTip } from '../components/PassItOn.jsx'
import { stripesOf, shiftPassFree } from '../lib/police/road.js'
import { SHORT, shownValue } from '../lib/police/ready-ring.js'
import Welcome from '../components/Welcome.jsx'
import CourseDiagram from '../components/CourseDiagram.jsx'
import '../police.css'

// The lean hub: the workout of the day, the plan to the test, the test itself. The rest is kept
// under More, one tap away, so a new recruit sees three things.
const TABS = [
  { value: 'today', label: 'Today', sym: '⭐' },
  { value: 'plan', label: 'Plan', sym: '📅' },
  { value: 'tests', label: 'PCT', sym: '🎯' },
  { value: 'more', label: 'More', sym: '➕' },
]
const MORE = [
  { value: 'run', label: 'Runs', sym: '🏃', sub: 'Hayden tells you when to run and when to walk' },
  { value: 'strength', label: 'Strength', sym: '🏋️', sub: 'How heavy to lift, and a warm-up' },
  { value: 'food', label: 'Food', sym: '🍽️', sub: 'What to eat to train well' },
  { value: 'care', label: 'Care', sym: '🩹', sub: 'Something sore? Start here' },
]
const ALL_TABS = [...TABS, ...MORE]
// The calm header's title for each page (the one bar is components/CalmNav.jsx).
const CALM_TITLE = { today: 'Hayden', plan: 'Plan', more: 'More', run: 'Runs', strength: 'Strength', food: 'Food', care: 'Care' }

// Symbols for the kinds of day and the recovery chips, so a week reads at a glance.
const DAY_ICON = { gym: 'dumbbell', run: 'figureRun', walk: 'figureRun', rest: 'moon', test: 'target' }

/** The hub's tabs: a symbol with a short word, six across. */
function PfTabs({ value, onChange }) {
  return <nav className="pf-tabbar" role="tablist" aria-label="BadgeFit">
    {TABS.map(x => { const on = x.value === value || (x.value === 'more' && MORE.some(m => m.value === value)); return <button key={x.value} role="tab" aria-selected={on} className={on ? 'on' : ''} onClick={() => onChange(x.value)}>
      <span aria-hidden="true"><Icon name={iconFor(x.sym)} /></span><small>{x.label}</small>
    </button> })}
  </nav>
}

const policeOf = S => S.police || {}
const usePolice = () => {
  const update = useStore(s => s.update)
  return patch => update(s => { s.police = { ...(s.police || {}), ...(typeof patch === 'function' ? patch(s.police || {}) : patch) } })
}

/** Reads text aloud with the browser's own voice, where there is one. */

// --- Today -------------------------------------------------------------------------------
function Today({ S, user, P, setTab, startRun, openTest }) {
  const nav = useNavigate()
  const ready = readiness(P.results, P.beepTarget)
  const pw = planWeekOf(P, todayISO())
  // On the Academy path the date is the Academy's first day (Setup), unless it is still the passed PCT's.
  const testName = P.track === 'academy' && P.afterTest === 'passed' && (!P.testDate || P.testDate >= todayISO()) ? 'Academy start' : (P.testName || '').trim() || 'PCT'
  const week = pw.week
  const dow = new Date().getDay()
  const plan = P.level && week ? weekPlan(P.level, week, P.age, planOptsOf(P)) : null
  const day = plan?.days.find(d => d.day === dow)
  const lines = useMemo(() => briefing({ name: P.name || user?.name, hour: new Date().getHours(), week, total: pw.last, final: pw.final, testName, day, ready, after: pw.after, seed: Number(todayISO().replace(/-/g, '')) }),
    [P.name, user?.name, week, pw.last, pw.final, day, pw.after, ready.passed, ready.weakest?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const fresh = !P.level || !P.start
  return <>
    {fresh && <Setup S={S} P={P} />}
    {fresh ? null : <div className="card pf-todaycard">
      <div className="row between"><h3>{pw.after ? `After your ${testName}` : pw.final ? `Final week · week ${week} of ${pw.last}` : `Week ${week} of ${pw.last}`}</h3><span className="pf-chip">Phase {plan.phase.n} of 3</span></div>
      <p className="pf-sub pf-explain">{pw.after
        ? `Your plan is done. It keeps going (later plan weeks, then peak weeks 9 to 11 in turn) so you stay fit. Got another test? Set the new date in Tests.`
        : pw.before
          ? pw.last < WEEKS || pw.startsIn <= 3
            ? `Your plan starts on Monday${pw.last < WEEKS ? ` and runs ${pw.last} weeks to your ${testName}` : ''}. Until then, try week 1's sessions or rest up.`
            : `Your 12-week plan starts in ${pw.startsIn} days, so it ends on your test day. Until then, repeat week 1 to build your base.`
          : pw.final
            ? `Your ${testName} is this week. Light training and good recovery: half the sets, same intensity, nothing to failure, sleep 8 hours, eat well. Arrive fresh.`
            : P.testDate
              ? `Your plan is ${pw.last} weeks, up to your ${testName}${pw.last > WEEKS ? ' (the 12-week cycle repeats, ending on test day)' : ''}. Week ${pw.last} is your final week: light training. Phase ${plan.phase.n}: ${PHASE_WORDS[plan.phase.n]}.`
              : `No ${P.track === 'academy' ? 'Academy' : 'test'} date yet, so a 12-week plan in 3 phases. Phase ${plan.phase.n}: ${PHASE_WORDS[plan.phase.n]}. Lifts in the ${plan.phase.range} rep range.`}</p>
      {/* Today as Home and Plan have it (lib/police/today-now.js): the real schedule, swaps and
          all, and done the same way, so a session finished here is done there too. */}
      {(() => {
        const iso = todayISO()
        const now = todayNow(S, iso)
        const ids = effectiveRoutineIds(S, iso)
        const runIds = ids.filter(id => runForRoutine(P, id, iso))
        const run = runIds.length ? runForRoutine(P, runIds[0], iso) : null
        const gymIds = now.gymIds
        const gymR = (S.routines || []).find(r => r.id === gymIds[0])
        return (now.today.kind !== 'rest' || !day) ? <DayCard today S={S} P={P} routine={gymR}
          d={{ kind: run && !gymIds.length ? (/walk/i.test(run.name) ? 'walk' : 'run') : now.today.kind === 'rest' ? 'rest' : 'gym', title: now.name || 'Rest day', minutes: now.minutes, details: day?.details || [] }} /> : <DayCard d={day} today />
      })()}
      {(() => {
        const iso = todayISO()
        const now = todayNow(S, iso)
        const ids = effectiveRoutineIds(S, iso)
        const runIds = ids.filter(id => runForRoutine(P, id, iso))
        const run = runIds.length ? runForRoutine(P, runIds[0], iso) : null
        const gymIds = now.gymIds
        const hasGym = gymIds.length > 0
        // Done today, each part on its own, by the same rule as Home: a logged workout covering
        // the routine (an untick on Plan sets this back).
        const covered = new Set(now.logged.flatMap(w => [].concat(w.routineIds ?? w.routineId ?? [])))
        const ranW = runIds.length && runIds.every(id => covered.has(id)) ? now.logged.filter(w => w.runLogId).at(-1) : null
        const ran = ranW ? { name: ranW.name, min: ranW.entries?.[0]?.sets?.[0]?.min ?? 0 } : null
        const doneW = !S.active && hasGym && gymIds.every(id => covered.has(id)) ? now.logged.filter(w => !w.runLogId).at(-1) : null
        const runPart = run && (ran
          ? <div className="pf-ran" key="r"><b>Run done</b><span>{ranName(ran)} · {ran.min} min</span></div>
          : <button key="r" className="pf-go" onClick={() => startRun(run)}>Start run · {run.name}</button>)
        const gymPart = hasGym && (doneW
          ? <div className="pf-ran" key="g"><b>Workout done</b><span>{doneW.name || 'Workout'}</span></div>
          : <button key="g" className="pf-go" onClick={() => {
            // Straight into today's gym session: one tap, no second Start on Home.
            if (S.active) { nav('/workout'); return }
            if (gymIds.length) startFlow(gymIds); else nav('/home')
          }}>{S.active ? 'Back to your workout' : 'Start workout'}</button>)
        // Done: the tick, the way Home says it. The card above already names today's session, so
        // only what was done on top of it is named here.
        if (now.done) { const extra = [...new Set(now.logged.map(w => w.name || 'Workout'))].filter(n => n !== now.name); return <div className="pf-ran"><b>✓ Done for today</b>{extra.length > 0 && <span>+ {extra.join(' · ')}</span>}</div> }
        if (runPart || gymPart) return <div className="pf-today-acts">{gymPart}{runPart}</div>
        if (day?.kind === 'test') return <button className="pf-go" onClick={openTest}>Start test day</button>
        return null
      })()}
      <PhaseSync S={S} P={P} week={pw.tw || 1} />
    </div>}

    <StatusStrip S={S} P={P} ready={ready} setTab={setTab} />
    <div className="card pf-jarvis">
      <div className="pf-jarvis-h"><HaydenMark /><b>{BRAND.coach}</b><span className="pf-sub">Your trainer</span></div>
      {lines.slice(1, 3).map((l, i) => <p key={i}>{l}</p>)}
      {!fresh && <JarvisSwitches S={S} P={P} />}
    </div>
  </>
}

/** Notifications allowed for BadgeFit: on the phone app its local ones, on the web the push from the server. */
async function allowNotifications(user, S, nextPolice) {
  if (MOBILE) {
    const ok = await syncReminder({ ...S, police: nextPolice }, true)
    if (!ok) throw new Error('Allow notifications for BadgeFit in your phone settings, then try again')
    return
  }
  if (!user) throw new Error('Sign in first: reminders come from your BadgeFit server')
  if (!pushSupported()) throw new Error('On iPhone: Share → Add to Home Screen, open BadgeFit from there, then turn this on')
  await enablePush()
}

/** Hayden's two switches: the morning nudge (with the test reminders) and music mode. */
function JarvisSwitches({ S, P }) {
  const setP = usePolice()
  const user = useStore(s => s.user)
  const [busy, setBusy] = useState(false)
  const nudge = nudgeSettings(P.nudge)
  const turnNudge = async on => {
    if (!on) { setP({ nudge: { ...nudge, on: false }, pushPlan: { on: false } }); return }
    setBusy(true)
    try {
      const next = { ...P, nudge: { ...nudge, on: true } }
      const plan = buildPushPlan(next, todayISO(), localTZ())
      await allowNotifications(user, S, { ...next, pushPlan: plan })
      setP({ nudge: next.nudge, pushPlan: plan })
      useUI.getState().toast(`Every morning at ${nudge.time}: today's session and the days left`)
    } catch (e) { useUI.getState().toast(e?.message || 'Notifications were not allowed') } finally { setBusy(false) }
  }
  // Folded: one line, "Hayden's settings", opened when wanted (nudge, voice, music, beeps).
  return <details className="pf-jsw pf-jsw-fold"><summary><span>Hayden's settings</span><Icon name="chevronDown" /></summary>
    {/* His spoken voice: off unless wanted (lib/police/voice.js). Text, tones and taps otherwise. */}
    <label className="pf-jsw-row"><span><b>Hayden's voice</b><small>Off: he talks in text, and tones and taps keep the time. On: he reads his lines out loud</small></span>
      <Switch checked={P.voice === true} onChange={() => setP({ voice: P.voice !== true })} aria-label="Hayden's voice" /></label>
    <label className="pf-jsw-row"><span><b>Morning nudge</b><small>Today's session and the days left, every morning at {nudge.time}</small></span>
      {nudge.on && <input type="time" value={nudge.time} aria-label="Nudge time" onChange={e => { if (!e.target.value) return; const n = { ...nudge, time: e.target.value }; setP(p => ({ nudge: n, pushPlan: buildPushPlan({ ...p, nudge: n }, todayISO(), localTZ()) })) }} />}
      <Switch checked={nudge.on} disabled={busy} onChange={() => turnNudge(!nudge.on)} aria-label="Morning nudge" /></label>
    {P.voice === true && <button type="button" className="pf-hear" disabled={busy} onClick={async () => {
      setBusy(true)
      try {
        const r = await voiceCheck('Hi, it\'s Hayden. This is how I sound in your workouts and on your runs. Let\'s get to work.')
        useUI.getState().toast(r.via === 'phone' ? `That was the phone's voice, because ${r.why}` : 'That was Hayden\'s Gemini voice.')
      } finally { setBusy(false) }
    }}>Hear Hayden</button>}
    {P.voice === true && <label className="pf-jsw-row"><span><b>Music mode</b><small>Training to Spotify or YouTube: Hayden keeps it short and uses the phone's voice, which talks over your music</small></span>
      <Switch checked={!!P.musicMode} onChange={() => setP({ musicMode: !P.musicMode })} aria-label="Music mode" /></label>}
    {/* Other members' Haydens nearby (components/NearbyBots.jsx): off unless switched on. */}
    {user && <label className="pf-jsw-row"><span><b>Meet bots nearby</b><small>Other members with BadgeFit open within about 300 m see your Hayden, your first name and three numbers (sessions this week, PCT ready, weeks in a row), and you see theirs. Where you are is never shown or kept</small></span>
      <Switch checked={!!P.nearbyOn} onChange={() => setP({ nearbyOn: !P.nearbyOn })} aria-label="Meet bots nearby" /></label>}
      {user && <label className="pf-jsw"><span><b>Show my today on my page</b><small>Followers see today's session by name, done or to do. Nothing else of your plan.</small></span>
        <Switch checked={P.shareToday !== false} onChange={() => setP({ shareToday: P.shareToday === false })} aria-label="Show my today on my page" /></label>}
      {user && <CrewSwitch />}
    {/* His robot beeps when you tap him (lib/police/bot-voice.js): off, quiet or loud. */}
    <div className="pf-jsw-row"><span><b>Hayden's beeps</b><small>The little robot sounds he makes when you tap him</small></span>
      <Segmented options={CHIRP_LEVELS} value={CHIRP_LEVELS.find(l => l.value === beepVolume(P))?.value ?? 0.35}
        onChange={v => { setP({ botBeeps: v }); beep('happy', v) }} /></div>
  </details>
}

/** Everything beyond today, the plan and the test, filed in one list: one tap away. */
const MORE_ICON = { run: 'figureRun', strength: 'dumbbell', food: 'flame', care: 'heart' }
function More({ setTab, calm }) {
  const nav = useNavigate()
  // With the calm look: a grid of tiles, a picture and a name each, nothing to read.
  if (calm) {
    const guestHere = !useStore.getState().user && !DEMO
    const tile = (icon, label, go) => <button key={label} className="pf-mtile" onClick={go}><span aria-hidden="true"><Icon name={icon} /></span><b>{label}</b></button>
    return <div className="pf-mgrid">
      {/* The test first, top left: it is what all of this is for. */}
      {tile('target', (useStore.getState().S.police?.testName || 'PCT').trim() || 'PCT', () => setTab('tests'))}
      {MORE.map(m => tile(MORE_ICON[m.value] || 'list', m.label, () => setTab(m.value)))}
      {tile('chart', 'Progress', () => nav('/stats'))}
      {tile('list', 'Exercises', () => nav('/library'))}
      {/* Your own Hayden: his colour and the gear he has earned (views/MyHayden.jsx). Hayden's chat is
          the middle tab of the bar. */}
      <button key="My Hayden" className="pf-mtile" onClick={() => nav('/my-hayden')}><span aria-hidden="true"><HaydenMark size={30} /></span><b>My Hayden</b></button>
      {tile('gear', 'Settings', () => nav('/settings'))}
    </div>
  }
  const row = (icon, label, sub, go) => <button key={label} className="pf-more-row" onClick={go}><span className="pf-more-i" aria-hidden="true"><Icon name={icon} /></span><span><b>{label}</b><small>{sub}</small></span><Icon name="chevronRight" /></button>
  return <div className="card pf-more-list">
    {MORE.map(m => row(MORE_ICON[m.value] || 'list', m.label, m.sub, () => setTab(m.value)))}
    {row('personCircle', 'Community', 'Train alongside other recruits', () => nav('/community'))}
  </div>
}

/** Three numbers at a glance: days to the test, readiness, weight change. Each opens its tab. */
function StatusStrip({ S, P, ready, setTab }) {
  const left = P.testDate ? daysUntil(P.testDate, todayISO()) : null
  const bw = (S.bodyweight || []).filter(b => b && Number(b.w) > 0).sort((a, b) => (a.d < b.d ? -1 : 1))
  const nowKg = bw.length ? Number(bw.at(-1).w) : Number(P.weightKg) || null
  const startKg = Number(P.weightKg) || (bw[0] ? Number(bw[0].w) : null)
  const change = nowKg && startKg ? Math.round((nowKg - startKg) * 10) / 10 : null
  // Only what there is to show: no empty boxes, and no "0% ready" before anything is tested.
  const tested = ready.rows.some(r => r.ev)
  const tiles = [
    left != null && left >= 0 && <button key="d" onClick={() => setTab('tests')}><b>{left}</b><span>days to {(P.testName || '').trim() || 'PCT'}</span></button>,
    tested && <button key="r" onClick={() => setTab('tests')}><b>{ready.pct}%</b><span>ready</span></button>,
    nowKg && <button key="w" onClick={() => setTab('tests')}><b>{nowKg}</b><span>{change ? `${change > 0 ? '+' : ''}${change} kg since start` : 'kg'}</span></button>,
  ].filter(Boolean)
  if (!tiles.length) return null
  return <div className="pf-strip" style={{ gridTemplateColumns: `repeat(${tiles.length}, 1fr)` }}>{tiles}</div>
}

/** Days to the test, and setting its date: the programme then counts down so week 12 is test week. */
function TestCountdown({ S, P }) {
  const update = useStore(s => s.update)
  const left = P.testDate ? daysUntil(P.testDate, todayISO()) : null
  const name = (P.testName || '').trim() || 'PCT'
  const pw = planWeekOf(P, todayISO())
  const setDate = d => update(s => {
    const prev = s.police || {}
    const next = { ...prev, testDate: d || undefined, planV: 3 }
    // The lifts move to the rep range of the week the new plan puts the member in.
    if (d && startForTest(d) && prev.level) {
      // The plan keeps its start and stretches or shrinks to the new date.
      next.start = prev.start || planStart(d, todayISO())
      const w = planWeekOf(next, todayISO()).tw || 1
      next.phase = phaseOf(prev.level, w, prev.track).n
      if (prev.keys) s.routines = applyPhaseRange(s.routines, prev.level, w, prev.keys, prev.track)
    }
    s.police = next
  })
  return <div className="card pf-count">
    {left != null && left >= 0
      ? <div className="pf-count-n"><b>{left}</b><span>{left === 1 ? 'day' : 'days'} to your {name}</span></div>
      : <div className="pf-count-n"><b>{name}</b><span>set the date</span></div>}
    <div className="pf-count-m">
      <div className="pf-2">
        <label>Event<TextField value={P.testName ?? ''} placeholder="PCT" maxLength={24} onChange={e => update(s => { s.police = { ...(s.police || {}), testName: e.target.value } })} /></label>
        <label>Date<DateField value={P.testDate || ''} min={todayISO()} label={(P.testName || '').trim() || 'PCT'} onChange={setDate} compact /></label>
      </div>
    </div>
  </div>
}

/** Weight from the start of the programme to now, toward the goal weight (Settings → goal). */
function BodyCard({ S, P }) {
  const nav = useNavigate()
  const unit = S.unit === 'lb' ? 'lb' : 'kg'
  const b = bodyProgress(S.bodyweight, { startISO: P.start, startWeight: P.startWeight, goal: S.targetW })
  const spark = b && b.series.length > 1 ? (() => {
    const lo = Math.min(...b.series), hi = Math.max(...b.series), r = hi - lo || 1
    return b.series.map((w, i) => `${(i / (b.series.length - 1)) * 100},${30 - ((w - lo) / r) * 28 - 1}`).join(' ')
  })() : null
  return <div className="card pf-body">
    <div className="row between"><h3>Body</h3><Button size="sm" variant="primary" onClick={() => bwSheet()}>+ Weight</Button></div>
    {b ? <>
      <div className="pf-macros pf-bodyn">
        <div><b>{b.start}</b><span>start {unit}</span></div>
        <div><b>{b.now}</b><span>now {unit}</span></div>
        <div><b className={b.change <= 0 ? 'up' : 'down'}>{b.change > 0 ? '+' : ''}{b.change}</b><span>change</span></div>
        {b.toGoal != null && <div><b>{b.toGoal > 0 ? b.toGoal : '✓'}</b><span>{b.toGoal > 0 ? 'to goal' : 'goal hit'}</span></div>}
      </div>
      {b.pct != null && <div className="pf-bar"><span style={{ width: b.pct + '%' }} /></div>}
      {spark && <svg className="pf-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points={spark} /></svg>}
    </> : <p className="pf-sub">Log your weight a few mornings a week, same time, before breakfast. The weekly average is what counts.</p>}
    <div className="pf-actions">
      <Button size="sm" onClick={() => nav('/measurements')}>Measure</Button>
    </div>
  </div>
}

/**
 * The welcome: three questions a beginner can answer in ten seconds, then one button. With a
 * test date the plan opens on the week that leads to it, already on that week's rep range.
 */
/**
 * Puts a BadgeFit plan on Home: its routines (gym days and runs), its weekly schedule as the
 * running programme, the lifts in the current phase's rep range. `choice`: 'badgefit' (gym and
 * runs) or 'run' (running focus). A plan already running keeps its start, so switching does not
 * restart the weeks; the routines of the plan it replaces are removed, your own are kept.
 */
function installPlan(update, P, { level, choice = 'badgefit', date = P.testDate, kg = null, noGym = P.academyStyle === 'nogym' }) {
  // The same plan track as now: the Academy prep plan stays the Academy prep plan (gym or no gym).
  update(s => installPlanIn(s, { level, choice, date, kg, track: P.track, noGym }))
}

const ACADEMY_STYLES = [
  { id: 'gym', title: 'Gym, 6 days', sub: 'Lifts, a circuit, steady and long runs' },
  { id: 'nogym', title: 'No gym, 3 days', sub: 'Push-ups, rows, plank and runs. A real coach\'s plan' },
]

const PLAN_CHOICES = [
  { id: 'badgefit', title: 'BadgeFit plan', sub: 'Gym days and runs on your level, ending on your test' },
  { id: 'run', title: 'Running focus', sub: 'Same base, more running: a second interval day and, for intermediate, an easy Sunday run' },
  { id: 'own', title: 'My own plan', sub: 'Hayden builds one around what you like, on your BadgeFit level and test date' },
]

/** Which plan Home follows: BadgeFit, running focus, or one Hayden builds (the Coach). */
function PlanChoice({ S, P }) {
  const update = useStore(s => s.update)
  const guest = !useStore(s => s.user) && !DEMO
  const nav = useNavigate()
  const onHome = !!S.programme?.id && S.programme.id === P.programmeId
  const current = onHome ? (P.planChoice || 'badgefit') : null
  const level = P.level || 'beginner'
  const pick = id => {
    if (id === 'own') {
      if (!isOn(S, 'coach')) { useUI.getState().toast('Hayden builds plans once the AI coach is switched on in Settings'); return }
      update(s => { s.police = { ...(s.police || {}), planChoice: 'own' } })
      nav('/coach/intake')
      return
    }
    if (id === current) return
    confirmSheet({
      title: id === 'run' ? 'Switch to running focus?' : 'Use the BadgeFit plan?',
      message: `Home then follows this plan, from the week you are in. Your own routines stay under Plan, nothing is deleted.`,
      confirmText: 'Use this plan',
      onConfirm: () => { installPlan(update, P, { level, choice: id }); useUI.getState().toast('Done. Home shows this plan now.') },
    })
  }
  const pickStyle = id => {
    if ((P.academyStyle === 'nogym' ? 'nogym' : 'gym') === id) return
    confirmSheet({
      title: id === 'nogym' ? 'Switch to the no-gym plan?' : 'Switch to the gym plan?',
      message: 'Home then follows this plan, from the week you are in. Workouts you logged stay in your stats.',
      confirmText: 'Use this plan',
      onConfirm: () => { installPlan(update, P, { level, choice: P.planChoice === 'run' ? 'run' : 'badgefit', noGym: id === 'nogym' }); useUI.getState().toast(id === 'nogym' ? 'Done. 3 days a week, no gym needed.' : 'Done. Gym days are back on Home.') },
    })
  }
  return <div className="card pf-planpick">
    <h3>Your plan</h3>
    {!onHome && P.planChoice === 'upload' && <p className="pf-sub">Home follows the program you uploaded. Pick another below any time.</p>}
    {P.uploadIds?.length > 0 && <button className="btn ghost pf-unload" onClick={() => confirmSheet({
      title: 'Remove your uploaded program?',
      message: P.planChoice === 'upload' ? 'Its days come off your plan and the BadgeFit plan goes back on Home. Workouts you logged stay in your stats.' : 'Its days come off your plan. Workouts you logged stay in your stats.',
      confirmText: 'Remove it', danger: true,
      onConfirm: () => {
        const back = P.planChoice === 'upload'
        update(s => { for (const id of s.police?.uploadIds || []) deleteRoutine(s, id); s.police = { ...(s.police || {}), uploadIds: undefined, ...(back ? { planChoice: 'badgefit' } : {}) } })
        if (back) installPlan(update, { ...P, planChoice: 'badgefit' }, { level, choice: 'badgefit' })
        useUI.getState().toast('Your uploaded program is removed')
      },
    })}>Remove my uploaded program</button>}
    {!onHome && P.planChoice !== 'own' && P.planChoice !== 'upload' && <p className="pf-warn">Home is following other routines right now, not your BadgeFit plan. Pick one below to put it on Home.</p>}
    {P.planChoice === 'own' && !onHome && <p className="pf-sub">Home follows the plan Hayden built you. Pick another below any time.</p>}
    {P.track === 'academy' && <>
      <p className="pf-sub"><b>Academy prep:</b> with a gym, or a coach's plan you can do anywhere.</p>
      <div className="pf-choice">{ACADEMY_STYLES.map(c => <button key={c.id} className={(P.academyStyle === 'nogym' ? 'nogym' : 'gym') === c.id ? 'on' : ''} onClick={() => pickStyle(c.id)}><b>{c.title}</b><small>{c.sub}</small></button>)}</div>
    </>}
    <div className="pf-choice">{PLAN_CHOICES.map(c => { const locked = guest && c.id !== 'badgefit'; return <button key={c.id} className={(current === c.id || (c.id === 'own' && P.planChoice === 'own' && !onHome)) ? 'on' : locked ? 'locked' : ''} onClick={() => (locked ? membersOnly() : pick(c.id))}><b>{c.title}</b><small>{locked ? 'Members' : c.sub}</small></button> })}</div>
  </div>
}

/** The Intermediate plan is for members: a guest gets the simple plan. */
const membersOnly = () => useUI.getState().toast('Sign up free to unlock this')

/**
 * The plan from the welcome's answers: installed, the day you joined kept (so the Road never shows
 * days from before it), and Hayden's nudge set to when you train. On the phone the notification
 * question comes now, while it makes sense: "Hayden nudges you then".
 */
function buildFromWelcome({ path, date, level, runWalk, time, pledged }, nav) {
  const today = todayISO()
  const st0 = useStore.getState()
  st0.update(s => {
    if (path === 'academy') {
      installPlanIn(s, { level, choice: 'badgefit', date, track: 'academy' })
      s.police = { ...s.police, afterTest: 'passed', stage: 'passed', runWalk: false }
    } else {
      installPlanIn(s, { level, choice: 'badgefit', date })
      s.police = { ...s.police, runWalk: level === 'beginner' && !!runWalk }
    }
    const nudge = { ...nudgeSettings(s.police.nudge), on: false, ...(time?.time ? { time: time.time } : {}) }
    s.police = { ...s.police, joined: s.police.joined || today, trainAt: time?.id || null, nudge, ...(pledged ? signPatch({ testDate: date || null }, today) : {}) }
  })
  nav('/home', { replace: true })
  if (!time?.time) return
  const st = useStore.getState()
  if (!MOBILE && !st.user) return
  const next = { ...st.S.police, nudge: { ...nudgeSettings(st.S.police.nudge), on: true } }
  const plan = buildPushPlan(next, today, localTZ())
  allowNotifications(st.user, st.S, { ...next, pushPlan: plan })
    .then(() => useStore.getState().update(s => { s.police = { ...(s.police || {}), nudge: next.nudge, pushPlan: plan } }))
    .catch(() => { /* not allowed: Hayden stays on the Road, no nudge */ })
}

function Setup({ S, P }) {
  const update = useStore(s => s.update)
  const setP = usePolice()
  const guest = !useStore(s => s.user) && !DEMO
  // Where they are: training for the PCT, or passed it and heading to the Academy (its own plan,
  // lib/police/programme.js academyWeek, ending on the Academy's first day when a date is set).
  const [path, setPath] = useState(P.track === 'academy' ? 'academy' : 'pct')
  const academy = path === 'academy'
  const [level, setLevel] = useState(guest ? 'beginner' : P.level || 'beginner')
  const [date, setDate] = useState(P.testDate || '')
  const [kg, setKg] = useState(P.weightKg ?? null)
  const [style, setStyle] = useState(P.academyStyle === 'nogym' ? 'nogym' : 'gym')
  // New to running: the first four weeks jog and walk in turns (weekPlan, opts.runWalk).
  const [jog, setJog] = useState(P.runWalk ? 'no' : 'yes')
  const pick = id => {
    if (id === 'academy' && guest) { membersOnly(); return }
    setPath(id)
    if (id !== path) setDate('')
  }
  const build = () => {
    if (academy) {
      update(s => {
        installPlanIn(s, { level, choice: 'badgefit', date, kg, track: 'academy', noGym: style === 'nogym' })
        s.police = { ...s.police, afterTest: 'passed', stage: 'passed', runWalk: false }
      })
      useUI.getState().toast(date ? 'Academy prep starts now. Your plan ends on your first day.' : 'Academy prep starts now: 12 weeks, more running, more lifting.')
      return
    }
    installPlan(update, P, { level, choice: 'badgefit', date, kg })
    setP({ runWalk: level === 'beginner' && jog === 'no' })
    useUI.getState().toast(date ? 'Week 1 starts now. Your plan ends on your test week.' : 'Your 12 weeks start today. Let us get to work.')
  }
  // One tile per answer, the app's own date picker and number field (not the phone's).
  const tile = (on, icon, title, sub, onClick) => <button key={title} type="button" className={'pf-tile-q' + (on ? ' on' : '')} aria-pressed={on} onClick={onClick}>
    <span className="pf-tile-i" aria-hidden="true"><Icon name={icon} /></span><b>{title}</b><small>{sub}</small></button>
  return <div className="pf-welcome pf-setup">
    <div className="pf-tiles">
      {tile(!academy, 'target', 'PCT', 'Training for the test', () => pick('pct'))}
      {tile(academy, 'shield', 'Academy', guest ? 'Members · sign up' : 'Passed, heading in', () => pick('academy'))}
    </div>
    <p className="pf-q">Where are you now?</p>
    <div className="pf-tiles">
      {tile(level === 'beginner', 'sunrise', 'New to training', 'Or it has been a while', () => setLevel('beginner'))}
      {tile(level === 'intermediate', 'dumbbell', guest ? 'Members' : 'I train regularly', guest ? 'Sign up to unlock' : '6 months or more', () => (guest ? membersOnly() : setLevel('intermediate')))}
    </div>
    {!academy && level === 'beginner' && <>
      <p className="pf-q">Jog 20 minutes without stopping?</p>
      <div className="pf-tiles">
        {tile(jog === 'yes', 'figureRun', 'Yes', 'Start with runs', () => setJog('yes'))}
        {tile(jog === 'no', 'steps', 'Not yet', 'Jog and walk first', () => setJog('no'))}
      </div>
    </>}
    {academy && <>
      <p className="pf-q">Where do you train?</p>
      <div className="pf-tiles">{ACADEMY_STYLES.map(c => tile(style === c.id, c.id === 'gym' ? 'dumbbell' : 'house', c.title, c.sub, () => setStyle(c.id)))}</div>
    </>}
    <div className="pf-tiles">
      <label className="pf-tile-q pf-tile-f"><span className="pf-tile-i" aria-hidden="true"><Icon name="calendar" /></span><b>{academy ? 'Academy start' : 'Test date'}</b>
        <DateField value={date} min={todayISO()} label={academy ? 'Academy start date' : 'PCT date'} onChange={setDate} compact /><small>If booked</small></label>
      <label className="pf-tile-q pf-tile-f"><span className="pf-tile-i" aria-hidden="true"><Icon name="scale" /></span><b>Weight</b>
        <span className="pf-kg"><NumberField className="field" value={kg} nullable onChange={setKg} aria-label="Weight in kg" placeholder="–" /><small>kg</small></span></label>
    </div>
    <button className="pf-go" onClick={build}>Start my plan</button>
    {S.programme && <p className="pf-sub">This replaces the programme running now.</p>}
    {!academy && <button className="pf-link" onClick={() => setP({ level, start: P.start || planStart(date || null, todayISO()), planV: 3, ...(date ? { testDate: date } : {}) })}>Just show me the plan, I will track it myself</button>}
  </div>
}

/** When the calendar has moved into a new phase, offers to move the lifts to its rep range. */
function PhaseSync({ S, P, week }) {
  const update = useStore(s => s.update)
  const phase = phaseOf(P.level, week, P.track)
  if (!P.keys || (P.phase || 1) >= phase.n) return null
  return <div className="pf-note">
    <b>Phase {phase.n} starts this week.</b> Move your lifts to {phase.range} reps?
    <Button size="sm" variant="primary" onClick={() => {
      update(s => {
        s.routines = applyPhaseRange(s.routines, P.level, week, P.keys, P.track)
        s.police = { ...(s.police || {}), phase: phase.n }
      })
      useUI.getState().toast(`Phase ${phase.n}: ${phase.range} reps. Heavier now.`)
    }}>Update my lifts</Button>
  </div>
}

// A day of the plan as a picture-led tile: the day, a short name, the minutes, and pictures of
// what is in it (the first exercises of a gym day; a symbol for a run, a walk or a rest). The
// words (what to focus on, recovery) open on a tap, so the week reads at a glance.
function DayCard({ d, today, S = null, P = null, routine: given = null }) {
  const [open, setOpen] = useState(false)
  const rid = d.key && P?.keys?.[d.key]
  const routine = given || (rid && d.kind === 'gym' ? (S?.routines || []).find(r => r.id === rid) : null)
  const all = (routine?.ex || []).map(e => EXIDX[e.id]).filter(Boolean)
  const pics = all.slice(0, 3)
  return <div className={'pf-day pf-tile pfk-' + d.kind + (today ? ' on' : '')} onClick={() => setOpen(o => !o)} role="button" aria-expanded={open}>
    <div className="pf-tile-h">
      <span className="pf-tile-d">{today ? 'Today' : String(d.dayName).slice(0, 3)}</span>
      <span className="pf-tile-m"><b>{d.title}</b>{d.minutes ? <small>{d.minutes} min</small> : null}</span>
      <span className="pf-tile-p" aria-hidden="true">
        {pics.length ? pics.map(ex => <Thumb key={ex.id} ex={ex} />) : <span className="pf-tile-i"><Icon name={DAY_ICON[d.kind] || 'calendar'} /></span>}
      </span>
    </div>
    {open && (all.length
      ? <div className="pf-pics">{all.map(ex => <figure key={ex.id}><Thumb ex={ex} /><figcaption>{exerciseNameFor(ex)}</figcaption></figure>)}</div>
      : <ul>{d.details.slice(0, 2).map((x, i) => <li key={i}>{x}</li>)}</ul>)}
  </div>
}

// --- Run ---------------------------------------------------------------------------------
function RunTab({ S, P, startRun }) {
  // Opens on one kind of run (today's, or the first), not the whole list: a short page.
  // A kind asked for in the link (the Start sheet: ?tab=run&cat=walk) opens on that kind.
  const [params] = useSearchParams()
  const linked = CATEGORIES.some(c => c.id === params.get('cat')) ? params.get('cat') : null
  const [cat, setCat] = useState(linked)
  useEffect(() => { if (linked) setCat(linked) }, [linked])
  const pw = planWeekOf(P, todayISO())
  const week = pw.week
  const plan = P.level && week ? weekPlan(P.level, week, P.age, planOptsOf(P)) : null
  const todayRun = runForDay(plan?.days.find(d => d.day === new Date().getDay()))
  const done = runsThisWeek(P.runLog, todayISO())
  const ranToday = (P.runLog || []).filter(r => r.at === todayISO()).at(-1)
  const shown = cat || todayRun?.cat || CATEGORIES[0].id
  const list = shown === 'all' ? RUNS : RUNS.filter(r => r.cat === shown)
  const catOf = id => CATEGORIES.find(c => c.id === id)
  return <>
    {todayRun && <div className="card pf-todayrun">
      <span className="pf-sub">Today's run</span>
      <h3>{todayRun.name}</h3>
      <p className="pf-sub">{runMinutes(todayRun)} min</p>
      {ranToday ? <div className="pf-ran"><b>Today complete</b><span>{ranName(ranToday)} · {ranToday.min} min done</span></div>
        : <button className="pf-go" onClick={() => startRun(todayRun)}>Start</button>}
    </div>}
    <div className="pf-strip pf-strip3">
      <div><b>{done.length}</b><span>runs this week</span></div>
      <div><b>{done.reduce((a, r) => a + (r.min || 0), 0)}</b><span>minutes</span></div>
      <div><b>{Math.round(done.reduce((a, r) => a + (Number(r.km) || 0), 0) * 10) / 10}</b><span>km</span></div>
    </div>
    {/* The kinds of run as round buttons, swiped sideways: the one shown is lit. */}
    <PickRow label="Run type">
      {CATEGORIES.map(c => <RoundPick key={c.id} icon={CAT_ICON[c.id]} label={c.name} on={shown === c.id} onClick={() => setCat(c.id)} />)}
      <RoundPick icon="list" label="All" on={shown === 'all'} onClick={() => setCat('all')} />
    </PickRow>
    <div className="card pf-runs">{list.map(r => <button key={r.id} className="pf-run" onClick={() => startRun(r)}>
      <span className="pf-run-e pf-more-i" aria-hidden="true"><Icon name={CAT_ICON[r.cat] || 'figureRun'} /></span>
      <span className="pf-run-m"><b>{r.name}</b><small>{runMinutes(r)} min · {r.km}</small></span>
      <Icon name="chevronRight" />
    </button>)}</div>
    <Fold id="music" title="Music"><MusicBar /></Fold>
    {(P.runLog || []).length > 0 && <Fold id="recentruns" title="Recent runs">
      {(P.runLog || []).slice(-6).reverse().map(r => <div key={r.id} className="pf-logrow">
        <span>{runById(r.run)?.name || 'Run'}</span><small>{r.at} · {r.min} min{r.km ? ` · ${r.km} km` : ''}{r.rpe ? ` · effort ${r.rpe}/10` : ''}</small>
      </div>)}
    </Fold>}
  </>
}

// --- Tests -------------------------------------------------------------------------------
function Tests({ S, P, openBeep, openTest }) {
  const setP = usePolice()
  const ready = readiness(P.results, P.beepTarget)
  const [open, setOpen] = useState(null)
  // Test day once a week: when it is due again, on the Test day tile.
  const due = retestDue(P.results, todayISO())
  const dueText = !due.last ? 'Find your start' : due.due ? 'Due today' : `Next ${new Date(due.next + 'T12:00:00').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}`
  return <>
    {/* What you came for first: where you stand and the two tools. The date and the beep marks
        are settings, folded underneath. */}
    <div className="card pf-ready">
      {/* Nothing tested yet is a starting point, not a fail. */}
      {ready.rows.every(r => !r.ev)
        ? <><b>Not tested yet</b><span>Do Test day to find your starting point</span></>
        : <><b>{ready.passed} of {ready.rows.length}</b><span>standards passing{ready.rows.some(r => !r.ev) ? `, ${ready.rows.filter(r => !r.ev).length} not tested yet` : ''}</span></>}
    </div>
    <TestDateRow P={P} />
    <div className="pf-tools">
      <button className={'card pf-tool' + (due.due || !due.last ? ' due' : '')} onClick={openTest}><span className="pf-more-i" aria-hidden="true"><Icon name="target" /></span><b>Test day</b><small>{dueText}</small></button>
      <button className="card pf-tool" onClick={openBeep}><span className="pf-more-i" aria-hidden="true"><Icon name="timer" /></span><b>Beep test trainer</b></button>
    </div>
    {ready.rows.map(({ std, latest, ev }) => <div key={std.id} className="card pf-std">
      <button className="pf-std-h" onClick={() => setOpen(open === std.id ? null : std.id)}>
        <span className={'pf-std-dot' + (ev ? (ev.pass ? ' pass' : ' fail') : '')} aria-hidden="true">{ev?.pass ? <Icon name="check" /> : null}</span>
        <span className="pf-std-m">
          <b>{std.name}</b>
          <span className="pf-sub">{std.id === 'beep' ? `Level ${P.beepTarget || DEFAULT_BEEP_TARGET}` : `${std.better === 'lower' ? 'Under ' : ''}${std.min} ${std.unit}${std.perHand ? ' each hand' : ''}${P.afterTest === 'passed' && std.academy ? ` · Academy: ${std.academy} ${std.unit}` : ''}`}</span>
        </span>
        {ev ? <span className={'pf-chip ' + (ev.pass ? 'pass' : 'fail')}>{ev.pass ? 'PASS' : `${ev.pct}%`}</span> : <span className="pf-chip">Not tested</span>}
      </button>
      {ev && <div className="pf-bar"><span style={{ width: ev.pct + '%' }} /></div>}
      {/* What is left to pass, in plain words, and every attempt as a line with the pass mark. */}
      {latest && gapText(std.id, latest.v, P.beepTarget) && <p className="pf-gap">{gapText(std.id, latest.v, P.beepTarget)}</p>}
      {(() => { const t = trendLine(P.results, std.id, P.beepTarget); return t && <svg className="pf-trend" viewBox="0 0 300 60" role="img" aria-label={`${std.name}: your attempts against the pass mark`}>
        <line x1="0" x2="300" y1={t.passY} y2={t.passY} className="pf-trend-pass" />
        <path d={t.path} className="pf-trend-line" />
        {t.dots.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r="4" className={d.pass ? 'pass' : ''} />)}
      </svg> })()}
      {latest && <p className="pf-sub">Latest: {fmtResult(std.id, latest.v)} on {latest.at}{(() => { const b = bestResult(P.results, std.id); return b && b !== latest ? ` · Best: ${fmtResult(std.id, b.v)}` : '' })()}</p>}
      {open === std.id && <><LogForm std={std} P={P} onDone={() => setOpen(null)} /><Attempts std={std} P={P} /></>}
    </div>)}
    <Fold id="beepmarks" title="Beep test: pass mark and your goal">
      <p className="pf-sub">Pass/fail is judged on the pass mark. Train for the goal above it, so test day feels comfortable. Standards differ by state and change: check your service's current requirement.</p>
      <div className="pf-2">
        <label>Pass mark<TextField value={P.beepTarget || DEFAULT_BEEP_TARGET} inputMode="decimal" onChange={e => setP({ beepTarget: e.target.value })} /></label>
        <label>Training goal<TextField value={P.beepGoal || DEFAULT_BEEP_GOAL} inputMode="decimal" onChange={e => setP({ beepGoal: e.target.value })} /></label>
      </div>
      {(!parseBeep(P.beepTarget || DEFAULT_BEEP_TARGET) || !parseBeep(P.beepGoal || DEFAULT_BEEP_GOAL)) && <p className="pf-warn">Write it as level.shuttle, for example 7.1</p>}
      <details className="pf-more"><summary>Beep test levels</summary>
        <table className="pf-table"><thead><tr><th>Level</th><th>Shuttles</th><th>km/h</th><th>s/shuttle</th></tr></thead>
          <tbody>{BEEP_LEVELS.slice(0, 13).map(l => <tr key={l.level}><td>{l.level}</td><td>{l.shuttles}</td><td>{l.speed}</td><td>{l.secPerShuttle}</td></tr>)}</tbody></table>
      </details>
    </Fold>
  </>
}

// --- My PCT ------------------------------------------------------------------------------
// The bar's third place (BadgeFit with a plan), laid out as the rebuild has it: who you are
// (rank, stripes, your date, the shift pass), your six standards with one bar each (tap one for
// its sheet: every attempt, fix it, log one, how it is tested), the weekly check and what moved
// at the last one, commendations, then Hayden's kit and his settings.
const passedOf = P => P.afterTest === 'passed' || !!P.pctPassed || !!P.passedOn

/** The test date and its name, as a sheet (from the date chip): always the profile as it is now. */
function DateSheet() {
  const S = useStore(s => s.S)
  return <div className="mp-date"><TestCountdown S={S} P={S.police || {}} /></div>
}

/** One standard, opened: where you are against the mark, every attempt (fix or take one out),
 *  log a new one, and how it is tested. The beep test has its trainer and its marks here. */
function StdSheet({ id, openBeep, openTest, close }) {
  const S = useStore(s => s.S)
  const P = S.police || {}
  const setP = usePolice()
  const std = standardById(id)
  const latest = latestResult(P.results || [], id)
  const ev = latest ? evaluate(id, latest.v, P.beepTarget) : null
  const [log, setLog] = useState(false)
  const t = trendLine(P.results, id, P.beepTarget)
  const mark = id === 'beep' ? `Level ${P.beepTarget || DEFAULT_BEEP_TARGET}` : `${std.better === 'lower' ? 'Under ' : ''}${std.min} ${std.unit === 'reps' ? 'reps' : std.unit}${std.perHand ? ' each hand' : ''}`
  return <div className="mp-ss">
    <h3>{std.name}</h3>
    <div className={'mp-ss-v' + (ev?.pass ? ' at' : '')}><b>{latest ? shownValue(id, latest.v) : '–'}</b><span>{mark}</span>{ev?.pass && <i aria-label="At the pass mark"><Icon name="check" /></i>}</div>
    {latest && gapText(id, latest.v, P.beepTarget) && <p className="pf-gap">{gapText(id, latest.v, P.beepTarget)}</p>}
    {t && <svg className="pf-trend" viewBox="0 0 300 60" role="img" aria-label={`${std.name}: your attempts against the pass mark`}>
      <line x1="0" x2="300" y1={t.passY} y2={t.passY} className="pf-trend-pass" />
      <path d={t.path} className="pf-trend-line" />
      {t.dots.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r="4" className={d.pass ? 'pass' : ''} />)}
    </svg>}
    <div className="mp-ss-acts">
      <button type="button" className="ds-r" onClick={() => setLog(v => !v)} aria-label="Log a result" aria-pressed={log}><Icon name="plus" /></button>
      <button type="button" className="ds-go" onClick={() => { close(); id === 'beep' ? openBeep() : openTest() }} aria-label={id === 'beep' ? 'Beep test trainer' : 'Weekly check'}><Icon name="play" /></button>
    </div>
    {log && <LogForm std={std} P={P} onDone={() => setLog(false)} />}
    <Attempts std={std} P={P} />
    <CourseDiagram id={id} />
    <p className="mp-src">{STANDARDS_SOURCE}</p>
    <details className="mp-how"><summary><Icon name="info" /></summary>
      <p className="pf-sub">{std.how}</p>
      {std.note && <p className="pf-sub"><b>{std.note}</b></p>}
      {std.tip && <p className="pf-sub pf-tip">{std.tip}</p>}
    </details>
    {id === 'beep' && <div className="pf-2 mp-marks">
      <label>Pass mark<TextField value={P.beepTarget || DEFAULT_BEEP_TARGET} inputMode="decimal" onChange={e => setP({ beepTarget: e.target.value })} /></label>
      <label>Your goal<TextField value={P.beepGoal || DEFAULT_BEEP_GOAL} inputMode="decimal" onChange={e => setP({ beepGoal: e.target.value })} /></label>
    </div>}
  </div>
}

function MyPct({ S, P, openBeep, openTest }) {
  const today = todayISO()
  const ready = readiness(P.results, P.beepTarget)
  const due = retestDue(P.results, today)
  const check = lastCheck(P.results)
  const stripes = stripesOf(S, today)
  const left = P.testDate ? daysUntil(P.testDate, today) : null
  const free = shiftPassFree(P, today)
  const day = iso => new Date(iso + 'T12:00:00').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })
  const dueText = !due.last ? 'Find your start' : due.due ? 'Due today' : `Next ${day(due.next)}`
  const openStd = id => useUI.getState().openSheet(close => <StdSheet id={id} openBeep={openBeep} openTest={openTest} close={close} />)
  const moved = (check?.moves || []).filter(m => m.better).map(m => m.text).join(' · ')
  return <>
    <div className="mp-chips">
      <span className="mp-chip rank"><Icon name="shield" />{passedOf(P) ? 'Recruit' : 'Applicant'}</span>
      <span className="mp-chip"><Icon name="stripes" />{stripes} {stripes === 1 ? 'stripe' : 'stripes'}</span>
      <button type="button" className="mp-chip" onClick={() => useUI.getState().openSheet(() => <DateSheet />)} aria-label={P.testDate ? `Your ${(P.testName || 'PCT').trim()}: ${day(P.testDate)}. Change it` : 'Set your test date'}>
        <Icon name="calendar" />{P.testDate ? `${crewDate(P.testDate)}${left != null && left >= 0 ? ` · ${left} ${left === 1 ? 'day' : 'days'}` : ''}` : 'Set date'}</button>
      <span className="mp-chip"><Icon name="shift" />{free ? '1 shift pass' : 'Pass used'}</span>
      <button type="button" className={'mp-chip' + (hasPledged(P) ? ' pledged' : '')} onClick={openPledge} aria-label={hasPledged(P) ? 'Your pledge' : 'Make your pledge'}><Icon name="badge" />{hasPledged(P) ? 'Pledged' : 'Pledge'}</button>
    </div>
    <div className="card mp-six">
      <div className="mp-h"><b>Your six</b><span>{ready.passed} of {ready.total} at the mark</span></div>
      {ready.rows.map(({ std, latest, ev }) => <button key={std.id} type="button" className={'mp-std' + (ev?.pass ? ' at' : '')} onClick={() => openStd(std.id)}
        aria-label={`${std.name}: ${latest ? shownValue(std.id, latest.v) : 'not tested'}${ev ? (ev.pass ? ', at the pass mark' : `, ${ev.pct}% of the way`) : ''}`}>
        <b>{SHORT[std.id]}</b><span className="v">{latest ? shownValue(std.id, latest.v) : '–'}{ev?.pass && <Icon name="check" />}</span>
        <span className="bar"><span style={{ width: (ev?.pct || 0) + '%' }} /></span>
      </button>)}
      <div className="mp-f"><span>{check ? `Last check · ${day(check.at)}` : 'No check yet'}</span>{moved && <span className="mv">{moved}</span>}</div>
      <div className="mp-tools">
        <button type="button" className={'mp-tool' + (due.due || !due.last ? ' due' : '')} onClick={openTest}><span className="mp-ti" aria-hidden="true"><Icon name="target" /></span><b>Weekly check</b><small>{dueText}</small></button>
        <button type="button" className="mp-tool" onClick={openBeep}><span className="mp-ti" aria-hidden="true"><Icon name="timer" /></span><b>Beep test</b><small>To the beeps</small></button>
      </div>
    </div>
    {passedOf(P) && !P.tipLeft && <button type="button" className="card mp-pass" onClick={openTip}>
      <span className="mp-ti" aria-hidden="true"><Icon name="chat" /></span>
      <span><b>Pass it on</b><small>One tip for the next class</small></span>
      <Icon name="chevronRight" />
    </button>}
    <Commendations />
    <h2 className="cmd-h mp-kit-h"><Icon name="personCircle" /> Hayden's kit</h2>
    <KitRail />
    {/* Why BadgeFit exists: a short, true note from the founder. */}
    <div className="card mp-why">
      <p className="mp-why-k">Why BadgeFit exists</p>
      <p className="mp-why-q">"I built BadgeFit while training for my own PCT. Every screen is something I needed and couldn't find."</p>
      <p className="mp-why-by">The founder, an applicant like you</p>
    </div>
  </>
}

function LogForm({ std, P, onDone, fix = null }) {
  const setP = usePolice()
  const [v, setV] = useState(fix ? fix.v : std.id === 'grip' ? { left: null, right: null } : std.id === 'beep' ? '' : null)
  const [date, setDate] = useState(fix ? fix.at : todayISO())
  const ev = evaluate(std.id, v, P.beepTarget)
  const save = () => {
    if (!ev) return
    const entry = { id: std.id, v, at: date }
    // Fixing a wrong one: it is replaced where it was, nothing else changes.
    if (fix) { setP(p => ({ results: (p.results || []).map(x => (sameResult(x, fix) ? entry : x)) })); useUI.getState().toast('Fixed'); onDone(); return }
    const best = (P.results || []).some(r => r.id === std.id) && bestResult([...(P.results || []), entry], std.id) === entry
    setP(p => ({ results: [...(p.results || []), entry] }))
    useUI.getState().toast(resultLine(std, ev))
    onDone()
    // A new best is a real win: Apple's own rating prompt may follow (lib/police/review-ask.js).
    if (best) setTimeout(() => askForReview(useStore.getState().S, todayISO()), 1800)
    // A pass or a new best: offer to share it to Community (members), so the cheers come back.
    if (ev.pass || best) shareWin(winText({ kind: 'result', name: std.name.replace(/ \(.*\)$/, ''), value: fmtResult(std.id, v), pass: ev.pass, best }), 'win', `res:${std.id}:${v}`)
  }
  return <div className="pf-log">
    <p className="pf-sub">{std.how}</p>
    {std.note && <p className="pf-sub"><b>{std.note}</b></p>}
    {std.tip && <p className="pf-sub pf-tip">{std.tip}</p>}
    {std.id === 'grip'
      ? <div className="pf-2">
        <label>Left (kg)<NumberField value={v.left} nullable onChange={x => setV({ ...v, left: x })} /></label>
        <label>Right (kg)<NumberField value={v.right} nullable onChange={x => setV({ ...v, right: x })} /></label>
      </div>
      : std.id === 'beep'
        ? <label>Level.shuttle reached<TextField value={v} inputMode="decimal" placeholder="7.5" onChange={e => setV(e.target.value)} /></label>
        : <label>Result ({std.unit})<NumberField value={v} nullable onChange={setV} /></label>}
    <label>Date<TextField type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
    <Button variant="primary" disabled={!ev} onClick={save}>{fix ? 'Save the fix' : 'Save result'}</Button>
  </div>
}

const sameResult = (a, b) => a.id === b.id && a.at === b.at && JSON.stringify(a.v) === JSON.stringify(b.v)

/** Every attempt at one standard, newest first: a wrong one is fixed in place or taken out. */
function Attempts({ std, P }) {
  const setP = usePolice()
  const [edit, setEdit] = useState(null)
  const rows = (P.results || []).filter(r => r.id === std.id).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  if (!rows.length) return null
  const remove = r => confirmSheet({
    title: 'Take this result out?', message: `${fmtResult(std.id, r.v)} on ${r.at}`, confirmText: 'Remove', danger: true,
    onConfirm: () => setP(p => ({ results: (p.results || []).filter(x => !sameResult(x, r)) })),
  })
  return <ul className="pf-atts" aria-label={`Your ${std.name} attempts`}>{rows.map((r, i) => <li key={r.at + i}>
    {edit === r ? <LogForm std={std} P={P} fix={r} onDone={() => setEdit(null)} />
      : <><b>{fmtResult(std.id, r.v)}</b><small>{new Date(r.at + 'T12:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</small>
        <button type="button" onClick={() => setEdit(r)} aria-label="Fix it"><Icon name="pencil" /></button>
        <button type="button" onClick={() => remove(r)} aria-label="Take it out"><Icon name="trash" /></button></>}
  </li>)}</ul>
}

// --- Plan --------------------------------------------------------------------------------
// The plan's weeks grouped into rows by the phase each one trains (a phase is 4 weeks; a longer
// plan repeats the cycle, so a phase can come round again).
function phaseRows(level, L) {
  const rows = []
  for (let n = 1; n <= L; n++) {
    const ph = phaseOf(level, templateWeek(n, L)).n
    const row = rows[rows.length - 1]
    if (row && row.phase === ph && row.weeks.length < 4) { row.weeks.push(n); row.to = n }
    else rows.push({ phase: ph, from: n, to: n, weeks: [n] })
  }
  return rows
}

function Plan({ S, P }) {
  const setP = usePolice()
  const nav = useNavigate()
  const guest = !useStore(s => s.user) && !DEMO
  const level = guest ? 'beginner' : P.level || 'beginner'
  const pw = planWeekOf(P, todayISO())
  const current = pw.week || 1
  const [week, setWeek] = useState(Math.min(current, pw.last))
  const plan = weekPlan(level, week, P.age, planOptsOf(P))
  const z2 = zone2(P.age)
  // The simple plan first (lib/police/first-steps.js): someone new sees this week only, in plain
  // words, until five sessions are done. Then the weeks ahead and the other plans open.
  const ease = comfort(S, { guest })
  const [openOnce, setOpenOnce] = useState(false)
  if (P.start && !ease.ready) {
    const now = weekPlan(level, Math.min(current, pw.last), P.age, planOptsOf(P))
    return <>
      <PlanDays />
      <div className="pf-ease-line">
        <div className="pf-bar"><span style={{ width: (ease.sessions / ease.need) * 100 + '%' }} /></div>
        <span>{ease.sessions} of {ease.need}</span>
        {/* A guest has the simple plan only: more plans come with an account. */}
        {ease.guest ? <button className="pf-link" onClick={() => toSignIn(nav)}>Sign up for more plans</button>
          : <button className="pf-link" onClick={() => setP(p => seenPatch(p, 'full') || {})}>Show all</button>}
      </div>
    </>
  }
  // "See the plans" opens Change my plan this once; it is closed again the next time Plan opens.
  const openPlans = () => { setOpenOnce(true); setP(p => seenPatch(p, 'moreplans') || {}) }
  return <>
    {/* The habit is there: the other plans are offered once, then live under Change my plan. */}
    {P.start && level === 'beginner' && !P.seen?.moreplans && (S.workouts || []).length >= ease.need && <SwipeAway className="card pf-ease" label="Not now" onAway={() => setP(p => seenPatch(p, 'moreplans') || {})}>
      <b>Five sessions done. You have the habit.</b>
      <p className="pf-sub">More running, or a plan built around you.</p>
      <div className="row" style={{ gap: 8 }}>
        <Button size="sm" variant="primary" onClick={openPlans}>See the plans</Button>
      </div>
    </SwipeAway>}
    {/* A day at a time, read from the schedule as it is, so it matches Home (components/PlanDays.jsx). */}
    <PlanDays />
    {/* The settings sit under the week, folded: the plan comes first, changing it second. */}
    <Fold key={'ps' + (P.seen?.moreplans ? 1 : 0)} id="plansettings" title="Change my plan" remember={false} open={openOnce} small>
      <PlanChoice S={S} P={P} />
      <Segmented options={LEVELS.map(l => ({ value: l.id, label: l.name }))} value={level} onChange={l => guest && l !== 'beginner' ? membersOnly() : setP({ level: l })} />
      <div className="card">
        <div className="pf-2">
          <label>Your age<NumberField value={P.age ?? null} nullable decimal={false} onChange={a => setP({ age: a })} /></label>
          <div className="pf-z2">{z2 ? <><b>{z2.target} bpm</b><span>zone 2 ({z2.lo}-{z2.hi})</span><span>max about {z2.max}</span></> : <span>Add your age for your heart-rate zones</span>}</div>
        </div>
      </div>
      <label className="pf-toggle"><input type="checkbox" checked={!!P.beepFocus} onChange={e => setP({ beepFocus: e.target.checked })} />
        <span><b>Beep focus</b><br />The beep test is my weak point: make Saturday a second interval session.</span></label>
    </Fold>
    {/* How the lifting works (the rep range rule, the next-set helper, the phases, the warm-up)
        lives under More → Strength, so the plan is only the plan. */}
  </>
}

// --- Strength (More → Strength) ------------------------------------------------------------
// How the lifting works, in one place: where you are now, the rep range rule, the next-set
// helper, the phases and the warm-up.
function Strength({ S, P }) {
  const guest = !useStore(s => s.user) && !DEMO
  const level = guest ? 'beginner' : P.level || 'beginner'
  const pw = planWeekOf(P, todayISO())
  const now = P.start && pw.week ? phaseOf(level, pw.tw || pw.week, P.track) : null
  return <>
    {now && <div className="card">
      <div className="row between"><h3>Where you are</h3><span className="pf-chip">Phase {now.n}</span></div>
      <p className="pf-sub"><b>{now.range} reps this week</b></p>
    </div>}
    {/* Hayden already says this during a workout; the calculator is here for the curious. */}
    <Fold id="repscalc" title="What weight for the next set?"><Reps S={S} start={now && rangeById(now.range)?.id === now.range ? now.range : null} /></Fold>
    <Fold id="phases" title="The three phases">
      {(P.track === 'academy' ? ACADEMY_PHASES : PHASES)[level].map(p => <p key={p.n} className="pf-sub"><b>Weeks {p.weeks[0]}-{p.weeks[1]}, {p.range} reps.</b> {p.focus}</p>)}
    </Fold>
    <Fold id="warmup" title="Warm-up and cool-down">
      <p className="pf-sub">4 rounds, 30 s each, 30 s rest after each round. Same again at the end.</p>
      <ol>{WARMUP.map((x, i) => <li key={i}>{x}</li>)}</ol>
      <p className="pf-sub">Can't do an exercise yet? Make it easier, never skip it: push-ups on knees, a smaller box, a lighter dumbbell.</p>
    </Fold>
  </>
}

// --- Reps --------------------------------------------------------------------------------
function Reps({ S, start = null }) {
  const unit = S.unit === 'lb' ? 'lb' : 'kg'
  // Opens on the range the plan is in this week, when it is one of the ranges here.
  const [rangeId, setRangeId] = useState(start || '4-6')
  const [weight, setWeight] = useState(unit === 'lb' ? 135 : 60)
  const [reps, setReps] = useState(null)
  const range = rangeById(rangeId)
  const advice = nextSetAdvice({ reps, weight, range, unit })
  return <>
    <div className="card">
      <h3>The rep range rule</h3>
      <div className="pf-rule">
        <div><b>{range.min - 1}</b><span>or fewer</span><em className="down">Move down next set</em></div>
        <div><b>{range.min}-{range.max - 1}</b><span>in range</span><em className="stay">Stay</em></div>
        <div><b>{range.max}+</b><span>top or more</span><em className="up">Move up +{unit === 'lb' ? '5 lb' : '2.5 kg'}</em></div>
      </div>
    </div>
    <div className="card">
      <h3>What next set?</h3>
      <Segmented options={REP_RANGES.map(r => ({ value: r.id, label: r.id }))} value={rangeId} onChange={setRangeId} />
      <p className="pf-sub">{range.goal} · rest {range.rest}</p>
      <div className="pf-2">
        <label>Weight ({unit})<NumberField value={weight} onChange={setWeight} /></label>
        <label>Reps done<NumberField value={reps} nullable decimal={false} onChange={setReps} /></label>
      </div>
      {/* Only once the reps are typed in: an empty box is not a set that went badly. */}
      {advice && reps != null && <div className={'pf-advice ' + advice.action}>
        <b>{advice.action === 'up' ? 'Move up' : advice.action === 'down' ? 'Move down' : 'Stay'}: {advice.weight} {unit}</b>
        <p>{setLine(advice, unit, reps)}</p>
      </div>}
    </div>
    <Fold id="repexample" title="Example: bench press, 4-6 reps">
      <table className="pf-table"><thead><tr><th></th><th>Week 1</th><th>Week 2</th></tr></thead>
        <tbody>
          {(unit === 'lb' ? [[135, 140, 140], [140, 145, 145]] : [[60, 62.5, 62.5], [62.5, 65, 65]]).reduce((rows, wk, w) => {
            const said = [[8, 'up', 5, 'stay', 4, 'stay'], [6, 'up', 4, 'stay', 3, 'down']][w]
            wk.forEach((kg, i) => { (rows[i] ||= []).push(`${kg} ${unit} × ${said[i * 2]} → ${said[i * 2 + 1]}`) })
            return rows
          }, []).map((r, i) => <tr key={i}><td>Set {i + 1}</td><td>{r[0]}</td><td>{r[1]}</td></tr>)}
        </tbody></table>
    </Fold>
  </>
}

/**
 * 🔔 Meal reminders: breakfast, lunch, pre-workout and dinner, each at its own time. Turning
 * them on asks for notification permission: the phone app schedules them itself, the web and
 * home-screen app gets them as push from the server (api/meal-reminders.js).
 */
function MealReminders({ S, P }) {
  const setP = usePolice()
  const user = useStore(s => s.user)
  const cfg = mealSettings(P.mealReminders)
  const [busy, setBusy] = useState(false)
  const save = patch => setP(p => ({ mealReminders: { ...mealSettings(p.mealReminders), ...patch, tz: localTZ() } }))
  const setMeal = (key, patch) => save({ meals: { ...cfg.meals, [key]: { ...cfg.meals[key], ...patch } } })
  const webState = !MOBILE && typeof Notification !== 'undefined' ? Notification.permission : null
  const turnOn = async () => {
    setBusy(true)
    try {
      if (MOBILE) {
        const next = { ...S, police: { ...P, mealReminders: { ...cfg, on: true, tz: localTZ() } } }
        const ok = await syncReminder(next, true)
        if (!ok) { useUI.getState().toast('Allow notifications for BadgeFit in your phone settings, then try again'); return }
      } else {
        if (!user) { useUI.getState().toast('Sign in first: reminders come from your BadgeFit server'); return }
        if (!pushSupported()) { useUI.getState().toast('On iPhone: Share → Add to Home Screen, open BadgeFit from there, then turn this on'); return }
        await enablePush()
      }
      save({ on: true })
      useUI.getState().toast('Meal reminders on. Fuel the badge')
    } catch (e) {
      useUI.getState().toast(e?.message || 'Notifications were not allowed')
    } finally { setBusy(false) }
  }
  return <div className="card pf-remind">
    <div className="row between">
      <h3>Meal reminders</h3>
      <Switch checked={cfg.on} disabled={busy} onChange={() => (cfg.on ? save({ on: false }) : turnOn())} aria-label="Meal reminders" />
    </div>
    {!cfg.on && <p className="pf-sub">A nudge at each meal so you never miss your protein. Turn on to allow notifications.</p>}
    {webState === 'denied' && <p className="pf-warn">Notifications are blocked for this site. Allow them in your browser's site settings.</p>}
    {cfg.on && <div className="pf-rlist">{MEALS.map(m => <div key={m.key} className={'pf-rrow' + (cfg.meals[m.key].on ? '' : ' off')}>
      <span className="pf-rsym" aria-hidden="true"><Icon name={iconFor(m.emoji)} /></span>
      <span className="pf-rname">{m.name}</span>
      <input type="time" value={cfg.meals[m.key].time} aria-label={m.name + ' time'} disabled={!cfg.meals[m.key].on}
        onChange={e => e.target.value && setMeal(m.key, { time: e.target.value })} />
      <Switch checked={cfg.meals[m.key].on} onChange={() => setMeal(m.key, { on: !cfg.meals[m.key].on })} aria-label={m.name + ' reminder'} />
    </div>)}</div>}
  </div>
}

/** Today's food against the targets: one tap for your usual meals, a quick add for the rest. */
function MealLog({ P, targets }) {
  const setP = usePolice()
  const day = todayISO()
  const [form, setForm] = useState({ name: '', kcal: null, protein: null, keep: false })
  const tot = dayTotals(P.meals, day, targets)
  const list = (P.meals || {})[day] || []
  const add = meal => setP(p => ({ meals: addMeal(p.meals, day, meal) }))
  const week = lastDays(P.meals, day)
  const maxK = Math.max(1, ...week.map(d => d.kcal), targets?.kcal || 0)
  return <div className="card pf-meals">
    <h3>Today's food</h3>
    <div className="pf-mt">
      <div><span>Calories</span><b>{tot.kcal}{targets ? ` / ${targets.kcal}` : ''}</b><div className="pf-bar"><span style={{ width: (tot.kcalPct ?? 0) + '%', background: tot.kcalLeft < 0 ? 'var(--orange)' : undefined }} /></div>
        <small>{tot.kcalLeft == null ? '' : tot.kcalLeft >= 0 ? `${tot.kcalLeft} left` : `${-tot.kcalLeft} over`}</small></div>
      <div><span>Protein</span><b>{tot.protein} g{targets ? ` / ${targets.protein} g` : ''}</b><div className="pf-bar"><span style={{ width: (tot.proteinPct ?? 0) + '%' }} /></div>
        <small>{tot.proteinLeft == null ? '' : tot.proteinLeft > 0 ? `${tot.proteinLeft} g to go` : 'Target hit'}</small></div>
    </div>
    {list.length > 0 && <ul className="pf-mlist">{list.map(x => <li key={x.id}><span>{x.name}</span><small>{x.kcal} kcal · {x.protein} g</small>
      <button className="cm-x" aria-label={'Remove ' + x.name} onClick={() => setP(p => ({ meals: removeMeal(p.meals, day, x.id) }))}>✕</button></li>)}</ul>}
    <p className="pf-sub">Tap to add:</p>
    <div className="pf-quick">{quickMeals(P.myMeals).map(q => <button key={q.id} onClick={() => add(q)}><b>{q.name}</b><small>{q.kcal} kcal · {q.protein} g</small></button>)}</div>
    <details className="pf-more"><summary>Add something else</summary>
      <div className="pf-2 pf-3">
        <label>Food<TextField value={form.name} placeholder="e.g. Chicken wrap" onChange={e => setForm({ ...form, name: e.target.value })} /></label>
        <label>kcal<NumberField value={form.kcal} nullable decimal={false} onChange={v => setForm({ ...form, kcal: v })} /></label>
        <label>Protein g<NumberField value={form.protein} nullable decimal={false} onChange={v => setForm({ ...form, protein: v })} /></label>
      </div>
      <label className="pf-toggle"><input type="checkbox" checked={form.keep} onChange={e => setForm({ ...form, keep: e.target.checked })} /><span>Save to my meals for one-tap next time</span></label>
      <Button size="sm" variant="primary" disabled={!form.name.trim() || form.kcal == null} onClick={() => {
        const meal = { name: form.name, kcal: form.kcal, protein: form.protein ?? 0 }
        setP(p => ({ meals: addMeal(p.meals, day, meal), ...(form.keep && { myMeals: [{ id: 'm' + Date.now().toString(36), ...meal }, ...(p.myMeals || [])].slice(0, 30) }) }))
        setForm({ name: '', kcal: null, protein: null, keep: false })
      }}>Add</Button>
    </details>
    <div className="pf-week7" aria-label="Calories, last 7 days">{week.map(d => <div key={d.day} title={`${d.day}: ${d.kcal} kcal, ${d.protein} g protein`}>
      <i style={{ height: Math.round((d.kcal / maxK) * 100) + '%' }} className={targets && d.kcal > targets.kcal ? 'over' : ''} />
      <span>{new Date(d.day + 'T12:00:00').toLocaleDateString('en-AU', { weekday: 'narrow' })}</span></div>)}</div>
    <p className="pf-sub">Portions are estimates: read the label, or edit by adding your own.</p>
  </div>
}

function ProteinCard({ weight }) {
  const p = proteinFor(weight)
  return <div className="card">
    <h3>Protein for your body weight</h3>
    <p className="pf-sub">Body weight × grams per kg, every day.</p>
    {p && <div className="pf-prot">{p.map(l => <div key={l.id} className={l.id === 'build' ? 'on' : ''}>
      <span>{l.name}</span><b>{l.grams} g</b><small>{weight} kg × {l.perKg}</small><small>{l.who}</small>
    </div>)}</div>}
    {p && <p className="pf-sub">Building muscle while you cut: about <b>{p[2].perMeal} g at each of 4 meals</b>. Your body uses about 30-45 g at a time well.</p>}
    <details className="pf-more"><summary>Every body weight</summary>
      <table className="pf-table"><thead><tr><th>Weight</th><th>Normal ×0.8</th><th>Active ×1.6</th><th>Build ×2.2</th></tr></thead>
        <tbody>{proteinTable().map(r => <tr key={r.weight}><td>{r.weight} kg</td><td>{r.normal} g</td><td>{r.active} g</td><td>{r.build} g</td></tr>)}</tbody></table>
    </details>
  </div>
}

function CreatineCard({ weight }) {
  const c = creatineFor(weight)
  if (!c) return null
  return <div className="card">
    <h3>Creatine for {weight} kg</h3>
    <div className="pf-macros pf-cre">
      <div><b>{c.loading} g</b><span>a day, loading</span></div>
      <div><b>{c.loadingDoses} × {c.loadingPerDose} g</b><span>split doses</span></div>
      <div><b>{c.loadingDays}</b><span>days of loading</span></div>
      <div><b>{c.maintenance} g</b><span>every day after</span></div>
    </div>
    <p className="pf-sub">Loading (about 0.3 g per kg) fills your muscles in a week. Then drop to the daily amount: staying on {c.loading} g a day adds no extra strength and often upsets the stomach. In a hurry? Skip loading, take {c.maintenance} g daily, and you are full in 3-4 weeks.</p>
    <p className="pf-sub">Creatine monohydrate, with water and a meal. Expect 1-2 kg more on the scale: that is water in the muscle, not fat. Check with your doctor first if you have kidney problems.</p>
  </div>
}

// --- Care --------------------------------------------------------------------------------
function CareItem({ it, open }) {
  return <details className="pf-care" open={open || undefined}>
    <summary><b>{it.name}</b><span className="pf-sub">{it.what}</span></summary>
    <p><b>Why:</b> {it.why}</p>
    <p><b>What to do:</b></p><ul>{it.do.map((x, i) => <li key={i}>{x}</li>)}</ul>
    <p className="pf-see"><b>See a physio or doctor:</b> {it.see}</p>
  </details>
}

function Care() {
  const [q, setQ] = useState('')
  const hits = findCare(q)
  return <>
    <div className="card pf-jarvis">
      <div className="pf-jarvis-h"><HaydenMark /><b>{BRAND.coach}</b><span className="pf-sub">on aches and pains</span></div>
      <p>{RUN_CARE_INTRO}</p>
      <label>What is bothering you?<TextField value={q} placeholder="e.g. my shins hurt after running" onChange={e => setQ(e.target.value)} /></label>
      {q && !hits.length && <p className="pf-sub">Nothing matched. Try one word: shin, heel, knee, ankle, chafe, stitch, tired.</p>}
    </div>
    {hits.length > 0 && <div className="card">{hits.map(it => <CareItem key={it.id} it={it} open />)}</div>}
    {/* Each group folds: the page opens as five lines, not thirty. */}
    {!q && RUN_CARE.map(g => <Fold key={g.group} id={'care-' + g.group.toLowerCase().replace(/\W+/g, '-')} title={g.group} remember={false}>{g.items.map(it => <CareItem key={it.id} it={it} />)}</Fold>)}
    <p className="pf-sub pf-pad">General information, not a diagnosis. Chest pain, fainting, confusion or stopping sweating in the heat: stop and call 000.</p>
  </>
}

/**
 * A collapsible section (Food tab), like the Care tab's. Open or closed is remembered on this
 * device. The card inside loses its own frame and first heading: the fold's title stands for it.
 */
function Fold({ id, title, open = false, remember = true, small = false, children }) {
  const key = 'badgefit_fold_' + id
  // `remember` false: closed every time the page opens (Change my plan), whatever it was left at.
  const [isOpen, setOpen] = useState(() => { if (!remember) return open; try { const v = localStorage.getItem(key); return v == null ? open : v === '1' } catch { return open } })
  return <details className={'card pf-fold' + (small ? ' pf-fold-sm' : '')} open={isOpen} onToggle={e => { const o = e.currentTarget.open; setOpen(o); if (remember) try { localStorage.setItem(key, o ? '1' : '0') } catch { /* private mode */ } }}>
    <summary><span>{title}</span><span className="pf-fold-c" aria-hidden="true">⌄</span></summary>
    <div className="pf-fold-b">{children}</div>
  </details>
}

// --- Food --------------------------------------------------------------------------------
function Food({ S, P }) {
  const setP = usePolice()
  const bw = lastBW(S)
  const kg = bw ? (S.unit === 'lb' ? bw.w / 2.2046 : bw.w) : null
  const [weight, setWeight] = useState(P.weightKg ?? (kg ? Math.round(kg) : 80))
  const [goal, setGoal] = useState(P.goal || 'lose')
  const m = macroTargets({ weightKg: weight, goal, activity: 'high', heightCm: P.heightCm, age: P.age, sex: P.sex })
  return <>
    {/* The one rule to start with; the detail and the eating plans fold away underneath. */}
    <div className="card pf-plate">
      <h3>Start simple: the plate</h3>
      <div className="pf-plate-row" aria-hidden="true"><span className="p1">Veg<small>half</small></span><span className="p2">Protein<small>a palm</small></span><span className="p3">Carbs<small>a fist</small></span></div>
      <p className="pf-sub">Every main meal: half the plate vegetables, a palm of protein (meat, fish, eggs, tofu), a fist of carbs (rice, potato, pasta). Water with it. Do that most days and you are 80% there.</p>
    </div>
    <Fold id="body" title="Body" open><BodyCard S={S} P={P} /></Fold>
    <Fold id="targets" title="Daily targets"><div className="card">
      <div className="pf-2">
        <label>Body weight (kg)<NumberField value={weight} onChange={x => { setWeight(x); setP({ weightKg: x }) }} /></label>
        <label>Height (cm)<NumberField value={P.heightCm ?? null} nullable decimal={false} onChange={x => setP({ heightCm: x })} /></label>
        <label>Age<NumberField value={P.age ?? null} nullable decimal={false} onChange={x => setP({ age: x })} /></label>
        <label>Sex<Segmented options={[{ value: 'male', label: 'M' }, { value: 'female', label: 'F' }]} value={P.sex || 'male'} onChange={x => setP({ sex: x })} /></label>
      </div>
      <Segmented options={[{ value: 'lose', label: 'Lose fat' }, { value: 'recomp', label: 'Recomp' }, { value: 'gain', label: 'Gain' }]} value={goal} onChange={g => { setGoal(g); setP({ goal: g }) }} />
      {m && <div className="pf-macros">
        <div><i aria-hidden="true"><Icon name="flame" /></i><b>{m.kcal}</b><span>kcal</span></div>
        <div><i aria-hidden="true"><Icon name="arm" /></i><b>{m.protein} g</b><span>protein</span></div>
        <div><i aria-hidden="true"><Icon name="bolt" /></i><b>{m.carbs} g</b><span>carbs</span></div>
        <div><i aria-hidden="true"><Icon name="dot" /></i><b>{m.fat} g</b><span>fat</span></div>
        <div><i aria-hidden="true"><Icon name="cloud" /></i><b>{m.water} L</b><span>water</span></div>
      </div>}
      <p className="pf-sub">{m?.method === 'mifflin' ? `Maintenance about ${m.maintenance} kcal for 6-7 sessions a week; fat loss is 500 under it.` : 'Add your height and age for a much better estimate.'} Check the weekly average of your weigh-ins and adjust by 100-200 kcal.</p>
    </div></Fold>
    <Fold id="remind" title="Meal reminders"><MealReminders S={S} P={P} /></Fold>
    <Fold id="protein" title="Protein for your weight"><ProteinCard weight={weight} /></Fold>
    <Fold id="creatine" title="Creatine"><CreatineCard weight={weight} /></Fold>
    <details className="card pf-diet">
      <summary><b>Supplements</b> <span className="pf-chip">What actually works</span></summary>
      <p className="pf-sub">Food first: supplements fill gaps. Police applicants are drug tested, so only buy batch-tested products (look for Informed Sport).</p>
      {SUPPLEMENTS.map(x => <div key={x.id} className="pf-supp">
        <div className="row between"><b>{x.name}</b><span className={'pf-chip ev-' + x.evidence}>{x.evidence === 'strong' ? 'Strong evidence' : x.evidence === 'good' ? 'Good evidence' : 'Some evidence'}</span></div>
        <p className="pf-sub"><b>Dose:</b> {x.dose}</p>
        <p className="pf-sub">{x.why}</p>
      </div>)}
    </details>
    <Fold id="diets" title={P.diet ? `Eating plans · ${DIETS.find(d => d.id === P.diet)?.name || ''}` : 'Eating plans, if you want more detail'}>{DIETS.map(d => <details key={d.id} className="card pf-diet" open={P.diet === d.id}>
      <summary><b>{d.name}</b> <span className="pf-chip">{d.tag}</span></summary>
      <p className="pf-sub">{d.who}</p>
      <h4>How it works</h4><ul>{d.how.map((x, i) => <li key={i}>{x}</li>)}</ul>
      <h4>A day of eating</h4><ul>{d.day.map((x, i) => <li key={i}>{x}</li>)}</ul>
      {d.variants && <><h4>Other options</h4><ul>{d.variants.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
      <Button size="sm" variant={P.diet === d.id ? 'primary' : 'plain'} onClick={() => setP({ diet: d.id })}>{P.diet === d.id ? 'My plan' : 'Follow this plan'}</Button>
    </details>)}</Fold>
    <Fold id="rules" title="The rules every plan follows"><div className="card"><ol>{PRINCIPLES.map((x, i) => <li key={i}>{x}</li>)}</ol></div></Fold>
    <Fold id="recovery" title="Recovery"><div className="card">{RECOVERY.map(r => <p key={r.id} className="pf-sub"><b>{r.name}.</b> {r.how}</p>)}</div></Fold>
    <p className="pf-sub pf-pad">{DISCLAIMER}</p>
  </>
}

const ranName = r => r.name || runById(r.run)?.name || 'Run'

export default function PoliceFit() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const P = policeOf(S)
  // The open tab lives in the URL (#/police?tab=plan), so it survives the screen remounting
  // when the store changes, and a link can open a tab directly.
  const [params, setParams] = useSearchParams()
  const tab = ALL_TABS.some(x => x.value === params.get('tab')) ? params.get('tab') : 'today'
  const setTab = v => setParams(v === 'today' ? {} : { tab: v }, { replace: true })
  const setP = usePolice()
  // With a plan set up the hub wears the calm look: one title, the one bar, no tabs of its own.
  const calm = !!P.start
  // A guest (no account) answers the same four questions (components/Welcome.jsx); the Academy
  // path and the intermediate plan wait for an account.
  const isGuest = !user && !DEMO
  // Opening Plan or the test for the first time ticks it off Home's first steps.
  useEffect(() => { const patch = seenPatch(P, tab); if (patch) setP(patch) }, [tab]) // eslint-disable-line react-hooks/exhaustive-deps
  // My PCT is one of the bar's three places; the pages filed under it go back to it.
  const under = tab === 'today' || tab === 'plan' || tab === 'more' || MORE.some(m => m.value === tab)
  // A run asked for in the link (Start, Home): the guided run opens (components/RunHost.jsx).
  const runParam = params.get('run')
  useEffect(() => { const r = runById(runParam); if (r) { useRun.getState().open(r); setParams(p => { p.delete('run'); return p }, { replace: true }) } }, [runParam]) // eslint-disable-line react-hooks/exhaustive-deps
  const setRunning = r => (r ? useRun.getState().open(r) : useRun.getState().close())
  const [overlay, setOverlay] = useState(null) // 'beep' | 'test'
  // The beep test trainer asked for in the link (the Start sheet's Beep test button).
  // Test day asked for in the link (Home's "Find your starting point").
  const testParam = params.get('test')
  useEffect(() => { if (testParam) { setOverlay('test'); setParams(p => { p.delete('test'); return p }, { replace: true }) } }, [testParam]) // eslint-disable-line react-hooks/exhaustive-deps
  const beepParam = params.get('beep')
  useEffect(() => { if (beepParam) { setOverlay('beep'); setParams(p => { p.delete('beep'); return p }, { replace: true }) } }, [beepParam]) // eslint-disable-line react-hooks/exhaustive-deps
  // Members set up under an older plan model: plans start at week 1 when you join and run as long
  // as the test is away. A start far in the future (the old "12 weeks before the test") moves to
  // this week; a recent start is kept.
  useEffect(() => {
    if (P.planV === 3 || !P.level || !P.start) return
    const fresh = planStart(null, todayISO())
    const start = P.start > fresh ? fresh : P.start
    useStore.getState().update(s => {
      const prev = s.police || {}
      const next = { ...prev, start, planV: 3 }
      delete next.firstWeek
      if (start !== prev.start) {
        const w = planWeekOf(next, todayISO()).tw || 1
        next.phase = phaseOf(prev.level, w, prev.track).n
        if (prev.keys) s.routines = applyPhaseRange(s.routines, prev.level, w, prev.keys, prev.track)
      }
      s.police = next
    })
  }, [P.planV, P.level, P.start])
  // No plan yet: the first minute (components/Welcome.jsx), four taps to your road.
  if (!P.start && !DEMO && isBadgeFit(S, useStore.getState().config)) return <Welcome guest={isGuest} onLocked={membersOnly} onBuild={a => buildFromWelcome(a, nav)} />
  return <div className="narrow pf">
    {overlay === 'beep' && <BeepTrainer target={P.beepTarget || DEFAULT_BEEP_TARGET} goal={P.beepGoal || DEFAULT_BEEP_GOAL} onClose={() => setOverlay(null)} onSave={v => {
      const entry = { id: 'beep', v, at: todayISO() }
      const ev = evaluate('beep', v, P.beepTarget || DEFAULT_BEEP_TARGET)
      const best = (P.results || []).some(r => r.id === 'beep') && bestResult([...(P.results || []), entry], 'beep') === entry
      setP(p => ({ results: [...(p.results || []), entry] }))
      setOverlay(null); useUI.getState().toast(`Beep test ${v} saved`)
      if (best) setTimeout(() => askForReview(useStore.getState().S, todayISO()), 1800)
      if (ev?.pass || best) shareWin(winText({ kind: 'result', name: 'Beep test', value: fmtResult('beep', v), pass: ev?.pass, best }))
    }} />}
    {overlay === 'test' && <TestDay target={P.beepTarget || DEFAULT_BEEP_TARGET} goal={P.beepGoal || DEFAULT_BEEP_GOAL} testName={(P.testName || '').trim() || 'PCT'} onClose={() => setOverlay(null)} onSave={vals => {
      const add = testDayResults(vals, todayISO(), P.beepTarget || DEFAULT_BEEP_TARGET)
      setP(p => ({ results: [...(p.results || []), ...add] }))
      setOverlay(null); setTab('tests'); useUI.getState().toast(`${add.length} results saved`)
      if (bestsOn([...(P.results || []), ...add], todayISO()).length) setTimeout(() => askForReview(useStore.getState().S, todayISO()), 1800)
      const passing = readiness([...(P.results || []), ...add], P.beepTarget).passed
      if (add.length) shareWin(`Test day done: ${passing} of 6 standards passing. ${passing === 6 ? 'Ready for the real thing!' : 'Back to work on the rest.'}`, 'win', `test:${todayISO()}`)
    }} />}
    {calm ? <div className="calm-head">
      {under ? <button className="calm-back" onClick={() => setTab('tests')} aria-label="Back"><Icon name="chevronLeft" /></button> : <span className="calm-back-gap" />}
      <h1>{CALM_TITLE[tab] || (tab === 'tests' ? 'My ' + ((P.testName || '').trim() || 'PCT') : BRAND.name)}</h1>
      {tab === 'tests' && <button className="calm-rb pf-gear" onClick={() => nav('/settings')} aria-label="Settings"><Icon name="gear" /></button>}
    </div> : <>
      <div className="hdr">
        <button className="iconbtn" data-back="/home" onClick={() => nav('/home')} aria-label="Home"><Icon name="chevronLeft" /></button>
        <div style={{ flex: 1, margin: '0 12px', minWidth: 0 }}><h1>{BRAND.name}</h1>
          <div className="sub">{BRAND.tagline}</div></div>
      </div>
      <PfTabs value={tab} onChange={setTab} />
    </>}
    {tab === 'today' && <Today S={S} user={user} P={P} setTab={setTab} startRun={setRunning} openTest={() => setOverlay('test')} />}
    {tab === 'run' && <RunTab S={S} P={P} startRun={setRunning} />}
    {tab === 'tests' && (calm ? <MyPct S={S} P={P} openBeep={() => setOverlay('beep')} openTest={() => setOverlay('test')} />
      : <Tests S={S} P={P} openBeep={() => setOverlay('beep')} openTest={() => setOverlay('test')} />)}
    {tab === 'plan' && <Plan S={S} P={P} />}
    {tab === 'strength' && <Strength S={S} P={P} />}
    {tab === 'food' && <Food S={S} P={P} />}
    {tab === 'care' && <Care />}
    {tab === 'more' && <More setTab={setTab} calm={calm} />}
    {/* Everything else, one quiet row at the end of My PCT: no page of tiles to choose from. */}
    {calm && tab === 'tests' && <JarvisSwitches S={S} P={P} />}
    {calm && tab === 'tests' && <div className="pf-tool-row">{[['clipboard', 'Guide', openGuide], ...MORE.map(m => [MORE_ICON[m.value], m.label, () => setTab(m.value)]), ['personCircle', 'My Hayden', () => nav('/my-hayden')]].map(([icon, label, go]) => <button key={label} type="button" onClick={go} aria-label={label}><Icon name={icon} /><small>{label}</small></button>)}</div>}
    {/* Said once, at the end of My PCT (and before a plan is set up), not under every page. */}
    {(!calm || tab === 'more' || tab === 'tests') && <p className="pf-sub pf-pad"><a href={`${MOBILE ? 'https://' + BRAND.server + '/' : ''}privacy.html`} target="_blank" rel="noopener" style={{ color: 'inherit', textDecoration: 'underline' }}>Privacy</a> · Not affiliated with any police service · Check your service's current standards · See a doctor before a new programme</p>}
  </div>
}

/** In or out of your crew (the people testing on your date): off after "Leave the crew". */
function CrewSwitch() {
  const off = useCrew(s => s.off)
  const api2 = on => (on ? rejoinCrew() : api('/api/crew/leave', { method: 'POST', body: JSON.stringify({ on: true }) }).then(() => useCrew.setState({ off: true, crew: [] })).catch(() => {}))
  return <label className="pf-jsw"><span><b>My crew</b><small>The people testing on your date see your ring and your today. Nothing else.</small></span>
    <Switch checked={!off} onChange={() => api2(off)} aria-label="My crew" /></label>
}

/** 🎯 6 Dec · 13 days · 4 testing with you. Tap for the date (TestCountdown). No date: "Set your test date". */
function TestDateRow({ P }) {
  const S = useStore(s => s.S)
  const crew = useCrew(s => s.crew)
  const [open, setOpen] = useState(!P.testDate)
  const left = P.testDate ? daysUntil(P.testDate, todayISO()) : null
  return <div className="card pf-date">
    <button type="button" className="pf-date-h" aria-expanded={open} onClick={() => setOpen(v => !v)}>
      <Icon name="target" />
      {P.testDate
        ? <span><b>{crewDate(P.testDate)}</b>{left != null && left >= 0 ? ` · ${left} ${left === 1 ? 'day' : 'days'}` : ''}{crew.length ? ` · ${crew.length} with you` : ''}</span>
        : <span className="pf-date-2"><b>Set your test date</b><small>Your plan and your crew start from it</small></span>}
      <span className="pf-fold-c" aria-hidden="true">{open ? '⌃' : '⌄'}</span>
    </button>
    {open && <div className="pf-fold-b"><TestCountdown S={S} P={P} /></div>}
  </div>
}
