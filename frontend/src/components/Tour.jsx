// The app tour and its tutorials: coach marks on the real screens (lib/tour.js has the steps and
// the record). Its own chunk, loaded by App only while the tour or its question is open, so a
// normal start pays nothing for it.
//
// A spotlight is cut out over one element (data-tour="..."), the rest of the screen is dimmed and
// takes no taps or scrolling, and a small card says what it is. The spotlight follows its element
// (a scroll, a keyboard, a turned phone, a card that grows) and brings it back on screen when it
// slips off; while it is off, the card speaks from the middle instead of pointing at nothing.
// A way to another screen is shown on the real control (a tab, the gear, a back button) and waits
// for the tap, with "Show me" to do it for you; so does every other stop that needs a tap, so the
// card's main button alone walks any run to its end (Tour.walk.test.jsx). The workout stops run on a sample session, the
// plan tutorial builds its routine in a copy until Save, and the data tutorial edits a copy with a
// pretend workout in it (useStore enterTourSandbox): none of those copies is saved or synced, and
// each is gone the moment the tour leaves the stops that use it, finished, skipped or closed.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { todayISO } from '../lib/format.ts'
import {
  useTour, tourSteps, stepFrom, indexOfStep, noteStep, markTourDone, markTutorialDone, markOffered, markResumeAsked,
  openTour, closeTour, setTourBack, placeCard, visiblePart, aboveBar, routeOf, reached, passOver, planned, canCreate, TUTORIAL_COPY, SAMPLE_ROUTINE_ID, SAMPLE_WORKOUT_ID,
} from '../lib/tour.js'
import { beginWorkout, starterPlanSheet } from '../sheets.jsx'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'
import { PRESETS, presetOf, applyPreset } from '../lib/modules.js'
import { presetCopy } from '../lib/modules-copy.js'
import './Tour.css'

