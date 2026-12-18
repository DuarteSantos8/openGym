/** Beginner-facing feedback. This module never supplies measurements to analysis. */
import { ANGLE_DEFINITIONS, observedChain } from '../biomechanics/angle-calculations.mjs';
import { angleReliability } from '../biomechanics/angle-reliability.mjs';
import { displayAngle } from '../biomechanics/angle-convention.mjs';

const MOVEMENTS = Object.freeze({
  squat: { title: 'Knee bend', joint: 'Knee', setup: 'Turn side-on. Keep your hip, knee and ankle in view.', cue: 'Bend and straighten at a comfortable pace.' },
  sit_to_stand: { title: 'Sit to stand', joint: 'Knee', setup: 'Place a stable chair side-on. Show your shoulder, hip, knee and ankle.', cue: 'Move between sitting and standing at your own pace.' },
  lunge: { title: 'Knee bend in a lunge', joint: 'Knee', setup: 'Turn side-on. Keep both feet and your hips in view.', cue: 'Keep the tracked leg visible as you bend and return.' },
  shoulder_abduction: { title: 'Arm raise to the side', joint: 'Shoulder', setup: 'Face the camera. Leave room for your shoulder, elbow and wrist as you raise your arm.', cue: 'Raise your arm to the side within a comfortable range.' },
  shoulder_flexion: { title: 'Arm raise forward', joint: 'Shoulder', setup: 'Turn side-on. Leave room for your shoulder, elbow and wrist as you raise your arm.', cue: 'Raise your arm forward within a comfortable range.' },
  single_leg_balance: { title: 'Single-leg balance', joint: null, setup: 'Face the camera with both feet visible. Keep support within reach.', cue: 'Use the balance timer. Put both feet down before a new hold.' },
  free: { title: 'Explore your movement', joint: 'Knee', setup: 'Show the whole joint and the body segments on either side of it.', cue: 'Move slowly and watch the angle change.' },
});

const normalize = id => String(id ?? 'squat').replaceAll('-', '_');
const confidence = point => Number.isFinite(point?.visibility) || Number.isFinite(point?.presence)
  ? Math.min(point.visibility ?? 1, point.presence ?? 1) : 0;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const cap = (value, min, max) => Math.max(min, Math.min(max, value));

export function practiceTarget(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = typeof value === 'number' ? value : Number(value);
  return finite(number) && number >= 5 && number <= 180 ? number : null;
}

/** Pure model used by the live UI and regression tests. Interior exports stay unchanged. */
export function deriveGuidedRom({
  exerciseId = 'squat', live = false, starting = false, usable = false, held = false,
  rejected = false, angles = {}, landmarks = null, view = null, side = 'auto',
  joint = 'Knee', targetDeg = null, previousKey = null, framing = null,
  holdSeconds = null, feedback = '', bodyLock = 'lost',
} = {}) {
  const id = normalize(exerciseId);
  const movement = MOVEMENTS[id] ?? MOVEMENTS.free;
  const selectedJoint = id === 'free' && ['Knee', 'Hip', 'Elbow', 'Shoulder'].includes(joint) ? joint : movement.joint;
  const target = practiceTarget(targetDeg);
  const base = { exerciseId: id, title: movement.title, setup: movement.setup, joint: selectedJoint,
    value: null, key: null, progress: null, target, reached: false, kind: selectedJoint ? 'angle' : 'balance',
    state: starting ? 'starting' : live ? 'paused' : 'waiting',
    status: starting ? 'Starting camera' : live ? 'Tracking paused' : 'Ready when you are',
    cue: starting ? 'Allow camera access when your browser asks.' : !live ? 'Start your camera, then follow the positioning cue.' : 'Bring the whole joint back into view. Progress is paused.',
  };
  if (!live || starting) return base;
  if (bodyLock === 'recovering' && (!usable || held || rejected)) {
    return { ...base, status: 'Reacquiring body', cue: 'Hold position. Measurements are paused.' };
  }
  if (bodyLock === 'visible' && framing?.missingSegments?.includes('lowerBody') &&
      (!usable || held || rejected)) {
    return { ...base, status: 'Show knees and feet', cue: 'Step back or lower the camera. Clear objects blocking your legs.' };
  }
  if (!usable || held || rejected) {
    base.cue = framing?.status && framing.status !== 'optimal' ? framing.guidance :
      held ? 'Briefly hidden — reacquiring. The angle and progress are paused.' : 'Tracking paused. Keep the joint visible and check the lighting.';
    return base;
  }
  if (!selectedJoint) {
    if (!finite(holdSeconds) || holdSeconds < 0) return base;
    return { ...base, value: holdSeconds, state: 'observed', status: 'Observed hold',
      cue: feedback || movement.cue, target: null };
  }

  const reliability = angleReliability(angles, landmarks, view);
  const candidates = ANGLE_DEFINITIONS.filter(def => def.key.endsWith(selectedJoint) &&
    (side === 'auto' || def.key.startsWith(side)) && finite(angles?.[def.key]) &&
    angles[def.key] >= 0 && angles[def.key] <= 180 && observedChain(def, landmarks) && !reliability[def.key]?.low)
    .map(def => ({ def, score: Math.min(...[def.from, def.joint, def.to].map(i => confidence(landmarks[i]))) }));
  // Keep the current side when confidence is effectively tied; never average two limbs.
  candidates.sort((a, b) => Math.abs(a.score - b.score) < 0.05
    ? Number(b.def.key === previousKey) - Number(a.def.key === previousKey) : b.score - a.score);
  // In free mode, follow an observed side through small confidence fluctuations.
  // A missing or unreliable chain is never eligible for this preference.
  const incumbent = id === 'free' && side === 'auto'
    ? candidates.find(candidate => candidate.def.key === previousKey) : null;
  const selected = incumbent && candidates[0].score - incumbent.score < .15
    ? incumbent.def : candidates[0]?.def;
  if (id === 'lunge' && selectedJoint === 'Knee') {
    const risk = view?.projectionRisks?.find(key =>
      (side === 'auto' || key.startsWith(side)) && finite(angles?.[key]) &&
      (!selected || angles[key] <= angles[selected.key]));
    // Do not substitute the straight support leg for an obscured working leg.
    if (risk) return { ...base, status: 'Tracking paused — use a side view', cue: reliability[risk].reason };
  }
  if (!selected) return { ...base, cue: framing?.status && framing.status !== 'optimal' ? framing.guidance : `Keep the ${selectedJoint.toLowerCase()} and both connected segments visible. Progress is paused.` };
  const value = displayAngle(selected.key, angles[selected.key], 'clinical');
  const reached = target !== null && value >= target;
  const limb = selected.key.startsWith('left') ? 'Left' : 'Right';
  const motion = selectedJoint === 'Shoulder' ? 'arm elevation' : selectedJoint === 'Hip' ? 'trunk–thigh bend' : `${selectedJoint.toLowerCase()} bend`;
  return { ...base, title: `${limb} ${motion}`, value, key: selected.key,
    progress: target === null ? null : cap(value / target * 100, 0, 100), reached,
    state: 'observed', status: 'Live observed angle',
    cue: framing?.status && framing.status !== 'optimal' ? framing.guidance :
      reached ? 'Practice target reached. No need to move farther.' : movement.cue };
}

