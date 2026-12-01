// Hayden's kit and your commendations (BadgeFit). Pure.
//
// Kit: each piece of Hayden's gear comes from one real milestone, in the order people reach them.
// The first comes with the first session, so a new member earns something on day one (an early,
// certain win); the next within a week (the habit forming); then a standard at the pass mark
// (competence); a month on plan; all six at the mark; the PCT passed; the Academy. Nothing is
// earned for opening the app, and nothing is ever taken back.
//
// Commendations: every real personal best, and the beep test's level clubs (the Level 7 club is
// every level 7 reached). Only logged results count.
import { stripesOf } from './road.js'
import { readiness, scoreOf, standardById, parseBeep, fmtResult, DEFAULT_BEEP_TARGET } from './standards.js'

export const KIT = [
  { id: 'headband', name: 'Headband', how: 'Your first session' },
  { id: 'whistle', name: 'Whistle', how: 'A full week on plan' },
  { id: 'bolt', name: 'Bolt', how: 'A standard at the pass mark' },
  { id: 'stripes', name: 'Stripes', how: 'Four weeks on plan' },
  { id: 'badge', name: 'Badge', how: 'All six at the pass mark' },
  { id: 'cap', name: 'Cap', how: 'You passed' },
  { id: 'medal', name: 'Medal', how: 'Your first Academy week' },
]

/** Every piece of kit with `got`: whether it has been earned (today: an ISO day). */
export function kitOf(S, today) {
  const P = S?.police || {}
  const ready = readiness(P.results || [], P.beepTarget || DEFAULT_BEEP_TARGET)
  // Passed is said once (the after-test question) and stays said, whatever the plan does next.
  const passed = P.afterTest === 'passed' || !!P.pctPassed || !!P.passedOn
  const stripes = stripesOf(S, today)
  const academyWeek = passed && P.track === 'academy' && (S?.workouts || []).some(w => w?.d && P.start && w.d >= P.start)
  const got = {
    headband: (S?.workouts || []).length > 0,
    whistle: stripes >= 1,
    bolt: ready.passed > 0,
    stripes: stripes >= 4,
    badge: ready.passed === ready.total,
    cap: passed,
    medal: !!academyWeek || !!P.academy,
  }
  return KIT.map(k => ({ ...k, got: !!got[k.id] }))
}

/** The gear Hayden wears: every piece earned. */
export const gearOf = (S, today) => kitOf(S, today).filter(k => k.got).map(k => k.id)

/** The kit earned by `after` that was not earned by `before` (both profiles), for the moment it lands. */
export function newKit(before, after, today) {
  const had = new Set(gearOf(before, today))
  return kitOf(after, today).filter(k => k.got && !had.has(k.id))
}

const BEEP_CLUB_FROM = 4

/**
 * Commendations, newest first: { id, kind: 'pb' | 'club', std, at, title, value }.
 * A personal best is an attempt better than every earlier one at that standard (the first
 * attempt is where you started, not a best). A club is the first time a beep level was reached.
 */
export function commendations(results) {
  const rows = [...(results || [])].filter(r => r?.at && scoreOf(r.id, r.v) != null)
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  const out = [], best = {}, clubs = new Set()
  for (const r of rows) {
    const std = standardById(r.id)
    if (!std) continue
    const s = scoreOf(r.id, r.v)
    if (best[r.id] != null && (std.better === 'lower' ? s < best[r.id] : s > best[r.id])) {
      out.push({ id: `pb:${r.id}:${r.at}`, kind: 'pb', std: r.id, at: r.at, title: `${shortName(r.id)} best`, value: fmtResult(r.id, r.v) })
    }
    if (best[r.id] == null || (std.better === 'lower' ? s < best[r.id] : s > best[r.id])) best[r.id] = s
    // One club for the highest new level a run reaches (7.2 first time: the Level 7 club).
    const b = r.id === 'beep' ? (typeof r.v === 'object' ? r.v : parseBeep(r.v)) : null
    if (b && b.level >= BEEP_CLUB_FROM && !clubs.has(b.level)) {
      for (let l = 1; l <= b.level; l++) clubs.add(l)
      out.push({ id: `club:${b.level}`, kind: 'club', std: 'beep', at: r.at, title: `Level ${b.level} club`, value: `Level ${b.level}` })
    }
  }
  return out.reverse()
}

const SHORT = { grip: 'Grip', bridge: 'Prone bridge', jump: 'Jump', pushups: 'Push-ups', illinois: 'Illinois run', beep: 'Beep test' }
export const shortName = id => SHORT[id] || standardById(id)?.name || id

const MOVE = {
  pushups: d => `${d > 0 ? '+' : ''}${d} push-up${Math.abs(d) === 1 ? '' : 's'}`,
  bridge: d => `${d > 0 ? '+' : ''}${d} s bridge`,
  jump: d => `${d > 0 ? '+' : ''}${d} cm jump`,
  grip: d => `${d > 0 ? '+' : ''}${d} kg grip`,
  illinois: d => `${Math.abs(Math.round(d * 10) / 10)} s ${d < 0 ? 'faster' : 'slower'} agility`,
  beep: d => `${d > 0 ? '+' : ''}${d} shuttle${Math.abs(d) === 1 ? '' : 's'} beep`,
}

/**
 * The last check: the latest day with results, and what moved on it against each standard's
 * attempt before. { at, moves: [{ id, better, text }] } or null with nothing logged. A weekly
 * check that shows what moved, not only where you stand.
 */
export function lastCheck(results) {
  const rows = (results || []).filter(r => r?.at && standardById(r.id) && scoreOf(r.id, r.v) != null)
  if (!rows.length) return null
  const at = rows.reduce((a, r) => (r.at > a ? r.at : a), '')
  const moves = []
  for (const r of rows.filter(x => x.at === at)) {
    const prev = rows.filter(x => x.id === r.id && x.at < at).sort((a, b) => (a.at < b.at ? -1 : 1)).at(-1)
    if (!prev) continue
    const d = Math.round((scoreOf(r.id, r.v) - scoreOf(prev.id, prev.v)) * 10) / 10
    if (!d) continue
    const better = standardById(r.id).better === 'lower' ? d < 0 : d > 0
    moves.push({ id: r.id, better, text: MOVE[r.id](d) })
  }
  return { at, moves }
}