// What each stop says, one thing in a short sentence or two. Literal t() calls, so
// check-source-strings sees every one. `c` is ctxNow() below: a few stops say what really happened.
const COPY = {
  today: () => [t('Today at a glance'), t('On training days, your workout waits right here.')],
  start: () => [t('The big Start button'), t('It starts today’s plan, or lets you pick something else. Tap it for a practice run.')],
  set: () => [t('This is one set'), t('A set is a few reps in a row, without a break. Here you see its weight and reps.')],
  tick: () => [t('Tick it off'), t('Done with a set? Tick it. Go on, try it.')],
  rest: () => [t('Catch your breath'), t('Muscles need a break before the next set. The timer starts by itself.')],
  finish: () => [t('Finish line'), t('Finish saves the session and moves your weights along. This practice one just quietly disappears.')],
  stats: () => [t('Your numbers'), t('Every workout adds up here, under Stats. Watch it grow.')],
  done: c => [t('You’re set'), !c.S.routines.length ? t('All you need now is a plan. There are ready-made ones.')
    : !c.S.workouts.length ? t('Your plan is ready when you are.') : t('Start is always one tap away.')],

  'p-intro': () => [t('Build your first plan'), t('Make a routine and give it a day. Nothing is kept until you tap Save plan.')],
  'p-go': () => [t('Off to Plan'), t('Routines are made in Plan. Tap it.')],
  'p-views': () => [t('Routines'), t('New routines start on the Routines side. Tap Routines.')],
  'p-new': () => [t('A new routine'), t('Tap New routine. It stays a draft until you save it.')],
  'p-name': () => [t('Name it'), t('Push Day, Legs, Monday Misery. Tap the name and type your own.')],
  'p-add': () => [t('Add exercises'), t('Tap Add exercise to pick what goes in.')],
  'p-pick': c => [t('Pick your exercises'), c.S.routines.find(r => r.id === c.made)?.ex.length ? t('It’s in. Add another one, or tap Done.')
    : t('Tap + to add one, or its name to set the sets and reps first.')],
  'p-row': () => [t('Fine-tune it'), t('Tap an exercise to change sets, reps or weight. Hold it to move it.')],
  'p-save': () => [t('Save your plan?'), t('This is your real plan now, if you want it. Save keeps it. Skip and it was never here.')],
  'p-back': () => [t('Saved!'), t('Now give it a day. Tap back to Plan.')],
  'p-sched': () => [t('When do you train it?'), t('Tap Schedule to put it on a day.')],
  'p-day': c => [t('Pick a day'), !c.sheets ? t('Tap a weekday and choose your new routine. Two on one day works too.')
    : planned(c) ? t('That’s its day. Tap Done.') : t('Now tap your new routine.')],
  'p-loop': c => [t('Add it to the loop'), c.sheets ? t('Now tap your new routine.') : t('Tap Add and pick your new routine. The loop runs in that order.')],
  'p-done': c => [t('That’s a plan'), planned(c) ? t('Home shows it when it’s due, and Start opens it.')
    : t('Your routine is saved under Routines. Give it a day whenever you like.')],

  'c-intro': () => [t('Your own exercise'), t('Missing one? Make it. Nothing is created until you tap Create exercise.')],
  'c-go': () => [t('The exercise library'), t('Custom exercises live with the rest. Tap Exercises.')],
  'c-new': () => [t('Create your own exercise'), t('Tap the + at the top. Search for one that isn’t there and you get the same offer.')],
  'c-name': () => [t('Name it'), t('Call it what you call it. Other names you add help the search find it.')],
  'c-bp': () => [t('Body part'), t('Pick one. Muscle groups are optional, but they feed the body map and muscle balance.')],
  'c-eq': () => [t('Equipment'), t('So the equipment filter and your gym profiles know about it.')],
  'c-media': () => [t('A photo or video'), t('Optional: your own picture or clip of the setup. Handy for that one weird machine.')],
  'c-save': c => [t('Create it'), canCreate(c) ? t('Looks right? Then create it.') : t('It needs a name, a body part and equipment. Only looking? Tap Next.')],
  'c-unit': () => [t('Its own page'), t('Weight unit, plates and stack live here. Edit or delete the exercise from here too.')],
  'c-done': c => [t('That’s the lot'), c.created ? t('Search finds your exercises like any other, and they go into routines and workouts the same way.')
    : t('Nothing was created. Make one under Exercises whenever you miss it.')],

  'e-intro': () => [t('Edit your data'), t('This is a practice copy with a pretend workout and weigh-in. Poke at anything, nothing here sticks.')],
  'e-go-home': () => [t('Weigh-ins first'), t('They’re on Home. Tap it.')],
  'e-weighins': () => [t('Every weigh-in'), t('Tap All weigh-ins.')],
  'e-weighin': () => [t('Fix a weigh-in'), t('Wrong number? Tap the weigh-in and correct it. The bin deletes it.')],
  'e-go-stats': () => [t('Now your workouts'), t('They live under Stats. Tap it.')],
  'e-history': () => [t('History'), t('Every workout you’ve logged. Tap the clock.')],
  'e-past': () => [t('Forgot one?'), t('Log a past workout with its own date and time. It counts like any other.')],
  'e-row': () => [t('Open a workout'), t('Here’s the pretend one. Tap it.')],
  'e-edit': () => [t('Edit a workout'), t('Reopens it: sets, weights, reps, exercises. Nothing changes until you tap Save.')],
  'e-note': () => [t('Notes'), t('Rewrite the session note whenever.')],
  'e-options': () => [t('Workout options'), t('Wrong day or forgot to finish on time? Fix it in here. Sharing, export and Delete live here too.')],
  'e-back': () => [t('Back to Stats'), t('Tap back.')],
  'e-measure': () => [t('Measurements and photos'), t('Open a check-in to change or delete it. Progress photos work the same way.')],
  'e-routines': () => [t('Routines'), t('Change them any time in Plan. Past workouts keep what you actually did.')],
  'e-cant': () => [t('What you can’t edit'), t('An exercise’s history, records and progress are worked out from your workouts. Fix the workout and they follow.')],
  'e-done': () => [t('Practice copy gone'), t('Your real data is exactly as you left it.')],

  'b-intro': () => [t('Export & import'), t('Where your data goes in and out. This only points, nothing runs until you tap it yourself.')],
  'b-up': () => [t('Up one level'), t('Tap back to Settings.')],
  'b-go-home': () => [t('Settings are on Home'), t('Head back to Home first. Tap it.')],
  'b-go-settings': () => [t('The gear'), t('Everything you can tweak hides behind this little gear. Tap it.')],
  'b-data': () => [t('Data & backup'), t('Tap it.')],
  'b-export': () => [t('Back it all up'), t('One file with everything. Keep it somewhere safe, Import backup brings it back.')],
  'b-csv': () => [t('Spreadsheet'), t('Your sets, weigh-ins and measurements as CSV. The importer reads it back too.')],
  'b-auto': () => [t('Hands-free backups'), t('The phone saves a fresh backup by itself after changes.')],
  'b-health': () => [t('Health apps'), t('Share weigh-ins and workouts with the phone’s health app.')],
  'b-import': () => [t('Restore a backup'), t('Pick a backup file and it’s all back.')],
  'b-apps': () => [t('Moving in?'), t('Strong, Hevy, FitNotes, GymMane or Apple Health body weight: import their export here.')],
  'b-up2': () => [t('One more'), t('Syncing lives under your account. Tap back to Settings.')],
  'b-sync': () => [t('Your own server'), t('Syncing your devices through your own openGym server lives under your account. No server? Everything still works on this device.')],
  'b-done': () => [t('That’s the lot'), t('Your data, your call. Back it up now and then, future you will be grateful.')],
}

// How long a stop waits for its element to appear (a screen still loading its chunk). Tests shorten it.
let anchorWait = 2000
// How long the card waits unseen for its element to scroll into view.
const SETTLE = 1500
export const _setAnchorWait = ms => { anchorWait = ms }
// A second tap this soon after a tap on the card, or after the stop changed, is the other half of a
// double tap: it was meant for what was there before.
let tapGuard = 400
export const _setTapGuard = ms => { tapGuard = ms }

const reducedMotion = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** The element a stop points at: the first one on screen, not one in the page an edge swipe back
    shows underneath or a card preview (both inert). */
