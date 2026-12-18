/**
 * Lunge movement module.
 * Tracks alternating or single-leg forward/reverse lunges with depth threshold and return to extension.
 */

import { formatAngle } from '../biomechanics/angle-convention.mjs';
import { BaseExercise, resumedAfterTrackingGap } from './exercise-base.mjs';
import { JOINTS } from '../biomechanics/landmark-indices.mjs';

export class LungeExercise extends BaseExercise {
  constructor(options = {}) {
    super({
      id: 'lunge',
      name: 'Lunge',
      type: 'repetition',
      recommendedCamera: 'side',
      description: 'Monitors lead-knee flexion and upright recovery during lunges. Side camera angle recommended.',
      requiredLandmarks: [
        JOINTS.leftHip, JOINTS.rightHip,
        JOINTS.leftKnee, JOINTS.rightKnee,
        JOINTS.leftAnkle, JOINTS.rightAnkle,
      ],
      ...options,
    });
  }

  createState() {
    return {
      phase: 'standing', // 'standing' | 'descending' | 'deep_lunge' | 'recovering'
      reps: 0,
      leadLeg: null, // 'left' | 'right'
      deepFrames: 0,
      leftDepthFrames: 0,
      rightDepthFrames: 0,
      standingFrames: 0,
      enteredDeepAt: null,
      lastRepAt: -Infinity,
      status: 'waiting',
      armed: false, // set once standing is observed; see MAX_REP_TRACKING_GAP_MS
      lastObservedAt: null,
      leadKneeAngle: null,
      depthSide: null,
      depthAngle: null,
      completedSide: null,
    };
  }

