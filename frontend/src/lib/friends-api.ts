// Friends on the same server (docs/FRIENDS.md): client API helpers, code parsing, consent text,
// and pure routine cloning helper so a friend's routine can be copied into the user's own Plan.
import { api } from './api.js'
import { t } from './i18n.js'
import { uid, fmtNum, todayISO } from './format.ts'
import { convertWeight, convertStep, mapTargetWeights } from './units.js'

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

/** True when none of the friend categories are shared. */
export const friendSharesNothing = (scopes?: Partial<FriendScopes> | null): boolean =>
  FRIEND_CATEGORIES.every(c => !scopes || scopes[c] !== 'view')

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
  name?: string
  n?: string
  bp?: string
  m?: string
  eq?: string
  sm?: string[]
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
  notifications?: boolean
  defaults: FriendScopes
  consent: FriendConsent
  friends: FriendEntry[]
  incoming: FriendIncoming[]
  outgoing: FriendOutgoing[]
  blocks: FriendBlock[]
  codes: FriendCodeInfo[]
  today: string
}

const KUDOS_KINDS = ['fire', 'clap', 'muscle', 'trophy'] as const
export type KudosKind = (typeof KUDOS_KINDS)[number]

export interface KudosReaction {
  id: string
  fromId: string
  kind: KudosKind
  mine: boolean
  at: number
}

export interface CompareLiftPoint {
  d: string
  e1rm: number
}

export interface CompareLift {
  id: string
  me: { best: number; series: CompareLiftPoint[] }
  friend: { best: number; series: CompareLiftPoint[] }
}

export interface FriendCompareData {
  unit: string
  today: string
  shared: string[]
  friend: FriendPerson
  summary: {
    me: { streak: number; sessions30d: number; sessionsWeek: number; volume30d?: number; prs30d?: number } | null
    friend: { streak: number; sessions30d: number; sessionsWeek: number; volume30d?: number; prs30d?: number } | null
  }
  commonLifts: CompareLift[]
  customEx: FriendCustomEx[]
}

export type ChallengeMetric = 'sessions' | 'volume' | 'e1rm'

export interface FriendChallenge {
  id: string
  fromId: string
  toId: string
  peer: FriendPerson
  isSender: boolean
  metric: ChallengeMetric
  exId: string | null
  title: string
  startDate: string
  endDate: string
  status: 'pending' | 'active' | 'declined' | 'ended'
  myScore: number
  peerScore: number
  unit: string
  finished: boolean
  leader: 'me' | 'peer' | null
  customEx: FriendCustomEx[]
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
  notifications?: boolean
  defaults?: FriendScopes
}) => send('POST', '/api/friends/settings', patch)

export const getFriends = (today?: string): Promise<FriendsOverview> =>
  api('/api/friends' + (today ? `?today=${encodeURIComponent(today)}` : ''))

export const discoverFriends = (q?: string): Promise<{ users: FriendPerson[] }> =>
  api('/api/friends/discover' + (q && q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''))

export const makeFriendCode = (opts: { maxUses?: number; days?: number } = {}): Promise<FriendCodeCreated> =>
  send('POST', '/api/friends/codes', opts)

export const revokeFriendCode = (id: string) =>
  send('DELETE', `/api/friends/codes?id=${encodeURIComponent(id)}`, { id })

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

export const toggleFriendKudos = (body: {
  friendId: string
  workoutId: string
  kind: KudosKind
}): Promise<{ ok: boolean; active: boolean; workoutId: string; reactions: KudosReaction[] }> =>
  send('POST', '/api/friends/kudos', body)

export const getFriendCompare = (id: string, today?: string): Promise<FriendCompareData> => {
  const p = new URLSearchParams({ id })
  if (today) p.set('today', today)
  return api('/api/friends/compare?' + p.toString())
}

export const getFriendChallenges = (today?: string): Promise<{ challenges: FriendChallenge[]; today: string; unit: string }> =>
  api('/api/friends/challenges' + (today ? `?today=${encodeURIComponent(today)}` : ''))

export const createFriendChallenge = (body: {
  friendId: string
  metric: ChallengeMetric
  exId?: string | null
  title?: string
  startDate: string
  endDate: string
}, today: string = todayISO()) =>
  send('POST', `/api/friends/challenges?today=${encodeURIComponent(today)}`, body)

