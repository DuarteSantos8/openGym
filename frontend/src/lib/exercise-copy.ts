// Duplicate an exercise (reeverm, hatsflyingcel on Discord): the same exercise on another machine,
// at another gym, wants its own history. "Duplicate" on one of your own exercises, "Make a custom
// copy" on a catalogue one: a new exercise of your own with the name and a number after it, the
// same body part, equipment and muscles, and the same picture, with no history of its own yet.
//
// The picture is never copied. A copy of your own exercise keeps the same media reference (the
// file's hash, lib/media-refs.js), so both point at the one stored file, which the server keeps
// while anything refers to it. A copy of a catalogue exercise names that exercise in `mediaFrom`,
// an optional field, and shows its animation from the shipped files as they are
// (mediaSourceOf in lib/exercises.ts, components/Media.jsx). An older app does not know the field and shows the copy without a
// picture, as it shows any exercise of your own without one.
import type { Exercise } from '../types/library.ts'
import { allExercises, isCustomEx, smOf } from './exercises.ts'
import { MUSCLE_MODEL } from './muscles.ts'
import { CUSTOM_NAME_MAX, newCustomExercise } from './log-workout.ts'
import type { CustomExercise, LogProfile } from './log-workout.ts'

// What a copy of your own exercise does not take: who it is (id, the sync's stamps) and its own
// other names, which would make a search for them find two exercises.
const NOT_COPIED = new Set(['id', 'n', '_ts', '_f', '_u', 'aliases', 'loadingPointSource'])
// The catalogue's fields that change how an exercise is logged or which kit it needs: a hold, a
// distance, one side at a time, an assistance machine, accessories, the kind of machine.
const BEHAVIOUR = ['cat', 'hd', 'ds', 'sd', 'assisted', 'nd', 'mk'] as const

/**
 * `name` with a number after it that no exercise has yet: "Leg press" → "Leg press 2", and
 * "Leg press 2" → "Leg press 3". `taken` holds the names already used, lower case. Kept within
 * CUSTOM_NAME_MAX by shortening the name, never the number.
 */
export function copyName(name: string, taken: Set<string>): string {
  const clean = String(name || '').replace(/\s+/g, ' ').trim()
  const m = /^(.*\S)\s+(\d{1,4})$/.exec(clean)
  const stem = m ? m[1]! : clean
  let k = m ? Number(m[2]) + 1 : 2
  for (;; k++) {
    const suffix = ' ' + k
    const out = stem.slice(0, CUSTOM_NAME_MAX - suffix.length).trimEnd() + suffix
    if (!taken.has(out.toLowerCase())) return out
  }
}

/** The display name with its first letter up, as a name you typed would be (catalogue names are lower case). */
const capital = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1)

/**
 * A new exercise of your own copied from `ex`, ready to push onto S.customEx. `shownName` is the
 * name as the app shows it (translated, for a catalogue exercise). Nothing in S changes here.
 */
export function exerciseCopy(S: LogProfile, ex: Exercise, shownName: string, variantLabel?: string): CustomExercise {
  const all = allExercises(S) as Exercise[]
  const taken = new Set(all.map(e => String(e.n || '').trim().toLowerCase()))
  const base = capital(String(shownName || ex.n || '').trim())
  const suffix = variantLabel ? ' · ' + variantLabel : ''
  const name = base.slice(0, CUSTOM_NAME_MAX - suffix.length).trimEnd() + suffix
  const n = suffix && !taken.has(name.toLowerCase()) ? name : copyName(suffix ? name : base, taken)
  const ids = new Set(all.map(e => e.id))
  // The id the app's other ways of making an exercise give a name (lib/log-workout.ts), unless
  // that one is taken or the body part is one it does not know; then a fresh one, as the form makes.
  const made = newCustomExercise(n, ex.bp ?? null)
  const id = made.custom && !ids.has(made.custom.id) ? made.custom.id : 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
  if (isCustomEx(ex)) {
    const out: CustomExercise = { id, n, custom: true }
    for (const [k, v] of Object.entries(ex)) if (!NOT_COPIED.has(k) && v !== undefined) out[k] = structuredClone(v)
    out.id = id
    out.n = n
    out.custom = true
    return out
  }
  const out: CustomExercise = {
    id, n, custom: true, bp: ex.bp ?? null, eq: ex.eq || '', tg: ex.tg || '', desc: '',
    sm: smOf(ex), mv: MUSCLE_MODEL,
  }
  if (ex.mg) out.mg = ex.mg
  for (const k of BEHAVIOUR) if (ex[k] !== undefined) out[k] = structuredClone(ex[k])
  if (ex.img || ex.gif) out.mediaFrom = ex.id
  return out
}
