// The phone's side of Forgotten workouts (lib/forgotten-workout.js decides, this follows): a check
// every 30 s while a workout runs and whenever the app comes to the front, the in-app card
// (components/ForgottenPrompt.jsx), a local notification planned for the moment the question is
// due (Keep going / Finish right on it), the gym leave the native gym reminder noticed, and the
// finish itself. Phone apps only: a laptop's tab never ends a phone's workout.
//
// The page sleeps with the app in the background, so the notification is planned ahead (at
// askAt) and the finish happens when the app wakes: the end saved is the last set plus its rest
// either way, so a late finish loses nothing. A notification that went out counts as asked.
import { MOBILE } from './mobile.js'
import { t } from './i18n-core.ts'
import { fmtClock } from './format.ts'
import { withoutAlarmPrompt } from './exact-alarm.js'
import {
  decideForgotten, honestEnd, idleSince, readForgottenPrefs, readForgottenState, writeForgottenState, keepGoingPatch, leaveGymOn,
} from './forgotten-workout.js'

export const ASK_NOTIFICATION_ID = 3100
export const LEFT_NOTIFICATION_ID = 3001   // posted by the native gym reminder (GymReminder.java, GymReminderPlugin.swift)
export const ASK_ACTIONS = 'og-forgotten'
export const LEFT_ACTIONS = 'og-left'
const CHECK_MS = 30 * 1000
// How long the end waits for the word on the watch's sets (deps.waiting).
const WAITING_MS = 10 * 1000

let deps = null          // { useStore, useUI, finish, discard, openPrompt, closePrompt, gymOn, sessionDeadline, waiting }
let asking = ''          // the end the watches are being asked about ("wid|idle since")
let heard = ''           // the end they were asked about last
let timer = null
let shown = null         // the card on screen: { wid, state }
let planned = null       // the notification planned last ("wid|at", '' for none, null: not known, as at launch)
let planning = Promise.resolve()

// Handed out inside an object: a Capacitor plugin proxy answers `then` with a native call that
// never settles, so a promise resolved with the bare proxy hangs (#42, the Coach's hang).
// `deps.notifications`: the tests' stand-in.
const ln = async () => {
  if (!MOBILE) return null
  if (deps?.notifications) return { L: deps.notifications }
  try { return { L: (await import('@capacitor/local-notifications')).LocalNotifications } } catch { return null }
}

/** The texts, in the app's language (also handed to the native gym reminder for its notification). */
export function forgottenCopy(prefs = readForgottenPrefs()) {
  return {
    askTitle: t('Still training?'),
    askBody: t('No set for {0} minutes. If you’re done, I’ll wrap it up in {1} minutes, ending at your last set.', prefs.askMin, prefs.graceMin),
    leftTitle: t('Looks like you left the gym'),
    leftBody: t('Finish the workout now? Otherwise it ends by itself in {0} minutes.', prefs.graceMin),
    keep: t('Keep going'),
    finish: t('Finish'),
    finishNow: t('Finish now'),
    discard: t('Discard'),
  }
}

let actionsRegistered = false
async function registerActions(L) {
  if (actionsRegistered || !L?.registerActionTypes) return
  const c = forgottenCopy()
  try {
    await L.registerActionTypes({ types: [
      // Both open the app: a Keep going the page never heard (iOS runs no page for a background
      // action) would let the workout end by itself after all.
      { id: ASK_ACTIONS, actions: [{ id: 'keep', title: c.keep, foreground: true }, { id: 'finish', title: c.finish, foreground: true }] },
      { id: LEFT_ACTIONS, actions: [{ id: 'finish', title: c.finishNow, foreground: true }, { id: 'keep', title: c.keep, foreground: true }] },
    ] })
    actionsRegistered = true
  } catch { /* an older shell: the notification still opens the app */ }
}

/**
 * The phone's own workout session (HealthKit, AirPods heart rate) ends by itself when the question
 * planned for `at` goes unanswered for the grace, saved as the page's finish would save it. Only
 * while that notification is really planned: a workout nobody was asked about is never ended.
 */
function endSessionBy(wid, at) {
  if (!deps?.sessionDeadline) return
  const S = deps.useStore.getState().S
  if (!wid || !at || S?.active?.id !== wid) { deps.sessionDeadline({}); return }
  const endBy = at + readForgottenPrefs().graceMin * 60e3
  // A minute after the page's own finish (checked every 30 s): an awake page ends it first and still reads its heart rate.
  deps.sessionDeadline({ wid, endBy: endBy + 2 * CHECK_MS, at: honestEnd(S.active, { restSec: Number(S.restSec) || 0, now: endBy }), title: S.active.name })
}

/**
 * The notification for "Still training?", planned for `at`; or none (`at` 0). Never asks for permission.
 * One at a time, in order: a set and the watch's Finish right after it must not let the set's
 * schedule land after the finish's cancel (the question then came 45 minutes after the finish).
 */
