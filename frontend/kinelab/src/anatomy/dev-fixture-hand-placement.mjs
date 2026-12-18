import { solveHandRig } from './hand-rig.mjs';

const HAND_AXES = 'x-along-segment-y-neutral-z-toward-viewer';
const HIDDEN = Object.freeze({ visible: false });

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Apply T17 fixture Hand bone placement with the authored planar axes.
 * Hidden or mismatched axis returns hidden. Does not write landmarks, angles,
 * reps, or session recordings.
 */
export function applyFixtureHandPlacement(input) {
  try {
    if (!isRecord(input)) return HIDDEN;
    const { observation, calibration, placement } = input;
    if (!isRecord(placement) || placement.axes !== HAND_AXES) return HIDDEN;
    const rows = solveHandRig(observation, calibration);
    if (!Array.isArray(rows) || rows.length === 0) return HIDDEN;
    return rows;
  } catch {
    return HIDDEN;
  }
}
