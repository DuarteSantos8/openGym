// Settings → API tokens (docs/API_TOKENS.md): the profile's side of /api/tokens, plus the pure
// helpers the page renders with. The categories mirror api/tokens.js TOKEN_CATEGORIES (a test
// compares the two, ids and most levels).
import { api, appBase } from './api.js'
import { t } from './i18n.js'
import { fmtDate, fmtClock } from './format.js'
import { categoryLabel, levelLabel } from './sharing-api.js'
import { assistantById } from './assistants.js'

export const TOKEN_CATEGORIES = [
  { id: 'workouts', max: 'apply' }, { id: 'plans', max: 'apply' }, { id: 'bodyweight', max: 'apply' },
  { id: 'measurements', max: 'apply' }, { id: 'notes', max: 'view' }, { id: 'settings', max: 'apply' },
]
export const TOKEN_DAYS = [7, 30, 90, 365, 0]
const LEVELS = ['off', 'view', 'apply']
const rank = lv => Math.max(0, LEVELS.indexOf(lv))

export const tokensOn = (config, user, demo) => !!config?.api_tokens && !!user && !demo
export const listTokens = () => api('/api/tokens')
export const createToken = ({ name, scopes, days }) => api('/api/tokens', { method: 'POST', body: JSON.stringify({ name, scopes, days }) })
export const revokeToken = id => api('/api/tokens/revoke', { method: 'POST', body: JSON.stringify(id ? { id } : {}) })

/** Where the MCP endpoint is: the address this page is served at plus /mcp. `remote` names
 *  another server instead. */
export function mcpAddress(remote = null, loc = typeof location !== 'undefined' ? location : null) {
  const base = remote?.base || ((loc?.origin || '') + appBase(loc))
  return String(base).replace(/\/+$/, '') + '/mcp'
}

/* ---- what a token may hold ------------------------------------------------------------------ */

/** Every category at the most it can reach: Change directly, Notes only See. The "Full access" choice. */
export const fullAccess = (categories = TOKEN_CATEGORIES) => Object.fromEntries(categories.map(c => [c.id, c.max]))

/** Whether `scopes` hold every one of `categories` at its most. */
export const isFullAccess = (scopes, categories = TOKEN_CATEGORIES) =>
  !!scopes && typeof scopes === 'object' && categories.length > 0 && categories.every(c => scopes[c.id] === c.max)

/** One level per category of `categories` and nothing else, each at most what it can reach (the
 *  server's own cleanTokenScopes). What a screen sends is what it showed: a word the screen had no
 *  row for is left out, never forwarded. */
export function completeScopes(scopes, categories = TOKEN_CATEGORIES) {
  const out = {}
  for (const c of categories) {
    const want = scopes && typeof scopes === 'object' && Object.hasOwn(scopes, c.id) && LEVELS.includes(scopes[c.id]) ? scopes[c.id] : 'off'
    out[c.id] = LEVELS[Math.min(rank(want), rank(c.max))]
  }
  return out
}

/** The categories a server sent with a request or a list ({ id, max }), keeping only well-formed
 *  ones; null when it sent none this app can use (an older server), so the app's own list stands in. */
export function knownCategories(list) {
  if (!Array.isArray(list)) return null
  const out = []
  for (const c of list) {
    if (!c || typeof c.id !== 'string' || !/^[a-z][A-Za-z0-9]{0,31}$/.test(c.id) || (c.max !== 'view' && c.max !== 'apply') || out.some(o => o.id === c.id)) continue
    out.push({ id: c.id, max: c.max })
  }
  return out.length ? out : null
}

// Settings is not as plain as Workouts, so the picker says what each level means there. The
// second note is the server's list of what a token may not change (api/settings-schema.js
// READ_ONLY_SETTINGS: the weight unit, the gyms).
const levelNote = (id, lv) => id !== 'settings' ? undefined
  : lv === 'view' ? t('Your preferences, like the rest timer, reminders and theme.')
    : lv === 'apply' ? t('Also changes your preferences, but not the weight unit or your gyms.') : undefined

/** The options of one category's picker: Off, See, and (where it can) Change directly. */
export const levelOptions = c => (c.max === 'apply' ? ['off', 'view', 'apply'] : ['off', 'view']).map(lv => {
  const subtitle = levelNote(c.id, lv)
  return subtitle ? { value: lv, label: levelLabel(lv), subtitle } : { value: lv, label: levelLabel(lv) }
})

/** What Full access allows, in one line, and what no token ever does (docs/API_TOKENS.md, "Never exposed"). */
export const fullAccessLine = () => t('This app can see and change your workouts, plans, body weight, measurements and settings, and see your notes. It can’t see photos, sign you in or make other tokens.')

/** "Sees: Workouts, Plans & routines. May change: Plans & routines" for a token's scopes. */
export function tokenLine(scopes, kind) {
  // The upload address (R14, components/ActivityInbox.jsx) holds no scope: it only drops files in.
  if (kind === 'inbox') return t('Can only send activity files')
  // The categories this app knows, in their order, then any other the token holds (a server newer
  // than this app): a token is never described as seeing less than it does.
  const held = scopes && typeof scopes === 'object' ? Object.keys(scopes) : []
  const ids = [...TOKEN_CATEGORIES.map(c => c.id), ...held.filter(id => !TOKEN_CATEGORIES.some(c => c.id === id))]
  const at = lv => ids.filter(id => (lv === 'view' ? scopes?.[id] === 'view' || scopes?.[id] === 'apply' : scopes?.[id] === lv)).map(id => categoryLabel(id)).join(', ')
  const parts = []
  const sees = at('view'), changes = at('apply')
  if (sees) parts.push(t('Sees: {0}', sees))
  if (changes) parts.push(t('May change: {0}', changes))
  return parts.join('. ') || t('Sees nothing right now')
}

