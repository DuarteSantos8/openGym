// How the sync push (PUT /api/data) carries the profile, and what to try when something in front of
// the server refuses it (#1947).
//
//   gzip  JSON, gzipped, `Content-Encoding: gzip` (the server says `gzip_body` in /api/config, #1489)
//   json  JSON as it is: what every server has always taken
//   raw   the same JSON text sent as application/octet-stream (the server says `raw_body`)
//
// Why there is a third one: a web application firewall reads a body that says application/json by
// flattening it, every number of every set an "argument" of its own, and CrowdSec refuses a request
// with more of those than its limit ("protocol error: too_many_args"). A training log has thousands,
// so it is refused gzipped (CrowdSec unzips first) and plain alike. A body that does not claim to
// be JSON is not taken apart. It is still a type no form and no simple cross-site request can send,
// and the server's session and origin checks are the same for all three.
export type PushForm = 'gzip' | 'json' | 'raw'

type Failure = { status?: number | null; code?: string; data?: { error?: unknown } | null } | null | undefined
type Caps = { gzip_body?: unknown; raw_body?: unknown } | null | undefined
type Store = Pick<Storage, 'getItem' | 'setItem'> | undefined

export const PUSH_FORM_KEY = 'gym_push_form'
// The form that got through is remembered: each refused try is a strike with the firewall, which
// may ban the address after a few. Not for good, since gzip is a tenth of the bytes. After a
// refusal that was read, a week; after one that was only guessed from silence, a day.
export const REFUSED_MS = 7 * 86400000
export const SILENT_MS = 86400000
// Every form refused: how long until they are all tried again.
export const RETRY_FORMS_MS = 3600000

/** The forms to try with this server, first to last, from the one known to get through on. */
export function pushForms (config: Caps, from: PushForm | null = null): PushForm[] {
  const all: PushForm[] = [...(config?.gzip_body ? ['gzip' as const] : []), 'json', ...(config?.raw_body ? ['raw' as const] : [])]
  const i = from ? all.indexOf(from) : 0
  return i > 0 ? all.slice(i) : all
}

/** What api() is called with for one form. */
export function pushInit (form: PushForm, body: string) {
  return {
    method: 'PUT', body,
    ...(form === 'gzip' ? { gzip: true } : {}),
    ...(form === 'raw' ? { headers: { 'Content-Type': 'application/octet-stream' } } : {}),
  }
}

// What firewalls and proxies answer a request they do not like with. Not 401 or 407 (a sign-in),
// 413 (too large in every form) or 429.
const FIREWALL = new Set([400, 403, 405, 406, 411, 415, 418, 501])

/**
 * Whether a failed push may get through in another form: 'refused' when an answer says so,
 * 'silent' when none could be read (a firewall that drops the request, or whose own page carries no
 * CORS header, which a phone's WebView cannot tell from no network), null for anything else.
 */
export function formRefused (e: Failure, form: PushForm): 'refused' | 'silent' | null {
  if (!e) return null
  if (e.status == null) return e.code ? null : 'silent'   // a timeout has its code: slow is not refused
  if (typeof e.data?.error === 'string') {
    // openGym's own words. An older server reads the gzip bytes as JSON (`invalid json`), a proxy
    // that broke them on the way gets `invalid gzip`, 415 is a form the server does not take.
    if (e.status === 415) return form === 'json' ? null : 'refused'
    return form === 'gzip' && e.status === 400 && /^invalid (json|gzip)$/.test(e.data.error) ? 'refused' : null
  }
  return FIREWALL.has(e.status) ? 'refused' : null
}

/** The form remembered for this server, or null. */
export function rememberedForm (server: string, now = Date.now(), storage: Store = globalThis.localStorage): PushForm | null {
  try {
    const v = JSON.parse(storage?.getItem(PUSH_FORM_KEY) || 'null')
    return v && v.server === server && (v.form === 'json' || v.form === 'raw') && v.until > now && v.until <= now + REFUSED_MS ? v.form : null
  } catch { return null }
}

export function rememberForm (server: string, form: PushForm, ms: number, now = Date.now(), storage: Store = globalThis.localStorage): void {
  try { storage?.setItem(PUSH_FORM_KEY, JSON.stringify({ server, form, until: now + ms })) } catch { /* asked again next time */ }
}

/** The remembered form was refused too: the next push starts from the first one again. */
export function forgetForm (server: string, storage: Pick<Storage, 'getItem' | 'removeItem'> | undefined = globalThis.localStorage): void {
  try { if (JSON.parse(storage?.getItem(PUSH_FORM_KEY) || 'null')?.server === server) storage?.removeItem(PUSH_FORM_KEY) } catch { /* it runs out by itself */ }
}
