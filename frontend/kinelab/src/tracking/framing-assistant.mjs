/**
 * Body Framing Assistant: Evaluates camera field-of-view, limb presence,
 * and positioning to guide the user into the optimal exercise tracking zone.
 */

import { ANGLE_DEFINITIONS, observedChain } from '../biomechanics/angle-calculations.mjs';
import { JOINTS, LANDMARKS } from '../biomechanics/landmark-indices.mjs';
import { LEVEL_TOLERANCE_DEG, PITCH_TOLERANCE_DEG } from './device-level.mjs';

/** Body height as a fraction of the frame: below this the person is too far away. */
const MIN_BODY_FRACTION = 0.4; // seated sit-to-stand starts are ~60% of standing height
/** Hips this far from the centre row (phone level) mean the camera is not at hip height. */
const HIP_ROW_TOLERANCE = 0.13;
const STANDING_KNEE_DEG = 160; // image-plane knee angle; setup prompts only when standing

export const EXERCISE_REQUIREMENTS = Object.freeze({
  'squat': ['upperBody', 'torso', 'lowerBody'],
  'sit-to-stand': ['upperBody', 'torso', 'lowerBody'],
  'sit_to_stand': ['upperBody', 'torso', 'lowerBody'],
  'lunge': ['upperBody', 'torso', 'lowerBody'],
  'single-leg-balance': ['upperBody', 'torso', 'lowerBody'],
  'single_leg_balance': ['upperBody', 'torso', 'lowerBody'],
  'shoulder-flexion': ['upperBody', 'torso', 'arms'],
  'shoulder_flexion': ['upperBody', 'torso', 'arms'],
  'shoulder-abduction': ['upperBody', 'torso', 'arms'],
  'shoulder_abduction': ['upperBody', 'torso', 'arms'],
  'free': ['upperBody'],
});

// Free mode has no exercise-specific framing preset. Match the guided joint
// and its 0.70 observation floor without changing any measured angle.
function freeJointCue(landmarks, joint, side) {
  if (!['Knee', 'Hip', 'Elbow', 'Shoulder'].includes(joint)) return null;
  const selected = side === 'left' || side === 'right' ? side : null;
  const chains = ANGLE_DEFINITIONS.filter(d => d.key.endsWith(joint) && (!selected || d.key.startsWith(selected)));
  if (chains.some(def => observedChain(def, landmarks))) return null;
  const name = (selected ? selected + ' ' : '') + joint.toLowerCase();
  if (joint === 'Knee' && chains.every(d =>
    [d.from, d.joint, d.to].some(i => Number.isFinite(landmarks[i]?.y) && landmarks[i].y > 1))) {
    return 'Tilt the camera down or move it farther away until hip, knee and ankle fit.';
  }
  if (joint === 'Knee' && chains.every(d => {
    const ankle = landmarks[d.to];
    return !ankle || Math.min(ankle.visibility ?? 0, ankle.presence ?? 1) < .7;
  })) {
    return 'Clear the view of your ' + (selected ? selected + ' ' : '') + 'ankle. Show hip, knee and ankle together.';
  }
  const ends = { Knee: 'hip and ankle', Hip: 'shoulder and knee',
    Elbow: 'shoulder and wrist', Shoulder: 'elbow and hip' };
  return 'Show your ' + name + ' with the ' + ends[joint] + ' on the same side.';
}

export class FramingAssistant {
  constructor({ minVisibility = 0.5 } = {}) {
    this.minVisibility = minVisibility;
  }

  _isReliable(pt) {
    return Boolean(
      pt &&
      Number.isFinite(pt.x) &&
      Number.isFinite(pt.y) &&
      pt.x >= 0 && pt.x <= 1 && pt.y >= 0 && pt.y <= 1 &&
      pt.isReliable !== false && !pt.isStale && !pt.displayOnly &&
      (pt.visibility === undefined || pt.visibility >= this.minVisibility) &&
      (pt.presence === undefined || pt.presence >= this.minVisibility)
    );
  }

  _checkSegment(landmarks, indices) {
    if (!Array.isArray(landmarks)) return false;
    // Segment is present if at least half of the key indices are reliably detected
    const count = indices.filter(idx => this._isReliable(landmarks[idx])).length;
    return count >= Math.max(1, Math.floor(indices.length / 2));
  }

  _completeChain(landmarks, indices) {
    return indices.every(idx => this._isReliable(landmarks[idx]));
  }

