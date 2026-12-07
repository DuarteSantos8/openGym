// What "Compose for me" (O14, lib/circuit.js composeIntervals) picks from: per kind, a short list of
// well-known moves that need nothing but the floor, plus the exercises of that kind you already
// train with light kit (your routines and workouts), and only what the active gym has.
import { EXIDX } from './exercises.js'
import { EXERCISE_LEVELS } from '../content/exercise-levels.js'
import { exAvailable } from './equipment.js'
import { mergedAway } from './exercise-merge.js'

export const INTERVAL_KINDS = ['legs', 'upper', 'core', 'cardio']

// Our own pick from the catalogue, all body weight with nothing to set up.
export const INTERVAL_BUILTIN = {
  legs: ['3948', '0612', '0514', '0781', '2972', '3109', '2471'],
  upper: ['0662', '1182', '0283', '2921', '5110', '3436'],
  core: ['0463', '0630', '6211', '0687', '0276', '5649', '0459', '0872', '3699', '3930'],
  cardio: ['1160', '3094', '3556', '3037', '3700', '3360', '3361', '3705'],
}

const BUILTIN_KIND = new Map(Object.entries(INTERVAL_BUILTIN).flatMap(([kind, ids]) => ids.map(id => [id, kind])))

// Kit you can grab and put down between intervals; a barbell or a machine is no station for one.
const LIGHT = new Set(['body weight', 'dumbbell', 'kettlebell', 'band', 'resistance band', 'medicine ball',
  'rope', 'suspension trainer', 'stability ball', 'bosu ball', 'weight plate', 'sandbag', 'wheel roller'])
const PATTERN_KIND = { squat: 'legs', lunge: 'legs', hinge: 'legs', 'push-h': 'upper', 'push-v': 'upper', 'pull-h': 'upper', 'pull-v': 'upper', core: 'core' }
const PART_KIND = { 'upper legs': 'legs', 'lower legs': 'legs', chest: 'upper', back: 'upper', shoulders: 'upper', 'upper arms': 'upper', 'lower arms': 'upper', waist: 'core', cardio: 'cardio' }
const SKIP = new Set(['stretching', 'mobility', 'yoga', 'rehab', 'olympic'])

/** The kind an exercise counts as for an interval session, or null when it is no station for one. */
export function intervalKind(ex) {
  if (!ex || ex.ds || !LIGHT.has(ex.eq) || SKIP.has(ex.cat)) return null
  if (ex.cat === 'cardio' || ex.bp === 'cardio') return 'cardio'
  const pattern = EXERCISE_LEVELS[ex.id]?.pattern
  return PATTERN_KIND[pattern] || PART_KIND[ex.bp] || null
}

/** `{ [kind]: exerciseId[] }` for the kinds asked for, in that order: built-in first, then yours. */
export function intervalPool(state, kinds = INTERVAL_KINDS) {
  const S = state || {}
  const lookup = id => EXIDX[id] || (S.customEx || []).find(e => e && e.id === id) || null
  const yours = new Set()
  for (const r of S.routines || []) for (const e of r?.ex || []) if (e?.id) yours.add(e.id)
  for (const w of S.workouts || []) for (const e of w?.entries || []) if (e?.id) yours.add(e.id)
  // An exercise merged into another is gone from every list (#656); the composer must not bring it back.
  const away = mergedAway(S) || new Set()
  const out = {}
  for (const kind of kinds) {
    if (!INTERVAL_KINDS.includes(kind)) continue
    // A built-in move counts as the kind it is listed under, never a second one too: in two pools
    // it could be dealt twice in a row.
    const ids = [...(INTERVAL_BUILTIN[kind] || []), ...[...yours].filter(id => !BUILTIN_KIND.has(id) && intervalKind(lookup(id)) === kind)]
    out[kind] = [...new Set(ids)].filter(id => { const ex = !away.has(id) && lookup(id); return ex && exAvailable(S, ex) })
  }
  return out
}
