import { create } from 'zustand'
import { uid } from '../lib/format.ts'
import { beep, chime, vibrate, alertBuzz } from '../lib/sound.js'
import { restSoundOf } from '../lib/rest-sounds.js'
import { toneFor, REST_KINDS } from '../lib/user-sounds.js'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { deviceId } from '../lib/push.js'
import { MOBILE, onAppActive } from '../lib/mobile.js'
import { onVoiceLine, onVoiceLoading, armRestAlert, bindNativeRest, disarmRestAlert, holdRestAlert, toneNative } from '../lib/rest-alert.js'
import * as restAlert from '../lib/rest-alert.js'
import { useStore } from './useStore.js'
import { REST_MAX } from '../lib/duration.js'
import { accentValue } from '../lib/accent.js'
import { COUNT_IN_SEC, chainCues, heldSec, phaseLeft, resumedEnd, shouldWait } from '../lib/auto-holds.js'
import { cues, bindCueState, restOverCue, restWarnCue } from '../lib/spoken-cues.js'
import { lockedVoiceOn } from '../lib/voice-styles.js'
import { restTicksOn, restAutoHideOf } from '../lib/rest-prefs.js'
import { refreshVoices } from '../lib/speech.js'
import { refreshNatural, setNaturalAllowed, onNatural, naturalState } from '../lib/natural-voice.js'
import { useVoiceLevel } from '../lib/voice-level.js'
import { useCaption } from '../lib/voice-caption.js'
import { isOn } from '../lib/modules.js'
import { subscribeBuildCaps } from '../lib/build-caps.js'
import { restNextLine, restOverTitle } from '../lib/rest-next.js'

// Timed holds that run themselves (lib/auto-holds.js): the workout screen hands in what comes
// next and how to start it (bindAuto, views/Workout.jsx), this store runs the clocks. Without the
// workout screen nothing starts by itself: a rest ends the way it always did.
//   peek()                   the next hold that starts by itself, { idx, i, id, plan, label }, or null
//   focus(owner)             makes its exercise the current one, when the chain moves on to it
//   startHold(owner, at)     starts that hold as if its play button was tapped at `at`
//   forecast(owner)          the holds after it, for the alerts a locked phone rings
//   stop()                   "Stop auto": off for the rest of this workout
let autoHooks = null
export function bindAuto (h) {
  autoHooks = h
  return () => { if (autoHooks === h) autoHooks = null }
}
const autoPeek = () => { try { return autoHooks?.peek?.() || null } catch { return null } }
const autoWords = {
  ready: n => t('Get ready: {0}', n),
  go: n => t('Go! {0}', n),
  done: n => t('Hold done: {0}', n),
}
// A hold never starts under a sheet, or while a field has the keyboard (lib/auto-holds.js shouldWait).
const autoMustWait = () => {
  const a = typeof document !== 'undefined' ? document.activeElement : null
  return shouldWait({ sheets: useUI.getState().sheets.length, activeTag: a?.tagName || '', editable: !!a?.isContentEditable })
}

// Fire-and-forget: lets the server push a "rest over" alert if this tab gets suspended
// before the local timer completes. No-ops for guests / offline. The device id keeps the
// timer this browser's own: a desktop tab finishing its rest on screen used to cancel the
// alert the phone in the gym was waiting for, because the server held one timer per account.
// `next` names the set waiting ("Bench press, 80 kg × 8"), which the push carries as its body.
const pushRestTimer = (sec, next = '') => { if (useStore.getState().user) api('/api/push/rest-timer', { method: 'POST', body: JSON.stringify({ seconds: sec, deviceId: deviceId(), ...(next ? { next } : {}) }) }).catch(() => {}) }
// The set this rest is for, in a line (lib/rest-next.js): read when the end is booked or shown,
// so a set edited during the rest is named as it now stands.
const nextLine = () => { try { return restNextLine(useStore.getState().S, useUI.getState().timer?.forIdx) } catch { return '' } }
const cancelPushRestTimer = () => { if (useStore.getState().user && !useStore.getState().tourSandbox) api('/api/push/rest-timer/cancel', { method: 'POST', body: JSON.stringify({ deviceId: deviceId() }) }).catch(() => {}) }

// Books the end of a rest with whatever can announce it while the app is not looking: in the
// Android app a native alarm and the countdown notification, everywhere else (and wherever that
// alarm could not be set) the server's push. The web build books the push at once, as before.
// A switch-sides pause (Workout.jsx SWITCH_SIDES_SEC) books no server push, whose words are "rest over":
// it is ten seconds between the two sides of a hold, and the app is in your hand.
let bookGen = 0
const bookRestEnd = (endsAt, totalSec, kind) => {
  // The tour's practice workout (useStore enterTourSandbox) rests on screen only.
  if (useStore.getState().tourSandbox) return
  const switching = kind === 'switch'
  const line = switching ? '' : nextLine()
  if (!MOBILE) { if (!switching) pushRestTimer(Math.max(1, Math.round((endsAt - Date.now()) / 1000)), line); return }
  const gen = ++bookGen
  const { S } = useStore.getState()
  // The rest before a hold that starts by itself: its end is the count-in, and the alerts after
  // it (go, hold done, the next ones) are booked with it, for a phone that stays locked.
  const next = autoPeek()
  const chain = next ? chainCues({ start: 'rest', at: endsAt, name: next.label, plan: next.plan, forecast: autoForecast(next), words: autoWords }) : null
  const warn = switching || chain ? null : restWarnCue(S, { forIdx: useUI.getState().timer?.forIdx, endsAt, restSec: totalSec })
  armRestAlert(endsAt, { title: chain ? chain.title : switching ? t('Switch sides') : restOverTitle(line), countdownTitle: switching ? t('Switch sides') : t('Rest'), totalSec, ...alertPrefs(S, switching ? null : useUI.getState().timer?.rk), ...(chain ? { cues: chain.cues } : {}), ...(switching || chain ? {} : { line: restOverCue(S, { forIdx: useUI.getState().timer?.forIdx, restSec: totalSec }), muted: S?.active?.voiceMuted === true, ...(warn ? { warn } : {}) }) })
    .then(ok => {
      // Only for the rest that asked: one skipped or moved since then has booked its own end.
      // A newer booking owns the end now; its own result decides the fallback.
      if (gen !== bookGen) return
      const tm = useUI.getState().timer
      if (!ok && !switching && tm && !tm.paused && !tm.ready && tm.endsAt === endsAt) pushRestTimer(Math.max(1, Math.round((endsAt - Date.now()) / 1000)), line)
    })
}