  /**
   * @param {Array<Object>|null} landmarks
   * @param {string} [exerciseId]
   * @param {Object} [view]
   * @param {number|null} [view.yawDeg] body yaw from ViewOrientationEstimator (0 = side-on)
   * @param {'side'|'front'|'any'} [view.recommendedView] the exercise's camera recommendation
   * @param {{rollDeg:number, pitchDeg:number}|null} [view.tilt] phone tilt (device-level.mjs)
   */
  evaluate(landmarks, exerciseId = 'free', { yawDeg = null, recommendedView = 'any', tilt = null, setupGuidance = true, aspect = 1, joint, side } = {}) {
    if (!Array.isArray(landmarks) || landmarks.length === 0) {
      return {
        status: 'inadequate',
        missingSegments: ['all'],
        guidance: 'Step into camera view — No body detected',
        segments: { head: false, upperBody: false, arms: false, torso: false, lowerBody: false },
      };
    }

    const segments = {
      head: this._checkSegment(landmarks, [LANDMARKS.NOSE, LANDMARKS.LEFT_EAR, LANDMARKS.RIGHT_EAR]),
      upperBody: this._checkSegment(landmarks, [JOINTS.leftShoulder, JOINTS.rightShoulder]),
      // One complete same-side chain supports a side view. Opposite-side fragments
      // cannot be combined into a usable shoulder or leg measurement.
      arms: [[JOINTS.leftHip, JOINTS.leftShoulder, JOINTS.leftElbow, JOINTS.leftWrist],
        [JOINTS.rightHip, JOINTS.rightShoulder, JOINTS.rightElbow, JOINTS.rightWrist]]
        .some(ids => this._completeChain(landmarks, ids)),
      torso: this._checkSegment(landmarks, [JOINTS.leftHip, JOINTS.rightHip]),
      lowerBody: [[JOINTS.leftHip, JOINTS.leftKnee, JOINTS.leftAnkle],
        [JOINTS.rightHip, JOINTS.rightKnee, JOINTS.rightAnkle]]
        .some(ids => this._completeChain(landmarks, ids)),
    };

    const normalizedKey = String(exerciseId || 'free').toLowerCase();
    const required = EXERCISE_REQUIREMENTS[normalizedKey] ||
      EXERCISE_REQUIREMENTS[normalizedKey.replace(/_/g, '-')] ||
      EXERCISE_REQUIREMENTS.free;
    if (normalizedKey === 'free') {
      const guidance = freeJointCue(landmarks, joint, side);
      if (guidance) return { status: 'inadequate', missingSegments: ['selectedJoint'], segments, guidance };
    }
    const missingSegments = required.filter(seg => !segments[seg]);

    const prettyName = normalizedKey.replace(/[_-]/g, ' ');
    let status = 'optimal';
    let guidance = `Framing optimal for ${prettyName}`;

    if (missingSegments.length > 0) {
      if (missingSegments.includes('lowerBody')) {
        status = 'inadequate';
        const belowFrame = [JOINTS.leftKnee, JOINTS.rightKnee, JOINTS.leftAnkle, JOINTS.rightAnkle]
          .some(i => Number.isFinite(landmarks[i]?.y) && landmarks[i].y > 1);
        guidance = belowFrame
          ? `Lower or tilt the camera down: show your hip, knee and foot for ${prettyName}`
          : `Reposition the camera: show one complete hip, knee and foot for ${prettyName}`;
      } else if (missingSegments.includes('arms')) {
        status = 'inadequate';
        guidance = 'Show one complete arm: shoulder, elbow and hand, with your hip in view';
      } else if (missingSegments.includes('upperBody') || missingSegments.includes('torso')) {
        status = 'inadequate';
        guidance = `Move into frame: Torso and shoulders needed`;
      } else {
        status = 'partial';
        guidance = `Adjust camera: Some limbs partially out of view`;
      }
    }

    // Camera setup: level phone, whole body at a reasonable size, camera at hip height.
    if (status === 'optimal') {
      const setup = setupGuidance ? this._setupGuidance(landmarks, required, tilt, aspect) : null;
      if (setup) {
        status = 'partial';
        guidance = setup;
      }
    }

    // Camera orientation: single-camera knee error is ~2.5x higher on the far leg in a
    // lateral view and grows quickly as the view turns oblique, so ask for the view
    // each exercise is measured in once the body itself is framed well.
    if (status === 'optimal' && Number.isFinite(yawDeg)) {
      if (recommendedView === 'side' && yawDeg > 40) {
        status = 'partial';
        guidance = `Turn side-on to the camera for accurate ${prettyName} angles`;
      } else if (recommendedView === 'front' && yawDeg < 50) {
        status = 'partial';
        guidance = `Face the camera for accurate ${prettyName} tracking`;
      }
    }

    return {
      status,
      missingSegments,
      guidance,
      segments,
      yawDeg: Number.isFinite(yawDeg) ? yawDeg : null,
    };
  }

