import { isCurrentObservation } from './observation.mjs';

const INPUT_CONVENTION = 'authored-row-major-x-right-y-up-z-toward-viewer';
const MODEL_AXES = 'x-right-y-up-z-toward-viewer';
const ROTATION_TOLERANCE = 1e-6;
const PIVOT_TOLERANCE_PX = 1e-6;
const HIDDEN = Object.freeze({ visible: false, matrix: null });

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const normalized = value => Number.isFinite(value) && value >= 0 && value <= 1;

function copyFiniteArray(input, length) {
  if (!Array.isArray(input) || input.length !== length) return null;
  const values = [];
  for (let i = 0; i < length; i++) {
    if (!Object.hasOwn(input, i)) return null;
    const value = input[i];
    if (!Number.isFinite(value)) return null;
    values.push(value);
  }
  return values;
}

function isRigidPose(matrix) {
  if (matrix[12] !== 0 || matrix[13] !== 0 || matrix[14] !== 0 || matrix[15] !== 1) return false;
  for (let row = 0; row < 12; row += 4) {
    for (let other = row; other < 12; other += 4) {
      const dot = matrix[row] * matrix[other] + matrix[row + 1] * matrix[other + 1] + matrix[row + 2] * matrix[other + 2];
      if (!(Math.abs(dot - (row === other ? 1 : 0)) <= ROTATION_TOLERANCE)) return false;
    }
  }
  const [a, b, c, , d, e, f, , g, h, i] = matrix;
  const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return Math.abs(determinant - 1) <= ROTATION_TOLERANCE;
}

function imagePoint(image, index) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= image.length) return null;
  const point = image[index];
  return point && normalized(point.x) && normalized(point.y) ? point : null;
}

function projectPoints(projection, points) {
  const project = projection.imageToDisplay;
  if (typeof project !== 'function') return null;
  const projected = [];
  for (const point of points) {
    const { x, y } = Reflect.apply(project, projection, [point]) ?? {};
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    projected.push({ x, y });
  }
  return projected;
}

/**
 * Solve an authored reference pose only; this does not interpret an SDK matrix.
 * The returned row-major transform is relative to the centered T11 root lease.
 */
