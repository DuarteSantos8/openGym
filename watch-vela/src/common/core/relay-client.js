// openGym Watch Relay HTTP client helpers (pure JS, no @system imports).
// Mirrors DuarteSantos8/openGym watch-zepp/lib/relay-client.js and api/watch-relay.js.

export var PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export var PAIR_CODE_LENGTH = 12
export var DEFAULT_DEVICE_NAME = 'Xiaomi Watch S4'

/** Normalize user-entered server URL: "gym.example.com/" -> "https://gym.example.com". */
export function cleanServer (v) {
  var s = typeof v === 'string' ? v.trim() : ''
  if (!s) return ''
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s
  s = s.replace(/\/+$/, '')
  return /^https?:\/\/[^\s/?#]+(\/[^\s?#]*)?$/i.test(s) ? s : ''
}

/** Strip non-alphanumeric chars and uppercase a pairing code. */
export function cleanCode (v) {
  return (typeof v === 'string' ? v : '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** Validate that a pairing code is 12 valid alphabet characters. */
export function isValidCode (v) {
  var c = cleanCode(v)
  if (c.length !== PAIR_CODE_LENGTH) return false
  for (var i = 0; i < c.length; i++) {
    if (PAIR_ALPHABET.indexOf(c.charAt(i)) === -1) return false
  }
  return true
}

/** Format raw code characters as XXXX-XXXX-XXXX. */
export function formatCode (v) {
  var c = cleanCode(v).slice(0, PAIR_CODE_LENGTH)
  var parts = []
  for (var i = 0; i < c.length; i += 4) {
    parts.push(c.slice(i, i + 4))
  }
  return parts.join('-')
}

export function boxUrl (server) {
  return server + '/api/watch/box'
}

export function redeemUrl (server) {
  return server + '/api/watch/redeem'
}

/** Safely parse a JSON response body (object or string). */
export function bodyOf (b) {
  if (b && typeof b === 'object') return b
  if (typeof b !== 'string' || !b) return null
  try {
    var o = JSON.parse(b)
    return o && typeof o === 'object' ? o : null
  } catch (e) {
    return null
  }
}

/**
 * Exchange a 12-char pairing code for a long-lived `ogw_` watch token.
 * `fetchFn` takes { url, method, headers, body, timeout } and resolves { status, data }.
 */
export function redeemCode (fetchFn, rawServer, rawCode, deviceName) {
  var server = cleanServer(rawServer)
  var code = cleanCode(rawCode)
  if (!server) {
    return Promise.resolve({ ok: false, error: 'invalid_server', message: '服务器地址格式不正确' })
  }
  if (!isValidCode(code)) {
    return Promise.resolve({ ok: false, error: 'invalid_code', message: '请输入 12 位有效配对码' })
  }
  var name = (typeof deviceName === 'string' && deviceName.trim()) ? deviceName.trim().slice(0, 40) : DEFAULT_DEVICE_NAME
  return fetchFn({
    url: redeemUrl(server),
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: formatCode(code), name: name }),
    timeout: 15000
  }).then(function (r) {
    var status = r && typeof r.status === 'number' ? r.status : 0
    var body = bodyOf(r && (r.data !== undefined ? r.data : r.body))
    if (status === 200 && body && typeof body.token === 'string' && body.token) {
      return {
        ok: true,
        server: server,
        token: body.token,
        name: typeof body.name === 'string' && body.name ? body.name : name
      }
    }
    if (status === 400 || status === 401 || status === 403 || status === 404) {
      return { ok: false, error: 'rejected', status: status, message: '配对码无效或已过期，请重新生成' }
    }
    if (status === 429) {
      return { ok: false, error: 'rate_limit', status: status, message: '尝试过于频繁，请稍后再试' }
    }
    return { ok: false, error: 'server', status: status, message: '服务器返回异常 (' + status + ')' }
  }, function () {
    return { ok: false, error: 'offline', message: '无法连接服务器，请检查网络或域名' }
  })
}

/**
 * Sync watch outbox events up and fetch latest snapshot down in a single POST /api/watch/box call.
 */
export function syncBox (fetchFn, rawServer, token, events) {
  var server = cleanServer(rawServer)
  if (!server || !token) {
    return Promise.resolve({ ok: false, unpaired: true, accepted: [], json: null, at: 0 })
  }
  var batch = Array.isArray(events) ? events.slice(0, 50) : []
  return fetchFn({
    url: boxUrl(server),
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token
    },
    body: JSON.stringify({ events: batch }),
    timeout: 15000
  }).then(function (r) {
    var status = r && typeof r.status === 'number' ? r.status : 0
    if (status === 401) {
      return { ok: false, unpaired: true, accepted: [], json: null, at: 0 }
    }
    var body = bodyOf(r && (r.data !== undefined ? r.data : r.body))
    if (status !== 200 || !body) {
      return { ok: false, unpaired: false, error: 'server', status: status, accepted: [], json: null, at: 0 }
    }
    return {
      ok: true,
      unpaired: false,
      accepted: Array.isArray(body.accepted) ? body.accepted : [],
      json: typeof body.json === 'string' ? body.json : null,
      at: typeof body.at === 'number' ? body.at : 0
    }
  }, function () {
    return { ok: false, unpaired: false, error: 'offline', accepted: [], json: null, at: 0 }
  })
}
