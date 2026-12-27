import { backoffPctOf, backoffStepOf, gridBackoffRowWeights } from './backoff.js'
import { entryDbLoad } from './dumbbells.ts'
import { exView } from './ex-unit.js'
import { cascadeWeight } from './history/row-edit.ts'
import { dropGrid } from './plates.ts'
import { sessionGymView } from './gym-inventory.ts'
import type { Entry, SetRow, State } from '../types/model.ts'
import type { Side } from '../types/training.ts'

/** Apply a work-weight edit with the session's back-off and load-grid policy. */
export function cascadeEntryWeight(
  S: State,
  entry: Entry,
  i: number,
  value: number | null | undefined,
  side: Side | null | undefined,
  prev: unknown,
): { sets: SetRow[]; target?: Record<string, unknown> } {
  const target = entry.target || {}
  const gridBackoff = target.backoff === true && Array.isArray(target.rowWeights)
    && !(Number(target.tm) > 0) && !backoffPctOf(target)
  const view = exView(sessionGymView(S), entry.id)
  const backoff = gridBackoff ? {
    step: Number(target.backoffStep) || backoffStepOf(target, view.unit),
    grid: dropGrid(view, { ...target, id: entry.id, dbLoad: entryDbLoad(entry) }),
  } : null
  const sets = cascadeWeight(entry.sets, i, value, side, backoff ? backoff.step : target.backoffStep, { prev, grid: backoff?.grid })
  const rowWeights = gridBackoffRowWeights(entry, sets)
  return { sets, ...(rowWeights ? { target: { ...target, rowWeights } } : {}) }
}
