/**
 * Original per-joint observation guard for guided ROM.
 *
 * The existing coordinate One Euro filters already control jitter. This class
 * adds no second smoother: accepted angles are returned unchanged, avoiding
 * extra lag and attenuated ROM peaks. An inconsistent observation is null, never
 * clamped, held, interpolated or extrapolated into a measurement. Display-only
 * continuity belongs downstream and must not be fed back here.
 *
 * The speed limit is a configurable tracking-artifact heuristic for guided slow
 * motion, not a physiological limit or proof of anatomical accuracy.
 */
import { ANGLE_DEFINITIONS } from '../biomechanics/angle-calculations.mjs';

const LIMB_ENDPOINTS = Object.freeze({
  leftThigh: [23, 25], rightThigh: [24, 26],
  leftShank: [25, 27], rightShank: [26, 28],
  leftUpperArm: [11, 13], rightUpperArm: [12, 14],
  leftForearm: [13, 15], rightForearm: [14, 16],
});

export function invalidObservation(indices, validity) {
  return validity?.subjectLost === true || validity?.swapped === true
    || indices.some(i => validity?.landmarks?.[i]?.valid === false || validity?.jumps?.includes(i))
    || validity?.limbChanges?.some(name => {
      const endpoints = LIMB_ENDPOINTS[name];
      return endpoints && endpoints.every(i => indices.includes(i));
    });
}

const finite = Number.isFinite;
// Some model versions omit presence. Absence follows the existing SDK policy;
// an explicitly invalid value is not confidence evidence.
const confident = (value, threshold) => value === undefined || (finite(value) && value >= threshold && value <= 1);

export class JointAngleStabilizer {
  constructor({ maxSpeedDegPerSec = 720, minJumpDeg = 12, gapResetMs = 250,
    reacquireFrames = 3, reacquireToleranceDeg = 10 } = {}) {
    for (const [name, value] of Object.entries({ maxSpeedDegPerSec, minJumpDeg, gapResetMs, reacquireToleranceDeg })) {
      if (!finite(value) || value <= 0) throw new RangeError(`${name} must be positive and finite`);
    }
    if (!Number.isInteger(reacquireFrames) || reacquireFrames < 2) throw new RangeError('reacquireFrames must be an integer >= 2');
    Object.assign(this, { maxSpeedDegPerSec, minJumpDeg, gapResetMs, reacquireFrames, reacquireToleranceDeg });
    this.reset();
  }

  reset() {
    this.states = new Map();
    this.lastTimeMs = null;
  }

  /**
   * @param {Object} input
   * @param {Object<string, number|null>} input.angles selected 2D/3D angles
   * @param {Array<Object>|null} input.landmarks RAW image landmarks, for visibility and bounds
   * @param {Object|null} [input.validity] RAW LandmarkValidator result
   * @param {number} input.timeMs source-frame timestamp, milliseconds
   * @param {number} [input.threshold=0.55]
   * @param {Object<string, string|null>|null} [input.sources] computeFrameAngles source map
   * @returns {{angles: Object, rejectedKeys: string[], observedKeys: string[], reasons: Object}}
   * rejectedKeys contains supplied angle keys that are unavailable, including an
   * explicit null. Recording this mask keeps offline interpolation from reviving
   * a short occlusion. Absent/unrequested keys are not added. observedKeys contains
   * accepted fresh observations only.
   * A rejected joint must not cause independently observed joints to be discarded.
   */
  update({ angles = {}, landmarks = null, validity = null, timeMs, threshold = 0.55, sources = null } = {}) {
    const result = { angles: {}, rejectedKeys: [], observedKeys: [], reasons: {} };
    const validThreshold = finite(threshold) && threshold >= 0 && threshold <= 1;
    let timeReason = null;
    if (!finite(timeMs) || timeMs < 0) timeReason = 'invalid-time';
    else if (this.lastTimeMs !== null && timeMs <= this.lastTimeMs) {
      timeReason = 'stale-time';
      // A new capture clock must never be compared with the previous capture.
      // The first backwards frame is not a fresh observation; next one can be.
      if (timeMs < this.lastTimeMs) this.reset();
    }
    if (!timeReason) this.lastTimeMs = timeMs;

    for (const def of ANGLE_DEFINITIONS) {
      const key = def.key, value = angles?.[key];
      const supplied = angles !== null && typeof angles === 'object' && Object.hasOwn(angles, key);
      result.angles[key] = null;
      const prior = this.states.get(key);
      const reject = reason => {
        if (supplied) result.rejectedKeys.push(key);
        result.reasons[key] = reason;
        if (prior) prior.pending = null;
      };
      if (timeReason) { reject(timeReason); continue; }
      if (!validThreshold) { reject('invalid-threshold'); continue; }
      if (value === null || value === undefined) { reject('missing-angle'); continue; }
      if (!finite(value) || value < 0 || value > 180) { reject('invalid-angle'); continue; }

      const indices = [def.from, def.joint, def.to];
      const invalidPoint = indices.some(i => {
        const p = landmarks?.[i];
        return !p || !finite(p.x) || !finite(p.y) || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1
          || !confident(p.visibility, threshold) || !confident(p.presence, threshold)
          || p.isReliable === false || p.isPredicted === true || p.isHeld === true
          || p.displayOnly === true || p.isStale === true;
      });
      if (invalidPoint) { reject('landmark-unavailable'); continue; }
      const invalidChain = invalidObservation(indices, validity);
      if (invalidChain) { reject('landmark-integrity'); continue; }

      const source = sources?.[key] ?? null;
      const elapsed = prior ? timeMs - prior.timeMs : Infinity;
      const freshStart = !prior || elapsed > this.gapResetMs || prior.source !== source;
      const accept = () => {
        this.states.set(key, { angle: value, timeMs, source, pending: null });
        result.angles[key] = value;
        result.observedKeys.push(key);
      };
      if (freshStart) { accept(); continue; }

      const limit = Math.max(this.minJumpDeg, this.maxSpeedDegPerSec * elapsed / 1000);
      if (Math.abs(value - prior.angle) <= limit) { accept(); continue; }

      // A stable new pose can be real after a missed transition. Reacquire the
      // current observation once several consecutive observations agree. A
      // single spike cannot become the reference for the following good frame.
      const candidate = prior.pending;
      const consistent = candidate && timeMs - candidate.timeMs <= this.gapResetMs
        && Math.abs(value - candidate.firstAngle) <= this.reacquireToleranceDeg;
      prior.pending = { firstAngle: consistent ? candidate.firstAngle : value,
        timeMs, count: consistent ? candidate.count + 1 : 1 };
      if (prior.pending.count >= this.reacquireFrames) { accept(); continue; }

      result.rejectedKeys.push(key);
      result.reasons[key] = 'angle-innovation';
    }
    return result;
  }
}
