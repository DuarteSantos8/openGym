import { ExerciseRegistry } from './exercise-registry.mjs';
import { SENSITIVITY_PRESETS } from './exercise-base.mjs';
import { getJointAngles, reliable, trackingStatus } from '../biomechanics/angle-calculations.mjs';
import { PrecisionEngine } from '../precision/precision-engine.mjs';

const shoulders = new Set(['shoulder_abduction', 'shoulder_flexion']);

// One session per tracked person. Never modify the UI's singleton registry.
export function createExerciseCoach(id, sensitivity = 'normal') {
  const exercise = typeof id === 'string' && new ExerciseRegistry().get(id);
  if (!exercise || !Object.hasOwn(SENSITIVITY_PRESETS, sensitivity)) throw new RangeError('Unknown exercise or preset');
  exercise.setSensitivity(sensitivity);
  const threshold = exercise.getPresetConfig().confidenceThreshold;
  const timed = exercise.type === 'hold';
  const engine = new PrecisionEngine();
  engine.setExercise(exercise.id, shoulders);
  let state = exercise.createState();
  let last = -Infinity;

  function reset() {
    engine.reset();
    state = exercise.reset(state);
    last = -Infinity;
  }

  function update({ landmarks, timestampMs, width, height, imageQuality = null }) {
    if (![timestampMs, width, height].every(Number.isFinite) || width <= 0 || height <= 0 ||
        timestampMs <= last || (landmarks != null && !Array.isArray(landmarks))) {
      throw new RangeError('Expected ordered frames with positive dimensions and pose landmarks');
    }
    last = timestampMs;
    engine.noteImageQuality(imageQuality);
    engine.validate(landmarks, timestampMs, threshold, width / height);
    const angles = getJointAngles(landmarks, width, height, threshold);
    const missing = exercise.requiredLandmarks.filter(i => !reliable(landmarks?.[i], threshold));
    // A side view can hide the far limb. Require one complete visible chain.
    const available = timed ? missing.length === 0 : ['left', 'right'].some(side =>
      shoulders.has(exercise.id) ? Number.isFinite(angles[side + 'Shoulder']) :
        Number.isFinite(angles[side + 'Knee']) &&
        (exercise.id !== 'sit_to_stand' || Number.isFinite(angles[side + 'Hip'])));
    const tracking = trackingStatus(landmarks, threshold, exercise.id);
    const verdict = engine.judge({ timeMs: timestampMs, measurementAvailable: available && tracking !== 'lost' });
    const { held } = engine.dispatch(verdict, { timed });
    if (!held) {
      state = exercise.update(state, { angles, landmarks, timestampMs, width, height,
        trackingQuality: verdict.usable ? tracking : 'lost' });
    }
    const quality = engine.status();
    return {
      id: exercise.id, camera: exercise.recommendedCamera, status: state.status,
      measured: verdict.usable, missing, reasons: [...verdict.reasons],
      feedback: verdict.usable ? exercise.getFeedback(state) : quality.reason ?? 'Check camera framing.',
      lighting: quality.lightingGuidance, telemetry: exercise.getTelemetry(state),
      unit: timed ? 'seconds' : 'reps', value: timed ? state.currentHoldSec : state.reps,
    };
  }
  return { update, reset };
}
