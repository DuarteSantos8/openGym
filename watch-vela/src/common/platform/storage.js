// Write-through storage adapter over @system.storage for synchronous core store access.
import storage from '@system.storage'

var KEYS = [
  'og_state',
  'og_outbox',
  'og_link',
  'og_auth',
  'og_prefs',
  'og_seq',
  'og_clock_off',
  'og_summary'
]

var cache = {}
var hydrated = false

function readOne (key) {
  return new Promise(function (resolve) {
    try {
      storage.get({
        key: key,
        default: '',
        success: function (data) {
          cache[key] = typeof data === 'string' ? data : ''
          resolve()
        },
        fail: function () {
          resolve()
        }
      })
    } catch (e) {
      resolve()
    }
  })
}

export function hydrateStorage () {
  if (hydrated) return Promise.resolve(syncAdapter)
  var tasks = KEYS.map(function (k) { return readOne(k) })
  return Promise.all(tasks).then(function () {
    hydrated = true
    return syncAdapter
  })
}

export var syncAdapter = {
  getItem: function (key) {
    return Object.prototype.hasOwnProperty.call(cache, key) ? cache[key] : ''
  },
  setItem: function (key, value) {
    var v = typeof value === 'string' ? value : String(value)
    cache[key] = v
    try {
      storage.set({
        key: key,
        value: v,
        fail: function () { /* ignore write errors */ }
      })
    } catch (e) {
      // keep in memory cache
    }
  }
}
