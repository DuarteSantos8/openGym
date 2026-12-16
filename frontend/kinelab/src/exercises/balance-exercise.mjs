/**
 * Single-Leg Balance exercise module (Static balance, stability, and postural sway).
 * Tracks timed continuous single-leg hold duration and identifies the stance leg.
 */

import { BaseExercise } from './exercise-base.mjs';
import { JOINTS, LANDMARKS } from '../biomechanics/landmark-indices.mjs';
import { reliable } from '../biomechanics/angle-calculations.mjs';

/** Longer gaps between observed frames end a hold; unobserved time is never credited. */
export const MAX_UNOBSERVED_GAP_MS = 400;

// Vertical separations are fractions of the frame height.
const LIFT_THRESHOLD = 0.055;
const NEUTRAL_MARGIN = 0.01;
const MAX_LEAD_MS = 500;

// The far ankle can be occluded at lift-off in a side view. Heels can
// corroborate onset, but never arm, start or sustain a hold on their own.
function heelObservation(previous, landmarks, time) {
  const left = landmarks[LANDMARKS.LEFT_HEEL], right = landmarks[LANDMARKS.RIGHT_HEEL];
  if (!reliable(left) || !reliable(right)) return null;
  const difference = right.y - left.y;
  const height = Math.abs(difference);
  if (!previous || time <= previous.time || time - previous.time > MAX_UNOBSERVED_GAP_MS) {
    return height < LIFT_THRESHOLD ? { time, neutral: height } : null;
  }
  const shift = height - previous.neutral;
  if (shift < NEUTRAL_MARGIN) return { time, neutral: previous.neutral + 0.1 * shift };
  const stance = difference > 0 ? 'right' : 'left';
  return { time, neutral: previous.neutral, stance, at: previous.stance === stance ? previous.at : time };
}

