// Hold each rep (rehab feedback, 1.4.7): a rep exercise where every rep stops in a position for a
// few seconds before going back to rest. "3 × 10, hold 5 s": a physio's straight-leg raise, a
// glute bridge held at the top, a slow isometric curl.
//
// Not the tempo (lib/tempo.js). A tempo is a lifting cadence in four digits of 0 to 9; its last
// digit is a squeeze at the top that tops out at 9 s and reads as "3-1-1-5", which few rehab plans
// are written in. A hold is one number people already use ("hold for 10 seconds"), up to two
// minutes, shown in words on every line that reads the plan.
//
// Stored as `repHold` (whole seconds) on a routine slot and, by the session copying the slot, on
// a workout entry's target, so the history keeps the hold the sets were done with even after the
// plan changes. A row may carry its own (`row.repHold`, from a CSV import), which wins, as a row's
// tempo does. Absent means no hold: every plan and workout from before keeps its exact shape, and
// an older app rides it along untouched (lib/slot-edit.ts keeps it through an edit).
//
// Pure: the routine row, the set label, the exercise sheet and the hold guide read it.

/** The longest hold one rep can ask for, in seconds. */
export const REP_HOLD_MAX = 120
/** The seconds the guide gives to go back to rest and into the next rep. */
export const REP_HOLD_BACK = 3

/** A hold in whole seconds, 1 to REP_HOLD_MAX, or 0 for none (anything that is not a number). */
export function cleanRepHold(raw: unknown): number {
  if (raw == null || raw === '' || typeof raw === 'boolean') return 0
  const n = Math.round(Number(raw))
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(REP_HOLD_MAX, n)
}

interface HoldCfg { repHold?: unknown; [key: string]: unknown }

/** The hold a set is done with: its own, else the exercise's. 0 for none. */
export function repHoldOf(target: HoldCfg | null | undefined, row?: HoldCfg | null): number {
  return cleanRepHold(row?.repHold) || cleanRepHold(target?.repHold)
}

/** One step of the guide: rep (1-based), phase, start (seconds from the first rep) and length. */
export interface HoldStep { rep: number; phase: 'hold' | 'back'; at: number; sec: number }

/**
 * The guide's script for `reps` reps held `sec` seconds each: a hold, then a few seconds to go back
 * to rest and into the next one, with nothing after the last hold. The same shape as the tempo
 * guide's steps (lib/tempo.js tempoSteps), so its stepAt reads them. Capped at 50 reps.
 */
export function repHoldSteps(sec: unknown, reps: unknown, back: number = REP_HOLD_BACK): HoldStep[] {
  const hold = cleanRepHold(sec)
  const n = Math.min(50, Math.max(0, Math.round(Number(reps) || 0)))
  if (!hold || !n) return []
  const out: HoldStep[] = []
  let at = 0
  for (let rep = 1; rep <= n; rep++) {
    out.push({ rep, phase: 'hold', at, sec: hold })
    at += hold
    if (rep < n && back > 0) { out.push({ rep, phase: 'back', at, sec: back }); at += back }
  }
  return out
}
