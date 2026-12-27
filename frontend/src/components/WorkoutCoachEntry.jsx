import { useUI } from '../store/useUI.js'
import { SheetErrorBoundary } from './ErrorBoundary.jsx'
import { lazyView } from './LazyView.jsx'

// The main bundle's side of "Ask the Coach" in a workout: the sheet, its styles and the Coach's
// requests load only for people who use the Coach.
const WorkoutCoachSheet = lazyView(() => import('./WorkoutCoachSheet.jsx'))

/** Fetches the sheet ahead: a workout with the Coach on may be somewhere without a network. */
export const loadCoachSheet = () => { WorkoutCoachSheet.load().catch(() => {}) }

/** Opens the sheet for the exercise at `entryIdx` of the running session, `reason` picked already
 *  when it is known (the swap picker's "Ask the Coach for a swap" opens on "Machine's taken").
 *  Opened in the same tick as the menu closes, like every other sheet from that menu: one opened
 *  a moment later (after the import) took the menu's history entry with it on close. */
export function workoutCoachSheet(entryIdx, reason = null) {
  useUI.getState().openSheet(close => <SheetErrorBoundary close={close}>
    <WorkoutCoachSheet entryIdx={entryIdx} reason={reason} close={close} />
  </SheetErrorBoundary>)
}