export function findAnchor(name) {
  if (!name) return null
  let ticked = null
  for (const el of document.querySelectorAll(`[data-tour="${name}"]`)) {
    if (el.closest('[inert]') || el.closest('.page.under') || el.closest('[hidden]')) continue
    // The next set to tick, not one ticked already: a tap on that would take the tick back.
    if (name === 'tick' && el.getAttribute('aria-checked') === 'true') { ticked = ticked || el; continue }
    return el
  }
  return ticked
}
const topSheet = () => [...document.querySelectorAll('.sheet')].at(-1) || null

// What a screen reader hears the spotlight is on: the element's own name, kept short.
const nameOf = el => {
  if (!el) return ''
  const own = el.getAttribute('aria-label') || el.querySelector?.('[aria-label]')?.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || ''
  const s = own.replace(/\s+/g, ' ').trim()
  return s.length > 60 ? s.slice(0, 57) + '…' : s
}

// Which optional stops this profile gets (lib/tour.js tourSteps).
const profileOf = S => ({ rest: (S.restSec ?? 90) > 0 })

/* ---------------- the sandboxes ---------------- */

// The sample session: a routine of two classics, only ever inside the sandbox.
const sampleRoutine = S => ({
  id: SAMPLE_ROUTINE_ID, name: t('Practice run'), emoji: 'barbell',
  ex: [
    { id: '0025', sets: 3, reps: 8, weight: S.unit === 'lb' ? 45 : 20 },
    { id: '0043', sets: 3, reps: 8, weight: S.unit === 'lb' ? 95 : 40 },
  ],
})
// The data tutorial's pretend workout (today, so it heads History) and a weigh-in to go with it.
function addSamples(s) {
  const lb = s.unit === 'lb', now = Date.now(), d = todayISO()
  const w = (kg, l) => (lb ? l : kg)
  s.workouts = [...(s.workouts || []), {
    id: SAMPLE_WORKOUT_ID, name: t('Practice session'), d, start: now - 70 * 60000, end: now - 15 * 60000,
    note: t('Felt strong. Probably the coffee.'),
    entries: [
      { id: '0025', sets: [{ w: w(20, 45), r: 8, done: true }, { w: w(22.5, 50), r: 8, done: true }, { w: w(25, 55), r: 6, done: true }] },
      { id: '0043', sets: [{ w: w(40, 95), r: 8, done: true }, { w: w(40, 95), r: 8, done: true }] },
    ],
  }]
  if (!(s.bodyweight || []).some(b => b.d === d)) {
    const last = (s.bodyweight || []).at(-1)
    s.bodyweight = [...(s.bodyweight || []), { d, w: last?.w || w(75, 165), t: now }]
  }
}

export function startPractice() {
  const st = useStore.getState()
  if (st.tourSandbox) return
  st.enterTourSandbox(s => {
    s.routines = [...s.routines, sampleRoutine(s)]
    s.active = null
  })
  beginWorkout([SAMPLE_ROUTINE_ID], null)
  const S = useStore.getState().S
  if (S.active) useStore.getState().update(s => { if (s.active) s.active.tour = true })
}
export function endPractice() {
  if (!useStore.getState().tourSandbox) return
  const ui = useUI.getState()
  ui.stopRest()
  ui.stopWork?.()
  useStore.getState().leaveTourSandbox()
}

// Which sandbox is up: one at a time, the one the stop asks for.
let sandboxKind = null
function sandboxFor(kind) {
  if (kind && sandboxKind === kind && useStore.getState().tourSandbox) return
  leaveSandbox()
  if (!kind) return
  if (kind === 'practice') startPractice()
  else useStore.getState().enterTourSandbox(s => { s.active = null; if (kind === 'edit') addSamples(s) })
  sandboxKind = kind
}
export function leaveSandbox() {
  endPractice()
  sandboxKind = null
}

/** The plan tutorial's Save: the routine built in the copy goes into the real plan, with any
    exercise made for it on the way. True when there was one to save. */
export function commitPlan(id) {
  const st = useStore.getState()
  const r = st.tourSandbox && st.S.routines.find(x => x.id === id)
  if (!r) return false
  const routine = JSON.parse(JSON.stringify(r))
  const custom = (st.S.customEx || []).filter(c => routine.ex.some(e => e.id === c.id))
  leaveSandbox()
  useStore.getState().update(s => {
    const at = s.routines.findIndex(x => x.id === routine.id)
    if (at >= 0) s.routines[at] = routine
    else s.routines.push(routine)
    s.customEx = s.customEx || []
    for (const c of custom) if (!s.customEx.some(x => x.id === c.id)) s.customEx.push(JSON.parse(JSON.stringify(c)))
  })
  return true
}

/* ---------------- the frame ---------------- */

// The insets the phone keeps for itself (index.css --sat/--sab), read once through a probe.
function safeInsets() {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;visibility:hidden;padding-top:var(--sat,0px);padding-bottom:var(--sab,0px)'
  document.body.appendChild(probe)
  const cs = getComputedStyle(probe)
  const out = { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 }
  probe.remove()
  return out
}