export function solveHeadTransform(face, fit, projection) {
  try {
    if (!isRecord(face) || !isRecord(fit) || !isRecord(projection)) return HIDDEN;
    const { observation, sessionToken, nowMs } = face;
    if (!isCurrentObservation(observation, { sessionToken, nowMs, maxAgeMs: 250 }) ||
        observation.source !== 'face' || observation.quality !== 'good') return HIDDEN;

    const { inputConvention, model, anchorIndex, spanIndices, scale = 1, offsetX = 0, offsetY = 0 } = fit;
    if (inputConvention !== INPUT_CONVENTION || !isRecord(model) || !Number.isFinite(scale) ||
        scale < 0.5 || scale > 2 || !Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return HIDDEN;
    const { unit, axes, pivot: modelPivot, spanM } = model;
    if (unit !== 'm' || axes !== MODEL_AXES || !Number.isFinite(spanM) || spanM <= 0) return HIDDEN;
    const pivot = copyFiniteArray(modelPivot, 3);
    const indices = copyFiniteArray(spanIndices, 2);
    if (!pivot || !indices) return HIDDEN;
    const [aIndex, bIndex] = indices;
    if (aIndex === bIndex || aIndex === anchorIndex || bIndex === anchorIndex) return HIDDEN;
    const { image } = observation.landmarks;
    const anchor = imagePoint(image, anchorIndex);
    const spanA = imagePoint(image, aIndex);
    const spanB = imagePoint(image, bIndex);
    if (!anchor || !spanA || !spanB) return HIDDEN;

    const { poseFor } = face;
    if (typeof poseFor !== 'function') return HIDDEN;
    const pose = copyFiniteArray(Reflect.apply(poseFor, face, [observation])?.matrix, 16);
    if (!pose || !isRigidPose(pose)) return HIDDEN;

    const projected = projectPoints(projection, [{ x: 0.5, y: 0.5 }, anchor, spanA, spanB,
      { x: 0, y: 0.5 }, { x: 1, y: 0.5 }]);
    if (!projected) return HIDDEN;
    const [center, at, a, b, left, right] = projected;
    const horizontal = right.x - left.x;
    const scalePxPerM = Math.hypot(a.x - b.x, a.y - b.y) / spanM * scale;
    if (!Number.isFinite(horizontal) || horizontal === 0 || !Number.isFinite(scalePxPerM) || scalePxPerM <= 0) return HIDDEN;

    // T11 already positions the lease at the projected center. Reflect only
    // the model's scene X, and use the projected anchor instead of pose translation.
    const origin = [at.x - center.x + offsetX, center.y - at.y - offsetY, 0];
    const leaseTranslation = [center.x, -center.y, 0];
    const worldAnchor = [at.x + offsetX, -(at.y + offsetY), 0];
    const [px, py, pz] = pivot;
    const matrix = [];
    for (let row = 0; row < 3; row++) {
      const factor = row === 0 && horizontal < 0 ? -scalePxPerM : scalePxPerM;
      const i = row * 4;
      const x = factor * pose[i], y = factor * pose[i + 1], z = factor * pose[i + 2];
      const pivotDot = x * px + y * py + z * pz;
      const translation = origin[row] - pivotDot;
      // Finite coefficients can still lose the anchor to cancellation. T11
      // adds the lease translation to the matrix before transforming a point.
      const localError = Math.abs(pivotDot + translation - origin[row]);
      const worldError = Math.abs(pivotDot + (translation + leaseTranslation[row]) - worldAnchor[row]);
      if (!(localError <= PIVOT_TOLERANCE_PX && worldError <= PIVOT_TOLERANCE_PX)) return HIDDEN;
      matrix.push(x, y, z, translation);
    }
    matrix.push(0, 0, 0, 1);
    return matrix.every(Number.isFinite) ? Object.freeze({ visible: true, matrix: Object.freeze(matrix) }) : HIDDEN;
  } catch {
    return HIDDEN;
  }
}

const JAW_PIVOT_TOLERANCE_M = 1e-12;
const JAW_REST = Object.freeze({
  visible: true,
  matrix: Object.freeze([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ]),
});

/** Solve an authored local +X jaw hinge; the parent head owns mirroring. */
export function solveJaw(jawOpen, rigConfig) {
  try {
    if (!normalized(jawOpen) || !isRecord(rigConfig)) return HIDDEN;
    const { unit, axes, pivot: authoredPivot, maxOpenRadians } = rigConfig;
    if (unit !== 'm' || axes !== MODEL_AXES || !Number.isFinite(maxOpenRadians) ||
        maxOpenRadians < 0 || maxOpenRadians > Math.PI / 2) return HIDDEN;
    const pivot = copyFiniteArray(authoredPivot, 3);
    if (!pivot) return HIDDEN;

    if (jawOpen === 0 || maxOpenRadians === 0) return JAW_REST;
    const theta = jawOpen * maxOpenRadians;
    if (theta === 0) return HIDDEN; // A positive product underflowed.
    const sin = Math.sin(theta), cos = Math.cos(theta);
    const matrix = [
      1, 0, 0, 0,
      0, cos, -sin, 0,
      0, sin, cos, 0,
      0, 0, 0, 1,
    ];
    const [x, y, z] = pivot;
    for (let axis = 0; axis < 3; axis++) {
      const i = axis * 4;
      const pivotDot = matrix[i] * x + matrix[i + 1] * y + matrix[i + 2] * z;
      const translation = pivot[axis] - pivotDot;
      matrix[i + 3] = translation;
      // Check the actual affine row: finite coefficients can still lose the pivot.
      const placed = pivotDot + translation;
      if (!Number.isFinite(translation) || !Number.isFinite(placed) ||
          Math.abs(placed - pivot[axis]) > JAW_PIVOT_TOLERANCE_M) return HIDDEN;
    }
    return Object.freeze({ visible: true, matrix: Object.freeze(matrix) });
  } catch {
    return HIDDEN;
  }
}
