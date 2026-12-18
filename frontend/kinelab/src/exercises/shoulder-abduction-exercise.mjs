/**
 * Shoulder Flexion / Abduction exercise module (Upper body mobility).
 * Measures arm elevation from rest at side to overhead reach, comparing left and right symmetry.
 */

import { BaseExercise, resumedAfterTrackingGap } from './exercise-base.mjs';
import { JOINTS } from '../biomechanics/landmark-indices.mjs';

function observeArm(previous, angle, timestampMs, restThreshold, peakThreshold) {
  const visible = Number.isFinite(angle);
  const stillArmed = previous?.armed === true && !resumedAfterTrackingGap(previous, timestampMs);
  const atRest = visible && angle <= restThreshold;
  return {
    armed: stillArmed || atRest,
    lastObservedAt: visible ? timestampMs : (previous?.lastObservedAt ?? null),
    restAt: atRest ? timestampMs : (stillArmed ? previous.restAt ?? null : null),
    // Missing is not a below-threshold observation. Keep, but do not add to,
    // peak evidence until this same arm reappears or its observation expires.
    peakFrames: stillArmed && (!visible || angle >= peakThreshold)
      ? (previous.peakFrames ?? 0) + Number(visible)
      : 0,
  };
}

export class ShoulderAbductionExercise extends BaseExercise {
  constructor(options = {}) {
    super({
      id: 'shoulder_abduction',
      name: 'Shoulder Abduction',
      type: 'repetition',
      recommendedCamera: 'front',
      description: 'Tracks arm elevation from sides to overhead with left/right range comparison. Front camera recommended.',
      requiredLandmarks: [
        JOINTS.leftShoulder, JOINTS.rightShoulder,
        JOINTS.leftElbow, JOINTS.rightElbow,
        JOINTS.leftHip, JOINTS.rightHip,
      ],
      ...options,
    });
  }

  createState() {
    return {
      phase: 'rest', // 'rest' | 'elevating' | 'peak' | 'lowering'
      reps: 0,
      restFrames: 0,
      enteredPeakAt: null,
      lastRepAt: -Infinity,
      status: 'waiting',
      arms: {}, // each shoulder must be seen at rest before it can drive a rep
      activeSide: null,
      activeStartMs: null,
      leftAngle: null,
      rightAngle: null,
      maxElevationDeg: 0,
    };
  }