function planNotification(wid, at) {
  planning = planning.then(() => planNow(wid, at), () => planNow(wid, at))
  return planning
}
async function planNow(wid, at) {
  const key = wid && at ? wid + '|' + at : ''
  if (key === planned) return
  const L = (await ln())?.L
  if (!L) return
  planned = key
  try {
    await L.cancel({ notifications: [{ id: ASK_NOTIFICATION_ID }] })   // a failed cancel leaves planned unknown, so the next look tries again
    if (!key) { writeForgottenState(wid, { notifyAt: 0 }); endSessionBy(); return }
    if ((await L.checkPermissions()).display !== 'granted') { writeForgottenState(wid, { notifyAt: 0 }); endSessionBy(); return }
    await registerActions(L)
    const c = forgottenCopy()
    const list = await withoutAlarmPrompt(L, [{
      id: ASK_NOTIFICATION_ID, title: c.askTitle, body: c.askBody,
      schedule: { at: new Date(at), allowWhileIdle: true },
      actionTypeId: ASK_ACTIONS, extra: { forgotten: wid },
    }])
    // Planned for a workout that has ended since (the watch's start, sets and finish read in one go
    // as the page woke): its finish found nothing planned to take back, so this one must not go out.
    if (deps?.useStore.getState().S?.active?.id !== wid) { planned = ''; endSessionBy(); return }
    await L.schedule({ notifications: list })
    // Went out at `at` unless the workout moves on before: then this is planned again, later.
    writeForgottenState(wid, { notifyAt: at })
    endSessionBy(wid, at)
  } catch {
    // Not known what is planned now (the next look tries again): no deadline, so a workout
    // nobody was asked about is never ended.
    planned = null
    endSessionBy()
  }
}

/** The rest and hold counting down now (a paused or finished one is not). */
const counting = ui => [ui.timer && !ui.timer.ready && !ui.timer.paused && ui.timer, ui.work && !ui.work.paused && ui.work].filter(Boolean)

/** When the question counts as asked: shown here, or its notification gone out. */
function askedAtOf(st, now) {
  if (st.askedAt) return st.askedAt
  return st.notifyAt && st.notifyAt <= now ? st.notifyAt : 0
}

/**
 * Before a workout ends by itself: did a watch log something the page slept through? Its sets wait in
 * a queue until the app is in front, and that same moment used to end the workout under the lifter,
 * whose watch then said "Ended on your phone". → true when the end has to wait for the answer.
 */
function askWatches(A, since) {
  const key = A.id + '|' + since
  if (!deps.waiting || heard === key) return false
  if (asking === key) return true
  asking = key
  const late = new Promise(resolve => setTimeout(() => resolve(0), WAITING_MS))
  Promise.race([Promise.resolve().then(() => deps?.waiting(A.id)).catch(() => 0), late]).then(at => {
    if (asking !== key) return
    asking = ''
    heard = key
    if (deps?.useStore.getState().S?.active?.id !== A.id) return
    // Trained until then: idle counts from there, and the queue brings the sets themselves.
    if (at > since) writeForgottenState(A.id, keepGoingPatch(at))
    checkForgotten()
  })
  return true
}

/** One look at the running workout. Exported for the tests. */
export function checkForgotten(now = Date.now()) {
  if (!deps) return null
  const { useStore, useUI } = deps
  const S = useStore.getState().S
  const A = S?.active
  if (!A || useStore.getState().tourSandbox) { hide(); if (planned !== '') planNotification(null, 0); return null }
  const prefs = readForgottenPrefs()
  const st = readForgottenState(A.id)
  // A rest or hold counting is the workout going on: idle counts from its end, so the question (and
  // the phone session's deadline) waits past a long hold. One past its end (overtime): not asked.
  const runs = counting(useUI.getState())
  const busyUntil = Math.max(0, ...runs.map(r => Number(r.endsAt) || 0))
  const d = decideForgotten({
    A, now, prefs, leaveGym: leaveGymOn(prefs, deps.gymOn()), leftAt: st.leftAt, askedAt: askedAtOf(st, now),
    snoozeAt: st.snoozeAt, activeAt: Math.max(Number(A.reopenedAt) || 0, busyUntil), resting: runs.length > 0 && busyUntil <= now,
    restSec: Number(S.restSec) || 0,
  })
  if (d.state === 'end') {
    if (askWatches(A, idleSince(A, { snoozeAt: st.snoozeAt }))) return d
    hide()
    planNotification(null, 0)
    writeForgottenState(null)
    deps.finish({ end: d.endAt, auto: d.reason })
    return d
  }
  if (d.state === 'ask' || d.state === 'left') {
    if (d.askNow) writeForgottenState(A.id, { askedAt: now })
    show(A.id, d)
    return d
  }
  hide()
  planNotification(A.id, d.state === 'active' && d.askAt ? d.askAt : 0)
  return d
}

function show(wid, d) {
  if (shown && shown.wid === wid && shown.state === d.state) return
  hide()
  shown = { wid, state: d.state, handle: deps.openPrompt({ state: d.state, deadline: d.deadline, copy: forgottenCopy(), clock: fmtClock }) }
}
function hide() {
  if (!shown) return
  try { shown.handle?.close?.() } catch { /* gone already */ }
  shown = null
}

