// Switching the gym while a workout runs (the header's gym menu, or the reminder's own switch).
// Sets not done yet move onto what the new gym has (gym-inventory.ts reRoundOpenSets). For an
// exercise kept per gym (lib/gym-split.js) that is not enough: rounded or not, the rows are the old
// gym's numbers. One you have not touched is opened again as if the session had started here.
import { switchGym, reRoundOpenSets } from './gym-inventory.ts'
import { isGymSplit } from './gym-split.js'
import { sessionHistory } from './backfill.js'
import { buildPlannedEntry, builtOutOfProgression } from './session-start.js'

const rowsOf = sets => JSON.stringify(sets || [])
// The rows a routine's exercise opens with here and now, or null when it is not a plain slot of one:
// numbers set for the day or by a coach are nobody's to move.
function opened(S, e) {
  if (!e || !isGymSplit(S, e.id) || !e.rid || e.dayEdit || e.sessionTarget) return null
  const routine = (S.routines || []).find(r => r?.id === e.rid)
  const slots = (routine?.ex || []).filter(x => x?.id === e.id)
  if (slots.length !== 1) return null
  return buildPlannedEntry(sessionHistory(S), slots[0], routine, { noProg: builtOutOfProgression(e, routine) })
}

/** Makes gym `id` active and moves the running session onto it. Mutates S (inside an update). */
export function switchGymLive(S, id) {
  const live = S?.active && !S.active.editingWorkoutId && !S.active.backfill
  // Rows still exactly as they opened: a tick or a number of your own keeps the exercise as it is.
  const asOpened = live ? (S.active.entries || []).map(e => { const o = opened(S, e); return !!o && rowsOf(o.sets) === rowsOf(e.sets) }) : []
  if (!switchGym(S, id)) return false
  if (!live) return true
  reRoundOpenSets(S)
  S.active = { ...S.active, entries: S.active.entries.map((e, i) => {
    const o = asOpened[i] ? opened(S, e) : null
    if (!o) return e
    const { carried: _c, racked: _r, ...kept } = e
    const { deload: _d, ...built } = o
    return { ...kept, ...built }
  }) }
  return true
}
