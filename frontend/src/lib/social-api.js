// Friends on this server and strength ranks (docs/SOCIAL.md). Only a signed-in profile on a server
// whose config carries `social` (SOCIAL=on) ever gets here: guests and phones on their own never
// call any of it. The ranks themselves are worked out on the server (api/social/rank.js), so a
// friend's rank or a board place is never a number a device sent; this file only asks and words.
import { api } from './api.js'
import { t } from './i18n.js'
import { isOn } from './modules.js'

const send = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body || {}) })

export const socialOn = (config, user) => !!user && !user.guest && !!config?.social?.on
/** Whether the bottom bar's last tab is Friends instead of Exercises: the server has it and the module is on.
 *  The exercise library then opens from Stats. */
export const socialTab = (config, user, S) => socialOn(config, user) && isOn(S, 'social')

export const getSocial = () => api('/api/social')
export const newFriendCode = () => send('/api/social/code')
export const requestFriend = code => send('/api/social/request', { code })
export const acceptFriend = id => send('/api/social/accept', { id })
export const declineFriend = id => send('/api/social/decline', { id })
export const removeFriend = id => send('/api/social/remove', { id })
export const setFriendShare = (id, share) => send('/api/social/share', { id, share })
export const getRanks = () => api('/api/social/ranks')
export const getFriend = id => api('/api/social/friend?id=' + encodeURIComponent(id))
export const getLeaderboard = () => api('/api/social/leaderboard')
export const getFeed = () => api('/api/social/feed')
/** Bumps and comments on a workout, named by `owner` ('me' or the friendship id) and `workout` (its key in the feed). */
export const reactTo = (owner, workout, on) => send('/api/social/react', { owner, workout, on })
export const getComments = (owner, workout) => api('/api/social/comments?owner=' + encodeURIComponent(owner) + '&workout=' + encodeURIComponent(workout))
export const addComment = (owner, workout, text) => send('/api/social/comment', { owner, workout, text })
export const deleteComment = (owner, workout, id) => send('/api/social/comment/delete', { owner, workout, id })

/** Nine tiers in order, with their colour. Mirrors api/social/rank.js TIERS. */
export const TIERS = [
  { id: 'iron', min: 1, color: '#8a8f98' },
  { id: 'bronze', min: 200, color: '#b0773f' },
  { id: 'silver', min: 300, color: '#a9b4c2' },
  { id: 'gold', min: 400, color: '#e0b53a' },
  { id: 'platinum', min: 500, color: '#4fc3c9' },
  { id: 'diamond', min: 600, color: '#5b8cff' },
  { id: 'master', min: 700, color: '#a35bff' },
  { id: 'grandmaster', min: 800, color: '#ff5b8a' },
  { id: 'legend', min: 900, color: '#ff8a1f' },
]
const TIER = Object.fromEntries(TIERS.map(x => [x.id, x]))
export const tierColor = id => TIER[id]?.color || 'var(--grey)'
export const tierName = id => ({
  iron: t('Iron'), bronze: t('Bronze'), silver: t('Silver'), gold: t('Gold'), platinum: t('Platinum'),
  diamond: t('Diamond'), master: t('Master'), grandmaster: t('Grandmaster'), legend: t('Legend'),
}[id] || t('Unranked'))

/** The tier id of a score, or null for 0 (unranked). Mirrors api/social/rank.js tierOf. */
export function tierOf(score) {
  if (!(score >= 1)) return null
  let id = TIERS[0].id
  for (const x of TIERS) if (score >= x.min) id = x.id
  return id
}

/** How far a score is through its tier, 0 to 1, and the points to the next one (null at Legend). */
export function tierProgress(score) {
  const s = Number(score) || 0
  if (s < 1) return { frac: 0, toNext: 1, next: TIERS[0].id }
  let i = 0
  for (let k = 0; k < TIERS.length; k++) if (s >= TIERS[k].min) i = k
  const lo = TIERS[i].min, hi = TIERS[i + 1]?.min ?? 1001
  return { frac: Math.min(1, (s - lo) / (hi - lo)), toNext: TIERS[i + 1] ? hi - s : null, next: TIERS[i + 1]?.id || null }
}

/**
 * The step inside a tier, 1 to 3 (shown I, II, III), each a third of the tier's points. Null when
 * unranked. Iron runs 1 to 199, so its steps are wider than the others'.
 */
export function tierStep(score) {
  const s = Number(score) || 0
  if (s < 1) return null
  let i = 0
  for (let k = 0; k < TIERS.length; k++) if (s >= TIERS[k].min) i = k
  const lo = TIERS[i].min, hi = TIERS[i + 1]?.min ?? 1001
  return Math.min(3, 1 + Math.floor(((s - lo) * 3) / (hi - lo)))
}
const ROMAN = ['', 'I', 'II', 'III']
/** "Gold II", or "Unranked". */
export const tierLabel = score => {
  const id = tierOf(score)
  return id ? tierName(id) + ' ' + ROMAN[tierStep(score)] : tierName(null)
}

/**
 * The muscle groups of the ranks screen, each with the muscles exercises rank (api/social/rank.js:
 * every catalogue exercise ranks the muscles the app's muscle map gives it).
 */