/** "Keep going", from the card, the notification or a watch (`at`: when it was tapped). */
export function keepGoing(at = Date.now()) {
  const A = deps?.useStore.getState().S?.active
  if (!A) return
  writeForgottenState(A.id, keepGoingPatch(at))
  hide()
  deps.noteUse?.(A.id, at)
  checkForgotten()
}

/** "Finish" / "Finish now": the ordinary finish, with the summary, ending now. */
export function finishFromPrompt() {
  const A = deps?.useStore.getState().S?.active
  hide()
  if (!A) return
  writeForgottenState(null)
  deps.finish()
}

/** "Discard" (left the gym only): asked once more by the screen that offers it. */
export function discardFromPrompt() {
  hide()
  writeForgottenState(null)
  deps?.discard?.()
}

/**
 * The native gym reminder saw the phone leave a gym at `at`; `answer`: what was tapped on its
 * notification ('finish', 'keep'), if the app was opened from one of its buttons.
 */
export function noteLeftGym(at, answer = '') {
  const A = deps?.useStore.getState().S?.active
  if (!A || !(at > 0)) return
  const st = readForgottenState(A.id)
  // A leave from before this workout (or before its last Keep going) is old news.
  if (at <= Math.max(Number(A.start) || 0, st.snoozeAt)) return
  if (at > st.leftAt) writeForgottenState(A.id, { leftAt: at })
  if (answer === 'finish') { finishFromPrompt(); return }
  if (answer === 'keep') { keepGoing(); return }
  checkForgotten()
}

/**
 * Starts looking after forgotten workouts. `opts`: finish(opts?), discard(), openPrompt(props)
 * returning { close }, gymOn() (the gym reminder set up here), noteUse(wid) for the watches,
 * waiting(wid) → when a watch last did something in it that is not applied here yet (0: nothing),
 * readLeft() → the native side's last gym leave { at } or null, onLeft(cb) → stop.
 */
export function startForgotten({ useStore, useUI, ...rest }) {
  if (!MOBILE) return () => {}
  deps = { useStore, useUI, gymOn: () => false, ...rest }
  let lastId = useStore.getState().S?.active?.id || null
  const tick = () => {
    clearTimeout(timer)
    const run = !!useStore.getState().S?.active
    if (run) timer = setTimeout(() => { checkForgotten(); tick() }, CHECK_MS)
  }
  const readLeft = async () => {
    try { const r = await deps.readLeft?.(); if (r?.at) noteLeftGym(Number(r.at), r.answer) } catch { /* no gym reminder here */ }
  }
  const offStore = useStore.subscribe((s, prev) => {
    if (s.S === prev.S) return
    const id = s.S?.active?.id || null
    // Another workout (or none): this one's question and leave are not its business.
    if (id !== lastId) { lastId = id; hide(); if (!id) writeForgottenState(null) }
    // Something changed in the workout (a set): the planned question moves, a shown card goes.
    if (id && s.S.active !== prev.S?.active) checkForgotten()
    else if (!id) checkForgotten()
    tick()
  })
  // A rest or hold started, ended or moved (not its every tick): the question moves with it.
  const runKey = u => JSON.stringify(counting(u).map(r => r.endsAt || 0))
  const offUI = useUI.subscribe((u, prev) => { if (runKey(u) !== runKey(prev)) checkForgotten() })
  const onVisible = () => { if (document.visibilityState === 'visible') { readLeft(); checkForgotten(); tick() } }
  document.addEventListener('visibilitychange', onVisible)
  let offLeft = () => {}
  try { offLeft = deps.onLeft?.((at, answer) => noteLeftGym(at, answer)) || (() => {}) } catch { /* none */ }
  // The notification's buttons (and a tap on it, which just opens the app on the card).
  let handle = null
  let gone = false
  ln().then(x => x?.L && Promise.resolve(x.L.addListener('localNotificationActionPerformed', e => {
    const n = e?.notification
    const ours = n?.id === ASK_NOTIFICATION_ID || n?.id === LEFT_NOTIFICATION_ID || n?.extra?.forgotten
    if (!ours) return
    if (e.actionId === 'keep') keepGoing()
    else if (e.actionId === 'finish') finishFromPrompt()
    else checkForgotten()
  })).then(h => { if (gone) h?.remove?.(); else handle = h })).catch(() => {})
  readLeft()
  checkForgotten()
  tick()
  return () => {
    gone = true
    clearTimeout(timer)
    offStore(); offLeft(); offUI()
    document.removeEventListener('visibilitychange', onVisible)
    try { handle?.remove?.() } catch { /* gone */ }
    hide()
    deps = null
  }
}

/** For the tests. */
export function _resetForgottenPhone() { deps = null; shown = null; planned = null; asking = ''; heard = ''; planning = Promise.resolve(); actionsRegistered = false; clearTimeout(timer) }