export class SingleLegBalanceExercise extends BaseExercise {
  constructor(options = {}) {
    super({
      id: 'single_leg_balance',
      name: 'Single-Leg Balance',
      type: 'hold',
      recommendedCamera: 'front',
      description: 'Measures continuous hold time on a single leg. Front camera view recommended.',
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
      phase: 'two_feet', // 'two_feet' | 'holding' | 'touchdown'
      stanceLeg: null, // 'left' | 'right'
      holdStartedAt: null,
      currentHoldSec: 0,
      bestHoldSec: 0,
      totalHoldSec: 0,
      status: 'waiting',
      ankleElevationDiff: 0,
      // A hold may only start after both feet were observed down since the last
      // loss, gap or leg switch.
      feetDownObserved: false,
      lastObservedAt: null,
      neutralDiff: null,
      pendingLift: null,
      heel: null,
      kneeEstimates: null,
    };
  }

  update(state, { landmarks, timestampMs, trackingQuality, kneeEstimates = null }) {
    const next = { ...state, neutralDiff: null, pendingLift: null, heel: null, kneeEstimates: null };

    if (trackingQuality === 'lost' || !Array.isArray(landmarks)) {
      if (state.phase === 'holding') {
        // Hold was interrupted by tracking loss
        next.phase = 'two_feet';
        next.holdStartedAt = null;
        next.currentHoldSec = 0;
      }
      next.status = 'tracking-lost';
      next.ankleElevationDiff = 0;
      next.feetDownObserved = false;
      return next;
    }

    next.kneeEstimates = kneeEstimates;
    const la = landmarks[JOINTS.leftAnkle];
    const ra = landmarks[JOINTS.rightAnkle];
    const lh = landmarks[JOINTS.leftHip];
    const rh = landmarks[JOINTS.rightHip];

    const heel = reliable(lh) && reliable(rh) && state.phase !== 'holding'
      ? heelObservation(state.heel, landmarks, timestampMs) : null;
    next.heel = heel;

    if (!reliable(la) || !reliable(ra) || !reliable(lh) || !reliable(rh)) {
      if (state.phase === 'holding') {
        next.phase = 'two_feet';
        next.holdStartedAt = null;
        next.currentHoldSec = 0;
      }
      next.status = 'partial-tracking';
      next.feetDownObserved = false;
      return next;
    }

    // A stall ends the hold at the last observed frame; the observed part was already
    // credited, so only the touchdown total needs it.
    // Any gap also requires feet to be seen down again before the next hold.
    const gap = Number.isFinite(state.lastObservedAt) && timestampMs - state.lastObservedAt > MAX_UNOBSERVED_GAP_MS;
    const stalled = gap && state.phase === 'holding';
    let prev = state;
    if (stalled) {
      prev = { ...state, phase: 'two_feet', holdStartedAt: null, currentHoldSec: 0, feetDownObserved: false,
        totalHoldSec: Math.round((state.totalHoldSec + state.currentHoldSec) * 10) / 10 };
    } else if (gap) {
      prev = { ...state, feetDownObserved: false };
    }
    Object.assign(next, prev, { lastObservedAt: timestampMs, heel: gap ? null : heel });

    // In screen coordinates: y is 0 at top, 1 at bottom.
    // Higher foot on screen has smaller y.
    // Ankle elevation diff = stance_ankle.y - lifted_ankle.y
    const yDiff = ra.y - la.y; // Positive if left foot is lifted higher than right
    const absDiff = Math.abs(yDiff);
    next.ankleElevationDiff = Math.round(absDiff * 1000) / 1000;

    const activeStance = yDiff > 0 ? 'right' : 'left';
    // Keep the original confirmation threshold. Measure onset relative to the
    // observed two-foot offset so stance perspective alone cannot start a hold.
    const neutral = gap ? null : prev.neutralDiff;
    const excursion = absDiff - (neutral ?? 0);
    const pending = !gap && prev.pendingLift?.stance === activeStance ? prev.pendingLift : null;
    next.pendingLift = null;
    next.neutralDiff = neutral;
    // Hysteresis lets the descending foot approach the floor before touchdown.
    const stillRaised = prev.phase === 'holding' && prev.stanceLeg === activeStance &&
      absDiff > 0.02 && excursion >= NEUTRAL_MARGIN;
    if (absDiff >= LIFT_THRESHOLD || stillRaised) {

      if ((prev.phase === 'two_feet' || prev.phase === 'touchdown') && prev.feetDownObserved === false) {
        // Legacy states without the flag may start; others must first see both feet down.
        next.status = 'feet-down-first';
      } else if (prev.phase === 'two_feet' || prev.phase === 'touchdown') {
        // Began single-leg hold
        next.phase = 'holding';
        next.stanceLeg = activeStance;
        // Credit only a short, continuously observed lead-in on the same side.
        next.holdStartedAt = timestampMs;
        for (const candidate of [pending, next.heel]) {
          if (candidate?.stance === activeStance && timestampMs - candidate.at <= MAX_LEAD_MS) {
            next.holdStartedAt = Math.min(next.holdStartedAt, candidate.at);
          }
        }
        next.heel = null;
        next.currentHoldSec = Math.round((timestampMs - next.holdStartedAt) / 100) / 10;
        next.bestHoldSec = Math.max(prev.bestHoldSec, next.currentHoldSec);
        next.status = 'holding';
      } else if (prev.phase === 'holding') {
        if (prev.stanceLeg === activeStance) {
          // Continue holding
          const elapsed = Math.max(0, (timestampMs - prev.holdStartedAt) / 1000);
          next.currentHoldSec = Math.round(elapsed * 10) / 10;
          next.bestHoldSec = Math.max(prev.bestHoldSec, next.currentHoldSec);
          next.status = 'holding';
        } else {
          // Switched legs mid-hold
          next.phase = 'two_feet';
          next.holdStartedAt = null;
          next.currentHoldSec = 0;
          next.feetDownObserved = false;
          next.status = 'leg-switched';
        }
      }
    } else {
      if (prev.phase !== 'holding' && prev.feetDownObserved && neutral !== null && excursion >= NEUTRAL_MARGIN) {
        next.pendingLift = pending ?? { at: timestampMs, stance: activeStance };
      } else {
        // Slow baseline updates keep a gradual lift from moving its own reference.
        next.neutralDiff = neutral === null || prev.phase === 'holding' || !prev.feetDownObserved
          ? absDiff : neutral + 0.1 * (absDiff - neutral);
      }
      // Both feet on the ground
      next.feetDownObserved = true;
      if (prev.phase === 'holding') {
        const finalHold = prev.currentHoldSec;
        next.totalHoldSec = Math.round((prev.totalHoldSec + finalHold) * 10) / 10;
        next.phase = 'touchdown';
        next.holdStartedAt = null;
        next.currentHoldSec = 0;
        next.status = 'touchdown';
      } else {
        next.phase = 'two_feet';
        next.status = 'ready-to-lift';
      }
    }

    return next;
  }

  getFeedback(state) {
    if (state.status === 'tracking-lost') {
      return 'Feet or legs not visible. Step back so lower body is in view.';
    }
    const map = {
      waiting: 'Stand facing camera with feet shoulder-width apart.',
      'ready-to-lift': 'Both feet down. Lift one foot off the ground to begin hold.',
      holding: `Balancing on ${state.stanceLeg ?? 'one'} leg! Maintain focus and stability.`,
      touchdown: `Foot touched down! Hold duration recorded: ${state.bestHoldSec}s.`,
      'leg-switched': 'Stance leg switched. Reset feet to start new hold.',
      'feet-down-first': 'Place both feet down, then lift one foot to begin a hold.',
    };
    return map[state.status] ?? 'Keep full body in view.';
  }

  getTelemetry(state) {
    return [
      { label: 'CURRENT HOLD', value: `${state.currentHoldSec}s`, highlight: state.phase === 'holding' },
      { label: 'BEST HOLD', value: `${state.bestHoldSec}s` },
      { label: 'STANCE LEG', value: state.stanceLeg ? state.stanceLeg.toUpperCase() : 'BOTH' },
    ];
  }
}