export const answerFriendChallenge = (id: string, accept: boolean, today: string = todayISO()) =>
  send('POST', `/api/friends/challenges/answer?today=${encodeURIComponent(today)}`, { id, accept })

export const cancelFriendChallenge = (id: string, today: string = todayISO()) =>
  send('POST', `/api/friends/challenges/cancel?today=${encodeURIComponent(today)}`, { id })

/** Pure helper: turns a `CompareLift` into multi-series `LineChart` props. */
export function buildCompareChartData(
  lift: CompareLift,
  myLabel: string,
  friendLabel: string,
  unit: string = '',
) {
  const toMs = (d: string) => Date.parse(d + 'T12:00:00Z')
  const myPts = (lift?.me?.series || []).map(p => ({ t: toMs(p.d), y: p.e1rm, d: p.d }))
  const peerPts = (lift?.friend?.series || []).map(p => ({ t: toMs(p.d), y: p.e1rm, d: p.d }))
  const allDates = [...new Set([...myPts.map(p => p.d), ...peerPts.map(p => p.d)])].sort()
  const myMap = new Map(myPts.map(p => [p.d, p.y]))
  const peerMap = new Map(peerPts.map(p => [p.d, p.y]))
  const suf = unit ? ` ${unit}` : ''
  const points = allDates.map(d => {
    const mv = myMap.get(d)
    const pv = peerMap.get(d)
    return {
      t: toMs(d),
      y: mv ?? pv ?? 0,
      d,
      note: [mv != null ? `${myLabel}: ${fmtNum(mv)}${suf}` : null, pv != null ? `${friendLabel}: ${fmtNum(pv)}${suf}` : null].filter(Boolean).join(' · '),
    }
  })
  return {
    points,
    series: [
      { points: myPts, color: 'var(--acc)', label: myLabel },
      { points: peerPts, color: 'var(--orange)', label: friendLabel },
    ],
  }
}

// Canonical consent text from api/consent.js, written inside t() so check-source-strings finds it.
const FRIEND_CONSENT =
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

