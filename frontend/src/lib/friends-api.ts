// Friends on the same server (docs/FRIENDS.md): client API helpers, code parsing, consent text,
// and pure routine cloning helper so a friend's routine can be copied into the user's own Plan.
import { api } from './api.js'
import { t } from './i18n.js'
import { uid } from './format.ts'
import { convertWeight, convertStep } from './units.js'

export const FRIEND_CATEGORIES = ['metrics', 'plans', 'workouts', 'bodyweight'] as const
export type FriendCategory = (typeof FRIEND_CATEGORIES)[number]
export type FriendLevel = 'off' | 'view'
export type FriendScopes = Record<FriendCategory, FriendLevel>

export const FRIEND_DEFAULTS: FriendScopes = {
  metrics: 'view',
  plans: 'view',
  workouts: 'view',
  bodyweight: 'off',
}

export interface FriendConsent {
  kind: string
  v: number
  hash: string
  text: string
}

export interface FriendPerson {
  id: string
  name: string
}

export interface FriendCustomEx {
  id: string
  name: string
  muscles?: string[]
  equip?: string
}

export interface FriendSummary {
  shares?: string[]
  flags?: Array<{ kind: string; n?: number; days?: string[] | number; ex?: string[]; delta?: number }>
  lastWorkout?: string | null
  streak?: number
  week?: { done: number; planned: number }
  perWeek?: number
  idleDays?: number | null
  weight?: { last: number; d: string; delta: number | null; days: number }
  unit?: string
}

export interface FriendEntry {
  id: string
  friend: FriendPerson
  since: number
  myScopes: FriendScopes
  theirScopes: FriendScopes
  summary: FriendSummary
  customEx?: FriendCustomEx[]
}

export interface FriendIncoming {
  id: string
  friend: FriendPerson
  created: number
}

export interface FriendOutgoing {
  id: string
  friend: FriendPerson
  myScopes: FriendScopes
  created: number
}

export interface FriendBlock {
  user: FriendPerson
  at: number
}

export interface FriendCodeInfo {
  id: string
  uses: number
  maxUses: number
  expires: number
  created: number
}

export interface FriendsOverview {
  enabled: boolean
  discoverable: boolean
  defaults: FriendScopes
  consent: FriendConsent
  friends: FriendEntry[]
  incoming: FriendIncoming[]
  outgoing: FriendOutgoing[]
  blocks: FriendBlock[]
  codes: FriendCodeInfo[]
  today: string
}

export interface FriendCodePreview {
  user: FriendPerson
  expires: number
  defaults: FriendScopes
  consent: FriendConsent
}

export interface FriendCodeCreated {
  id: string
  code: string
  link: string
  maxUses: number
  expires: number
}

const send = (method: string, path: string, body?: unknown) =>
  api(path, { method, body: JSON.stringify(body || {}) })

/** True when the server runs FRIENDS=on and this is a signed-in non-guest session. */
export const friendsOn = (
  config: { friends?: { on?: boolean } } | null | undefined,
  user: { id?: string; guest?: boolean } | null | undefined,
): boolean => !!user && !user.guest && !!config?.friends?.on

