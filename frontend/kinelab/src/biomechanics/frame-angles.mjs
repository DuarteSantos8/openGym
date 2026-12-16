/**
 * Live frame joint-angle selection.
 *
 * Picks the measurement source per joint — 2D image angles, 3D world angles,
 * or a view-aware blend — mirroring the live processFrame selection exactly:
 * '2d' forces image angles, '3d' overrides with finite world angles (falling
 * back to 2D), and 'auto' blends movement-plane joints by view while keeping other
 * joints on the 3D measurement. Null world landmarks fall back to 2D in
 * every mode. Zero-valued angles are real measurements, never "missing".
 */

import { ANGLE_DEFINITIONS, angleAt, angle3DAt, reliable, getJointAngles, getJointAngles3D } from './angle-calculations.mjs';
import { blendAnglesByView, imageAngleWeight } from './view-orientation.mjs';

const finite = v => Number.isFinite(v);

// Diagnostic only. Image and world coordinates come from the same model.
// Never promote this estimate into angles, rep analysis or the hold timer.
function estimateKnee(def, angles, image, world, width, height) {
  if (finite(angles[def.key])) return null;
  const ids = [def.from, def.joint, def.to];
  const pixels = ids.map(i => image?.[i]);
  const metric = ids.map(i => world?.[i]);
  if (![...pixels, ...metric].every(p => finite(p?.presence) && p.presence >= .9 &&
      finite(p?.visibility) && p.visibility >= .3)) return null;
  if (pixels[0].visibility < .55 || metric[0].visibility < .55) return null;
  if (pixels.some(p => !(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1))) return null;
  const projected = angleAt(...pixels, width, height, .3);
  const spatial = angle3DAt(...metric, .3);
  if (!finite(projected) || !finite(spatial) || Math.abs(projected - spatial) > 10) return null;
  return { degrees: projected, confidence: 'low', source: '2d' };
}

/** Source of the measurement actually selected for one joint: '2d' | '3d' | 'blend' | null. */
function sourceFor(key, a2, a3, mode, view, exerciseId) {
  if (mode === 'auto') {
    const w = imageAngleWeight(key, view, exerciseId, a2, a3);
    if (finite(a2) && finite(a3)) {
      // A weight of exactly 0 or 1 selects a single measurement; only in-between weights blend.
      if (w === 1) return '2d';
      if (w === 0) return '3d';
      return 'blend';
    }
    return finite(a3) ? '3d' : (finite(a2) ? '2d' : null);
  }
  // Forced 3D (and any other non-2d mode): 3D overrides where finite, 2D otherwise.
  return finite(a3) ? '3d' : (finite(a2) ? '2d' : null);
}

// Rectified, equal-intrinsic pinhole pair. Both arrays use normalized
// coordinates on the same canvas. Invalid pairs must leave the knee
// unavailable rather than mixing projections within one repetition.
function stereoKnee(def, left, stereo, width, height, threshold) {
  const { right, focalPx, baselineM, cx, cy, leftMs, rightMs } = stereo;
  if (![width, height, focalPx, baselineM].every(v => finite(v) && v > 0) ||
      ![cx, cy, leftMs, rightMs].every(finite) || Math.abs(leftMs - rightMs) > 10) return null;
  const reconstruct = i => {
    const a = left?.[i];
    const b = right?.[i];
    for (const point of [a, b]) {
      if (!reliable(point, threshold) || point.isReliable === false || point.observed === false ||
          point.held || point.isHeld || point.predicted || point.isPredicted || point.isStale ||
          point.isInterpolated || point.wasOutlier || point.displayOnly) return null;
    }
    // The pose model can extrapolate points beyond the image boundary.
    // Triangulate only directly observable rays from both cameras.
    if (a.x < 0 || a.x > 1 || a.y < 0 || a.y > 1 ||
        b.x < 0 || b.x > 1 || b.y < 0 || b.y > 1) return null;
    const disparity = (a.x - b.x) * width;
    // Reject near-parallel rays and inconsistent epipolar matches.
    if (disparity < 2 || Math.abs(a.y - b.y) * height > 2) return null;
    const scale = baselineM / disparity;
    return {
      x: (a.x * width - cx) * scale,
      y: ((a.y + b.y) * height / 2 - cy) * scale,
      z: focalPx * scale,
    };
  };
  return angle3DAt(reconstruct(def.from), reconstruct(def.joint), reconstruct(def.to), threshold);
}

