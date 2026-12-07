// What a finished workout did to your strength ranks (docs/SOCIAL.md): the ranks of the profile
// without this workout against the ranks with it, for the lifts it trained and the muscles they
// rank, and the overall rank. Worked out here, on the device, with the server's own engine
// (api/social/rank.js, imported like api/coach/core), so the finish summary needs no network.
// The server stays the one that counts for friends and the board.
import { ranksOf, liftOf, LIFT_MUSCLES, BOARD } from '../../../api/social/rank.js'

const pick = r => ({ score: r?.score || 0, tier: r?.tier || null })

/**
 * `{ overall, lifts, muscles, needsWeighIn }` for workout `w` in profile `S` (which already holds it).
 * Each row is `{ key, before, after, up }`: `up` when it reached a new tier (from unranked counts).
 * Rows are only for what this workout trained and has a rank after it. `needsWeighIn`: it trained a
 * ranked lift that could not be graded, for want of a weigh-in near it.
 */
export function rankChange(S, w, { now = Date.now() } = {}) {
  const lifts = [...new Set((w?.entries || []).map(e => liftOf(e?.id)).filter(Boolean))]
  const empty = { overall: null, lifts: [], muscles: [], needsWeighIn: false }
  if (!lifts.length) return empty
  const without = { ...S, workouts: (S?.workouts || []).filter(x => x !== w && !(w.id != null && x?.id === w.id)) }
  const before = ranksOf(without, { now }), after = ranksOf({ ...S, workouts: [...without.workouts, w] }, { now })
  const row = (key, b, a) => ({ key, before: pick(b), after: pick(a), up: !!a?.tier && a.tier !== b?.tier && (a.score || 0) > (b?.score || 0) })
  const lb = Object.fromEntries(before.lifts.map(l => [l.lift, l])), la = Object.fromEntries(after.lifts.map(l => [l.lift, l]))
  const mb = Object.fromEntries(before.muscles.map(m => [m.muscle, m])), ma = Object.fromEntries(after.muscles.map(m => [m.muscle, m]))
  const liftRows = lifts.filter(l => la[l]).map(l => row(l, lb[l], la[l])).sort((x, y) => y.after.score - x.after.score)
  const muscles = [...new Set(lifts.flatMap(l => Object.keys(LIFT_MUSCLES[l] || {})))].filter(m => BOARD.includes(m) && ma[m])
  const muscleRows = muscles.map(m => row(m, mb[m], ma[m])).sort((x, y) => y.after.score - x.after.score)
  return {
    overall: after.overall.score > 0 ? row('overall', before.overall, after.overall) : null,
    lifts: liftRows, muscles: muscleRows,
    needsWeighIn: lifts.some(l => !la[l]),
  }
}