/** Extract a normalized `FR-XXXXX-XXXXX` code from raw input, a scanned QR payload, or a link URL. */
export function extractFriendCode(raw: string | null | undefined): string | null {
  let s = String(raw || '').trim()
  if (!s) return null
  if (/[?#]/.test(s) || /^https?:\/\//i.test(s)) {
    const m = /[?&#]code=([^&#]+)/i.exec(s)
    if (m?.[1]) {
      try { s = decodeURIComponent(m[1]) } catch { s = m[1] }
    }
  }
  const clean = s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^FR(?=[A-Z0-9]{10}$)/, '')
  if (!/^[A-Z0-9]{10}$/.test(clean)) return null
  return `FR-${clean.slice(0, 5)}-${clean.slice(5)}`
}

export const getFriendsSettings = () => api('/api/friends/settings')
export const saveFriendsSettings = (patch: {
  enabled?: boolean
  discoverable?: boolean
  defaults?: FriendScopes
}) => send('POST', '/api/friends/settings', patch)

export const getFriends = (today?: string): Promise<FriendsOverview> =>
  api('/api/friends' + (today ? `?today=${encodeURIComponent(today)}` : ''))

export const discoverFriends = (q?: string): Promise<{ users: FriendPerson[] }> =>
  api('/api/friends/discover' + (q && q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''))

export const makeFriendCode = (opts: { maxUses?: number; days?: number } = {}): Promise<FriendCodeCreated> =>
  send('POST', '/api/friends/codes', opts)

export const revokeFriendCode = (id: string) =>
  send('DELETE', '/api/friends/codes', { id })

export const lookupFriendCode = (code: string): Promise<FriendCodePreview> =>
  send('POST', '/api/friends/code/lookup', { code })

export const sendFriendRequest = (body: {
  code?: string
  userId?: string
  scopes: FriendScopes
  consent: FriendConsent
  lang?: string
}) => send('POST', '/api/friends/request', body)

export const answerFriendRequest = (body: {
  id: string
  accept: boolean
  scopes?: FriendScopes
  consent?: FriendConsent
  lang?: string
}) => send('POST', '/api/friends/request/answer', body)

export const updateFriendScopes = (body: {
  id: string
  scopes: FriendScopes
  consent: FriendConsent
  lang?: string
}) => send('POST', '/api/friends/scopes', body)

export const removeFriend = (id: string) => send('POST', '/api/friends/remove', { id })
export const blockFriend = (userId: string) => send('POST', '/api/friends/block', { userId })
export const unblockFriend = (userId: string) => send('POST', '/api/friends/unblock', { userId })

export const getFriendProfile = (id: string, opts: { today?: string; before?: string; limit?: number } = {}) => {
  const p = new URLSearchParams({ id })
  if (opts.today) p.set('today', opts.today)
  if (opts.before) p.set('before', opts.before)
  if (opts.limit) p.set('limit', String(opts.limit))
  return api('/api/friends/profile?' + p.toString())
}

export const getFriendPreview = (id: string, today?: string) => {
  const p = new URLSearchParams({ id })
  if (today) p.set('today', today)
  return api('/api/friends/preview?' + p.toString())
}

// Canonical consent text from api/consent.js, written inside t() so check-source-strings finds it.
export const FRIEND_CONSENT =
  'You are letting this friend see the categories marked here, read only. They can never change your data. You can change what you share or remove them any time, and it stops working the moment you do.'

export const friendConsentWords = (consent?: FriendConsent | null): string =>
  consent && consent.text && consent.text !== FRIEND_CONSENT
    ? consent.text
    : t('You are letting this friend see the categories marked here, read only. They can never change your data. You can change what you share or remove them any time, and it stops working the moment you do.')

export const friendCategoryLabel = (id: string): string => ({
  metrics: t('Key numbers'),
  plans: t('Plans & routines'),
  workouts: t('Workouts'),
  bodyweight: t('Body weight'),
}[id] || id)

export function friendError(e: { code?: string; message?: string } | null | undefined): string {
  switch (e?.code) {
    case 'friends-off': return t('Friends are off on this server.')
    case 'friends-disabled': return t('Turn on Friends first.')
    case 'code-invalid': return t('That code is wrong, used up or expired.')
    case 'code-paused': return t('Too many wrong codes. Try again in a bit.')
    case 'self': return t('That is your own account.')
    case 'already-friends': return t('You are already friends.')
    case 'already-pending': return t('A request is already pending.')
    case 'consent-outdated': return t('The sharing text changed. Have a quick read and try again.')
    case 'not-found':
    case 'no-friendship':
    case 'no-request': return t('That friend or request is no longer there.')
    case 'rate-limited': return t('Easy there. Try again in a few minutes.')
  }
  return e?.message || t('That did not work. Try again in a moment.')
}

function uniqueRoutineName(existingNames: Set<string>, base: string): string {
  const clean = (base || t('Routine')).trim() || t('Routine')
  if (!existingNames.has(clean.toLowerCase())) return clean
  let n = 2
  while (existingNames.has(`${clean} (${n})`.toLowerCase())) n++
  return `${clean} (${n})`
}

/**
 * Pure helper: clones a friend's routine (and any custom exercises it references) into `S`.
 * Mutates the draft state `S` (matching Zustand `update(s => ...)`), gives fresh IDs, converts
 * loads if the friend uses a different unit, and avoids name collisions. Returns the new routine name.
 */
export function copyFriendRoutineToState(
  S: {
    unit?: string
    routines?: Array<Record<string, unknown>>
    customEx?: Array<Record<string, unknown>>
  },
  routine: Record<string, unknown>,
  customEx: FriendCustomEx[] = [],
  fromUnit: string = 'kg',
): { id: string; name: string } {
  if (!Array.isArray(S.routines)) S.routines = []
  if (!Array.isArray(S.customEx)) S.customEx = []
  const toUnit = S.unit === 'lb' ? 'lb' : 'kg'
  const srcUnit = fromUnit === 'lb' ? 'lb' : 'kg'
  const convert = srcUnit !== toUnit

  const customById = new Map<string, FriendCustomEx>()
  for (const c of customEx || []) if (c && c.id != null) customById.set(String(c.id), c)

  const idMap = new Map<string, string>()
  const ensureCustom = (rawId: unknown): string => {
    const key = String(rawId)
    if (idMap.has(key)) return idMap.get(key)!
    const meta = customById.get(key)
    if (!meta) return key
    const existing = S.customEx!.find(
      c => String(c.name || '').trim().toLowerCase() === String(meta.name || '').trim().toLowerCase(),
    )
    if (existing && existing.id != null) {
      const exId = String(existing.id)
      idMap.set(key, exId)
      return exId
    }
    const freshId = 'c_' + uid()
    S.customEx!.push({
      id: freshId,
      name: String(meta.name || '').slice(0, 80),
      ...(Array.isArray(meta.muscles) ? { muscles: meta.muscles.slice(0, 12) } : {}),
      ...(meta.equip ? { equip: meta.equip } : {}),
    })
    idMap.set(key, freshId)
    return freshId
  }

  const rawEx = Array.isArray(routine?.ex) ? routine.ex : []
  const clonedEx = rawEx.map((item: Record<string, unknown>) => {
    const next: Record<string, unknown> = { ...item, id: ensureCustom(item.id) }
    if (convert) {
      if (typeof next.weight === 'number' && next.weight > 0) {
        next.weight = convertWeight(next.weight, srcUnit, toUnit)
      }
      if (typeof next.inc === 'number' && next.inc > 0 && next.mode !== 'time') {
        next.inc = convertStep(next.inc, srcUnit, toUnit, 2)
      }
      if (Array.isArray(next.pyramidWeight)) {
        next.pyramidWeight = next.pyramidWeight.map((w: unknown) =>
          typeof w === 'number' && w > 0 ? convertWeight(w, srcUnit, toUnit) : w,
        )
      }
    }
    return next
  })

  const existingNames = new Set(
    S.routines.map(r => String(r?.name || '').trim().toLowerCase()),
  )
  const name = uniqueRoutineName(existingNames, String(routine?.name || ''))
  const newId = uid()
  const { _by, _edit, origin, ...rest } = routine
  S.routines.push({
    ...rest,
    id: newId,
    name,
    ex: clonedEx,
  })
  return { id: newId, name }
}