/**
 * Computes the live frame's joint angles and the measurement source behind each one.
 *
 * @param {Object} options
 * @param {Array|null} options.landmarks filtered 2D image landmarks
 * @param {Array|null} options.worldLandmarks filtered 3D world landmarks (null when unavailable)
 * @param {number} options.width video width in pixels
 * @param {number} options.height video height in pixels
 * @param {number} [options.threshold] landmark confidence threshold
 * @param {'auto'|'3d'|'2d'} [options.mode] angle dimension mode
 * @param {Object|null} [options.view] view estimate ({ sagittal2DWeight, ... }), used in 'auto'
 * @param {string} [options.exerciseId] selects the shoulder movement plane
 * @param {Object} [options.stereo] rectified lunge pair in auto mode (right landmarks,
 *   focalPx, baselineM, cx, cy, leftMs, rightMs). The primary landmarks are the left image.
 * @param {boolean} [options.includeSources] build the per-joint source map (hot path can skip it)
 * @returns {{ angles: Object, kneeEstimates?: Object, sources: Object<'2d'|'3d'|'blend'|null>|null }}
 */
export function computeFrameAngles({ landmarks, worldLandmarks, width, height, threshold, mode = 'auto', view = null, exerciseId = null, includeSources = true, stereo = null }) {
  if (stereo && exerciseId === 'lunge' && mode === 'auto') {
    const result = computeFrameAngles({ landmarks, worldLandmarks, width, height, threshold,
      mode, view, exerciseId, includeSources });
    for (const def of ANGLE_DEFINITIONS) {
      if (!def.key.endsWith('Knee')) continue;
      const angle = stereoKnee(def, landmarks, stereo, width, height, threshold);
      result.angles[def.key] = angle;
      if (result.sources) result.sources[def.key] = finite(angle) ? 'stereo' : null;
    }
    return result;
  }
  const angles2D = getJointAngles(landmarks, width, height, threshold, mode === 'auto' && worldLandmarks ? view : null);

  if (mode === '2d' || !worldLandmarks) {
    return {
      angles: angles2D,
      sources: includeSources
        ? Object.fromEntries(ANGLE_DEFINITIONS.map(def => [
            def.key,
            finite(angles2D[def.key]) ? '2d' : null,
          ]))
        : null,
    };
  }

  const angles3D = getJointAngles3D(worldLandmarks, threshold);
  let angles;
  if (mode === 'auto') {
    angles = blendAnglesByView(angles2D, angles3D, view, exerciseId);
  } else {
    angles = { ...angles2D };
    for (const [k, v] of Object.entries(angles3D)) {
      if (finite(v)) angles[k] = v;
    }
  }

  const balance = exerciseId === 'single_leg_balance' || exerciseId === 'single-leg-balance';
  const estimates = balance && mode === 'auto' && view?.sagittal2DWeight === 1 && (threshold ?? .55) <= .55
    ? Object.fromEntries(ANGLE_DEFINITIONS.filter(d => d.key.endsWith('Knee')).map(d =>
        [d.key, estimateKnee(d, angles, landmarks, worldLandmarks, width, height)]))
    : null;

  return {
    angles,
    ...(estimates ? { kneeEstimates: estimates } : {}),
    sources: includeSources
      ? Object.fromEntries(ANGLE_DEFINITIONS.map(def => [
          def.key,
          sourceFor(def.key, angles2D[def.key], angles3D[def.key], mode, view, exerciseId),
        ]))
      : null,
  };
}

