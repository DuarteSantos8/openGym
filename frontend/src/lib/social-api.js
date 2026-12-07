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

/** Graded lifts and their catalogue ids, for names. Mirrors api/social/rank.js STANDARDS. */
export const LIFT_EX = {
  squat: '0043', bench: '0025', deadlift: '0032', press: '1162', row: '0027', frontSquat: '0042',
  incline: '0047', rdl: '0085', hipThrust: '1060', curl: '0031', dbBench: '0289', dbPress: '0405', dbCurl: '0294',
}
/** The muscles of the overall board. Mirrors api/social/rank.js BOARD. */
export const BOARD = ['chest', 'front-delts', 'lats', 'upper-back', 'biceps', 'triceps', 'lower-back', 'gluteal', 'quadriceps', 'hamstring']

/**
 * Leaderboard rows sorted for one board: 'overall', 'lift:<lift>', 'muscle:<muscle>' or 'week'.
 * Each row gets `value` and `place` (ties share a place). Rows with nothing on that board go last.
 */
export function boardRows(rows, board) {
  const valueOf = r => {
    if (board === 'overall') return r.overall?.score || 0
    if (board === 'week') return Number.isFinite(r.week) ? r.week : null
    const [kind, key] = String(board).split(':')
    if (kind === 'lift') return r.lifts?.[key] || 0
    if (kind === 'muscle') return r.muscles?.[key] || 0
    return 0
  }
  const out = (Array.isArray(rows) ? rows : []).map(r => ({ ...r, value: valueOf(r) }))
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
    default: return e?.message || t('That did not work. Try again in a moment.')
  }
}