function text(node, value) {
  if (node && node.textContent !== value) node.textContent = value;
}

export class GuidedRomController {
  constructor({ document, staleAfterMs = 650 } = {}) {
    this.document = document;
    this.window = document?.defaultView;
    this.staleAfterMs = staleAfterMs;
    this.nodes = Object.fromEntries(['guided-rom', 'guided-rom-title', 'guided-status', 'guided-current',
      'guided-unit', 'guided-target', 'guided-target-label', 'guided-target-row', 'guided-target-note',
      'guided-cue', 'guided-setup', 'guided-progress', 'guided-progress-fill', 'guided-progress-text',
      'guided-best', 'guided-best-label', 'guided-reps', 'guided-side', 'guided-joint', 'guided-joint-row',
      'guide-step-position', 'guide-step-move', 'guided-camera-angle', 'guided-camera-target',
      'guided-camera-status'].map(id => [id, document?.getElementById(id)]));
    this.frame = { exerciseId: document?.getElementById('analysis-mode')?.value ?? 'squat', live: false };
    this.peaks = new Map();
    this.previousKey = null;
    this.staleTimer = null;
    this.onInput = event => {
      if (event?.target === this.nodes['guided-joint']) {
        this.clearSession();
        if (this.nodes['guided-target']) this.nodes['guided-target'].value = '';
      }
      this.render();
    };
    this.nodes['guided-target']?.addEventListener('input', this.onInput);
    this.nodes['guided-side']?.addEventListener('change', this.onInput);
    this.nodes['guided-joint']?.addEventListener('change', this.onInput);
    this.render();
  }

  update(frame = {}) {
    if (frame.exerciseId && normalize(frame.exerciseId) !== normalize(this.frame.exerciseId)) {
      this.clearSession();
      // A knee target must not become a shoulder target after a movement switch.
      if (this.nodes['guided-target']) this.nodes['guided-target'].value = '';
    }
    if (frame.bodyLock === 'lost' || frame.live === false) this.previousKey = null;
    this.frame = { ...this.frame, ...frame };
    if (frame.live === false) this.frame = { ...this.frame, usable: false, angles: {} };
    this.render();
    if (this.window && Object.hasOwn(frame, 'angles')) {
      this.window.clearTimeout(this.staleTimer);
      this.staleTimer = this.window.setTimeout(() => {
        this.previousKey = null;
        this.frame = { ...this.frame, usable: false, held: false, rejected: true, bodyLock: 'lost' };
        this.render();
      }, this.staleAfterMs);
    }
  }