// `tone`: the rest's sound, a built-in one or one of one's own (lib/user-sounds.js toneFor).
// `rk`: the kind of rest (#165), whose own sound the native alarm plays when it was given one.
const alertPrefs = (S, rk = null) => ({ accent: accentValue(S), sound: !!S.sound, classic: restSoundOf(S) === 'classic', tone: toneFor(S, 'rest', rk), vibrate: S.vibrate !== false, alarmBuzz: S.vibrate !== false && !!S.vibrateOnSilent, lightScreen: S.restLightScreen !== false })
const autoForecast = owner => { try { return autoHooks?.forecast?.(owner) || [] } catch { return [] } }
// The count-in and the hold of a chain, booked with the phone the same way (no countdown card:
// that one is the rest's, with the rest's buttons). Only the phone app, and not the tour.
const bookAutoChain = (start, at, owner) => {
  if (!MOBILE || !owner || useStore.getState().tourSandbox) return
  const { S } = useStore.getState()
  const chain = chainCues({ start, at, name: owner.label, plan: owner.plan, forecast: autoForecast(owner), words: autoWords })
  armRestAlert(at, { title: chain.title, totalSec: Math.max(1, Math.round((at - Date.now()) / 1000)), countdown: false, cues: chain.cues, ...alertPrefs(S) })
}

const notificationsSupported = () => typeof window !== 'undefined' && 'Notification' in window

// Set the moment the tab goes hidden, never cleared here — timerTick/workTick read and
// clear it themselves once they're running visible again. Lets a completion tick tell
// "the countdown hit zero while the app was actually open" from "it hit zero while
// backgrounded/closed and we're only just catching up now that it's open again" — the
// latter must skip beep/vibrate/flash and rely on the alert armed when the rest started
// (a native alarm on the mobile build, Web Push on the web build). The toast still shows
// on reopen so a countdown that vanished does not look like a bug.
let pageHiddenAt = null
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.hidden) pageHiddenAt = Date.now() })
}

// The Push switch in Settings is the one place notifications are turned on, and "on" means this
// browser holds a push subscription. This local alert used to ignore it: every rest asked for the
// permission by itself, and once granted — a page cannot hand a permission back — it fired with the
// switch off (issue #239). Off is off now; the permission is only ever asked for by the switch.
const restAlertsOn = async reg => {
  if (Notification.permission !== 'granted') return false
  try { return !!(await reg?.pushManager?.getSubscription?.()) } catch { return false }
}

const maybeRestNotification = async () => {
  if (!notificationsSupported()) return
  if (!document.hidden && document.visibilityState !== 'hidden') return
  try {
    const reg = await navigator.serviceWorker?.getRegistration?.()
    if (!(await restAlertsOn(reg))) return
    // Same tag as the server's push (api/push-messages.js): whichever lands second replaces the
    // first instead of stacking a second banner. No body — it only repeated the title.
    // Android Chrome forbids the Notification constructor (Illegal constructor) - the
    // service-worker registration path is the one that actually pops there.
    const opts = { tag: 'rest-timer', icon: 'icon-512.png' }
    // iOS ignores the tag replacement (issue #172): close the previous one by hand, as the
    // worker does on a push, or the end of a rest leaves two banners stacked there.
    try { for (const n of (await reg?.getNotifications?.({ tag: 'rest-timer' })) || []) n.close() } catch { /* no getNotifications: the tag is all there is */ }
    const title = restOverTitle(nextLine())
    if (reg?.showNotification) { reg.showNotification(title, opts); return }
    new Notification(title, opts)
  } catch {
    // Intentionally ignore: notification APIs vary by browser and policy in edge cases.
  }
}

let toastTm = null
const TOAST_MS = 2200
const TOAST_ACTION_MS = 5000
let toastLeft = 0
let toastT0 = 0
let toastPaused = false
let toastSeq = 0
const runToast = set => {
  toastPaused = false
  toastT0 = Date.now()
  clearTimeout(toastTm)
  toastTm = setTimeout(() => set({ toastMsg: '', toastAction: null }), toastLeft)
}
let timerInt = null
let timerTick = null
let readyHideTm = null
let workInt = null
let workTick = null
let workDone = null
const MAX_WORK_OVERTIME_SEC = 15 * 60
// A tick that finds its end this far behind it did not see it happen (see seenLive below).
const LATE_END_MS = 2500

