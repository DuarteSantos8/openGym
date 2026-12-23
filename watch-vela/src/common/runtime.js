// App-wide singleton controller managing hydrated store, sync loop, rest timer, HR probe, and keep-screen-on.
import * as C from './core/session.js'
import * as S from './core/store.js'
import * as R from './core/relay-client.js'
import * as fmt from './core/fmt.js'
import * as K from './core/keyboard.js'
import { hydrateStorage } from './platform/storage.js'
import { fetchJson } from './platform/net.js'
import { vibrateTap, vibrateNudge10s, vibrateRestOver } from './platform/haptics.js'
import { setKeepScreenOn } from './platform/screen.js'
import { startHr, stopHr, getCurrentBpm, isHrSupported, resetSetSamples, takeSetSamples, takeSessionSamples } from './platform/hr.js'

var SYNC_INTERVAL_MS = 12000

var bootPromise = null
var store = null
var syncing = false
var syncTimer = null
var restTicker = null
var holdRunning = false
var activePageCount = 0
var uiListeners = []
var lastError = ''

export function getLastError () {
  return lastError
}

export function reportError (err) {
  try {
    if (!err) return
    var msg = typeof err === 'string' ? err : (err.message || String(err))
    lastError = String(msg).slice(0, 160)
    notify()
  } catch (e) {
    // ignore
  }
}

export function clearLastError () {
  lastError = ''
  notify()
}

var restState = {
  endsAt: 0,
  total: 0,
  nudged10s: false,
  buzzedEnd: false,
  lastSet: null // { ei, si, side, effortVal, effortKind }
}

function notify () {
  for (var i = 0; i < uiListeners.length; i++) {
    try { uiListeners[i]() } catch (e) { /* ignore listener errors */ }
  }
}

export function subscribe (fn) {
  if (typeof fn !== 'function') return function () {}
  uiListeners.push(fn)
  return function () {
    uiListeners = uiListeners.filter(function (f) { return f !== fn })
  }
}

export function initRuntime () {
  if (bootPromise) return bootPromise
  bootPromise = hydrateStorage().then(function (adapter) {
    store = S.createStore(adapter)
    syncKeepAwake()
    if (store.state.workout) {
      startHr(function () { notify() })
    }
    notify()
    return store
  })
  return bootPromise
}

export function getStore () {
  return store
}

export function getRestState () {
  return restState
}

export function getHrInfo () {
  var showHr = !store || !store.state.settings || !store.state.settings.show || store.state.settings.show.hr !== false
  return {
    supported: showHr && isHrSupported(),
    bpm: getCurrentBpm()
  }
}

export function setHoldRunning (running) {
  holdRunning = !!running
  syncKeepAwake()
}

export function syncKeepAwake () {
  var inWorkout = !!(store && store.state.workout)
  var userKeep = !!(store && store.prefs && store.prefs.keepScreenOn)
  setKeepScreenOn(holdRunning || (userKeep && inWorkout))
}

function ensureRestTicker () {
  if (restTicker) return
  restTicker = setInterval(function () {
    if (!restState.endsAt) {
      clearInterval(restTicker)
      restTicker = null
      return
    }
    var leftMs = restState.endsAt - Date.now()
    var hapticsOn = !store || !store.state.settings || store.state.settings.restHaptics !== false
    if (hapticsOn && !restState.nudged10s && leftMs > 0 && leftMs <= 10500 && restState.total >= 20) {
      restState.nudged10s = true
      vibrateNudge10s()
    }
    if (leftMs <= 0) {
      if (hapticsOn && !restState.buzzedEnd) {
        restState.buzzedEnd = true
        vibrateRestOver()
      }
      restState.endsAt = 0
      clearInterval(restTicker)
      restTicker = null
    }
    notify()
  }, 500)
}

export function clearRest () {
  restState.endsAt = 0
  restState.total = 0
  restState.nudged10s = false
  restState.buzzedEnd = false
  if (restTicker) {
    clearInterval(restTicker)
    restTicker = null
  }
  notify()
}

export function adjustRest (deltaSec) {
  if (!restState.endsAt) return
  var nextEnd = restState.endsAt + deltaSec * 1000
  if (nextEnd <= Date.now()) {
    clearRest()
    return
  }
  restState.endsAt = nextEnd
  if (deltaSec > 0) restState.total += deltaSec
  if (nextEnd - Date.now() > 11000) restState.nudged10s = false
  notify()
}