// A projected angle is measured in image pixels. Never compare a 3D or
// yaw-corrected endpoint with a manually marked image-plane reference.
function projectedLeg(landmarks, width, height, side) {
  const first = side === 'left' ? 23 : 24;
  const points = [first, first + 2, first + 4].map(i => landmarks?.[i]);
  if (points.some(p => !reliable(p, .55) || p.isReliable === false || p.observed === false ||
      p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1 || p.isStale || p.displayOnly ||
      p.held || p.isHeld || p.predicted || p.isPredicted || p.isInterpolated || p.wasOutlier ||
      !finite(p.visibility ?? p.presence))) return null;
  const [hip, knee, ankle] = points;
  const angle = angleAt(hip, knee, ankle, width, height, .55);
  if (!finite(angle)) return null;
  const distance = p => Math.hypot((p.x - knee.x) * width, (p.y - knee.y) * height);
  const thigh = distance(hip), shin = distance(ankle);
  return {
    angle,
    weak: points.some(p => Math.min(p.visibility ?? 1, p.presence ?? 1) < .7),
    shortened: Math.min(thigh, shin) < .5 * Math.max(thigh, shin),
  };
}

// Conservative warning heuristic only. Neither source can resolve severe
// foreshortening from a single camera with high confidence.
export function lungeProjectionRisks(landmarks, width, height, angles) {
  const risks = [];
  for (const side of ['left', 'right']) {
    const key = side + 'Knee';
    const leg = projectedLeg(landmarks, width, height, side);
    if (leg?.shortened && finite(angles?.[key]) && Math.abs(leg.angle - angles[key]) >= 20) risks.push(key);
  }
  return risks;
}

// Offline only. Reverse tracking can bridge weak poses. Still inference limits
// bias. Require a close match to the tracked limb at the same timestamp.
function refineProjection(row, side, tracked) {
  const { width, height } = row;
  const candidate = tracked.weak ? row.backward : row.still;
  if (!candidate || candidate.rejected || candidate.camera !== row.camera ||
      candidate.subjectId !== row.subjectId || candidate.timeMs !== row.timeMs ||
      candidate.width !== width || candidate.height !== height) return tracked;
  const other = projectedLeg(candidate.landmarks, width, height, side);
  if (!other || (!tracked.weak && other.weak)) return tracked;
  const first = side === 'left' ? 23 : 24;
  const leg = [first, first + 2, first + 4];
  const distance = (a,b) => Math.hypot((a.x-b.x)*width, (a.y-b.y)*height);
  const [hip,knee,ankle] = leg.map(i => row.landmarks[i]);
  const tolerance = Math.max(distance(hip,knee),distance(knee,ankle)) / 4;
  const averaged = [];
  for (const i of leg) {
    const p = row.landmarks[i], q = candidate.landmarks[i];
    if (distance(p,q) > tolerance) return tracked;
    averaged[i] = {...p, x:(p.x+q.x)/2, y:(p.y+q.y)/2};
  }
  const fused = projectedLeg(averaged,width,height,side);
  if (!fused) return tracked;
  return {...fused, shortened: tracked.shortened || other.shortened || fused.shortened};
}

/** Offline comparison against pixel annotations. Each endpoint is centered
 * in five contiguous raw frames from a single tracked leg and camera.
 * Returns a diagnostic span only. Do not feed it into anatomical ROM or reps.
 */
export function projectedLungeSpan(rest, depth, side) {
  if (!['left', 'right'].includes(side) ||
      ![rest, depth].every(rows => Array.isArray(rows) && rows.length === 5)) return null;
  const first = rest[0];
  if (first?.camera == null || !(rest[4]?.timeMs < depth[0]?.timeMs)) return null;
  let weak = false, foreshortened = false;
  const medians = [];
  for (const rows of [rest, depth]) {
    const values = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.camera !== first.camera || row.subjectId !== first.subjectId ||
          row.width !== first.width || row.height !== first.height || !finite(row.timeMs) ||
          row.rejected || (i && (row.timeMs <= rows[i-1].timeMs || row.timeMs - rows[i-1].timeMs > 100))) return null;
      const tracked = projectedLeg(row.landmarks, row.width, row.height, side);
      if (!tracked) return null;
      const leg = refineProjection(row, side, tracked);
      values.push(leg.angle);
      weak ||= leg.weak;
      foreshortened ||= leg.shortened;
    }
    medians.push(values.sort((a,b) => a-b)[2]);
  }
  const [start, bottom] = medians;
  if (bottom > start) return null;
  return { projectedSpanDeg: Math.round((start - bottom) * 100) / 100, foreshortened,
    quality: weak || foreshortened ? 'low-confidence' : 'projected' };
}