// When the hold's next whole second is, counted back from its end, so the digits, the 3-2-1 and the
// end itself land on the second (Discord "Problem With Timed holds": a 7 s front lever ran about 9 s).
// A tick every 1000 ms from when it started drifted off the end by up to half a second by design
// (the end rounds), and a main thread busy for a moment pushed every later tick back with it.
export const nextBeatMs = (endsAt, now = Date.now()) => {
  let r = (endsAt - now) % 1000
  if (r <= 0) r += 1000
  return r
}
// The hold's countdown tick, from a start or from a restore after a reload.
const runWork = (set, get) => {
  stopWorkTicking()
  const tick = workTick = () => {
    const wk = get().work
    if (!wk || wk.paused) return
    const left = Math.max(wk.overtime ? -MAX_WORK_OVERTIME_SEC : 0, Math.round((wk.endsAt - Date.now()) / 1000))
    // An end the clock reached well before this tick (a phone that was locked through a hold that
    // started by itself) is caught up quietly, like one that ended while the page was hidden.
    const seenLive = !document.hidden && pageHiddenAt === null && Date.now() - wk.endsAt < LATE_END_MS
    if (!document.hidden) pageHiddenAt = null
    if (left === wk.left) return
    const { S: st } = useStore.getState()
    const snd = st.sound, endSound = toneFor(st, 'hold')   // a timed hold's own slot (lib/user-sounds.js)
    if (left <= 0) {
      if (seenLive && !wk.alerted) {
        endTone(snd, endSound, wk.endsAt)
        alertBuzz([200, 100, 200]); get().flashTimer()
      }
      if (wk.overtime && left > -MAX_WORK_OVERTIME_SEC) { set({ work: { ...wk, left, alerted: true } }); return }
      const done = workDone || ownerDone(wk)
      get().stopWork()
      // `chimed` tells the set's own tick that this end has already sounded and buzzed — not
      // so when overtime ran out, whose end chime played when the target was reached.
      // `endedAt`: when it ran out by the clock, which a phone that was locked hears of late.
      if (done) done(wk.total - left, { chimed: seenLive && !wk.alerted, endedAt: Math.min(Date.now(), wk.endsAt - Math.min(0, left) * 1000) })
      return
    }
    if (left <= 3) { beep(snd, 660, 0.1); if (seenLive) cues.count(left) }
    set({ work: { ...wk, left } })
  }
  // Each tick aims at the next whole second before the end, from where the clock is now: a late
  // tick never makes the next one late too.
  const beat = () => {
    workInt = null
    tick()
    if (workTick !== tick) return   // stopped, or replaced by another hold, inside the tick
    const wk = get().work
    if (!wk) return
    workInt = setTimeout(beat, wk.paused ? 1000 : nextBeatMs(wk.endsAt))
  }
  workInt = setTimeout(beat, nextBeatMs(get().work?.endsAt ?? Date.now()))
  document.addEventListener('visibilitychange', workTick)
}
const stopWorkTicking = () => {
  if (workInt) clearTimeout(workInt); workInt = null
  if (workTick) document.removeEventListener('visibilitychange', workTick); workTick = null
}
// The set a hold belongs to, while it still is that one: the same exercise at that place in the
// running workout, not ticked off yet.
const ownerSet = o => {
  const e = useStore.getState().S?.active?.entries?.[o?.idx]
  const st = e && e.id === o.id ? e.sets?.[o.i] : null
  return st && !st.done ? st : null
}
// A restored hold that ends before the workout screen is back to bind its handler: the time still
// goes to its set, and a hold that ran out (or got its Done) ticks the set off. No rest follows:
// that is the workout screen's to start, and the hold mostly ended while the app was away.
const ownerDone = wk => !wk?.owner ? null : (elapsed, { abandoned = false } = {}) => {
  if (!ownerSet(wk.owner)) return
  const { idx, i } = wk.owner
  useStore.getState().update(s => {
    const st = s.active.entries[idx].sets[i]
    st.sec = elapsed
    if (abandoned) { if (st.planSec == null) st.planSec = wk.total; return }
    delete st.planSec
    if (st.sides) return   // a per-side row is ticked side by side, on the workout screen
    st.done = true
    st.at = Date.now()
  }, true)
}
const stopRestTicking = () => {
  if (timerInt) clearInterval(timerInt); timerInt = null
  if (timerTick) document.removeEventListener('visibilitychange', timerTick); timerTick = null
}
// The rest countdown's tick, from a start or from a resume: the same endsAt-based count either
// way, so a paused rest carries on exactly as a started one runs.
const runRest = (set, get) => {
  stopRestTicking()
  timerTick = () => {
    const tm = get().timer
    if (!tm || tm.ready || tm.paused) return
    const left = Math.max(0, Math.round((tm.endsAt - Date.now()) / 1000))
    const seenLive = !document.hidden && pageHiddenAt === null && Date.now() - tm.endsAt < LATE_END_MS
    if (!document.hidden) pageHiddenAt = null
    if (left === tm.left) return
    const { S: st } = useStore.getState()
    const snd = st.sound, endSound = toneFor(st, 'rest', tm.kind === 'switch' ? null : tm.rk)
    // The rest before a hold that starts by itself: no Ready, no chime, the count-in is next and
    // says so itself. From the rest's own end, so a phone that was locked catches up from there.
    if (left <= 0 && get().autoAfterRest(tm.endsAt)) return
    if (left <= 0 && tm.kind === 'switch') {
      // Over like a hold is: the chime and its buzz, then the bar goes. No "Ready", no toast:
      // the other side is the next thing, one tap away.
      if (seenLive) { endTone(snd, endSound, tm.endsAt); alertBuzz([200, 100, 200]); get().flashTimer() }
      stopRestTicking()
      set({ timer: null })
      return
    }
    if (left <= 0) {
      if (seenLive) {
        // The Android alarm for this end stays quiet while the app is on screen, so this chime is
        // the only one. Locked, this branch never runs and the alarm's tone does. `endsAt` lets the
        // phone ring this end once when both think they saw it (#1007).
        endTone(snd, endSound, tm.endsAt)
        alertBuzz([200, 100, 200]); get().flashTimer()
        cues.restOver()
      }
      // The toast stays even when the rest ran out while the app was hidden: a guest, or anyone
      // without push permission, gets no notification, and a countdown that silently vanishes
      // on reopen reads like a bug. Only the loud parts (beep, vibration, flash) are gated.
      // The native alarm is left armed: this tick can come a little early, and with the screen
      // locked it never runs at all.
      get().toast(t('Rest’s over. Next set!'))
      if (!MOBILE) maybeRestNotification()
      cancelPushRestTimer()
      stopRestTicking()
      set({ timer: { ...tm, left: 0, ready: true } })
      if (restAutoHideOf(st)) {
        clearTimeout(readyHideTm)
        readyHideTm = setTimeout(() => {
          const cur = useUI.getState().timer
          if (cur?.ready && cur?.endsAt === tm.endsAt) useUI.getState().stopRest()
        }, 3000)
      }
      return
    }
    if (left <= 3 && restTicksOn(st)) beep(snd, 660, 0.1)
    if (seenLive) cues.restLeft(left, tm.total)
    set({ timer: { ...tm, left } })
  }
  timerInt = setInterval(timerTick, 1000)
  document.addEventListener('visibilitychange', timerTick)
}

// The end of a rest or a hold, on screen. In the Android app the native side plays it, so music
// ducks for it; anywhere else, or if that fails, the page's own chime.
function endTone(enabled, kind, at = 0) {
  if (!enabled) return
  if (!MOBILE) { chime(enabled, kind); return }
  const onSilent = useStore.getState().S.soundOnSilent === true
  toneNative(kind === true ? 'classic' : kind, { onSilent, at }).then(ok => { if (!ok) chime(enabled, kind) })
}