// The band of the screen a spotlight can be in: between the phone's insets, above the keyboard
// (the visual viewport shrinks for it), in the layout viewport's coordinates.
function viewBand(insets) {
  const vw = window.innerWidth, ih = window.innerHeight
  const vv = window.visualViewport?.height > 0 ? window.visualViewport : null
  const vTop = vv ? vv.offsetTop || 0 : 0
  const vH = vv ? vv.height : ih
  const keyboard = vv && ih - vH > 120
  return { vw, vh: Math.min(ih, vTop + vH), top: Math.max(insets.top, vTop), bottom: keyboard ? 0 : insets.bottom }
}

// The band as visiblePart reads it: its top and bottom edges.
const bandBox = b => ({ top: b.top, bottom: b.vh - b.bottom, vw: b.vw })
// For a page element, the band ends where the tab bar starts (a row behind it is hidden).
function bandFor(el, b) {
  const bar = document.getElementById('tabbar')
  if (!el || !bar || bar.contains(el) || el.closest('#modal-root')) return bandBox(b)   // sheets sit above the bar
  const r = bar.getBoundingClientRect()
  return aboveBar(bandBox(b), r.height > 0 ? r.top : null)
}

// Tab stays inside the card unless the stop hands the screen over; Escape closes.
function useCardKeys(cardRef, onEscape, trap = true) {
  useEffect(() => {
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); onEscape(); return }
      if (e.key !== 'Tab' || !cardRef.current || !trap) return
      const f = [...cardRef.current.querySelectorAll('button:not([disabled])')]
      if (!f.length) return
      const first = f[0], last = f[f.length - 1]
      const inside = cardRef.current.contains(document.activeElement)
      if (e.shiftKey && (document.activeElement === first || !inside)) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && (document.activeElement === last || !inside)) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onEscape, trap])
}

/* "Want a 1-minute tour?" after the first setup, or "Finish the tour?" once after it was closed
   halfway. A small card in the middle; either answer is remembered.
   One question at a time (1.4.9): how much app this profile wants (Settings → Modules,
   lib/modules.js) waits behind a quiet link, on a card of its own that leads back here. Everything
   is chosen until another preset is tapped, and a tap applies it at once, so a new profile that
   skips straight on has every module, like an existing one. */