  update(state, { landmarks, angles, timestampMs, trackingQuality }) {
    const next = { ...state, justHitDepth: false, justCompletedRep: false, completedSide: null };

    const lk = angles?.leftKnee;
    const rk = angles?.rightKnee;

    const restart = resumedAfterTrackingGap(state, timestampMs);
    if (restart) Object.assign(next, { phase: 'standing', armed: false, deepFrames: 0,
      standingFrames: 0, leftDepthFrames: 0, rightDepthFrames: 0, enteredDeepAt: null, depthAngle: null, depthSide: null });

    const missingDepthSide = next.depthSide && !Number.isFinite(angles?.[next.depthSide + 'Knee']);
    if (trackingQuality === 'lost' || missingDepthSide || (!Number.isFinite(lk) && !Number.isFinite(rk))) {
      // Keep an already confirmed depth over a short loss. Evidence for a
      // consecutive-frame threshold must always restart after a missing sample.
      next.deepFrames = 0;
      next.leftDepthFrames = next.rightDepthFrames = 0;
      next.standingFrames = 0;
      next.leadKneeAngle = null;
      next.leadLeg = null;
      next.status = trackingQuality === 'lost' ? 'tracking-lost' : 'partial-tracking';
      return next;
    }

    // Determine lead knee (the more deeply flexed leg)
    let leadKnee = null;
    let leadSide = 'unknown';

    if (Number.isFinite(lk) && Number.isFinite(rk)) {
      if (lk < rk) {
        leadKnee = lk;
        leadSide = 'left';
      } else {
        leadKnee = rk;
        leadSide = 'right';
      }
    } else {
      leadKnee = Number.isFinite(lk) ? lk : rk;
      leadSide = Number.isFinite(lk) ? 'left' : 'right';
    }

    next.leadKneeAngle = leadKnee;
    next.leadLeg = leadSide;

    const preset = this.getPresetConfig();
    const lungeDepthThreshold = 105 + preset.angleToleranceDeg;
    const uprightThreshold = 150 - Math.max(0, preset.angleToleranceDeg / 2);
    const holdFrames = preset.requiredHoldFrames;

    next.lastObservedAt = timestampMs;

    // Confirm depth on one knee. The minimum can jump between legs as
    // they cross, so a single shared frame counter can invent a hold.
    next.leftDepthFrames = next.phase !== 'standing' && Number.isFinite(lk) && lk <= lungeDepthThreshold
      ? next.leftDepthFrames + 1 : 0;
    next.rightDepthFrames = next.phase !== 'standing' && Number.isFinite(rk) && rk <= lungeDepthThreshold
      ? next.rightDepthFrames + 1 : 0;
    next.deepFrames = Math.max(next.leftDepthFrames, next.rightDepthFrames);
    if (next.leftDepthFrames >= holdFrames && (next.depthAngle === null || lk < next.depthAngle)) {
      next.depthAngle = lk;
      next.depthSide = 'left';
    }
    if (next.rightDepthFrames >= holdFrames && (next.depthAngle === null || rk < next.depthAngle)) {
      next.depthAngle = rk;
      next.depthSide = 'right';
    }
    switch (next.phase) {
      case 'standing':
        if (next.armed === false) {
          next.armed = leadKnee >= uprightThreshold; // the same upright test that completes a lunge
          next.status = next.armed ? 'standing-ready' : 'waiting';
        } else if (leadKnee <= 130) {
          next.phase = 'descending';
          next.depthSide = null;
          next.depthAngle = null;
          next.status = 'lowering';
          next.deepFrames = 0;
        } else {
          next.status = 'standing-ready';
        }
        break;

      case 'descending':
        if (leadKnee <= lungeDepthThreshold) {
          if (next.deepFrames >= holdFrames) {
            next.phase = 'deep_lunge';
            next.enteredDeepAt = timestampMs;
            next.status = 'depth-reached';
            next.deepFrames = 0;
            next.justHitDepth = true;
          }
        } else if (leadKnee > 145) {
          next.phase = 'standing';
          next.status = 'standing-ready';
        } else {
          next.deepFrames = 0;
        }
        break;

      case 'deep_lunge':
        if (leadKnee > lungeDepthThreshold + 15) {
          next.phase = 'recovering';
          next.status = 'rising';
          next.standingFrames = 0;
        }
        break;

      case 'recovering':
        if (leadKnee >= uprightThreshold) {
          next.standingFrames++;
          if (
            next.standingFrames >= holdFrames &&
            timestampMs - next.enteredDeepAt >= preset.minPhaseDurationMs &&
            timestampMs - next.lastRepAt >= 600
          ) {
            next.reps++;
            next.lastRepAt = timestampMs;
            next.phase = 'standing';
            next.status = 'completed';
            next.standingFrames = 0;
            next.justCompletedRep = true;
            next.completedSide = next.depthSide;
            next.depthSide = null;
            next.depthAngle = null;
          }
        } else {
          next.standingFrames = 0;
          if (leadKnee <= lungeDepthThreshold) {
            next.phase = 'deep_lunge';
            next.status = 'depth-reached';
          }
        }
        break;
    }

    return next;
  }

  getFeedback(state) {
    if (state.status === 'tracking-lost' || !Number.isFinite(state.leadKneeAngle)) {
      return 'Leg landmarks lost. Step into full view of the camera.';
    }
    const map = {
      waiting: 'Stand upright with side view to camera.',
      'standing-ready': 'Ready. Step forward or backward into a lunge.',
      lowering: 'Lowering... Drop back knee toward floor while keeping torso upright.',
      'depth-reached': 'Target lunge depth reached. Push through front foot to stand.',
      rising: 'Returning to upright position...',
      completed: 'Lunge repetition completed! Ready for next rep.',
    };
    return map[state.status] ?? 'Maintain side-profile visibility.';
  }

  getTelemetry(state) {
    return [
      { label: 'LUNGES', value: state.reps, highlight: true },
      { label: 'LEAD LEG', value: state.leadLeg ? state.leadLeg.toUpperCase() : '—' },
      { label: 'KNEE', value: formatAngle('Knee', state.leadKneeAngle) },
    ];
  }
}
