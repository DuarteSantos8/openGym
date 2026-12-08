// What a finished workout did to your strength ranks (docs/SOCIAL.md): the ranks of the profile
// without this workout against the ranks with it, for the exercises it trained and the muscles they
// rank, and the overall rank. Worked out here, on the device, with the server's own engine
// (api/social/rank.js, imported like api/coach/core), so the finish summary needs no network.
// The server stays the one that counts for friends and the board. The engine carries a standard
// for every catalogue exercise, so the finish screen loads this file only when it needs it.
import { ranksOf, specOf, modeOf, CONF_WEIGHT, BOARD, weighIns, bodyweightAt } from '../../../api/social/rank.js'

const pick = r => ({ score: r?.score || 0, tier: r?.tier || null })

/**
 * `{ overall, cardio, lifts, muscles, needsWeighIn }` for workout `w` in profile `S` (which already holds it).
 * Each row is `{ key, name?, before, after, up }` (`key`: the exercise id, or the muscle): `up` when
 * it reached a new tier (from unranked counts). Rows are only for what this workout trained and has
 * a rank after it. `needsWeighIn`: it trained a ranked exercise that reads a body weight, and there
 * is no weigh-in near it.
 */
export function rankChange(S, w, { now = Date.now() } = {}) {
  const ids = [...new Set((w?.entries || []).map(e => e?.id).filter(id => { const s = specOf(id, S); return !!s && !s.none }))]
  const empty = { overall: null, cardio: null, lifts: [], muscles: [], needsWeighIn: false }
  if (!ids.length) return empty
  const without = { ...S, workouts: (S?.workouts || []).filter(x => x !== w && !(w.id != null && x?.id === w.id)) }
  const before = ranksOf(without, { now }), after = ranksOf({ ...S, workouts: [...without.workouts, w] }, { now })
  const row = (key, b, a) => ({ key, before: pick(b), after: pick(a), up: !!a?.tier && a.tier !== b?.tier && (a.score || 0) > (b?.score || 0) })
  const lb = Object.fromEntries(before.lifts.map(l => [l.lift, l])), la = Object.fromEntries(after.lifts.map(l => [l.lift, l]))
  const mb = Object.fromEntries(before.muscles.map(m => [m.muscle, m])), ma = Object.fromEntries(after.muscles.map(m => [m.muscle, m]))
  const liftRows = ids.filter(id => la[id]).map(id => ({ ...row(id, lb[id], la[id]), ...(la[id].name ? { name: la[id].name } : {}) }))
    .sort((x, y) => y.after.score - x.after.score)
  const muscles = [...new Set(ids.flatMap(id => {
    const s = specOf(id, S)
    return CONF_WEIGHT[s.conf] > 0 && modeOf(s) !== 'pace' ? Object.keys(s.muscles || {}) : []
  }))].filter(m => BOARD.includes(m) && ma[m])
  const muscleRows = muscles.map(m => row(m, mb[m], ma[m])).sort((x, y) => y.after.score - x.after.score)
  const at = Number(w?.start) > 0 ? Number(w.start) : Date.parse(w?.d + 'T12:00:00Z')
  const hasBw = Number(w?.bw) > 0 || bodyweightAt(weighIns(S), at) != null
  const readsBw = ids.some(id => { const m = modeOf(specOf(id, S)); return m === 'load' || m === 'body' })
  return {
    overall: after.overall.score > 0 ? row('overall', before.overall, after.overall) : null,
    cardio: after.cardio && ids.some(id => modeOf(specOf(id, S)) === 'pace') ? row('cardio', before.cardio, after.cardio) : null,
    lifts: liftRows, muscles: muscleRows,
    needsWeighIn: readsBw && !hasBw,
  }
}