function adoptPhoneRest (prevWorkout, nextWorkout) {
  if (!nextWorkout) return
  var prevEnds = prevWorkout && prevWorkout.rest ? prevWorkout.rest.endsAt : 0
  var nextEnds = nextWorkout.rest ? nextWorkout.rest.endsAt : 0
  if (nextEnds && nextEnds !== prevEnds && nextEnds > Date.now() + 1000) {
    // Only follow phone rest when watch didn't start a newer rest locally.
    if (!restState.endsAt || (nextWorkout.restAt && nextWorkout.restAt > (prevWorkout ? prevWorkout.restAt || 0 : 0))) {
      restState.endsAt = nextEnds
      restState.total = nextWorkout.rest.total || Math.max(1, Math.round((nextEnds - Date.now()) / 1000))
      restState.nudged10s = false
      restState.buzzedEnd = false
      ensureRestTicker()
    }
  }
}

export function syncNow () {
  if (!store || syncing) return Promise.resolve(null)
  if (!store.isPaired) {
    store.setLink({ paired: false, away: false })
    notify()
    return Promise.resolve('unpaired')
  }
  syncing = true
  var prevWorkout = store.state.workout
  return S.syncOnce(store, fetchJson, { now: Date.now() }).then(function (status) {
    syncing = false
    var nextWorkout = store.state.workout
    if (prevWorkout && !nextWorkout) {
      // Workout ended on phone while watch was open.
      var hrSum = C.hrOf(takeSessionSamples())
      store.setSummary(C.summary(prevWorkout, Date.now(), { endedOnPhone: true, hr: hrSum }))
      stopHr()
      clearRest()
    } else if (!prevWorkout && nextWorkout) {
      takeSessionSamples()
      resetSetSamples()
      startHr(function () { notify() })
    }
    adoptPhoneRest(prevWorkout, nextWorkout)
    syncKeepAwake()
    notify()
    return status
  }, function () {
    syncing = false
    notify()
    return 'away'
  })
}

export function onPageShow () {
  activePageCount += 1
  initRuntime().then(function () {
    syncKeepAwake()
    syncNow()
    if (!syncTimer) {
      syncTimer = setInterval(function () {
        if (activePageCount > 0 && store && store.isPaired) {
          syncNow()
        }
      }, SYNC_INTERVAL_MS)
    }
  })
}

export function onPageHide () {
  activePageCount = Math.max(0, activePageCount - 1)
  if (activePageCount === 0 && syncTimer) {
    clearInterval(syncTimer)
    syncTimer = null
  }
}

/* ---------- user actions ---------- */

export function pairWithServer (serverUrl, pairingCode) {
  return initRuntime().then(function () {
    return R.redeemCode(fetchJson, serverUrl, pairingCode, R.DEFAULT_DEVICE_NAME)
  }).then(function (res) {
    if (!res.ok) return res
    store.setAuth({ server: res.server, token: res.token, deviceName: res.name })
    vibrateTap()
    return syncNow().then(function (syncStatus) {
      return { ok: true, server: res.server, syncStatus: syncStatus }
    })
  })
}

export function unpair () {
  if (!store) return
  store.clearAuth()
  clearRest()
  stopHr()
  syncKeepAwake()
  notify()
}

export function toggleKeepScreenOn () {
  if (!store) return false
  var next = !store.prefs.keepScreenOn
  store.setPrefs({ keepScreenOn: next })
  syncKeepAwake()
  vibrateTap()
  notify()
  return next
}

export function startRoutine (session) {
  if (!store || !session) return null
  var now = Date.now()
  var wid = C.makeId('watch', now)
  var id = C.makeId('ev', now)
  var res = C.start(store.state, session, {
    wid: wid,
    at: now,
    id: id,
    seq: store.nextSeq(),
    off: store.clockOff
  })
  store.commit(res[0], res[1])
  takeSessionSamples()
  resetSetSamples()
  clearRest()
  startHr(function () { notify() })
  syncKeepAwake()
  vibrateTap()
  syncNow()
  notify()
  return res[0]
}

