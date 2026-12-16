import { applyFixtureHeadFit } from './dev-fixture-fit.mjs';
import { solveJaw } from './head-rig.mjs';

const HIDDEN = Object.freeze({ visible: false, matrix: null });

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function compose(parent, local) {
  const result = [];
  for (let r = 0; r < 12; r += 4) for (let c = 0; c < 4; c++) {
    result.push(parent[r] * local[c] + parent[r + 1] * local[4 + c] + parent[r + 2] * local[8 + c] +
      (c === 3 ? parent[r + 3] : 0));
  }
  return Object.freeze([...result, 0, 0, 0, 1]);
}

/**
 * Apply T14 schematic jaw hinge on a T18 fixture Head fit.
 * Does not write landmarks, angles, reps, or session recordings.
 */
export function applyFixtureJaw(input) {
  try {
    if (!isRecord(input)) return HIDDEN;
    const { observation, fit, projection, calibration, jaw } = input;
    const head = applyFixtureHeadFit({ observation, fit, projection, calibration });
    if (!head.visible) return HIDDEN;
    const hinge = solveJaw(jaw?.jawOpen, jaw);
    if (!hinge.visible) return HIDDEN;
    const matrix = compose(head.matrix, hinge.matrix);
    return matrix.every(Number.isFinite) ? Object.freeze({ visible: true, matrix }) : HIDDEN;
  } catch {
    return HIDDEN;
  }
}