export const useUI = create((set, get) => ({
  sheets: [],          // { id, render:(close)=>JSX, kind:'sheet'|'center', locked, wide }
  toastMsg: '',
  toastAction: null,   // { label, run, id } while the toast offers an action (Undo)
  swipeHint: null,     // { idx, i, id }: the set row showing the one-time swipe hint (Workout.jsx)
  setFlash: null,      // { idx, i, id }: the set row a copy or an undo just brought, flashed once
  timer: null,         // rest countdown between sets — { left, total, endsAt, forIdx, ready?, paused?, kind? }
                       // kind: 'switch' for the short pause between the two sides of a timed set
                       // forIdx: index of the active entry whose set started the rest (undefined when unknown)
                       // forSet: index of that set in the entry's rows, so removing the set stops its rest
                       // paused: held at `left`; `endsAt` means nothing until resumeRest sets it again
  work: null,          // work countdown DURING a timed set (issue #16) — { left, total, endsAt, label, overtime?, paused?, auto? }
  countIn: null,       // the 3-2-1 before a hold that starts by itself — { owner, left, total, endsAt, paused?, waiting? }
  autoSay: '',         // what the count-in last said, for a screen reader (RestTimer.jsx, a polite live region)
  timerFlashId: 0,     // changing the id retriggers the theme-blink visual alert
  bindAuto(h) { return bindAuto(h) },   // the workout screen's hooks for holds that run themselves

  flashTimer() {
    if (!useStore.getState().S.timerFlash) return
    set(s => ({ timerFlashId: s.timerFlashId + 1 }))
  },

  openSheet(render, { kind = 'sheet', locked = false, wide = false } = {}) {
    const id = uid()
    set(s => ({ sheets: [...s.sheets, { id, render, kind, locked, wide }] }))
    const close = () => get().closeSheet(id)
    return { id, close, lock: v => set(s => ({ sheets: s.sheets.map(x => x.id === id ? { ...x, locked: v } : x) })) }
  },
  closeSheet(id) { set(s => ({ sheets: s.sheets.filter(x => x.id !== id) })) },
  closeAll() { set({ sheets: [] }) },

  // A toast is 2.2 s of text. With an action (`{ action: 'Undo', onAction }`) it stays 5 s, shows
  // the action as a button at its end and holds still while a finger rests on it (pauseToast). A
  // new toast replaces the one showing, action and all: the old Undo is gone, what it would have
  // undone stays done. The action runs once at most, and the toast goes with it.
  toast(msg, { action, onAction, ms } = {}) {
    const withAction = !!(action && typeof onAction === 'function')
    clearTimeout(toastTm)
    toastLeft = ms || (withAction ? TOAST_ACTION_MS : TOAST_MS)
    toastSeq += 1
    set({ toastMsg: msg, toastAction: withAction ? { label: action, run: onAction, id: toastSeq } : null })
    runToast(set)
  },
  runToastAction() {
    const act = get().toastAction
    if (!act) return
    clearTimeout(toastTm)
    set({ toastMsg: '', toastAction: null })
    act.run()
  },
  // The toast's ×: gone now, its action with it (what it would have undone stays done).
  dismissToast() {
    clearTimeout(toastTm)
    toastPaused = false
    set({ toastMsg: '', toastAction: null })
  },
  pauseToast() {
    if (!get().toastAction || toastPaused) return
    toastPaused = true
    clearTimeout(toastTm)
    toastLeft = Math.max(400, toastLeft - (Date.now() - toastT0))
  },
  resumeToast() {
    if (!toastPaused) return
    toastPaused = false
    if (get().toastMsg) runToast(set)
  },

  // `rest`: what kind of rest this is (#165: 'warmup' | 'work' | 'superset' | 'exercise', from
  // lib/supersetFlow.js restKindAfter), kept on the timer as `rk` for the sound at its end.
  startRest(sec, forIdx, { kind, forSet, rest } = {}) {
    get().stopRest()
    // Rest timer set to Off. Stopping and returning rather than starting a zero-length timer
    // keeps every caller honest: the four places that start a rest do not each need to know.
    if (!(sec > 0)) return
    // And the hold, the other way round from startWork: the two must never run together (see the
    // work timer below). A set ticked by hand while its hold ran used to leave both going — the
    // rest bar with its Skip and ±15 s hidden behind the hold bar, and then the hold reaching
    // zero under a rest that was still counting down, beeping its own end and logging the full
    // target for a set nobody was holding any more. Below the guard, not above it: a rest that
    // does not start has nothing to run alongside the hold, and taking the hold down for it
    // would throw away a plank in progress for nothing. What it held is kept either way —
    // abandonWork, not stopWork.
    get().abandonWork()
    // Nothing clears pageHiddenAt but a tick, so an app switch with no timer running left it set
    // for good. The next timer's first tick then read it as "this countdown ran out while the app
    // was away" and finished in silence — a one-second rest, started on screen, over on screen,
    // with no beep, no vibration and no flash. Each timer starts from where the page is now.
    pageHiddenAt = document.hidden ? Date.now() : null
    const endsAt = Date.now() + sec * 1000
    // `autoNext`: the hold that counts in once this rest is over (lib/auto-holds.js), for the bar.
    const next = get().countIn ? null : autoPeek()
    get().stopCountIn()
    set({ timer: { left: sec, total: sec, endsAt, forIdx, ...(forSet != null ? { forSet } : {}), ...(kind === 'switch' ? { kind } : {}), ...(kind !== 'switch' && REST_KINDS.includes(rest) ? { rk: rest } : {}), ...(next ? { autoNext: next.label } : {}) } })
    bookRestEnd(endsAt, sec, kind)
    runRest(set, get)
    syncLockedAudio()
    // Spoken cues: the next set, said as the rest begins (lib/spoken-cues.js).
    if (kind !== 'switch') cues.restStarted(forIdx, forSet, sec)
  },
  // Holding the rest where it is — a longer break than planned, a machine to wait for, a phone
  // call (#193). Paused time does not count: the countdown stops, and so does everything that
  // would announce its end — the server's push and the alert this tab shows are cancelled, not
  // left to fire at the old time, and the Android notification stops its clock at the same time
  // with its alarm called off. The timed hold is a different timer and is not touched.
  pauseRest() {
    const tm = get().timer
    if (!tm || tm.ready || tm.paused) return
    stopRestTicking()
    cancelPushRestTimer()
    const left = Math.max(1, Math.round((tm.endsAt - Date.now()) / 1000))
    holdRestAlert(left, tm.total)
    set({ timer: { ...tm, left, paused: true } })
  },
  // Carrying on from where the pause held it: the end moves out by however long the pause was,
  // and the push that announces it is booked again for the new time.
  resumeRest() {
    const tm = get().timer
    if (!tm?.paused) return
    const { paused, ...rest } = tm
    // As in startRest: the page may have been hidden and shown while paused, and that is no
    // catch-up of a countdown that was not running.
    pageHiddenAt = document.hidden ? Date.now() : null
    const endsAt = Date.now() + tm.left * 1000
    set({ timer: { ...rest, endsAt } })
    bookRestEnd(endsAt, tm.total, tm.kind)
    runRest(set, get)
  },
  addRest(sec) {
    const tm = get().timer
    if (!tm) return
    if (tm.ready) { if (sec > 0) get().startRest(Math.min(sec, REST_MAX), tm.forIdx, { forSet: tm.forSet, rest: tm.rk }); else get().stopRest(); return }
    // +15 s stops where the wheel does (15:00), so the two never disagree about a rest's length.
    if (sec > 0) sec = Math.min(sec, Math.max(0, REST_MAX - tm.left))
    if (!sec) return
    const left = tm.left + sec
    // taking off more than is left means "I'm ready now" — same as skipping, and it keeps a
    // negative duration out of both the progress bar and the server-side push schedule
    if (left <= 0) { get().skipRest(); return }
    const total = Math.max(tm.total || left, left)
    // Paused, there is no end to move and nothing booked on the server: the time is simply held,
    // and the notification holds the new figure.
    if (tm.paused) { set({ timer: { ...tm, left, total } }); holdRestAlert(left, total); return }
    const endsAt = tm.endsAt + sec * 1000
    set({ timer: { ...tm, left, total, endsAt } })
    bookRestEnd(endsAt, total, tm.kind)
  },
  // The active list changed shape (an exercise removed or inserted at `at`): keep the rest
  // pointing at the same exercise. Returns nothing; the caller decides whether to stop instead.
  shiftRestOwner(at, delta) {
    const tm = get().timer
    if (!tm || !(tm.forIdx >= at)) return
    set({ timer: { ...tm, forIdx: tm.forIdx + delta } })
  },
  // Android: the rest notification's own Pause, −15 s and +15 s (#296) change the countdown there
  // first, and this brings the bar in the app to the same place — a pause stops the ticking here
  // too, a resume starts it again from the notification's end, and +15 s on a rest the app had
  // already called Ready opens it again. Nothing is sent back: the notification already shows it.
  followNativeRest({ endsAt, left, total, paused }) {
    const tm = get().timer
    const forIdx = tm?.forIdx
    const kind = { ...(tm?.kind === 'switch' ? { kind: 'switch' } : {}), ...(tm?.forSet != null ? { forSet: tm.forSet } : {}), ...(tm?.autoNext ? { autoNext: tm.autoNext } : {}) }
    if (paused) {
      stopRestTicking()
      set({ timer: { left, total, endsAt, forIdx, ...kind, paused: true } })
      return
    }
    const ticking = !!timerInt && !!tm && !tm.paused && !tm.ready
    set({ timer: { left, total, endsAt, forIdx, ...kind } })
    if (ticking) return
    // As in resumeRest: a hide from while it was held or over is no catch-up of this countdown.
    pageHiddenAt = document.hidden ? Date.now() : null
    runRest(set, get)
  },
  // The rest a hold's tick just started began when the hold ended, which a phone that was locked
  // hears of late: its end moves back by that much, and one that is over already ends now.
  backdateRest(startedAt) {
    const tm = get().timer
    if (!tm || tm.ready || tm.paused || !(startedAt > 0)) return
    const endsAt = startedAt + tm.total * 1000
    if (endsAt >= tm.endsAt) return
    set({ timer: { ...tm, endsAt } })
    if (endsAt > Date.now()) bookRestEnd(endsAt, tm.total, tm.kind)
    timerTick?.()
  },
  // A watch moved the rest (+15 or −15 there, or the rest it started for a set it ticked): the
  // phone's ends when the watch's does (lib/watch-sync.js applyRestStep). Running or paused, it runs
  // to `endsAt` from here; with none running (or its Ready), one starts for the exercise on screen.
  // One that would end now is over.
  alignRest(endsAt) {
    const now = Date.now()
    if (!(endsAt > now + 500)) { get().stopRest(); return }
    const left = Math.max(1, Math.round((endsAt - now) / 1000))
    const tm = get().timer
    if (!tm || tm.ready) {
      get().startRest(Math.min(left, REST_MAX), tm ? tm.forIdx : useStore.getState().S.active?.cur, tm ? { forSet: tm.forSet, rest: tm.rk } : {})
      const t = get().timer
      if (!t) return
      set({ timer: { ...t, endsAt, left } })
      bookRestEnd(endsAt, t.total, t.kind)
      return
    }
    const { paused, ...rest } = tm
    const total = Math.max(tm.total || left, left)
    pageHiddenAt = document.hidden ? Date.now() : null
    set({ timer: { ...rest, left, total, endsAt } })
    bookRestEnd(endsAt, total, tm.kind)
    runRest(set, get)
  },
  // A rest put back as it was (lib/watch-sync.js: a late tick from a watch started one over a rest
  // changed here since): its own end, its own alarm.
  putRest(tm) {
    if (!tm || tm.ready) { get().stopRest(); return }
    stopRestTicking()
    pageHiddenAt = document.hidden ? Date.now() : null
    if (tm.paused) { set({ timer: { ...tm } }); holdRestAlert(tm.left, tm.total); return }
    if (!(tm.endsAt > Date.now())) { get().stopRest(); return }
    set({ timer: { ...tm, left: Math.max(1, Math.round((tm.endsAt - Date.now()) / 1000)) } })
    bookRestEnd(tm.endsAt, tm.total, tm.kind)
    runRest(set, get)
  },
  stopRest() {
    clearTimeout(readyHideTm); readyHideTm = null
    stopRestTicking()
    // Skip, Dismiss, a rest replacing this one and "rest off" all take the native alarm and
    // its notifications down with it, or the alert fires after the user already moved on.
    disarmRestAlert()
    if (get().timer) cancelPushRestTimer()
    set({ timer: null })
    syncLockedAudio()
  },

  /* ---- work timer (issue #16) ----
     Times the set itself, not the recovery after it. Kept separate from the rest timer on
     purpose: the two mean opposite things, they must never run together, and a work set is
     something you are watching — so it gets no server push (that endpoint says "rest over",
     and a plank does not need a notification you are staring at anyway).
     `onDone(elapsedSec, { chimed, abandoned })` is called both when the countdown reaches zero and
     on an early finish; the elapsed time is what actually gets logged, so stopping at 0:38 of a
     0:45 hold records 0:38 rather than crediting the full target. `chimed` is true when the
     countdown ran out in front of you and the end chime and buzz have just played; `abandoned`
     when a rest displaced the hold (abandonWork).
     `owner` ({ idx, i, id }: the active entry and set being held) lets a hold outlive a reload or
     the app being killed (restoreWork below). onDone is a closure and cannot be kept, so the owner
     says where the time goes, and the workout screen binds its handler again (bindWork). */
  // `startedAt`: a hold the chain starts (lib/auto-holds.js) begins when its count-in ended, which
  // a phone that was locked hears of late; its first tick then catches up from there. `auto`: the
  // hold is one that runs itself, so its bar offers the chain's controls.
  startWork(sec, label, onDone, owner = null, { startedAt = null, auto = false } = {}) {
    get().abandonWork()   // a hold this one replaces keeps what it held, same as a rest replacing one
    get().stopRest()
    get().stopCountIn()
    const total = Math.max(1, Math.round(sec) || 1)
    const from = startedAt && startedAt < Date.now() ? startedAt : Date.now()
    const endsAt = from + total * 1000
    workDone = onDone
    pageHiddenAt = document.hidden ? Date.now() : null   // see startRest: a stale hide is not a catch-up
    // A hold started by hand rings at its end too, for a phone locked mid-plank (#1824): a hold
    // that runs itself books its chain below, a hand hold had nothing. The rest after it replaces it.
    const booked = !auto && MOBILE && !useStore.getState().tourSandbox
    set({ work: { left: total, total, endsAt, label, overtime: useStore.getState().S.timedSetOvertime === true, ...(owner ? { owner } : {}), ...(auto ? { auto: true } : {}), ...(booked ? { booked: true } : {}) } })
    if (auto && owner) bookAutoChain('hold', endsAt, { ...owner, label, plan: total })
    else if (booked) {
      armRestAlert(endsAt, { title: autoWords.done(label || t('Hold')), totalSec: total, countdown: false, ...alertPrefs(useStore.getState().S) })
    }
    runWork(set, get)
    // Started late (the phone was locked through the count-in): caught up now, not in a second.
    if (from < Date.now() - 1000) workTick?.()
  },
  // The workout screen, back on a hold restored after a reload: `make(work)` gives it the handler
  // its own start would have. Nothing to do for a hold that has one, or whose set is gone.
  bindWork(make) {
    const wk = get().work
    if (!wk?.owner || workDone || !ownerSet(wk.owner)) return
    workDone = make(wk)
  },
  // Ended the hold early — log what was actually held.
  // `at`: when Done was tapped, for a tap the page hears of late (the Lock Screen's Log set).
  finishWorkEarly(at = Date.now()) {
    const wk = get().work
    if (!wk) return
    // Paused time is not held time: the end moved out by it, and a paused hold holds its seconds.
    const elapsed = heldSec(wk, Math.min(at, Date.now()), { early: true, overtimeMax: wk.overtime ? MAX_WORK_OVERTIME_SEC : 0 })
    const done = workDone || ownerDone(wk)
    vibrate(30)
    get().stopWork()
    if (done) done(elapsed)
  },
  // A rest is starting while a hold runs that is not the one being ticked — a set finished on
  // another row, or on another exercise, which the List layout puts one tap away. The hold cannot
  // survive (the two must never run together) but the time it held is real, so it is handed back
  // before it goes and its own row keeps it. The `abandoned` flag tells the owner this was not a
  // finish: the row is not ticked off and earns no rest of its own, since the rest that displaced
  // the hold is the one now running.
  abandonWork() {
    const wk = get().work
    if (!wk) { get().stopWork(); return }
    const elapsed = wk.total - wk.left
    const done = workDone || ownerDone(wk)
    get().stopWork()
    // Under two seconds there is nothing to keep: that is a play button tapped by accident, or
    // tapped and thought better of, and rounding it up to one second the way an early finish does
    // would write a one-second plank over a real plan. (finishWorkEarly's Math.max(1, …) is right
    // for what it is: you pressed Done, so you held it, however briefly.)
    if (done && elapsed >= 2) done(elapsed, { abandoned: true })
  },
  // Abandon without logging anything.
  stopWork() {
    const wk = get().work
    stopWorkTicking()
    workDone = null
    set({ work: null })
    // The chain's alerts for this hold (its end, the ones after it) go with it, as does a hand
    // hold's own end.
    if ((wk?.auto || wk?.booked) && MOBILE) disarmRestAlert()
  },
  // Holding a hold where it is (a hold that runs itself, from its bar): the clock stops, and so do
  // the alerts booked for its end. Resume carries on from the seconds it held.
  pauseWork() {
    const wk = get().work
    if (!wk || wk.paused) return
    stopWorkTicking()
    const left = Math.max(1, Math.ceil((wk.endsAt - Date.now()) / 1000))
    set({ work: { ...wk, left, paused: true } })
    if (MOBILE) disarmRestAlert()
  },
  resumeWork() {
    const wk = get().work
    if (!wk?.paused) return
    const { paused, ...rest } = wk
    pageHiddenAt = document.hidden ? Date.now() : null
    const endsAt = resumedEnd(wk)
    set({ work: { ...rest, endsAt } })
    if (wk.auto && wk.owner) bookAutoChain('hold', endsAt, { ...wk.owner, label: wk.label, plan: wk.total })
    else if (wk.booked && MOBILE) armRestAlert(endsAt, { title: autoWords.done(wk.label || t('Hold')), totalSec: wk.total, countdown: false, ...alertPrefs(useStore.getState().S) })
    runWork(set, get)
  },

  /* ---- holds that start by themselves (lib/auto-holds.js) ----
     The count-in is a third clock beside the rest and the hold, never running with either: the
     rest ended to start it, and it ends by starting the hold. Like them it runs from its end time,
     so a phone that was locked through it starts the hold from when it ended. */
  startCountIn(owner, { from = Date.now() } = {}) {
    if (!owner) return
    stopCountInTicking()
    try { autoHooks?.focus?.(owner) } catch { /* the marker just stays */ }
    const endsAt = from + COUNT_IN_SEC * 1000
    // Typing in a sheet, or any sheet on top: held at 3 until it closes (autoResumeWhenFree).
    if (autoMustWait() && endsAt > Date.now()) {
      set({ countIn: { owner, total: COUNT_IN_SEC, left: COUNT_IN_SEC, endsAt, paused: true, waiting: true }, autoSay: '' })
      if (MOBILE) disarmRestAlert()
      return
    }
    set({ countIn: { owner, total: COUNT_IN_SEC, left: null, endsAt }, autoSay: '' })
    bookAutoChain('countin', endsAt, owner)
    runCountIn(set, get)
  },
  stopCountIn() {
    stopCountInTicking()
    if (get().countIn) set({ countIn: null })
  },
  pauseCountIn() {
    const ci = get().countIn
    if (!ci || ci.paused) return
    stopCountInTicking()
    set({ countIn: { ...ci, left: Math.max(1, phaseLeft(ci)), paused: true } })
    if (MOBILE) disarmRestAlert()
  },
  resumeCountIn() {
    const ci = get().countIn
    if (!ci?.paused) return
    const endsAt = resumedEnd(ci)
    set({ countIn: { owner: ci.owner, total: ci.total, left: null, endsAt } })
    bookAutoChain('countin', endsAt, ci.owner)
    runCountIn(set, get)
  },
  // No count-in left to sit through: the hold starts now.
  goNow() {
    const ci = get().countIn
    if (!ci) return
    stopCountInTicking()
    set({ countIn: null, autoSay: t('Go!') })
    try { autoHooks?.startHold?.(ci.owner, Date.now()) } catch { /* the play button still works */ }
  },
  // The rest is over (it ran out, or was skipped at `at`): the next hold counts in, when there is
  // one that starts by itself. True when it did, for the rest to end without its Ready.
  autoAfterRest(at = Date.now()) {
    if (get().work || get().countIn) return false
    const owner = autoPeek()
    if (!owner) return false
    stopRestTicking()
    if (get().timer) { cancelPushRestTimer(); set({ timer: null }) }
    get().startCountIn(owner, { from: Math.min(at, Date.now()) })
    return true
  },
  // A hold's set was ticked and no rest followed (the rest timer is off): straight to the next count-in.
  autoAfterHold(at = Date.now()) {
    const tm = get().timer
    if (tm && !tm.ready) return false
    return get().autoAfterRest(at)
  },
  // The rest's Skip (the bar, the phone's notification, the Lock Screen): the rest ends, and the
  // next hold counts in when it starts by itself.
  skipRest(at = Date.now()) {
    const tm = get().timer
    get().stopRest()
    if (tm && !tm.ready) get().autoAfterRest(at)
  },
  // One button for whichever clock of the chain is running.
  pauseAuto() {
    const s = get()
    if (s.countIn) s.pauseCountIn()
    else if (s.work) s.pauseWork()
    else if (s.timer) s.pauseRest()
  },
  resumeAuto() {
    const s = get()
    if (s.countIn) s.resumeCountIn()
    else if (s.work) s.resumeWork()
    else if (s.timer) s.resumeRest()
  },
  // Start this hold over: back to its count-in, nothing logged for the try that is dropped.
  restartHold() {
    const s = get()
    if (s.countIn) { s.startCountIn(s.countIn.owner); return }
    const wk = s.work
    if (!wk?.owner) return
    const owner = { idx: wk.owner.idx, i: wk.owner.i, id: wk.owner.id, plan: wk.total, label: wk.label }
    s.stopWork()
    get().startCountIn(owner)
  },
  // "Stop auto": the chain ends here, and the rest of this workout runs as it always did. A hold
  // already running finishes as a hold started by hand would; a rest keeps counting.
  stopAuto() {
    try { autoHooks?.stop?.() } catch { /* the session flag is all it is */ }
    const s = get()
    if (s.countIn) { stopCountInTicking(); set({ countIn: null }); if (MOBILE) disarmRestAlert() }
    if (s.work?.auto) {
      set({ work: { ...s.work, auto: false } })
      if (MOBILE) disarmRestAlert()
    }
    const tm = get().timer
    if (tm?.autoNext) { const { autoNext, ...rest } = tm; set({ timer: rest }) }
    if (tm && !tm.ready && !tm.paused) bookRestEnd(tm.endsAt, tm.total, tm.kind)
    set({ autoSay: '' })
    get().toast(t('Auto holds off for this workout'))
  }
}))