export function logSet (opts) {
  if (!store || !store.state.workout) return { done: false }
  var now = Date.now()
  var ei = opts.ei
  var si = opts.si
  var side = opts.side || null
  var w = opts.w
  var r = opts.r
  var sec = opts.sec
  var hr = C.hrOf(takeSetSamples())
  var restSec = 0
  var restEnd = 0

  var res = C.tick(store.state, {
    ei: ei,
    si: si,
    side: side,
    w: w,
    r: r,
    sec: sec,
    at: now,
    id: C.makeId('ev', now),
    seq: store.nextSeq(),
    off: store.clockOff,
    hr: hr
  })
  var nextState = res[0]
  var ev = res[1]
  if (!ev) return { done: false }

  var nav = C.next(nextState, ei, si)
  var nextEi = nav[0]
  var shouldRest = nav[1]
  var workoutDone = nextEi >= nextState.workout.entries.length

  if (shouldRest && !workoutDone) {
    restSec = C.restDurationFor(nextState, ei, si)
    if (restSec > 0) {
      restEnd = now + restSec * 1000
      ev.restEnd = Math.round(restEnd)
    } else {
      ev.restEnd = 0
    }
  } else {
    ev.restEnd = 0
  }

  nextState = Object.assign({}, nextState, { entryIndex: nextEi })
  store.commit(nextState, ev)
  resetSetSamples()
  vibrateTap()

  if (restEnd > 0) {
    restState = {
      endsAt: restEnd,
      total: restSec,
      nudged10s: false,
      buzzedEnd: false,
      lastSet: { ei: ei, si: si, side: side, rpe: null, rir: null }
    }
    ensureRestTicker()
  } else {
    clearRest()
  }

  syncNow()
  notify()
  return {
    done: true,
    nextEi: nextEi,
    resting: restEnd > 0,
    workoutDone: workoutDone
  }
}

export function saveEditedSet (opts) {
  if (!store || !store.state.workout) return false
  var now = Date.now()
  var res = C.editSet(store.state, {
    ei: opts.ei,
    si: opts.si,
    side: opts.side || null,
    w: opts.w,
    r: opts.r,
    sec: opts.sec,
    rpe: opts.rpe,
    rir: opts.rir,
    at: now,
    id: C.makeId('ev', now),
    seq: store.nextSeq(),
    off: store.clockOff
  })
  if (!res[1]) return false
  store.commit(res[0], res[1])
  vibrateTap()
  syncNow()
  notify()
  return true
}

export function rateLastSetEffort (kind, value) {
  if (!store || !store.state.workout || !restState.lastSet) return false
  var ls = restState.lastSet
  var now = Date.now()
  var patch = {
    ei: ls.ei,
    si: ls.si,
    side: ls.side || null,
    at: now,
    id: C.makeId('ev', now),
    seq: store.nextSeq(),
    off: store.clockOff
  }
  if (kind === 'rpe') {
    patch.rpe = value
    ls.rpe = value
    ls.rir = null
  } else {
    patch.rir = value
    ls.rir = value
    ls.rpe = null
  }
  var res = C.rateEffort(store.state, patch)
  if (!res[1]) return false
  store.commit(res[0], res[1])
  vibrateTap()
  syncNow()
  notify()
  return true
}

export function skipCurrentSet (ei, si) {
  if (!store || !store.state.workout) return { nextEi: ei, workoutDone: false }
  var nextState = C.skip(store.state, ei, si)
  var nav = C.next(nextState, ei, si)
  nextState = Object.assign({}, nextState, { entryIndex: nav[0] })
  store.commit(nextState, null)
  vibrateTap()
  notify()
  return {
    nextEi: nav[0],
    workoutDone: nav[0] >= nextState.workout.entries.length
  }
}

export function finishWorkout (discard) {
  if (!store || !store.state.workout) return null
  var now = Date.now()
  var prev = store.state.workout
  var hrSum = C.hrOf(takeSessionSamples())
  var sum = discard ? null : C.summary(prev, now, { endedOnPhone: false, hr: hrSum })
  var res = C.finish(store.state, {
    at: now,
    id: C.makeId('ev', now),
    seq: store.nextSeq(),
    off: store.clockOff,
    discard: !!discard
  })
  store.commit(res[0], res[1])
  if (sum) store.setSummary(sum)
  holdRunning = false
  stopHr()
  clearRest()
  syncKeepAwake()
  vibrateTap()
  syncNow()
  notify()
  return sum
}

export var runtimeApi = {
  C: C,
  fmt: fmt,
  K: K,
  subscribe: subscribe,
  initRuntime: initRuntime,
  getStore: getStore,
  getRestState: getRestState,
  getHrInfo: getHrInfo,
  getLastError: getLastError,
  reportError: reportError,
  clearLastError: clearLastError,
  setHoldRunning: setHoldRunning,
  syncKeepAwake: syncKeepAwake,
  clearRest: clearRest,
  adjustRest: adjustRest,
  syncNow: syncNow,
  onPageShow: onPageShow,
  onPageHide: onPageHide,
  pairWithServer: pairWithServer,
  unpair: unpair,
  toggleKeepScreenOn: toggleKeepScreenOn,
  startRoutine: startRoutine,
  logSet: logSet,
  saveEditedSet: saveEditedSet,
  rateLastSetEffort: rateLastSetEffort,
  skipCurrentSet: skipCurrentSet,
  finishWorkout: finishWorkout
}
