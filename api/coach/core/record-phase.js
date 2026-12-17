// The record phase (#78), as the Coach reads it. Hand-copied from frontend/src/lib/record-period.js
// (RECORD_PHASE_GAP_MS and recordPhaseOf), because the api image cannot import the frontend and the
// phones run this same core. coach-parity.test.js holds the two together on shared fixtures.
//
// After a break of 26 weeks or more, an exercise's records start again from the comeback. The
// phase is derived from its sessions every time, nothing stored.

export const RECORD_PHASE_GAP_WEEKS = 26;
export const RECORD_PHASE_GAP_MS = RECORD_PHASE_GAP_WEEKS * 7 * 86400000;

/**
 * The record phase of one exercise from its session times (epoch ms). Without `at` it is the phase
 * of the latest session, which is how the Coach reads records back. With `at` only the sessions at
 * or before it count, and `at` is the boundary the last gap is measured to. `{ start, sessions }`:
 * `sessions` the sorted session times in the phase, `start` where it begins (its first session, or
 * `at`, or null). Mirror of frontend recordPhaseOf.
 */
export function recordPhaseOf(times, at = Infinity) {
  const real = [...new Set((times || []).filter(t => Number.isFinite(t) && t <= at))].sort((a, b) => a - b);
  const seq = Number.isFinite(at) ? [...new Set([...real, at])].sort((a, b) => a - b) : real;
  let from = seq[0];
  for (let i = 1; i < seq.length; i++) if (seq[i] - seq[i - 1] >= RECORD_PHASE_GAP_MS) from = seq[i];
  const sessions = real.filter(t => t >= from);
  return { start: sessions[0] ?? (Number.isFinite(at) ? from : null), sessions };
}
