/* The one way the MCP server writes: through the openGym api, as the app's own devices do.
   Reads stay on the data directory (state.js). A write goes over HTTP because PUT /api/data is
   the only place a profile's document is compared and written in one step — a second process
   renaming the same file underneath it has no lock to take, so a phone's push landing in between
   would be lost — and because that route is what stamps a change so every device's next merge
   keeps it (api/sync-stamps.js names "an API client" as one of the writers it stamps for).

   The credential is a scoped API token (Settings → API tokens), or a session token an earlier
   pairing gave out, which still works until it expires. Either one only ever travels over https — plain http to this machine aside, the exception
   passkeys make too — and it is never put into a result or an error message. */

import { AsyncLocalStorage } from 'node:async_hooks'
import { currentProfile } from './state.js'

// The tool a call runs for (server.js puts it around each call), sent with every write as
// X-OpenGym-Tool so the profile's token activity log (Settings > API tokens) can say which tool
// changed what. A label only: the api checks nothing by it.
const toolCtx = new AsyncLocalStorage()
const TOOL_RE = /^[a-z_]{1,40}$/
/** Runs `fn` as tool `name`: the writes it makes say so. */
export const withTool = (name, fn) => toolCtx.run(name, fn)

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
// What a session token is made of (api/server.js makeSession: `uid:exp:ver` and a base64url MAC).
// Checked before it goes into a header, because the header check's own error quotes the value.
const TOKEN_CHARS = /^[A-Za-z0-9._:~+/=-]+$/
const TIMEOUT_MS = 15000

function fail(code, message, extra) {
  const err = new Error(message)
  err.code = code
  if (extra) Object.assign(err, extra)
  return err
}

/** The server's base URL, checked: https, or http to this machine. Throws ENOCONFIG. */
export function apiBase(raw) {
  let u
  try { u = new URL(String(raw || '').trim()) } catch {
    throw fail('ENOCONFIG', 'OPENGYM_URL is not a URL: the address you open openGym at, e.g. https://gym.example.com')
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK.has(u.hostname))) {
    throw fail('ENOCONFIG', 'OPENGYM_URL must be https:// (plain http only for localhost): the token it carries is a full sign-in to your profile')
  }
  // A subpath install (/gym) keeps its path; the routes hang off it.
  return u.origin + u.pathname.replace(/\/+$/, '')
}

/** Whether a token is a scoped one (Settings → API tokens, api/tokens.js), not a paired session. */
export const isScoped = token => typeof token === 'string' && token.startsWith('ogt_')

/** The routes a token reads and writes the profile through: a scoped token has its own
 *  (/api/token/*, which hand it only its categories); a paired session uses the app's. */
export const profilePaths = cfg => isScoped(cfg.token)
  ? { me: '/api/token/me', data: '/api/token/data', rev: '/api/token/data/rev' }
  : { me: '/api/me', data: '/api/data', rev: '/api/data/rev' }

/** { base, token } from the environment, or ENOCONFIG saying what to set. Inside a request the
 *  HTTP server took (http.js), the token that request carried, whatever the environment says. */
export function apiConfig(env = process.env) {
  const ctx = currentProfile()
  if (ctx?.api) return ctx.api
  const url = (env.OPENGYM_URL || '').trim()
  const token = (env.OPENGYM_TOKEN || '').trim()
  if (!url || !token) {
    throw fail('ENOCONFIG', 'logging workouts writes through your openGym server: set OPENGYM_URL and OPENGYM_TOKEN in this MCP server\'s config (mcp/README.md, "Logging workouts")')
  }
  if (!TOKEN_CHARS.test(token)) {
    throw fail('ENOCONFIG', 'OPENGYM_TOKEN has characters a token never has (a line break or space from copying it?): paste it again as one line')
  }
  return { base: apiBase(url), token }
}

function toolHeader(method) {
  const name = toolCtx.getStore()
  return method !== 'GET' && typeof name === 'string' && TOOL_RE.test(name) ? { 'x-opengym-tool': name } : {}
}

/**
 * One request. Resolves { status, body } for 2xx and 409 (a conflict is the caller's to merge);
 * throws EAUTH, ETOOBIG, EAPI otherwise. `fetchImpl` is for tests.
 */
export async function apiFetch(cfg, path, { method = 'GET', body, timeoutMs = TIMEOUT_MS, fetchImpl = fetch } = {}) {
  let res
  try {
    res = await fetchImpl(cfg.base + path, {
      method,
      headers: { authorization: 'Bearer ' + cfg.token, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...toolHeader(method) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
      // Never followed: a redirect to http:// or to another host would replay the profile (or,
      // pairing, the code) there, whatever OPENGYM_URL promised.
      redirect: 'manual',
    })
  } catch (e) {
    // Only a code or a name, never the exception's text: some of them quote what was sent.
    const why = e?.name === 'TimeoutError' ? `no answer within ${timeoutMs / 1000} s` : (e?.cause?.code || e?.name || 'network error')
    throw fail('EAPI', `could not reach the openGym server at ${cfg.base} (${why})`)
  }
  if (res.status >= 300 && res.status < 400) {
    throw fail('EAPI', `the openGym server at ${cfg.base} redirects (${res.status}); set OPENGYM_URL to the https address openGym is actually served at`, { status: res.status })
  }
  let data = null
  try { data = await res.json() } catch { /* an HTML error page from a proxy: the status says enough */ }
  if (res.ok || res.status === 409) return { status: res.status, body: data }
  if (res.status === 401) {
    throw fail('EAUTH', isScoped(cfg.token)
      ? 'the openGym server did not accept this token: it was revoked, it expired, or the profile signed out everywhere. Make a new one in Settings → API tokens.'
      : 'the openGym server did not accept OPENGYM_TOKEN: it expired or was signed out everywhere. Make an API token in Settings → API tokens and update the config.')
  }
  if (res.status === 403 && data?.code === 'scope') {
    throw fail('ESCOPE', 'this token may not make that change: give it "Change directly" for that category in Settings → API tokens (a new token), or make the change in the app. Nothing was saved.', { status: 403 })
  }
  if (res.status === 400 && data?.error === 'bad-setting') {
    const key = typeof data.key === 'string' ? data.key.slice(0, 60) : 'a setting'
    const why = typeof data.reason === 'string' ? ` (${data.reason.slice(0, 200)})` : ''
    throw fail('ESETTING', `the openGym server refused the setting ${key}${why}. Nothing was saved: read get_settings for what may change and the values it takes.`, { status: 400 })
  }
  if (res.status === 400 && data?.error === 'bad-data') {
    const key = typeof data.key === 'string' ? data.key.slice(0, 60) : 'the data'
    const why = typeof data.reason === 'string' ? ` (${data.reason.slice(0, 200)})` : ''
    throw fail('EDATA', `the openGym server refused the ${key} it was sent${why}. Nothing was saved.`, { status: 400 })
  }
  if (res.status === 429) throw fail('ERATE', 'the openGym server says this token made too many requests; wait a minute and try again', { status: 429 })
  if (res.status === 413) throw fail('ETOOBIG', 'the profile is larger than the server accepts in one write (MAX_BODY); nothing was saved')
  const said = data && typeof data.error === 'string' ? `: ${data.error.slice(0, 200)}` : ''
  throw fail('EAPI', `the openGym server answered ${res.status}${said}`, { status: res.status })
}
