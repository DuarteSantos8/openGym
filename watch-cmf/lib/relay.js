// HTTP client for openGym's existing Watch Relay endpoints (/api/watch/redeem and /api/watch/box).
// Zero upstream server changes required: uses the same pairing code flow as Settings -> Zepp OS watch.

export function cleanServer(v) {
  let s = typeof v === 'string' ? v.trim() : ''
  if (!s) return ''
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s
  s = s.replace(/\/+$/, '')
  return /^https?:\/\/[^\s/?#]+(\/[^\s?#]*)?$/i.test(s) ? s : ''
}

export const redeemUrl = server => `${server}/api/watch/redeem`
export const boxUrl = server => `${server}/api/watch/box`

function cfHeaders(cf) {
  if (cf && cf.id && cf.secret) {
    return { 'CF-Access-Client-Id': cf.id, 'CF-Access-Client-Secret': cf.secret }
  }
  return {}
}

export async function redeemPairingCode(serverInput, code, { name = 'CMF Watch 3 Pro', cf = null, fetchImpl = globalThis.fetch } = {}) {
  const server = cleanServer(serverInput)
  if (!server || !code) return { ok: false, error: 'invalid_input' }
  const res = await fetchImpl(redeemUrl(server), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...cfHeaders(cf) },
    body: JSON.stringify({ code: String(code).trim(), name: String(name).slice(0, 40) }),
  })
  let body = null
  try { body = await res.json() } catch { body = null }
  if (res.status === 200 && body && body.token) {
    return { ok: true, server, token: body.token, name: body.name || name }
  }
  return { ok: false, status: res.status, error: body?.error || 'redeem_failed' }
}

export async function syncRelayBox(serverInput, token, events = [], { cf = null, fetchImpl = globalThis.fetch } = {}) {
  const server = cleanServer(serverInput)
  if (!server || !token) return { unpaired: true }
  const res = await fetchImpl(boxUrl(server), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...cfHeaders(cf),
    },
    body: JSON.stringify({ events: Array.isArray(events) ? events.slice(0, 50) : [] }),
  })
  if (res.status === 401) return { unpaired: true }
  let body = null
  try { body = await res.json() } catch { body = null }
  if (res.status !== 200 || !body) return { error: 'server', status: res.status }
  return {
    accepted: Array.isArray(body.accepted) ? body.accepted : [],
    json: typeof body.json === 'string' ? body.json : null,
    at: body.at || 0,
  }
}