  update(state, { angles, timestampMs, trackingQuality }) {
    const next = { ...state, completedSide: null, completedStartMs: undefined };

    if (trackingQuality === 'lost') {
      next.status = 'tracking-lost';
      next.phase = 'rest';
      next.activeSide = null;
      next.activeStartMs = null;
      next.restFrames = 0;
      next.enteredPeakAt = null;
      next.leftAngle = null;
      next.rightAngle = null;
      next.arms = { ...state.arms };
      for (const side of ['left', 'right']) {
        if (next.arms[side]) next.arms[side] = { ...next.arms[side], peakFrames: 0, restAt: null };
      }
      return next;
    }

    const la = angles?.leftShoulder;
    const ra = angles?.rightShoulder;

    next.leftAngle = la;
    next.rightAngle = ra;

    if (!Number.isFinite(la) && !Number.isFinite(ra)) {
      next.status = 'partial-tracking';
      return next;
    }

    const preset = this.getPresetConfig();
    const peakThreshold = 140 - preset.angleToleranceDeg;
    const restThreshold = 45 + Math.max(0, preset.angleToleranceDeg / 2);
    const holdFrames = preset.requiredHoldFrames;

    // A confirmed peak belongs to one arm. Discard old states with no marked side,
    // and do not let the visible arm keep an occluded arm's repetition alive.
    const afterPeak = next.phase === 'peak' || next.phase === 'lowering';
    if (afterPeak && (!next.activeSide || resumedAfterTrackingGap(state.arms?.[next.activeSide], timestampMs))) {
      Object.assign(next, { phase: 'rest', activeSide: null, activeStartMs: null, restFrames: 0, enteredPeakAt: null });
    }
    const observe = previous => ({
      left: observeArm(previous?.left, la, timestampMs, restThreshold, peakThreshold),
      right: observeArm(previous?.right, ra, timestampMs, restThreshold, peakThreshold),
    });
    next.arms = observe(state.arms);
    const leftElevation = next.arms.left.armed && Number.isFinite(la) ? la : -Infinity;
    const rightElevation = next.arms.right.armed && Number.isFinite(ra) ? ra : -Infinity;
    const side = next.activeSide ?? (leftElevation >= rightElevation ? 'left' : 'right');
    const currentElevation = side === 'left' ? leftElevation : rightElevation;
    if (!Number.isFinite(currentElevation)) {
      next.status = next.activeSide ? 'partial-tracking' : 'waiting';
      return next;
    }
    next.maxElevationDeg = Math.max(next.maxElevationDeg, currentElevation);

    switch (next.phase) {
      case 'rest':
        if (currentElevation > restThreshold + 15) {
          next.phase = 'elevating';
          next.status = 'raising';
          next.maxElevationDeg = currentElevation;
        } else {
          next.status = 'arms-down';
        }
        break;

      case 'elevating': {
        // Choose the arm that confirms a peak, not the one that started higher.
        const leftPeak = Number.isFinite(leftElevation) && next.arms.left.peakFrames >= holdFrames;
        const rightPeak = Number.isFinite(rightElevation) && next.arms.right.peakFrames >= holdFrames;
        const hiddenPeak = (!Number.isFinite(la) && next.arms.left.peakFrames > 0) ||
          (!Number.isFinite(ra) && next.arms.right.peakFrames > 0);
        if (leftPeak || rightPeak) {
          next.activeSide = leftPeak && rightPeak ? side : (leftPeak ? 'left' : 'right');
          next.activeStartMs = next.arms[next.activeSide].restAt;
          next.phase = 'peak';
          next.enteredPeakAt = timestampMs;
          next.status = 'peak-reached';
          next.maxElevationDeg = next.activeSide === 'left' ? la : ra;
        } else if (currentElevation < restThreshold && !hiddenPeak) {
          next.phase = 'rest';
          next.status = 'arms-down';
        }
        break;
      }

      case 'peak':
        if (currentElevation < peakThreshold - 15) {
          next.phase = 'lowering';
          next.status = 'lowering';
          next.restFrames = 0;
        }
        break;

      case 'lowering':
        if (currentElevation <= restThreshold) {
          next.restFrames++;
          if (
            next.restFrames >= holdFrames &&
            timestampMs - next.enteredPeakAt >= preset.minPhaseDurationMs &&
            timestampMs - next.lastRepAt >= 500
          ) {
            next.reps++;
            next.lastRepAt = timestampMs;
            next.phase = 'rest';
            next.completedSide = next.activeSide;
            next.completedStartMs = next.activeStartMs ?? null;
            next.activeSide = null;
            next.activeStartMs = null;
            next.status = 'completed';
            next.restFrames = 0;
            next.maxElevationDeg = 0;
            // A lagging arm still raised in this same bilateral movement is not
            // a second rep. Each arm needs a fresh observed rest for the next rep.
            next.arms = observe(null);
          }
        } else if (currentElevation >= peakThreshold) {
          next.phase = 'peak';
          next.status = 'peak-reached';
        }
        break;
    }

    return next;
  }

  getFeedback(state) {
    if (state.status === 'tracking-lost') {
      return 'Upper body lost. Face camera with torso and arms visible.';
    }
    const map = {
      waiting: 'Stand facing camera with arms relaxed at your sides.',
      'arms-down': 'Ready. Raise your arms out to the sides and overhead.',
      raising: 'Raising arms... Reach upward as high as comfortable.',
      'peak-reached': 'Peak elevation reached! Lower arms slowly back to sides.',
      lowering: 'Lowering arms in control...',
      completed: 'Repetition completed! Left/right range recorded.',
    };
    return map[state.status] ?? 'Maintain upper body visibility.';
  }

  getTelemetry(state) {
    return [
      { label: 'REPS', value: state.reps, highlight: true },
      { label: 'LEFT ARM', value: Number.isFinite(state.leftAngle) ? `${Math.round(state.leftAngle)}°` : '—' },
      { label: 'RIGHT ARM', value: Number.isFinite(state.rightAngle) ? `${Math.round(state.rightAngle)}°` : '—' },
    ];
  }
}
