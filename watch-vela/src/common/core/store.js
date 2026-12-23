// Persistent watch store + single-round sync orchestrator (pure JS).
import * as C from './session.js'
import * as R from './relay-client.js'

var KEY_STATE = 'og_state'
var KEY_OUTBOX = 'og_outbox'
var KEY_LINK = 'og_link'
var KEY_AUTH = 'og_auth'
var KEY_PREFS = 'og_prefs'
var KEY_SEQ = 'og_seq'
var KEY_CLOCK_OFF = 'og_clock_off'
var KEY_SUMMARY = 'og_summary'

function assign () {
  var target = {}
  for (var i = 0; i < arguments.length; i++) {
    var src = arguments[i]
    if (!src || typeof src !== 'object') continue
    var keys = Object.keys(src)
    for (var j = 0; j < keys.length; j++) target[keys[j]] = src[keys[j]]
  }
  return target
}

function read (storage, key, fallback) {
  try {
    var v = storage.getItem(key)
    return v ? JSON.parse(v) : fallback
  } catch (e) {
    return fallback
  }
}

function write (storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify(value))
  } catch (e) {
    // storage full or unavailable; keep in memory
  }
}

export function createStore (storage) {
  var state = C.stateOf(read(storage, KEY_STATE, null))
  var rawOutbox = read(storage, KEY_OUTBOX, [])
  var outbox = Array.isArray(rawOutbox) ? rawOutbox : []
  var link = assign({ paired: null, at: 0, away: false, lastError: '' }, read(storage, KEY_LINK, {}))
  var auth = assign({ server: '', token: '', deviceName: R.DEFAULT_DEVICE_NAME }, read(storage, KEY_AUTH, {}))
  var prefs = assign({ keepScreenOn: false }, read(storage, KEY_PREFS, {}))
  var rawSeq = read(storage, KEY_SEQ, 0)
  var seq = (typeof rawSeq === 'number' && isFinite(rawSeq) && rawSeq >= 0) ? Math.floor(rawSeq) : 0
  var rawOff = read(storage, KEY_CLOCK_OFF, 0)
  var clockOff = (typeof rawOff === 'number' && isFinite(rawOff)) ? rawOff : 0
  var lastSummary = read(storage, KEY_SUMMARY, null)

  if (auth.token && auth.server) {
    link.paired = true
  } else if (link.paired === null) {
    link.paired = false
  }

  return {
    get state () { return state },
    get outbox () { return outbox },
    get link () { return link },
    get auth () { return auth },
    get prefs () { return prefs },
    get clockOff () { return clockOff },
    get lastSummary () { return lastSummary },
    get isPaired () { return !!(auth.server && auth.token) },

    nextSeq: function () {
      seq += 1
      write(storage, KEY_SEQ, seq)
      return seq
    },

    commit: function (next, ev) {
      state = next
      write(storage, KEY_STATE, state)
      if (ev) {
        outbox = C.enqueue(outbox, ev)
        write(storage, KEY_OUTBOX, outbox)
      }
    },

    settle: function (accepted) {
      if (!accepted || !accepted.length) return
      outbox = C.settle(outbox, accepted)
      write(storage, KEY_OUTBOX, outbox)
    },

    setAuth: function (patch) {
      auth = assign(auth, patch)
      write(storage, KEY_AUTH, auth)
      if (auth.server && auth.token) {
        link = assign(link, { paired: true, away: false, lastError: '' })
        write(storage, KEY_LINK, link)
      }
    },

    clearAuth: function () {
      auth = { server: auth.server || '', token: '', deviceName: auth.deviceName || R.DEFAULT_DEVICE_NAME }
      write(storage, KEY_AUTH, auth)
      link = assign(link, { paired: false, away: false, lastError: '' })
      write(storage, KEY_LINK, link)
    },

    setPrefs: function (patch) {
      prefs = assign(prefs, patch)
      write(storage, KEY_PREFS, prefs)
    },

    setLink: function (patch) {
      link = assign(link, patch)
      write(storage, KEY_LINK, link)
    },

    setClockOff: function (off) {
      clockOff = off
      write(storage, KEY_CLOCK_OFF, clockOff)
    },

    setSummary: function (sum) {
      lastSummary = sum
      write(storage, KEY_SUMMARY, lastSummary)
    }
  }
}

/**
 * Perform one bidirectional sync against /api/watch/box.
 * Resolves to 'ok' | 'unpaired' | 'away'.
 */
export function syncOnce (store, fetchFn, opts) {
  var o = opts || {}
  var now = typeof o.now === 'number' ? o.now : Date.now()
  if (!store.isPaired) {
    store.setLink({ paired: false, away: false, lastError: '' })
    return Promise.resolve('unpaired')
  }
  return R.syncBox(fetchFn, store.auth.server, store.auth.token, store.outbox.slice(0, 50)).then(function (r) {
    if (!r || r.unpaired) {
      store.clearAuth()
      return 'unpaired'
    }
    if (!r.ok) {
      store.setLink({ away: true, lastError: r.error || 'offline' })
      return 'away'
    }
    store.settle(r.accepted)
    var snap = r.json ? C.parseSnapshot(r.json) : null
    if (snap) {
      if (snap.now) {
        store.setClockOff(C.updateClockOffset(store.clockOff, snap.now, now))
      }
      store.commit(C.applySnapshot(store.state, snap, now))
    }
    store.setLink({ paired: true, away: false, at: now, lastError: '' })
    return 'ok'
  }, function () {
    store.setLink({ away: true, lastError: 'offline' })
    return 'away'
  })
}
