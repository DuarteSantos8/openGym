import { validateFit, resetFit } from './calibration.mjs';
import { solveHeadTransform } from './head-rig.mjs';

const HIDDEN = Object.freeze({ visible: false, matrix: null });

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function calibrationOverlay(calibration) {
  if (calibration == null) return resetFit();
  let raw = calibration;
  if (typeof calibration.snapshot === 'function') {
    raw = calibration.snapshot()?.head;
  } else if (isRecord(calibration) && isRecord(calibration.head) &&
      !Object.hasOwn(calibration, 'scale') && !Object.hasOwn(calibration, 'offsetXCssPx')) {
    raw = calibration.head;
  }
  const validated = validateFit(raw);
  if (!isRecord(raw)) return validated;
  const scale = Object.hasOwn(raw, 'scale') ? raw.scale : validated.scale;
  const offsetXCssPx = Object.hasOwn(raw, 'offsetXCssPx') ? raw.offsetXCssPx : validated.offsetXCssPx;
  const offsetYCssPx = Object.hasOwn(raw, 'offsetYCssPx') ? raw.offsetYCssPx : validated.offsetYCssPx;
  return { scale, offsetXCssPx, offsetYCssPx };
}

function faceFrom(observation, fit) {
  if (isRecord(observation) && typeof observation.poseFor === 'function') return observation;
  const poseFor = typeof fit?.poseFor === 'function' ? fit.poseFor : undefined;
  return {
    observation,
    sessionToken: observation?.sessionToken,
    nowMs: observation?.timeMs,
    poseFor,
  };
}

/**
 * Apply T18 visual fit to a fixture Head transform. Scale/offset reach T13 once.
 * Does not write landmarks, angles, reps, or session recordings.
 */
export function applyFixtureHeadFit(input) {
  try {
    if (!isRecord(input)) return HIDDEN;
    const { observation, fit, projection, calibration } = input;
    const overlay = calibrationOverlay(calibration);
    return solveHeadTransform(faceFrom(observation, fit), {
      ...fit,
      scale: overlay.scale,
      offsetX: overlay.offsetXCssPx,
      offsetY: overlay.offsetYCssPx,
    }, projection);
  } catch {
    return HIDDEN;
  }
}
