import { applyFixtureHeadFit } from './dev-fixture-fit.mjs';

const AUTHORED = 'authored-row-major-x-right-y-up-z-toward-viewer';
const HIDDEN = Object.freeze({ visible: false, matrix: null });

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Apply T18 fixture Head fit, then admit only the authored row-major axis.
 * Hidden or mismatched axis returns hidden. Does not write landmarks, angles,
 * reps, or session recordings.
 */
export function applyFixtureHeadPlacement(input) {
  try {
    if (!isRecord(input)) return HIDDEN;
    const { observation, fit, projection, calibration, placement } = input;
    if (!isRecord(placement) || placement.inputConvention !== AUTHORED) return HIDDEN;
    const head = applyFixtureHeadFit({ observation, fit, projection, calibration });
    if (!head.visible) return HIDDEN;
    const matrix = head.matrix;
    if (!Array.isArray(matrix) || matrix.length !== 16 || matrix[12] !== 0 || matrix[13] !== 0 ||
        matrix[14] !== 0 || matrix[15] !== 1 || !matrix.every(Number.isFinite)) return HIDDEN;
    return head;
  } catch {
    return HIDDEN;
  }
}
