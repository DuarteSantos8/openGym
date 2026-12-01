// What a day is (BadgeFit), as the schedule has it: name, minutes, kind, its gym routines and runs,
// and whether it was trained. Read from the profile as it really is (lib/police/today-now.js: a
// swap, a removal or an added workout included), so the Road, the plan and Hayden always agree.
import { effectiveRoutines } from '../history.js'
import { todayNow } from './today-now.js'
import { runForRoutine } from './run-routines.js'

/** { iso, name, minutes, kind: gym|run|walk|rest, gym, runs, done, trained } for one day. */
export function dayInfo(S, iso) {
  const now = todayNow(S, iso)
  const routines = effectiveRoutines(S, iso)
  const runs = routines.map(r => runForRoutine(S.police || {}, r.id, iso)).filter(Boolean)
  const gym = routines.filter(r => !runForRoutine(S.police || {}, r.id, iso))
  const kind = gym.length ? 'gym' : runs.length ? (/walk/i.test(runs[0].name) ? 'walk' : 'run') : 'rest'
  const trained = now.logged.length > 0
  return { iso, name: now.name || 'Rest', minutes: now.minutes, kind, gym, runs, done: trained && (now.done || !routines.length), trained }
}