// The count-in's tick: 3, 2, 1 with a beep and a short buzz each (the Timer alerts' sound and
// vibration), then go, which starts the hold. Read from its end time, so one that ran out while
// the app was away starts the hold from then, quietly: a number only sounds while it is on screen.
let ciInt = null
let ciTick = null
const stopCountInTicking = () => {
  if (ciInt) clearInterval(ciInt); ciInt = null
  if (ciTick && typeof document !== 'undefined') document.removeEventListener('visibilitychange', ciTick); ciTick = null
}
const runCountIn = (set, get) => {
  stopCountInTicking()
  ciTick = () => {
    const ci = get().countIn
    if (!ci || ci.paused) return
    const now = Date.now()
    const left = phaseLeft(ci, now)
    if (left === ci.left) return
    const snd = useStore.getState().S.sound
    const visible = typeof document === 'undefined' || !document.hidden
    if (left > 0) {
      // The moment this number came up; a tick that is late by more than a moment says nothing.
      const live = visible && now - (ci.endsAt - left * 1000) < 1500
      if (live) { beep(snd, 660, 0.12); vibrate(60); cues.count(left) }
      set({ countIn: { ...ci, left }, autoSay: live ? String(left) : get().autoSay })
      return
    }
    const live = visible && now - ci.endsAt < 1500
    if (live) { beep(snd, 990, 0.3); vibrate(250); cues.go() }
    stopCountInTicking()
    set({ countIn: null, autoSay: live ? t('Go!') : '' })
    try { autoHooks?.startHold?.(ci.owner, ci.endsAt) } catch { /* the play button still works */ }
  }
  ciInt = setInterval(() => ciTick?.(), 250)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', ciTick)
  ciTick()
}
// A count-in held for a sheet (or a field with the keyboard) goes on once nothing is in the way.
const autoResumeWhenFree = () => {
  const ci = useUI.getState().countIn
  if (!ci?.waiting || autoMustWait()) return
  useUI.getState().resumeCountIn()
}
useUI.subscribe((s, prev) => { if (s.sheets !== prev.sheets && s.countIn?.waiting) setTimeout(autoResumeWhenFree, 0) })
// A workout finished, discarded, or cleared on account handover takes its timers with it.
try {
  useStore.subscribe?.((st, prev) => {
    const ui = useUI.getState()
    if (!st?.S?.active && ui.countIn) ui.stopCountIn()
    if (prev?.S?.active && !st?.S?.active) {
      if (ui.timer) ui.stopRest()
      if (ui.work) ui.stopWork()
    }
  })
} catch { /* a test's stand-in store */ }
if (typeof document !== 'undefined') document.addEventListener('focusout', () => { if (useUI.getState().countIn?.waiting) setTimeout(autoResumeWhenFree, 0) })

