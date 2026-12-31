// Favourite exercises (issue #6): a personal shortlist that floats to the top of the picker,
// the Library and the muscle explorer so building a routine takes fewer scrolls.
//
// Stored as a flat id list in synced state (S.favEx) — catalogue or custom ids alike. It is
// personal, so it stays out of shared plan bundles (lib/plan-share.js) on purpose. Profiles
// written before the field existed simply have no list, hence every reader tolerates undefined.

import { CATALOGUE, browseScore, isBuiltinEx } from './exercises.ts'
import { dateLocale, exerciseNameFor, getLang, getWordsVersion } from './i18n-core.ts'

export const favIds = S => (Array.isArray(S?.favEx) ? S.favEx : [])

export const isFav = (S, id) => favIds(S).includes(id)

/** Flip one exercise in a state draft. Returns true when it is a favourite afterwards. */
export function toggleFav(s, id) {
  const list = favIds(s)
  const on = !list.includes(id)
  s.favEx = on ? [...list, id] : list.filter(x => x !== id)
  return on
}

/**
 * Favourites first, everything else after — both halves keep the order they came in, so a
 * list that is already sorted by name (or by usage) stays that way within each half.
 */
export function sortFavouritesFirst(list, S) {
  const fav = favIds(S)
  if (!fav.length) return list
  const set = new Set(fav)
  return [...list.filter(e => set.has(e.id)), ...list.filter(e => !set.has(e.id))]
}

/**
 * A search's results the way a person scans them: favourites, then the exercises they have
 * already logged or planned (`usage`: id -> count, the picker's "Chosen"), then the rest. Each
 * group keeps the search's own order. Someone who imported years of history types "press" and
 * wants their press on top, not the best name match among 5,000.
 */
export function sortYoursFirst(list, S, usage) {
  const fav = new Set(favIds(S))
  const group = e => (fav.has(e.id) ? 0 : usage?.[e.id] ? 1 : 2)
  if (!fav.size && !list.some(e => usage?.[e.id])) return list
  return [0, 1, 2].flatMap(g => list.filter(e => group(e) === g))
}

// Where each catalogue exercise stands from A to Z in the reader's language: the catalogue itself is
// sorted by its English names. Worked out once per language.
let azRank = null, azVersion = -1
function azOf(id) {
  if (getLang() === 'en') return 0
  if (azVersion !== getWordsVersion()) {
    const { compare } = new Intl.Collator(dateLocale())
    // Roughly sorted by plain character order first: the language's own comparison is slow, and on a
    // list that is nearly in order it is asked far less often.
    const names = CATALOGUE.map(e => { const name = exerciseNameFor(e); return { id: e.id, name, key: name.toLowerCase() } })
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .sort((a, b) => compare(a.name, b.name))
    azRank = new Map(names.map((x, i) => [x.id, i]))
    azVersion = getWordsVersion()
  }
  return azRank.get(id) ?? 0
}

/**
 * A list nobody has searched, so that it opens on something you know and not on "1 2 stick drill":
 * favourites, then what you logged or planned (the most used first), then your own exercises,
 * then the everyday lifts and machines, then the rest from A to Z. `weightOf` (By muscle) says how
 * hard an exercise works the chosen muscles; those that train them most lead within each part.
 */
export function sortForBrowsing(list, S, usage, weightOf = null) {
  const fav = new Set(favIds(S))
  const parts = { fav: [], used: [], own: [], everyday: [], rest: [] }
  // In English and not by muscle the thousands of the last part are in their order already.
  const inOrder = getLang() === 'en' && !weightOf, rest = []
  const put = (part, e, score) => part.push({ e, w: weightOf ? weightOf(e) : 0, az: azOf(e.id), score })
  for (const e of list) {
    let score
    if (fav.has(e.id)) put(parts.fav, e, 0)
    else if (usage?.[e.id]) put(parts.used, e, usage[e.id])
    else if (!isBuiltinEx(e)) put(parts.own, e, 0)
    else if ((score = browseScore(e)) >= 8) put(parts.everyday, e, score)
    else if (inOrder) rest.push(e)
    else put(parts.rest, e, 0)
  }
  // Each part is sorted on its own (the sort keeps equals in the order they came in, A to Z).
  return Object.values(parts).flatMap(part => part.sort((a, b) => b.w - a.w || b.score - a.score || a.az - b.az).map(x => x.e)).concat(rest)
}

/** How often each exercise sits in a routine or a logged workout: id -> count. */
export function usageOf(S) {
  const u = {}
  for (const r of S?.routines || []) for (const e of r.ex || []) u[e.id] = (u[e.id] || 0) + 1
  for (const w of S?.workouts || []) for (const e of w.entries || []) u[e.id] = (u[e.id] || 0) + 1
  return u
}

/** The day each exercise was last done, from the logged workouts: id -> ISO day. */
export function lastDoneDays(S) {
  const last = new Map()
  for (const w of S?.workouts || []) {
    if (!w?.d) continue
    for (const e of w.entries || []) {
      if (e && !(last.get(e.id) >= w.d) && (e.sets || []).some(s => s?.done)) last.set(e.id, w.d)
    }
  }
  return last
}

/** The first routine each exercise is in: id -> the routine's name. */
export function plannedIn(S) {
  const m = new Map()
  for (const r of S?.routines || []) for (const e of r.ex || []) if (!m.has(e.id)) m.set(e.id, r.name || '')
  return m
}