export const GROUPS = [
  { id: 'chest', name: () => t('Chest'), muscles: ['chest'] },
  { id: 'shoulders', name: () => t('Shoulders'), muscles: ['front-delts', 'side-delts', 'rear-delts', 'trapezius'] },
  { id: 'back', name: () => t('Back'), muscles: ['lats', 'upper-back', 'lower-back'] },
  { id: 'arms', name: () => t('Arms'), muscles: ['biceps', 'triceps', 'forearm'] },
  { id: 'core', name: () => t('Core'), muscles: ['abs', 'obliques'] },
  { id: 'legs', name: () => t('Legs'), muscles: ['quadriceps', 'hamstring', 'gluteal', 'adductors', 'calves'] },
]

/**
 * Ranks rolled up per group from the `muscles` rows of a ranks answer. A group's score is the
 * average of its muscles, an unranked one counting 0 (the way the overall rank counts the board),
 * so one strong lift does not make a whole group Gold. Rows keep the GROUPS order.
 */
export function muscleGroups(muscles) {
  const by = Object.fromEntries((Array.isArray(muscles) ? muscles : []).map(m => [m.muscle, m.score || 0]))
  return GROUPS.map(g => {
    const rows = g.muscles.map(m => ({ muscle: m, score: by[m] || 0, tier: tierOf(by[m] || 0) }))
    const ranked = rows.some(r => r.score > 0)
    const score = ranked ? Math.max(1, Math.round(rows.reduce((a, r) => a + r.score, 0) / rows.length)) : 0
    return { id: g.id, name: g.name, score, tier: tierOf(score), muscles: rows }
  })
}

/** Each ranked muscle in its tier's colour, for BodyMap `fills`. */
export const tierFills = muscles => Object.fromEntries((Array.isArray(muscles) ? muscles : [])
  .filter(m => m.score > 0).map(m => [m.muscle, tierColor(m.tier || tierOf(m.score))]))

/**
 * The exercises on a leaderboard answer, most people first, for the Lift board's menu:
 * `[{ id, name? }]` (`name` for someone's own exercise, which the app's catalogue does not know).
 */
export function boardLifts(rows) {
  const count = {}, names = {}
  for (const r of Array.isArray(rows) ? rows : []) {
    for (const id of Object.keys(r?.lifts || {})) count[id] = (count[id] || 0) + 1
    Object.assign(names, r?.names || {})
  }
  return Object.keys(count).sort((a, b) => count[b] - count[a] || a.localeCompare(b))
    .map(id => (names[id] ? { id, name: names[id] } : { id }))
}
/** The muscles of the overall board. Mirrors api/social/rank.js BOARD. */
export const BOARD = ['chest', 'front-delts', 'lats', 'upper-back', 'biceps', 'triceps', 'lower-back', 'gluteal', 'quadriceps', 'hamstring']

/**
 * Leaderboard rows sorted for one board: 'overall', 'cardio', 'lift:<exercise id>', 'muscle:<muscle>', 'week'
 * (sessions) or 'points' (effort points this week).
 * Each row gets `value` and `place` (ties share a place). Rows with nothing on that board go last.
 */
export function boardRows(rows, board) {
  const valueOf = r => {
    if (board === 'overall') return r.overall?.score || 0
    if (board === 'cardio') return r.cardio?.score || 0
    if (board === 'week') return Number.isFinite(r.week) ? r.week : null
    if (board === 'points') return Number.isFinite(r.points) ? r.points : null
    const [kind, key] = String(board).split(':')
    if (kind === 'lift') return r.lifts?.[key] || 0
    if (kind === 'muscle') return r.muscles?.[key] || 0
    return 0
  }
  // A friend who shares workouts but not ranks is only on the points and week boards.
  const showing = board === 'week' || board === 'points' ? () => true : r => r.ranked !== false
  const out = (Array.isArray(rows) ? rows : []).filter(showing).map(r => ({ ...r, value: valueOf(r) }))
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || (a.me ? -1 : b.me ? 1 : 0) || String(a.name).localeCompare(String(b.name)))
  let place = 0, last = null
  out.forEach((r, i) => { if (r.value !== last) { place = i + 1; last = r.value } r.place = r.value ? place : null })
  return out
}

/** A refusal from these routes, in the app's words. */
export function socialError(e) {
  switch (e?.code || e?.data?.code) {
    case 'social-off': return t('Friends are off on this server.')
    case 'unknown-code': return t('Nobody on this server has that code.')
    case 'own-code': return t('That is your own code.')
    case 'already-friends': return t('You are friends already.')
    case 'already-asked': return t('You asked already. Now they need to accept.')
    case 'too-many': return t('That is the limit for now.')
    case 'not-found': return t('That friend is not on your list any more.')
    case 'rate-limited': return t('That did not work. Try again in a moment.')
    case 'too-long': return t('That is a bit long. Keep it to 280 characters.')
    case 'empty': return t('Write something first.')
    case 'not-yours': return t('Only who wrote it, or whose workout it is, can delete it.')
    default: return e?.message || t('That did not work. Try again in a moment.')
  }
}