  _setupGuidance(landmarks, required, tilt, aspect = 1) {
    if (tilt && Math.abs(tilt.rollDeg) >= LEVEL_TOLERANCE_DEG) {
      return `Level the phone: tilted ${Math.round(Math.abs(tilt.rollDeg))}° sideways`;
    }
    if (!required.includes('lowerBody') || !this._standingUpright(landmarks, aspect)) return null;
    const headVisible = [LANDMARKS.NOSE, LANDMARKS.LEFT_EAR, LANDMARKS.RIGHT_EAR]
      .some(i => this._isReliable(landmarks[i]));
    const ys = [LANDMARKS.NOSE, LANDMARKS.LEFT_EAR, LANDMARKS.RIGHT_EAR, JOINTS.leftAnkle, JOINTS.rightAnkle]
      .map(i => landmarks[i]).filter(p => this._isReliable(p)).map(p => p.y);
    if (headVisible && ys.length >= 2 && Math.max(...ys) - Math.min(...ys) < MIN_BODY_FRACTION) {
      return 'Move closer a little, keeping your head and feet inside the camera view';
    }
    if (tilt && Math.abs(tilt.pitchDeg) < PITCH_TOLERANCE_DEG) {
      const hips = [landmarks[JOINTS.leftHip], landmarks[JOINTS.rightHip]].filter(p => this._isReliable(p));
      if (hips.length) {
        const hipY = hips.reduce((s, p) => s + p.y, 0) / hips.length;
        // Phone upright and level: the centre row is at camera height.
        if (hipY < 0.5 - HIP_ROW_TOLERANCE) return 'Raise the camera to hip height';
        if (hipY > 0.5 + HIP_ROW_TOLERANCE) return 'Lower the camera to hip height';
      }
    }
    return null;
  }

  // Distance and camera height are judged in the standing posture only: at squat depth
  // or seated, body span and hip height reflect the movement, not the camera setup.
  // aspect = frame width / height; normalized x is scaled to pixel proportions.
  _standingUpright(landmarks, aspect = 1) {
    const knees = [
      [JOINTS.leftHip, JOINTS.leftKnee, JOINTS.leftAnkle],
      [JOINTS.rightHip, JOINTS.rightKnee, JOINTS.rightAnkle],
    ].map(ids => ids.map(i => landmarks[i]))
      .filter(pts => pts.every(p => this._isReliable(p)))
      .map(([h, k, a]) => {
        const u = [(h.x - k.x) * aspect, h.y - k.y];
        const v = [(a.x - k.x) * aspect, a.y - k.y];
        const cos = (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v) || 1);
        return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
      });
    return knees.length > 0 && knees.every(deg => deg >= STANDING_KNEE_DEG);
  }
}

export const defaultFramingAssistant = new FramingAssistant();

// Optional speech only. A brief occlusion or a suspended tab is not a sustained warning.
export class FramingCoach {
  constructor() { this.reset(); }

  reset() {
    this.last = this.since = this.spokenAt = -Infinity;
    this.current = null;
    this.warned = false;
  }

  update(framing, now) {
    if (!Number.isFinite(now) || !framing) { this.reset(); return null; }
    if (now < this.last || now - this.last > 600) this.reset();
    this.last = now;
    const message = framing.status === 'optimal' ? '' : framing.guidance;
    if (message !== this.current) {
      this.current = message;
      this.since = now;
    }
    if (this.last - this.since < (message ? 1000 : 800)) return null;
    if (message && now - this.spokenAt >= 8000) {
      this.spokenAt = now;
      this.warned = true;
      return message;
    }
    if (!message && this.warned && now - this.spokenAt >= 3000) {
      this.warned = false;
      return 'Camera framing restored.';
    }
    return null;
  }
}