export function friendError(e: { status?: number; code?: string; data?: { code?: string }; message?: string } | null | undefined): string {
  switch (e?.data?.code || e?.code) {
    case 'friends-off': return t('Friends are off on this server.')
    case 'friends-disabled': return t('Turn on Friends first.')
    case 'code-invalid': return t('That code is wrong, used up or expired.')
    case 'code-paused': return t('Too many wrong codes. Try again in a bit.')
    case 'self': return t('That is your own account.')
    case 'already-friends': return t('You are already friends.')
    case 'already-pending': return t('A request is already pending.')
    case 'consent-outdated': return t('The sharing text changed. Have a quick read and try again.')
    case 'nothing-shared': return t('Share at least one thing, or cancel.')
    case 'declined-cooldown': return t('That request was declined recently. Try again later.')
    case 'scope-required': return t('Both friends must share this category.')
    case 'too-many-challenges': return t('Too many active challenges. Finish or dismiss one first.')
    case 'duplicate-challenge': return t('That challenge already exists.')
    case 'bad-dates': return t('Those challenge dates are not valid.')
    case 'challenge-expired': return t('That challenge has already ended.')
    case 'too-many-blocks': return t('Your block list is full.')
    case 'no-challenge': return t('That challenge is no longer there.')
    case 'no-code': return t('That code is no longer there.')
    case 'cannot-accept-own': return t('Wait for your friend to accept.')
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
  const ensureCustom = (rawId: unknown): string | null => {
    const key = String(rawId)
    if (idMap.has(key)) return idMap.get(key)!
    const meta = customById.get(key)
    if (!meta) {
      // Built-in catalogue IDs (4-5 digits) stay as-is; unknown foreign custom IDs are skipped safely.
      return /^\d{4,5}$/.test(key) ? key : null
    }
    const label = String(meta.n || meta.name || '').trim().slice(0, 80)
    if (!label) return null
    const bp = meta.bp || (Array.isArray(meta.muscles) && meta.muscles[0] ? String(meta.muscles[0]) : '')
    const eq = meta.eq ?? meta.equip ?? ''
    const existing = S.customEx!.find(c => {
      const cname = String(c.n || c.name || '').trim().toLowerCase()
      if (cname !== label.toLowerCase()) return false
      if (bp && (c.bp || (Array.isArray(c.muscles) ? c.muscles[0] : '')) && String(c.bp || (c.muscles as string[])[0]) !== bp) return false
      const ceq = String(c.eq ?? c.equip ?? '')
      if (eq && ceq && ceq !== eq) return false
      return true
    })
    if (existing && existing.id != null) {
      const exId = String(existing.id)
      idMap.set(key, exId)
      return exId
    }
    const freshId = 'c_' + uid()
    S.customEx!.push({
      id: freshId,
      n: label,
      name: label,
      custom: true,
      ...(bp ? { bp } : {}),
      ...(meta.m ? { m: meta.m } : {}),
      eq,
      ...(Array.isArray(meta.sm) ? { sm: meta.sm.slice(0, 12) } : {}),
      ...(Array.isArray(meta.muscles) ? { muscles: meta.muscles.slice(0, 12) } : {}),
    })
    idMap.set(key, freshId)
    return freshId
  }

  const cloneValue = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(cloneValue)
    if (v && typeof v === 'object') {
      const o: Record<string, unknown> = {}
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) o[k] = cloneValue(val)
      return o
    }
    return v
  }

  const rawEx = Array.isArray(routine?.ex) ? routine.ex : []
  const clonedEx: Array<Record<string, unknown>> = []
  for (const item of rawEx as Array<Record<string, unknown>>) {
    const mappedId = ensureCustom(item.id)
    if (!mappedId) continue
    let next = cloneValue(item) as Record<string, unknown>
    next.id = mappedId
    delete next.note
    if (Array.isArray(next.subs)) {
      const mappedSubs: string[] = []
      for (const sid of next.subs) {
        const ms = ensureCustom(sid)
        if (ms && ms !== mappedId && !mappedSubs.includes(ms)) mappedSubs.push(ms)
      }
      if (mappedSubs.length) next.subs = mappedSubs
      else delete next.subs
    }
    if (next.subCfg && typeof next.subCfg === 'object' && !Array.isArray(next.subCfg)) {
      const mappedSubCfg: Record<string, unknown> = {}
      for (const [sid, cfg] of Object.entries(next.subCfg as Record<string, unknown>)) {
        const ms = ensureCustom(sid)
        if (!ms) continue
        let cleanCfg = cfg && typeof cfg === 'object' && !Array.isArray(cfg)
          ? { ...(cfg as Record<string, unknown>) }
          : cfg
        if (cleanCfg && typeof cleanCfg === 'object' && !Array.isArray(cleanCfg)) {
          delete (cleanCfg as Record<string, unknown>).note
          if (convert) {
            cleanCfg = mapTargetWeights(
              cleanCfg as Record<string, unknown>,
              (w: number) => (w > 0 ? convertWeight(w, srcUnit, toUnit) : w),
              undefined,
              (step: number) => (step > 0 ? convertStep(step, srcUnit, toUnit, 2) : step),
              { from: srcUnit, to: toUnit } as unknown as null,
            )
          }
        }
        mappedSubCfg[ms] = cleanCfg
      }
      if (Object.keys(mappedSubCfg).length) next.subCfg = mappedSubCfg
      else delete next.subCfg
    }
    if (convert) {
      next = mapTargetWeights(
        next,
        (w: number) => (w > 0 ? convertWeight(w, srcUnit, toUnit) : w),
        undefined,
        (step: number) => (step > 0 ? convertStep(step, srcUnit, toUnit, 2) : step),
        { from: srcUnit, to: toUnit } as unknown as null,
      ) as Record<string, unknown>
    }
    clonedEx.push(next)
  }

  const existingNames = new Set(
    S.routines.map(r => String(r?.name || '').trim().toLowerCase()),
  )
  const name = uniqueRoutineName(existingNames, String(routine?.name || ''))
  const newId = uid()
  const { _by, _edit, origin, note: _note, ...rest } = routine
  S.routines.push({
    ...rest,
    id: newId,
    name,
    ex: clonedEx,
  })
  return { id: newId, name }
}
