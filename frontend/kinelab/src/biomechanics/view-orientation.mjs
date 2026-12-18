/**
 * Estimates how the body is turned relative to the camera, so each joint angle can
 * be read from the representation that is most accurate for that view.
 *
 * yaw 0° = pure lateral (side-on) view, 90° = facing the camera. The estimate uses
 * the shoulder and hip lines of the 3D world landmarks and is smoothed over time:
 * per-frame depth is noisy, but body orientation changes slowly.
 */

import { JOINTS } from './landmark-indices.mjs';

function lateralYaw(a, b) {
  // Without observed depth the view cannot be estimated; zero depth would read as frontal.
  if (!a || !b || !Number.isFinite(a.z) || !Number.isFinite(b.z)) return null;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz);
  if (len < 0.05) return null;
  // Lateral axis along depth (dz) => side view (yaw 0); along x => frontal (yaw 90).
  return Math.atan2(Math.abs(dx), Math.abs(dz)) * 180 / Math.PI;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export class ViewOrientationEstimator {
  /**
   * @param {Object} [o]
   * @param {number} [o.timeConstantMs=600] EMA time constant for the yaw estimate
   * @param {number} [o.minVisibility=0.5]
   */
  constructor({ timeConstantMs = 600, minVisibility = 0.5 } = {}) {
    this.timeConstantMs = timeConstantMs;
    this.minVisibility = minVisibility;
    this.reset();
  }

  reset() {
    this.yawDeg = null;
    this.lastTs = null;
  }

  _visible(p) {
    return p && Number.isFinite(p.x) && (p.visibility ?? 1) >= this.minVisibility;
  }

  /**
   * @param {Array<Object>|null} world 33 world landmarks
   * @param {number} timestampMs
   * @returns {{ yawDeg: number|null, sagittal2DWeight: number, frontal2DWeight: number }}
   */
  update(world, timestampMs, exerciseId = null) {
    let projectionWeight = 1;
    if (Array.isArray(world)) {
      const ls = world[JOINTS.leftShoulder];
      const rs = world[JOINTS.rightShoulder];
      // Shoulders are rarely occluded in either view; hips are used only as a fallback
      // because the far hip is pulled toward the near one in lateral views.
      let sample = this._visible(ls) && this._visible(rs) ? lateralYaw(ls, rs) : null;
      // A lunge can rotate the shoulders independently of the leg plane.
      if (exerciseId === 'lunge') {
        const a = world[JOINTS.leftHip], b = world[JOINTS.rightHip];
        if (this._visible(a) && this._visible(b) && (a.presence ?? 1) >= this.minVisibility &&
            (b.presence ?? 1) >= this.minVisibility) {
          const pelvis = lateralYaw(a, b);
          // A twisted stance violates the single-plane assumption behind the
          // horizontal stretch. Fade that correction, preserving the view blend.
          if (pelvis !== null && sample !== null) {
            projectionWeight = 1 - smoothstep(15, 30, Math.abs(sample - pelvis));
          }
          sample = pelvis ?? sample;
        }
      }
      if (sample === null) {
        const lh = world[JOINTS.leftHip];
        const rh = world[JOINTS.rightHip];
        if (this._visible(lh) && this._visible(rh)) sample = lateralYaw(lh, rh);
      }
      if (sample !== null) {
        if (this.yawDeg === null || this.lastTs === null) {
          this.yawDeg = sample;
        } else {
          const dt = Math.max(0, timestampMs - this.lastTs);
          const alpha = 1 - Math.exp(-dt / this.timeConstantMs);
          this.yawDeg += alpha * (sample - this.yawDeg);
        }
        this.lastTs = timestampMs;
      }
    }
    const view = this.getWeights();
    if (exerciseId === 'lunge') {
      view.kneeProjectionWeight = projectionWeight;
      // Require a well-observed chain before overriding a lateral image with depth.
      for (const side of ['left', 'right']) {
        const quality = Math.min(...['Hip', 'Knee', 'Ankle'].map(joint => {
          const p = world?.[JOINTS[side + joint]];
          return Math.min(p?.visibility ?? 0, p?.presence ?? 0);
        }));
        view[side + 'KneeDepthWeight'] = Number.isFinite(quality) ? smoothstep(.8, .95, quality) : 0;
      }
    }
    return view;
  }

  /**
   * 2D weights: sagittal-plane angles (knee/hip flexion) project faithfully in a side
   * view; frontal-plane movement (e.g. shoulder abduction) in a front view.
   */
  getWeights() {
    if (this.yawDeg === null) return { yawDeg: null, sagittal2DWeight: 0, frontal2DWeight: 0 };
    return {
      yawDeg: Math.round(this.yawDeg * 10) / 10,
      sagittal2DWeight: 1 - smoothstep(35, 55, this.yawDeg),
      frontal2DWeight: smoothstep(35, 55, this.yawDeg),
    };
  }
}

/** Angle keys measured in the sagittal plane for the exercises this app tracks. */
export const SAGITTAL_ANGLE_KEYS = Object.freeze(['leftKnee', 'rightKnee', 'leftHip', 'rightHip']);

export function imageAngleWeight(key, view, exerciseId, projected, spatial) {
  // Near lunge extension the thigh and shin can align in the image while
  // the knee is still bent in depth. Require both views to support extension
  // and taper away the override when their disagreement is large.
  if (exerciseId === 'lunge' && (key === 'leftKnee' || key === 'rightKnee') &&
      Number.isFinite(projected) && Number.isFinite(spatial)) {
    const extended = smoothstep(150, 165, Math.min(projected, spatial));
    const agreement = 1 - smoothstep(10, 25, Math.abs(projected - spatial));
    const depth = view?.[key + 'DepthWeight'] ?? 0;
    return (view?.sagittal2DWeight ?? 0) * (1 - extended * agreement * depth);
  }
  if (SAGITTAL_ANGLE_KEYS.includes(key)) return view?.sagittal2DWeight ?? 0;
  if (key !== 'leftShoulder' && key !== 'rightShoulder') return 0;
  if (exerciseId === 'shoulder_flexion' || exerciseId === 'shoulder-flexion') return view?.sagittal2DWeight ?? 0;
  if (exerciseId === 'shoulder_abduction' || exerciseId === 'shoulder-abduction') return view?.frontal2DWeight ?? 0;
  return 0;
}

/**
 * Blends 2D and 3D angles by view: lower-limb sagittal angles use the 2D image
 * angle in lateral views (precise) and the 3D world angle in oblique/frontal views
 * (no foreshortening). Shoulder exercises select their own movement plane.
 */
export function blendAnglesByView(angles2D, angles3D, weights, exerciseId = null) {
  const out = {};
  const keys = new Set([...Object.keys(angles2D || {}), ...Object.keys(angles3D || {})]);
  for (const key of keys) {
    const a2 = angles2D?.[key];
    const a3 = angles3D?.[key];
    const w = imageAngleWeight(key, weights, exerciseId, a2, a3);
    if (Number.isFinite(a2) && Number.isFinite(a3)) out[key] = Math.round((w * a2 + (1 - w) * a3) * 100) / 100;
    else out[key] = Number.isFinite(a3) ? a3 : (Number.isFinite(a2) ? a2 : null);
  }
  return out;
}
