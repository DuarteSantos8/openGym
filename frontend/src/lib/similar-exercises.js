// What a swap picker opens on (#473): the exercises that train the same target muscle as the one
// being replaced, the ones on the same equipment first. A machine that is taken is usually
// swapped for another way to hit the same muscle, often on the same kind of kit.
//
// `tg` is the catalogue's one-word target (a custom exercise keeps the primary picked first, see
// CustomExForm), so "same muscle" means the same primary, not merely the same body part.
import { muscleWeightsOf } from './muscles.js'

/** The target muscle a swap away from `ex` should start on, or '' when it has none. */
export const swapMuscleOf = ex => (ex && typeof ex.tg === 'string' ? ex.tg : '')

/**
 * The exercises in `list` sharing `ex`'s target muscle, `ex` itself left out, those on its
 * equipment first. Otherwise the list's own order is kept (Array#sort is stable), so favourites
 * floated to the top earlier stay on top within each half.
 */
export function sameMuscleFirst(list, ex) {
  const tg = swapMuscleOf(ex)
  if (!tg) return []
  const eq = ex.eq || ''
  return list
    .filter(e => e && e.tg === tg && e.id !== ex.id)
    .sort((a, b) => Number(!!eq && b.eq === eq) - Number(!!eq && a.eq === eq))
}

/**
 * How much of the same muscles two exercises train, from 0 (nothing shared) to 1 (the same
 * weights): the weight they share (the smaller of the two, muscle by muscle) over the weight
 * either trains (the larger). A weighted Jaccard score over muscles.js muscleWeightsOf, so a
 * close variant scores above one that only shares the target. No data on either side is 0.
 */
export function muscleOverlap(a, b) {
  if (!a || !b) return 0
  const wa = muscleWeightsOf(a), wb = muscleWeightsOf(b)
  let shared = 0, either = 0
  for (const m of new Set([...Object.keys(wa), ...Object.keys(wb)])) {
    const x = Number(wa[m]) || 0, y = Number(wb[m]) || 0
    shared += Math.min(x, y)
    either += Math.max(x, y)
  }
  return either > 0 ? shared / either : 0
}

/** `list` closest to `ex` first (muscleOverlap), a tie keeping the list's own order. A new array. */
export function byOverlap(list, ex) {
  const score = new Map(list.map(e => [e, muscleOverlap(e, ex)]))
  return [...list].sort((a, b) => score.get(b) - score.get(a))
}