// A reload in the middle of a rest (pull to refresh, a WebView restart, an update) used to drop
// the countdown while its alarm still rang later. The rest lives on in localStorage and comes
// back at boot while its end is still ahead, held if it was paused. Not sessionStorage: that
// dies with the process, and Android killing the app mid-rest (or iOS dropping the home-screen
// app) took the bar with it. On the web its end was booked when it started (the server's push,
// per device, which survives the reload), so it is not booked again: the alert fires once, and
// the bar's own tick at zero calls the push off as it always does. In the app the countdown
// notification lives in the app's process and may be gone with it, so the end is booked again
// there: the alarm has a fixed id and the new booking replaces the old one, it never adds a second.
// A rest that ended meanwhile, or one left with no session running, is dropped.
export const REST_KEY = 'gym_rest'
const restStore = () => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }
// Written when the rest itself changes, not on each second's tick: a running rest comes back from
// its `endsAt`, and its `left` (kept in the copy for older builds) is read only while paused. The
// bar's tick used to rewrite the key every second of every rest.
let savedRestKey = null
const saveRest = tm => {
  const ss = restStore()
  if (!ss) return
  try {
    if (!tm || tm.ready) { savedRestKey = null; ss.removeItem(REST_KEY); return }
    const v = { endsAt: tm.endsAt, total: tm.total, forIdx: tm.forIdx ?? null, forSet: tm.forSet ?? null, kind: tm.kind || null, ...(tm.rk ? { rk: tm.rk } : {}), paused: !!tm.paused, left: tm.left }
    const key = JSON.stringify({ ...v, left: v.paused ? v.left : null })
    if (key === savedRestKey && ss.getItem(REST_KEY) !== null) return
    ss.setItem(REST_KEY, JSON.stringify(v))
    savedRestKey = key
  } catch { /* the rest just does not outlive a reload */ }
}
export function restoreRest(now = Date.now()) {
  const ss = restStore()
  let saved = null
  try { saved = JSON.parse(ss?.getItem(REST_KEY) || 'null') } catch { saved = null }
  if (!saved || useUI.getState().timer) return false
  const total = Math.round(Number(saved.total))
  const ok = useStore.getState().S?.active && total > 0 && (saved.paused ? saved.left > 0 : saved.endsAt > now)
  if (!ok) { try { ss.removeItem(REST_KEY) } catch { /* nothing to drop */ } return false }
  const base = { total, forIdx: saved.forIdx ?? undefined, ...(saved.forSet != null ? { forSet: saved.forSet } : {}), ...(saved.kind === 'switch' ? { kind: 'switch' } : {}), ...(REST_KINDS.includes(saved.rk) ? { rk: saved.rk } : {}) }
  if (saved.paused) {
    useUI.setState({ timer: { ...base, left: Math.round(saved.left), endsAt: saved.endsAt, paused: true } })
    if (MOBILE) holdRestAlert(Math.round(saved.left), total)
    return true
  }
  pageHiddenAt = typeof document !== 'undefined' && document.hidden ? now : null
  useUI.setState({ timer: { ...base, left: Math.max(1, Math.round((saved.endsAt - now) / 1000)), endsAt: saved.endsAt } })
  if (MOBILE) bookRestEnd(saved.endsAt, total, base.kind)
  runRest(useUI.setState, useUI.getState)
  return true
}
// A practice rest from the tour is never kept for the next start; its end (null) is.
useUI.subscribe((s, prev) => { if (s.timer !== prev.timer && (!s.timer || !useStore.getState().tourSandbox)) saveRest(s.timer) })
restoreRest()