function Question({ kind, at }) {
  const cardRef = useRef(null)
  const resume = kind === 'resume'
  const [size, setSize] = useState(false)
  useEffect(() => { if (resume) markResumeAsked(); else markOffered() }, [resume])
  useEffect(() => { cardRef.current?.focus() }, [size])
  // Android back on the module page leads to the question, as Escape and Done do.
  useEffect(() => { if (!size) return; setTourBack(() => setSize(false)); return () => setTourBack(null) }, [size])
  const no = () => { if (resume) markTourDone(); closeTour() }
  const yes = () => openTour({ kind: 'run', at: resume ? at : null })
  useCardKeys(cardRef, () => (size ? setSize(false) : no()))
  const S = useStore(s => s.S)
  const preset = presetOf(S)
  const pick = id => { if (id !== preset) useStore.getState().update(s => applyPreset(s, id)) }
  return <div className="tour tour-ask">
    <div className="tour-block tour-dim" />
    <div className="tour-card tour-center" ref={cardRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="tour-t" aria-describedby="tour-b">
      {size ? <>
        <h2 id="tour-t">{t('How much app do you want?')}</h2>
        <div className="tour-list tour-presets" role="radiogroup" aria-labelledby="tour-t">
          {PRESETS.map(p => <button key={p.id} type="button" role="radio" aria-checked={preset === p.id} className="tour-tut tour-pick" data-preset={p.id} onClick={() => pick(p.id)}>
            <span className="tour-tut-m"><span className="tour-tut-t">{presetCopy()[p.id][0]}</span><span className="tour-tut-s">{presetCopy()[p.id][1]}</span></span>
            <Icon name="check" className="tour-pick-k" aria-hidden="true" />
          </button>)}
        </div>
        <p id="tour-b" className="tour-pick-f">{t('Change it anytime in Settings → Modules.')}</p>
        <div className="tour-acts"><Button variant="primary" onClick={() => setSize(false)}>{t('Done')}</Button></div>
      </> : <>
        <h2 id="tour-t">{resume ? t('Finish the tour?') : t('Want a 1-minute tour?')}</h2>
        <p id="tour-b">{resume ? t('You stopped halfway. Want to see the rest?') : t('A practice workout on the real screens. Bail out anytime.')}</p>
        <div className="tour-acts">
          <Button onClick={no}>{resume ? t('No thanks') : t('Skip')}</Button>
          <Button variant="primary" onClick={yes}>{resume ? t('Continue') : t('Show me')}</Button>
        </div>
        {!resume && <button type="button" className="tour-size" onClick={() => setSize(true)}>{t('Choose how much app you want')}</button>}
      </>}
    </div>
  </div>
}

// "Build your first plan" from the closing card: the tour counts as seen, the tutorial runs from its start.
const runTutorial = flow => { markTourDone(); leaveSandbox(); openTour({ kind: 'run', at: null, flow }) }

function Run({ at, flow = 'tour' }) {
  const nav = useNavigate()
  const loc = useLocation()
  const navType = useNavigationType()
  const S0 = useRef(useStore.getState().S).current
  const steps = useMemo(() => tourSteps(profileOf(S0), flow), [S0, flow])
  const [i, setI] = useState(() => indexOfStep(steps, at))
  const [rect, setRect] = useState(null)
  // The stop the spotlight is ready for: a stale true from the stop before never counts.
  const [readyAt, setReadyAt] = useState(-1)
  const ready = readyAt === i
  const [card, setCard] = useState({ w: 320, h: 180 })
  const [band, setBand] = useState(null)
  const [sheetTop, setSheetTop] = useState(null)
  const [, setTick] = useState(0)
  const cardRef = useRef(null)
  const anchorRef = useRef(null)
  const dirRef = useRef(1)
  const madeRef = useRef(null)
  const entryRef = useRef({})
  const customAtStart = useRef((S0.customEx || []).length).current
  const bounced = useRef(new Set()).current   // stops the tour went back from once, their element missing
  const shownAt = useRef(0)
  const tappedAt = useRef(0)   // the last tap the card took, or the last change of stop
  const placed = useRef(false)   // the card stood at its element in the last frame
  const pathRef = useRef(loc.pathname)
  pathRef.current = loc.pathname
  const insets = useMemo(() => safeInsets(), [])
  const reduced = useMemo(reducedMotion, [])
  const step = steps[i]
  const tutorial = flow !== 'tour'

  // What the stops' rules and texts read (lib/tour.js until / lost / skip / press, COPY).
  const ctxNow = () => ({
    S: useStore.getState().S, path: pathRef.current, sheets: useUI.getState().sheets.length,
    made: madeRef.current, entry: entryRef.current, has: name => !!findAnchor(name),
    anchor: findAnchor(step.anchor), top: topSheet(),
    created: (useStore.getState().S.customEx || []).length > customAtStart,
  })
  const [title, body] = (COPY[step.id] || (() => [step.id, '']))(ctxNow())

  const finish = (completed = false) => {
    if (!tutorial) markTourDone()
    else if (completed) markTutorialDone(flow)
    leaveSandbox()
    if (useUI.getState().sheets.length) useUI.getState().closeAll()
    closeTour()
    const path = pathRef.current
    // A screen that was only there in a copy (the practice workout, the routine not saved) is not
    // left on screen without its data.
    const gone = /^\/plan\/r\//.test(path) && !useStore.getState().S.routines.some(r => '/plan/r/' + r.id === path)
    if (path === '/workout' || (!tutorial && completed)) nav('/home', { replace: true })
    else if (gone) nav('/plan', { replace: true })
  }
  const go = dir => {
    dirRef.current = dir
    const j = stepFrom(steps, i, dir)
    if (j < 0) { if (dir > 0) finish(true); return }
    setI(j)
  }
  const jump = id => {
    const j = steps.findIndex(s => s.id === id)
    if (j >= 0) { dirRef.current = -1; setI(j) }
  }

  // Each stop: the right copy of the data, the right screen, then the element.
  useEffect(() => {
    let gone = false, tm = null
    tappedAt.current = Date.now()
    setReadyAt(-1)
    setRect(null)
    useUI.getState().dismissToast?.()   // what the last stop's tap said would lie over this card
    anchorRef.current = null
    if (!tutorial) noteStep(step.id)
    sandboxFor(step.sandbox)
    if (!step.sheet && useUI.getState().sheets.length) useUI.getState().closeAll()
    entryRef.current = { customEx: (useStore.getState().S.customEx || []).length }
    const route = routeOf(step, { made: madeRef.current })
    if (route && pathRef.current !== route) nav(route, { replace: true })
    // A way to a screen that is already on has nothing to show, nor a stop whose own rule says so.
    if (!step.skip && step.go && reached(step, route || pathRef.current)) { go(dirRef.current); return }
    if (step.skip && (!route || route === pathRef.current) && passOver(step, ctxNow())) { go(dirRef.current); return }
    const started = Date.now()
    const look = () => {
      if (gone) return
      // The screen first (a navigation can land a frame or two later): an element of the same
      // name on the screen being left is not the one this stop means.
      if (route && pathRef.current !== route && Date.now() - started < anchorWait) { tm = setTimeout(look, 30); return }
      const el = findAnchor(step.anchor)
      if (!el && step.anchor && Date.now() - started < anchorWait) { tm = setTimeout(look, 60); return }
      if (step.skip && passOver(step, ctxNow())) { go(dirRef.current); return }
      // Going back over a stop that is done already: on past it, or it would send you forward again.
      if (dirRef.current < 0 && step.until?.(ctxNow())) { go(-1); return }
      // Nothing to tap here: back to the stop that brings it up, once.
      if (!el && step.anchor && !step.optional && !step.sheet && dirRef.current > 0 && (step.press || step.go instanceof RegExp) && !bounced.has(step.id)) {
        bounced.add(step.id)
        go(-1)
        return
      }
      // Not there after all: an optional stop is passed over, any other one speaks from the middle.
      if (!el && step.anchor && step.optional) { go(dirRef.current); return }
      anchorRef.current = el
      if (el && !visiblePart(el.getBoundingClientRect(), bandFor(el, viewBand(insets)), 40)) el.scrollIntoView?.({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
      shownAt.current = Date.now()
      setReadyAt(i)
    }
    look()
    return () => { gone = true; clearTimeout(tm) }
  }, [i])

  // The spotlight follows its element: a scroll (the page's or a sheet's), a keyboard, a turned
  // phone, a card that grows. Off screen, it is brought back once the scrolling stops.
  useEffect(() => {
    if (!ready) return
    let raf = 0, last = '', lastFix = 0, lastScroll = 0
    const onScroll = () => { lastScroll = Date.now() }
    document.addEventListener('scroll', onScroll, true)
    const tick = () => {
      let el = anchorRef.current
      if (el && !el.isConnected) el = anchorRef.current = findAnchor(step.anchor)   // re-rendered under us
      else if (!el && step.anchor) el = anchorRef.current = findAnchor(step.anchor)
      const view = viewBand(insets)
      const r = el ? el.getBoundingClientRect() : null
      const vis = r ? visiblePart(r, bandFor(el, view)) : null
      const now = Date.now()
      if (el && !vis && now - lastScroll > 350 && now - lastFix > 700) {
        lastFix = now
        el.scrollIntoView?.({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
      }
      const sh = step.free ? document.querySelector('.sheet')?.getBoundingClientRect().top ?? null : null
      const key = [vis?.top, vis?.left, vis?.width, vis?.height, view.vw, view.vh, view.top, view.bottom, sh].map(v => (v == null ? '-' : Math.round(v))).join(',')
      if (key !== last) {
        last = key
        setRect(vis ? { ...vis } : null)
        setBand(view)
        setSheetTop(sh)
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    // The card waits unseen while its element scrolls in (settling below); then it shows anyway.
    const late = setTimeout(() => setTick(n => n + 1), SETTLE + 50)
    return () => { cancelAnimationFrame(raf); clearTimeout(late); document.removeEventListener('scroll', onScroll, true) }
  }, [ready, i])

  // The dimmed screen does not scroll: a drag or a wheel on it would carry the element away.
  useEffect(() => {
    if (!ready || step.free) return
    const stop = e => {
      const tgt = e.target
      if (!tgt?.closest) return
      const inCard = tgt.closest('.tour-card')
      if (inCard && inCard.scrollHeight > inCard.clientHeight + 1) return
      if (tgt.closest('.tour-block') || inCard) e.preventDefault()
    }
    document.addEventListener('touchmove', stop, { passive: false, capture: true })
    document.addEventListener('wheel', stop, { passive: false, capture: true })
    return () => {
      document.removeEventListener('touchmove', stop, { capture: true })
      document.removeEventListener('wheel', stop, { capture: true })
    }
  }, [ready, i])

  // The card reads first: focus goes to it at every stop.
  useEffect(() => { if (ready) cardRef.current?.focus({ preventScroll: true }) }, [ready, i])
  useLayoutEffect(() => {
    const el = cardRef.current
    if (el && (el.offsetWidth !== card.w || el.offsetHeight !== card.h) && el.offsetWidth) setCard({ w: el.offsetWidth, h: el.offsetHeight })
  })

  // Tapping the highlighted element is a way on where the stop says so (the set's tick): the
  // app does what the tap does first, and the tour follows. An intercepted one (Start) is the
  // tour's alone: the practice workout opens instead of a real one.
  useEffect(() => {
    if (!ready || !(step.tap || step.intercept)) return
    let tm = null
    const onClick = e => {
      if (!anchorRef.current?.contains(e.target)) return
      if (step.intercept) { e.preventDefault(); e.stopPropagation(); go(1); return }
      // Tapped already and about to move on: a second tap would take the tick back.
      if (tm) { e.preventDefault(); e.stopPropagation(); return }
      tm = setTimeout(() => go(1), 350)
    }
    document.addEventListener('click', onClick, true)
    return () => { document.removeEventListener('click', onClick, true); clearTimeout(tm) }
  }, [ready, i])

  // A way to another screen: on once the user got there (the tab, the gear, the back button).
  useEffect(() => {
    if (!ready || !step.go || !reached(step, loc.pathname)) return
    if (step.id === 'p-new') madeRef.current = loc.pathname.split('/').pop()
    go(1)
  }, [ready, i, loc.pathname])

  // Stops that wait for something (a sheet opened, an exercise added, a day picked) look now and
  // then; one that no longer makes sense (its sheet was closed) goes back to where it does.
  useEffect(() => {
    if (!ready || !(step.until || step.lost)) return
    let lostFor = 0
    const iv = setInterval(() => {
      const c = ctxNow()
      if (step.until?.(c)) { clearInterval(iv); go(1); return }
      if (step.lost?.(c)) { if (++lostFor >= 2) { clearInterval(iv); jump(step.back) } }
      else lostFor = 0
      setTick(n => n + 1)
    }, 120)
    return () => clearInterval(iv)
  }, [ready, i])

  // Back never leaves the card on a screen it does not speak about. The browser's back to another
  // screen goes to the stop of this run that is on that screen, the nearest one before, or closes
  // the tour when there is none. Read off the router's own navigation: a popstate listener here ran
  // after the router had already moved on, and saw nothing change. A back that only spent a sheet's
  // history entry (components/Modals.jsx: every sheet pushes one) leaves the address as it was, and
  // the back a stop asks for (Settings' own back button) leads where the stop does: both stay open.
  const cameFrom = useRef(loc.pathname)
  useEffect(() => {
    const from = cameFrom.current, path = loc.pathname
    cameFrom.current = path
    const routeAt = s => routeOf(s, { made: madeRef.current })
    if (navType !== 'POP' || path === from || reached(step, path) || routeAt(step) === path) return
    let j = i - 1
    while (j >= 0 && routeAt(steps[j]) !== path) j--
    if (j < 0) finish(false)
    else { dirRef.current = -1; setI(j) }
  }, [loc.pathname])
  // Android's back: a sheet the stop left to the user closes, else one stop back, as the card's own
  // Back does; where it has none the tour closes.
  const back = useRef(null)
  back.current = () => {
    const ui = useUI.getState()
    if (step.free && ui.sheets.length) ui.closeSheet(ui.sheets.at(-1).id)
    else if (i > 0 && !step.noBack) go(-1)
    else finish(false)
  }
  useEffect(() => { setTourBack(() => back.current()); return () => setTourBack(null) }, [])
  useEffect(() => () => leaveSandbox(), [])
  useCardKeys(cardRef, () => finish(false), !(step.open || step.free || step.go))

  // The main button of a stop that waits for a tap: does that tap for the user. With nothing to
  // tap it goes back to where there is.
  const backUp = () => (step.back ? jump(step.back) : go(-1))
  const showMe = () => {
    if (step.intercept) { go(1); return }
    if (step.press) {
      const p = step.press(ctxNow())
      const ui = useUI.getState()
      if (p === 'next') go(1)
      else if (p === 'done') ui.closeAll()
      else if (p === 'close') ui.sheets.length ? ui.closeSheet(ui.sheets.at(-1).id) : backUp()
      else if (p) p.click()
      else backUp()
      setTick(n => n + 1)
      return
    }
    const el = findAnchor(step.anchor)
    if (el) el.click()
    else if (typeof step.go === 'string') nav(step.go, { replace: true })
    else backUp()
  }
  const mainLabel = () => {
    if (step.id === 'tick') return t('Next')
    const p = step.press?.(ctxNow())
    if (p === 'next') return t('Next')
    if (p === 'done' || p === 'close') return t('Done')
    return step.id === 'c-save' ? t('Create exercise') : t('Show me')
  }
  // The card's own taps, before its buttons get them (capture): see tapGuard.
  const oneTap = e => {
    const now = Date.now()
    if (now - tappedAt.current < tapGuard) { e.preventDefault(); e.stopPropagation(); return }
    tappedAt.current = now
  }
  const save = () => { if (commitPlan(madeRef.current)) go(1) }
  // The tour's last button: the starter plans, or Start itself, once the tour is off the screen.
  const S1 = useStore.getState().S
  const next = tutorial ? null : !S1.routines.length ? 'plan' : !S1.workouts.length ? 'start' : null
  const goOn = () => {
    finish(true)
    if (next === 'plan') setTimeout(() => starterPlanSheet(), 0)
    else if (next === 'start') setTimeout(() => findAnchor('start')?.click(), 0)
  }

  const view = band || viewBand(insets)
  const pad = 6
  const hole = rect && (() => {
    const top = Math.max(view.top - 2, rect.top - pad), left = Math.max(0, rect.left - pad)
    const bottom = Math.min(view.vh - view.bottom + 2, rect.top + rect.height + pad), right = Math.min(view.vw, rect.left + rect.width + pad)
    return { top, left, width: right - left, height: bottom - top }
  })()
  const pos = placeCard(hole, card, { vw: view.vw, vh: view.vh, top: view.top, bottom: view.bottom })
  const motion = reduced ? 'none' : undefined
  // From the middle of the screen (or from unseen) the card is simply there: sliding over from
  // there would carry its buttons past a finger about to tap.
  const cardMotion = placed.current ? motion : 'none'
  const open = step.tap || step.open || step.go || step.intercept
  const last = i === steps.length - 1
  // A row whose only label is its Delete button has nothing to add to the text.
  const what = step.plain ? '' : nameOf(anchorRef.current)
  // Between stops, and for a moment while the element scrolls into view, the card waits unseen
  // rather than flashing up in the middle.
  const settling = !ready || (step.anchor && !rect && Date.now() - shownAt.current < SETTLE)
  useLayoutEffect(() => { placed.current = !!hole && !settling })
  const counter = <span className="tour-count">{t('Step {0} of {1}', i + 1, steps.length)}</span>
  const skip = !last && <button type="button" className="tour-skip" onClick={() => finish(false)}>{t('Skip')}</button>
  const routine = step.commit ? useStore.getState().S.routines.find(r => r.id === madeRef.current) : null

  // The screen is the user's: a bar out of the way of the open sheet, and a ring, not a dimmer.
  if (step.free) {
    const atBottom = sheetTop != null && sheetTop < view.top + 140
    return <div className="tour tour-free" data-step={step.id} data-flow={flow}>
      {rect && sheetTop == null && <div className="tour-ring" style={{ top: rect.top - 4, left: rect.left - 4, width: rect.width + 8, height: rect.height + 8, transition: motion }} />}
      <div className={'tour-card tour-bar' + (atBottom ? ' at-bottom' : '')} ref={cardRef} tabIndex={-1} onClickCapture={oneTap} role="dialog" aria-modal="false"
        aria-labelledby="tour-t" aria-describedby="tour-b" style={{ visibility: ready ? undefined : 'hidden' }}>
        <div className="tour-top">{counter}{skip}</div>
        <h2 id="tour-t">{title}</h2>
        <p id="tour-b">{body}</p>
        <div className="tour-acts">
          {step.later ? <Button size="sm" onClick={() => go(1)}>{t('Later')}</Button>
            : i > 0 && <Button size="sm" onClick={() => go(-1)}>{t('Back')}</Button>}
          <Button size="sm" variant="primary" onClick={showMe}>{mainLabel()}</Button>
        </div>
      </div>
    </div>
  }

  return <div className="tour" data-step={step.id} data-flow={flow}>
    {hole ? <>
      <div className="tour-hole" data-testid="tour-hole" style={{ ...hole, transition: motion }} />
      {/* Four panes around the hole take the taps the dimmed screen should not get. */}
      <div className="tour-block" style={{ top: 0, left: 0, right: 0, height: Math.max(0, hole.top) }} />
      <div className="tour-block" style={{ top: hole.top + hole.height, left: 0, right: 0, bottom: 0 }} />
      <div className="tour-block" style={{ top: hole.top, left: 0, width: Math.max(0, hole.left), height: hole.height }} />
      <div className="tour-block" style={{ top: hole.top, left: hole.left + hole.width, right: 0, height: hole.height }} />
      {!open && <div className="tour-block" style={hole} />}
    </> : <div className="tour-block tour-dim" />}
    <div className={'tour-card' + (hole ? '' : ' tour-center') + (step.id === 'done' ? ' tour-wide' : '')} ref={cardRef} tabIndex={-1} onClickCapture={oneTap}
      role="dialog" aria-modal="true" aria-labelledby="tour-t" aria-describedby="tour-b" data-side={hole ? pos.side : 'center'}
      style={{ ...(hole ? { top: pos.top, left: pos.left, transition: cardMotion } : null), visibility: settling ? 'hidden' : undefined }}>
      {hole && pos.arrow != null && <span className={'tour-arrow ' + pos.side} aria-hidden="true" style={{ left: pos.arrow }} />}
      <div className="tour-top">{counter}{skip}</div>
      <h2 id="tour-t">{title}</h2>
      <p id="tour-b">{body}{step.commit && !routine?.ex.length ? ' ' + t('Add an exercise first, then it’s worth saving.') : ''}{what && <span className="tour-sr"> {t('Pointing at: {0}', what)}</span>}</p>
      {step.id === 'done' && <>
        {next === 'plan' && <div className="tour-list">
          <button type="button" className="tour-tut" onClick={() => runTutorial('plan')}>
            <span className="tour-tut-m"><span className="tour-tut-t">{TUTORIAL_COPY.plan()[0]}</span><span className="tour-tut-s">{TUTORIAL_COPY.plan()[1]}</span></span>
            <Icon name="chevronRight" />
          </button>
        </div>}
        <p className="tour-pick-f">{t('More short tutorials: Settings → About & updates.')}</p>
      </>}
      <div className="tour-acts">
        {i > 0 && !step.noBack && <Button onClick={() => go(-1)}>{t('Back')}</Button>}
        {next && last && <Button onClick={() => finish(true)}>{t('Later')}</Button>}
        {step.commit
          ? (routine?.ex.length ? <Button variant="primary" onClick={save}>{t('Save plan')}</Button>
            : <Button variant="primary" onClick={() => jump('p-add')}>{t('Add exercise')}</Button>)
          : step.go || step.intercept || step.press
            ? <Button variant="primary" onClick={showMe}>{mainLabel()}</Button>
            : <Button variant="primary" onClick={() => (last ? goOn() : go(1))}>{!last ? t('Next') : tutorial ? t('Done')
              : next === 'plan' ? t('Pick a plan') : next === 'start' ? t('Start your first workout') : t('Let’s go')}</Button>}
      </div>
    </div>
  </div>
}

export default function Tour() {
  const st = useTour()
  if (!st) return null
  if (st.kind === 'run') return <Run key={'run-' + (st.flow || 'tour')} at={st.at} flow={st.flow || 'tour'} />
  return <Question kind={st.kind} at={st.at} />
}
