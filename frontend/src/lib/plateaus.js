// The plateau view (O13): every lift that has missed its target for a run of sessions at the same
// weight. Read off the log the way the progression engine reads it (progression.js sessionsFor
// and stallCount, under the exercise's own policy), so a lift listed here is one the next session
// is already treating as stalled. Nothing is stored.
import { sessionsFor, stallCount, policyFor, profileRule, planRestarts, DELOAD_AFTER } from './progression.js'
import { modeOf, lastAcrossRoutines } from './history.js'
import { allExercises } from './exercises.js'
import { gymSplitView } from './gym-split.js'
import { dbLoadFor, historyAs } from './dumbbells.js'

/**
 * `[{ id, rid, routine, weight, stalls, policy, since, last }]`, most stalls first. One entry per
 * exercise and routine that has its own sessions; `rid` and `routine` are null where the lift's
 * whole history is read as one line ("Last time means any workout", or a routine not trained yet,
 * listed only when no routine has sessions of the lift of its own).
 * Reps exercises under a policy that counts stalls only.
 */
export function plateausOf(S, { minStalls = 3 } = {}) {
  if (!S || !Array.isArray(S.routines)) return []
  const known = new Set(allExercises(S).map(e => e.id))
  const across = lastAcrossRoutines(S)
  // Lifts some routine has sessions of its own for: a routine not trained yet reads the lift's
  // whole history, which is mostly those sessions again, so it adds no line of its own.
  const ownIds = new Set()
  const byKey = new Map()
  for (const routine of S.routines) {
    for (const cfg of routine?.ex || []) {
      if (!cfg?.id || !known.has(cfg.id)) continue
      const mode = modeOf(cfg)
      if (mode !== 'reps') continue
      const policy = policyFor(cfg, routine, mode, profileRule(S))
      if (!DELOAD_AFTER[policy]) continue
      const view = historyAs(gymSplitView(S, cfg.id), cfg.id, dbLoadFor(S, cfg))
      const sessions = sessionsFor(view, cfg.id, cfg, routine.id).filter(s => s.mode === mode)
      const last = sessions.at(-1)
      if (!last) continue
      const own = !across && last.rid === routine.id
      if (own) ownIds.add(cfg.id)
      // A routine taken out of progression builds its next session with progression off
      // (session-start.js buildSessionEntries), so nothing it trains is stalled. Its sessions
      // still count as its own above, so a routine borrowing them does not list the streak.
      if (routine.excludeFromProgression === true) continue
      // Its plan edited since that session: the next one starts from the new target, so the
      // streak against the old one is over (progression.js nextPrescription). A routine reading
      // another's sessions (borrowed) still shows the lift's history, as above.
      const { restart, borrowed } = planRestarts(view, cfg, routine, last)
      if (restart && !borrowed) continue
      const stalls = stallCount(sessions, policy)
      if (stalls < minStalls) continue
      const key = (own ? routine.id : '') + '|' + cfg.id
      const prev = byKey.get(key)
      if (!prev || stalls > prev.stalls || (stalls === prev.stalls && last.d > prev.last)) {
        byKey.set(key, {
          id: cfg.id,
          rid: own ? routine.id : null,
          routine: own ? routine.name || null : null,
          weight: last.weight,
          stalls,
          policy,
          since: sessions[sessions.length - stalls].d,
          last: last.d,
        })
      }
    }
  }
  return [...byKey.values()].filter(p => across || p.rid || !ownIds.has(p.id)).sort((a, b) => b.stalls - a.stalls || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0))
}