// The hold (a timed set) the same way: a reload or the app being killed mid-plank used to drop
// the bar and the seconds with it. Kept beside the rest, with the set it belongs to (`owner`);
// at boot it carries on while its end is ahead, and one that ended meanwhile is written to its set
// as held to the end. The workout screen binds its own handler again (bindWork), and until it
// does the time still lands on the set (ownerDone). Only the start, total and owner are kept:
// the tick reads `endsAt`, so what it shows after the reload is what the clock says.
export const WORK_KEY = 'gym_work'
const saveWork = wk => {
  const ls = restStore()
  if (!ls) return
  try {
    if (!wk?.owner) ls.removeItem(WORK_KEY)
    else ls.setItem(WORK_KEY, JSON.stringify({ endsAt: wk.endsAt, total: wk.total, label: wk.label || '', overtime: !!wk.overtime, alerted: !!wk.alerted, owner: wk.owner, ...(wk.paused ? { paused: true, left: wk.left } : {}), ...(wk.auto ? { auto: true } : {}) }))
  } catch { /* the hold just does not outlive a reload */ }
}
export function restoreWork(now = Date.now()) {
  const ls = restStore()
  let saved = null
  try { saved = JSON.parse(ls?.getItem(WORK_KEY) || 'null') } catch { saved = null }
  if (!saved || useUI.getState().work) return false
  const total = Math.round(Number(saved.total))
  const drop = () => { try { ls.removeItem(WORK_KEY) } catch { /* nothing to drop */ } return false }
  if (!(total > 0) || !(saved.endsAt > 0) || !ownerSet(saved.owner)) return drop()
  const wk = { left: total, total, endsAt: saved.endsAt, label: saved.label || '', overtime: !!saved.overtime, ...(saved.alerted ? { alerted: true } : {}), ...(saved.auto ? { auto: true } : {}), owner: saved.owner }
  // A hold paused before the reload stays paused at the seconds it held.
  if (saved.paused && saved.left > 0) {
    useUI.setState({ work: { ...wk, left: Math.round(saved.left), paused: true } })
    return true
  }
  const left = Math.round((saved.endsAt - now) / 1000)
  // Over while the app was away: held to the end (overtime past the target is not known, and
  // the target is what was planned), with no chime for an end nobody was there for.
  if (left <= 0 && !(wk.overtime && left > -MAX_WORK_OVERTIME_SEC)) {
    drop()
    ownerDone(wk)(total)
    return true
  }
  pageHiddenAt = typeof document !== 'undefined' && document.hidden ? now : null
  useUI.setState({ work: { ...wk, left, ...(left <= 0 ? { alerted: true } : {}) } })
  runWork(useUI.setState, useUI.getState)
  return true
}
useUI.subscribe((s, prev) => { if (s.work !== prev.work && (!s.work || !useStore.getState().tourSandbox) && (!s.work || !prev.work || s.work.owner !== prev.work.owner || s.work.endsAt !== prev.work.endsAt || s.work.alerted !== prev.work.alerted || s.work.paused !== prev.work.paused || s.work.auto !== prev.work.auto)) saveWork(s.work) })
restoreWork()