  clearSession() {
    this.peaks.clear();
    this.previousKey = null;
    this.window?.clearTimeout(this.staleTimer);
    this.staleTimer = null;
  }

  reset({ exerciseId = this.frame.exerciseId, live = false, starting = false } = {}) {
    if (normalize(exerciseId) !== normalize(this.frame.exerciseId) && this.nodes['guided-target']) this.nodes['guided-target'].value = '';
    this.clearSession();
    this.frame = { exerciseId, live, starting, usable: false, angles: {}, repCount: 0 };
    this.render();
  }

  render() {
    const n = this.nodes;
    const target = n['guided-target']?.value ?? '';
    const model = deriveGuidedRom({ ...this.frame, targetDeg: target,
      side: n['guided-side']?.value ?? 'auto', joint: n['guided-joint']?.value ?? 'Knee', previousKey: this.previousKey });
    this.model = model;
    if (model.key && model.value !== null) {
      this.previousKey = model.key;
      this.peaks.set(model.key, Math.max(this.peaks.get(model.key) ?? 0, model.value));
    }
    if (n['guided-rom']) {
      n['guided-rom'].dataset.state = model.state;
      n['guided-rom'].dataset.target = model.target === null ? 'unset' : 'set';
    }
    text(n['guided-rom-title'], model.title);
    text(n['guided-status'], model.status);
    text(n['guided-current'], model.value === null ? '—' : model.kind === 'balance' ? model.value.toFixed(1) : String(Math.round(model.value)));
    text(n['guided-unit'], model.kind === 'balance' ? 'seconds' : 'degrees');
    text(n['guided-camera-angle'], model.value === null ? '—' : model.kind === 'balance' ? `${model.value.toFixed(1)} s` : `${Math.round(model.value)}°`);
    text(n['guided-camera-target'], model.kind === 'balance' ? 'Hold timer' : model.target === null ? 'Optional' : `${model.target}°`);
    text(n['guided-camera-status'], model.state === 'paused' && this.frame.framing?.missingSegments?.includes('selectedJoint')
      ? model.cue : model.status);
    text(n['guided-cue'], model.cue);
    text(n['guided-setup'], model.setup);
    if (n['guided-target-row']) n['guided-target-row'].hidden = model.kind === 'balance';
    if (n['guided-joint-row']) n['guided-joint-row'].hidden = model.exerciseId !== 'free';
    text(n['guided-best-label'], model.kind === 'balance' ? 'Best observed hold' : 'Best observed angle');
    const best = model.kind === 'balance' ? this.frame.bestHoldSeconds : this.peaks.get(model.key ?? this.previousKey);
    text(n['guided-best'], finite(best) ? `${model.kind === 'balance' ? best.toFixed(1) + ' s' : Math.round(best) + '°'}` : '—');
    text(n['guided-reps'], String(Math.max(0, Math.floor(this.frame.repCount ?? 0))));
    const progress = model.progress;
    n['guided-progress-fill']?.setAttribute('stroke-dasharray', `${(progress ?? 0) * 0.75} 100`);
    const meter = n['guided-progress'];
    if (meter) {
      meter.setAttribute('aria-valuemax', String(model.target ?? 180));
      if (progress === null) meter.removeAttribute('aria-valuenow');
      else meter.setAttribute('aria-valuenow', String(Math.min(model.target, Math.round(model.value))));
      meter.setAttribute('aria-valuetext', model.kind === 'balance'
        ? model.value === null ? 'Hold unavailable. Progress paused.' : `${model.value.toFixed(1)} observed seconds.`
        : model.value === null ? 'Angle unavailable. Progress paused.' : model.target === null
        ? `${Math.round(model.value)} degrees. No practice target set.`
        : `${Math.round(model.value)} degrees; practice target ${model.target} degrees.`);
    }
    text(n['guided-progress-text'], model.kind === 'balance' ? 'Observed time only' : model.value === null ? 'Waiting for a clear observation' : model.target === null
      ? 'Watch your comfortable range' : model.reached ? 'Practice target reached' : `${Math.round(progress)}% of your practice target`);
    text(n['guided-target-label'], model.target === null ? 'Your practice target' : `Your practice target · ${model.target}°`);
    const invalidTarget = target !== '' && model.target === null;
    n['guided-target']?.setAttribute('aria-invalid', String(invalidTarget));
    text(n['guided-target-note'], invalidTarget ? 'Enter a target from 5° to 180°, or leave it blank.' : 'Optional. Use a comfortable target you choose or were given.');
    n['guide-step-position']?.classList.toggle('is-current', Boolean(this.frame.live && model.state !== 'observed'));
    n['guide-step-move']?.classList.toggle('is-current', model.state === 'observed');
    return model;
  }

  dispose() {
    this.clearSession();
    this.nodes['guided-target']?.removeEventListener('input', this.onInput);
    this.nodes['guided-side']?.removeEventListener('change', this.onInput);
    this.nodes['guided-joint']?.removeEventListener('change', this.onInput);
  }
}