/** When a token stops working, in words. */
export const endsLabel = (exp, now = Date.now()) => {
  if (!exp) return t('When you revoke it')
  const d = new Date(exp)
  const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  return fmtDate(iso, false, d.getFullYear() !== new Date(now).getFullYear())
}

/* ---- the activity log (api/token-activity.js, GET /api/tokens/activity) ---------------------- */

/** The profile's log: one token's lines with `id`, every token's without. Newest first, `limit` a
 *  page. `before` pages on: the `next` cursor of the page before, or its `nextBefore` time. */
export function listActivity(id, { limit, before } = {}) {
  const q = new URLSearchParams()
  if (id) q.set('id', id)
  if (limit != null) q.set('limit', String(limit))
  if (before != null) q.set('before', String(before))
  const s = q.toString()
  return api('/api/tokens/activity' + (s ? '?' + s : ''))
}

// The log names a setting or a part of the profile by its key in the document (restSec). Where the
// app has a word for it, that is shown; any other key is shown as it is.
const KEY_WORDS = {
  workouts: () => t('Workouts'), customEx: () => t('Exercises'), routines: () => t('Routines'), week: () => t('Week plan'),
  rotation: () => t('Rotation'), programmes: () => t('Programmes'), programme: () => t('Programme'), bodyweight: () => t('Body weight'),
  targetW: () => t('Target weight'), measurements: () => t('Measurements'), dayNotes: () => t('Day notes'), exNotes: () => t('Exercise notes'),
  activities: () => t('Activities'), gear: () => t('Gear'), vitals: () => t('Health'), sex: () => t('Sex'), activityLevel: () => t('Activity level'),
  restSec: () => t('Rest timer'), restPauseSec: () => t('Rest-pause'), warmupAuto: () => t('Warm-ups'), effort: () => t('Effort'),
  sound: () => t('Sound'), reminder: () => t('Reminders'), progDefault: () => t('Default progression'), weekStart: () => t('Week starts on'),
  lang: () => t('Language'), theme: () => t('Theme'), accent: () => t('Accent color'), body: () => t('Body diagram'), modules: () => t('Modules'),
  wdec: () => t('Weight decimals'), speedUnit: () => t('Speed unit'), keepAwake: () => t('Keep screen awake'),
}
export const keyLabel = key => (typeof key !== 'string' ? '' : Object.hasOwn(KEY_WORDS, key) ? KEY_WORDS[key]() : key)

/** The day and the clock of a line: "3 Nov · 20:51", with the year only when it is not this one. */
export function activityTime(ts, now = Date.now()) {
  if (!Number.isFinite(ts)) return ''
  const d = new Date(ts)
  const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  return fmtDate(iso, false, d.getFullYear() !== new Date(now).getFullYear()) + ' · ' + fmtClock(ts)
}

const KEYS_SHOWN = 3

/** One line of the log as the pieces a row shows: what happened (`title`), when, whose, the MCP tool,
 *  what a new token was allowed (`scopes`), up to three keys by name (`keys`) and how many more
 *  there were (`more`), and how many times a refusal came (`count`, 0 for once). */
export function activityInfo(e, { now = Date.now() } = {}) {
  const x = e && typeof e === 'object' ? e : {}
  const ev = typeof x.ev === 'string' ? x.ev : ''
  const labels = ev === 'refused' ? (x.key != null ? [keyLabel(String(x.key))] : []) : (Array.isArray(x.keys) ? x.keys : []).map(keyLabel).filter(Boolean)
  const moreOnServer = ev !== 'refused' && Number.isInteger(x.more) && x.more > 0 ? x.more : 0
  const categories = (Array.isArray(x.categories) ? x.categories : []).filter(c => typeof c === 'string').map(c => categoryLabel(c))
  const title = ev === 'create' ? t('Made')
    : ev === 'revoke' ? t('Ended')
      : ev === 'refused' ? t('Refused')
        : ev === 'write' ? t('Changed {0}', (categories.length ? categories : labels.slice(0, KEYS_SHOWN)).join(', ')).trim()
          : ev
  return {
    title,
    time: activityTime(x.ts, now),
    who: assistantById(x.assistant)?.name || (typeof x.tokenName === 'string' ? x.tokenName : ''),
    tool: typeof x.tool === 'string' && x.tool ? x.tool : undefined,
    scopes: ev === 'create' && x.scopes && typeof x.scopes === 'object' ? tokenLine(x.scopes) : undefined,
    keys: labels.slice(0, KEYS_SHOWN),
    more: Math.max(0, labels.length - KEYS_SHOWN) + moreOnServer,
    count: ev === 'refused' && Number.isInteger(x.n) && x.n > 1 ? x.n : 0,
  }
}

// The calendar feed (api/integrations/calendar.js, docs/CALENDAR.md): a private ICS address of the
// plan, made of a token of its own kind. Settings → Integrations → Calendar feed.
export const getCalendar = () => api('/api/calendar')
export const setCalendar = ({ done, renew = false }) => api('/api/calendar', { method: 'POST', body: JSON.stringify({ done: !!done, ...(renew ? { renew: true } : {}) }) })
export const stopCalendar = () => api('/api/calendar/revoke', { method: 'POST', body: '{}' })
/** The address a calendar app opens straight away: the same feed as webcal://. */
export const webcalUrl = url => String(url || '').replace(/^https?:\/\//, 'webcal://')