// Buttons on the rest notification (pause, ±15s, skip) change the countdown in the
// service first, then mirror that into the in-app timer. skip ends it. Seconds round up, as the
// notification's clock does, so a pause in the last half second still holds a second here.
bindNativeRest(ev => {
  if (!ev) return
  if (ev.type === 'skip') { useUI.getState().skipRest(ev.endsAt > 0 ? ev.endsAt : Date.now()); return }
  const left = Math.ceil((ev.leftMs || 0) / 1000)
  if (!(left > 0)) return
  const total = Math.max(left, Math.round((ev.totalMs || 0) / 1000))
  useUI.getState().followNativeRest({ endsAt: ev.endsAt, left, total, paused: !!ev.paused })
})

// Spoken cues read the profile (on or off, the rate, the running workout) from the store.
bindCueState(() => useStore.getState?.()?.S, (mut, push) => useStore.getState().update(mut, push))

const syncLockedAudio = () => {
  if (!MOBILE) return
  const st = useStore.getState?.()
  const S = st?.S
  const active = !!(S?.active && !st?.tourSandbox && S?.spokenCues === true && lockedVoiceOn(S) && S?.active?.voiceMuted !== true)
  if ('setLockedAudioNative' in restAlert) restAlert.setLockedAudioNative(active)
}

let lastVoiceMuted = useStore.getState?.()?.S?.active?.voiceMuted === true
// The phone's voice list for the automatic voice (#1390): at load, and again whenever the app
// comes back (a voice may have been downloaded or deleted in iPhone Settings meanwhile).
if (MOBILE) {
  syncLockedAudio()
  useStore.subscribe?.(() => {
    syncLockedAudio()
    const S = useStore.getState?.()?.S
    const mutedNow = S?.active?.voiceMuted === true
    if (mutedNow !== lastVoiceMuted) {
      lastVoiceMuted = mutedNow
      const tm = useUI.getState().timer
      if (S?.active && tm && !tm.ready && !tm.paused) bookRestEnd(tm.endsAt, tm.total, tm.kind)
    }
  })
  refreshVoices().catch(() => {})
  // The first Natural model load after a restart or an update is slow (iOS prepares it for the chip):
  // start it at launch by making the fixed lines, so a workout's first line is not left to the Apple voice.
  const offWarm = onNatural(() => {
    if (naturalState().state !== 'ready') return
    offWarm()
    if (useStore.getState().S?.spokenCues) cues.prepareFixed()
  })
  refreshNatural()
  // Better voices off: the Natural voice stays on the phone but does not speak (the build flag can arrive after the store).
  const allowNatural = () => setNaturalAllowed(isOn(useStore.getState().S, 'voices'))
  allowNatural()
  useStore.subscribe(allowNatural)
  subscribeBuildCaps(allowNatural)
  // The Natural voice says how loud and how long the line really is; the orb and the caption follow it.
  // A cover (the Apple voice speaks a Natural line) carries no levels or length: the orb keeps its own look.
  onVoiceLine(ev => {
    if (ev.cover || ev.dropped) return
    if (useStore.getState().S?.active?.voiceMuted === true) return
    useCaption.getState().heard(ev.text, ev.ms, { workout: ev.workout === true })
    useVoiceLevel.getState().fromNative(ev)
  })
  // A line waiting on a load that runs past 1.5 s: say so once per load, so a late voice is not read as broken.
  // A quiet launch warm-up load (no line waiting) says nothing.
  let loadingTm = null
  let loadingToasted = false
  onVoiceLoading(ev => {
    if (!ev?.on) { clearTimeout(loadingTm); loadingTm = null; loadingToasted = false; return }
    if (!ev.waiting) { clearTimeout(loadingTm); loadingTm = null; return } // the waiting line was cut off (hush, mute, flush)
    if (loadingTm || loadingToasted) return
    loadingTm = setTimeout(() => { loadingToasted = true; useUI.getState().toast(t('Getting the Natural voice ready. The first time after an update or a restart takes a little longer.')) }, 1500)
  })
  onAppActive(() => { refreshVoices().catch(() => {}); refreshNatural() })
}

// A workout that begins gets its first set announced (#1210): only a rest announced anything
// before, so the first exercise went unsaid until its first set was done. The id already running
// when this module loads is not announced — an app restart mid-workout is not a beginning.
// Only one begun here and now (review 1.4.6): a workout another device started that arrives by
// sync, one brought back at sign-in, a backfill typed in afterwards and the tour's sandbox are not
// a beginning either. "Now" is a start within the last half minute.
export const BEGAN_WINDOW_MS = 30000
export function beganHere(st, now = Date.now()) {
  const a = st?.S?.active
  if (!a || st?.tourSandbox || a.backfill || a.editingWorkoutId) return false
  return Number(a.start) > 0 && now - Number(a.start) >= 0 && now - Number(a.start) < BEGAN_WINDOW_MS
}
let heardWorkout = useStore.getState?.()?.S?.active?.id ?? null
useStore.subscribe?.(st => {
  const id = st?.S?.active?.id ?? null
  if (id === heardWorkout) return
  heardWorkout = id
  if (id && beganHere(st)) cues.began()
})
