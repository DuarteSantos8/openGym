/**
 * Per-session coordinator for the precision modules: one object the app asks, each frame,
 * "is this frame a measurement?" and, for the UI, "how is tracking going and why?".
 * It owns no pixels and no DOM; the app supplies landmarks, timing and image-quality samples.
 */
import { resolvePrecisionProfile, PRECISION_MODES } from './precision-modes.mjs';
import { LandmarkValidator, CORE_LANDMARKS, UPPER_CORE_LANDMARKS } from './landmark-validity.mjs';
import { MeasurementGate, GATE_REASON_TEXT } from './measurement-gate.mjs';
import { EnhancementTrial, RESPONSIVE_ENHANCEMENT_ARMS } from './image-enhance.mjs';

const RECENT_FRAMES = 90; // ~3 s at 30 fps: long enough to be stable, short enough to follow a fix
const RETRIAL_LUMA_CHANGE = 30; // 0-255; lighting changed enough that the earlier trial no longer applies
// Jitter measured over a second or so of movement varies by about ±20% between windows on
// identical input, so the trial uses longer windows than its default and only treats a large
// increase as "more jitter". Confidence and valid-landmark counts are the primary evidence.
const TRIAL_OPTIONS = Object.freeze({ framesPerArm: 45, maxJitterIncrease: 0.3 });
const RESPONSIVE_TRIAL_OPTIONS = Object.freeze({
  arms: RESPONSIVE_ENHANCEMENT_ARMS, framesPerArm: 8, minConfidenceGain: 0.025,
  maxJitterIncrease: 0.4, maxLatencyCostMs: 12, allowRecovery: true,
});
const illuminationMeter = q => Number.isFinite(q?.subjectLuma) ? q.subjectLuma : q?.meanLuma;
const needsLightingHelp = q => Number.isFinite(illuminationMeter(q)) && (
  illuminationMeter(q) < 85 || illuminationMeter(q) > 190 ||
  (Number.isFinite(q?.contrast) && q.contrast < 24) || q?.backlightRatio > 2.5
);

const LEVEL_TEXT = Object.freeze({
  waiting: 'Waiting for a person',
  good: 'Measuring',
  limited: 'Measuring with gaps',
  unreliable: 'Not measuring reliably',
});

export class PrecisionEngine {
  constructor(mode = 'adaptive') {
    this.validator = new LandmarkValidator();
    this.gate = new MeasurementGate(resolvePrecisionProfile(mode));
    this.setMode(mode);
  }

  setMode(mode) {
    this.mode = Object.hasOwn(PRECISION_MODES, mode) ? mode : 'adaptive';
    this.profile = resolvePrecisionProfile(this.mode);
    this.gate.setProfile(this.profile);
    this.reset();
    return this.profile;
  }

  /** Which joints a frame is judged on: arms and trunk for upper-body movements, else trunk and legs. */
  setMovement({ upperBody = false, free = false } = {}) {
    const key = `${Boolean(upperBody)}:${Boolean(free)}`;
    // Free tracking has no movement to judge on: seated or waist-up framing is as valid as full body.
    this.validator.setCore(upperBody ? UPPER_CORE_LANDMARKS : CORE_LANDMARKS, free ? UPPER_CORE_LANDMARKS : null);
    // Arms compared on different joints are not comparable: a running comparison starts over.
    if (this.movementKey !== undefined && this.movementKey !== key && this.trial && !this.trial.done) this.#resetTrial();
    this.movementKey = key;
  }

  /**
   * The one place an exercise id becomes a landmark set, so every caller agrees.
   * @param {string} exerciseId normalized exercise id
   * @param {{ has(id: string): boolean }} upperBodyIds exercises measured on arms and trunk
   */
  setExercise(exerciseId, upperBodyIds) {
    this.setMovement({ upperBody: upperBodyIds?.has(exerciseId) === true, free: exerciseId === 'free' });
  }

  /** New camera session, or anything else that makes earlier frames incomparable. */
  reset() {
    this.validator.reset();
    this.gate.reset();
    this.validity = null;
    this.imageQuality = null;
    this.toneQuality = null;
    this.recent = [];
    this.lastReasons = [];
    this.lost = true;
    this.#resetTrial();
  }

  #resetTrial() {
    this.trial = null;
    this.trialLuma = null; // brightness the running or finished comparison was made in
    this.history = [];
    this.trialFinishedAt = null;
    this.settledLightingFrames = 0;
    this.scoredKey = null;
  }

  /** The model or camera changed: an enhancement comparison made before no longer applies. */
  restartEnhancementTrial() {
    this.#resetTrial();
  }

  noteImageQuality(quality) {
    this.imageQuality = quality ?? null;
    const previous = this.toneQuality;
    const smooth = (current, last) => {
      if (!Number.isFinite(current)) return null;
      if (!Number.isFinite(last)) return current;
      const amount = Math.abs(current - last) > 25 ? 0.65 : 0.3;
      return last + amount * (current - last);
    };
    this.toneQuality = quality ? { ...quality,
      meanLuma: smooth(quality.meanLuma, previous?.meanLuma),
      subjectLuma: smooth(quality.subjectLuma, previous?.subjectLuma),
    } : null;
    const responsive = this.profile.responsiveLighting;
    const luma = responsive ? illuminationMeter(quality) : quality?.meanLuma;
    // Stop processing pixels immediately when the lighting no longer needs help.
    if (responsive && !needsLightingHelp(quality)) {
      this.#resetTrial();
      return;
    }
    // The light changed: what helped (or did not) before proves nothing now, and arms of a
    // running comparison measured in different light cannot be compared with each other.
    if (this.trial && Number.isFinite(luma) && Number.isFinite(this.trialLuma) &&
        Math.abs(luma - this.trialLuma) > (responsive ? 18 : RETRIAL_LUMA_CHANGE)) {
      this.#resetTrial();
    }
    // Acquisition in a dark scene must not depend on already having a detected pose.
    // Eight baseline frames are still collected; no valid pose means no measurement.
    if (responsive && !this.trial && needsLightingHelp(quality)) this.#startResponsiveTrial();
  }

  #startResponsiveTrial() {
    this.trial = new EnhancementTrial(RESPONSIVE_TRIAL_OPTIONS);
    this.trialLuma = illuminationMeter(this.imageQuality);
    this.history = [];
    this.scoredKey = null;
    this.trialFinishedAt = null;
    this.settledLightingFrames = 0;
  }

  /** Enhancement to apply to the NEXT inference frame. Always 'none' outside Low Light mode. */
  get enhancementArm() {
    return this.profile.enhancement && this.trial ? this.trial.currentArm : 'none';
  }

  /** 'off' | 'waiting' | 'testing' | 'on' | 'not-helpful' */
  get enhancementState() {
    if (!this.profile.enhancement) return 'off';
    if (!this.trial) return 'waiting';
    if (!this.trial.done) return 'testing';
    return this.trial.decision.arm === 'none' ? 'not-helpful' : 'on';
  }

  /**
   * Stage 1, on the RAW model output before any smoothing.
   * @param {number} [latencyMs] inference time of this frame (enhancement included)
   */
  validate(raw, timeMs, threshold, aspect, latencyMs = null) {
    const armUsed = this.enhancementArm;
    const validity = this.validator.update(raw, timeMs, threshold, aspect);
    this.validity = validity;
    if (this.profile.enhancement) this.#feedTrial(raw, validity, latencyMs, armUsed, timeMs);
    return validity;
  }

  #feedTrial(raw, validity, latencyMs, armUsed, timeMs) {
    if (this.profile.responsiveLighting) {
      if (!needsLightingHelp(this.imageQuality)) return;
      if (this.trial?.done) this.settledLightingFrames++;
      // The adaptive model controller requires a complete settled latency window.
      // A wall-clock-only retry could reset that window forever on a slow device.
      if (!this.trial || (this.trial.done && this.trialFinishedAt !== null &&
          timeMs - this.trialFinishedAt >= 5000 && this.settledLightingFrames >= 45)) {
        this.#startResponsiveTrial();
        return;
      }
    }
    if (!this.trial) {
      // An empty room says nothing about tracking; start once someone is in view.
      // Gamma is chosen from the unprocessed frame's brightness, so wait for a sample of it.
      if (validity.subjectLost || !Number.isFinite(this.imageQuality?.meanLuma)) return;
      this.trial = new EnhancementTrial(TRIAL_OPTIONS);
      this.trialLuma = this.imageQuality.meanLuma;
      this.history = [];
      return; // this frame was taken unprocessed before the trial existed
    }
    if (this.trial.done) return;
    // Acceleration of the joints the frame was scored on (side-on that is the near side only;
    // the hidden far side is noise in every arm): unlike frame-to-frame displacement it is not
    // inflated by steady movement, so arms measured during different parts of a rep stay comparable.
    let jitter = null;
    const scoredKey = validity.subjectLost ? null : validity.scored.join();
    if (scoredKey !== this.scoredKey) this.history = []; // a different joint set: do not difference across it
    this.scoredKey = scoredKey;
    const pts = validity.subjectLost ? null : validity.scored.map(i => (validity.landmarks[i]?.valid ? raw[i] : null));
    if (pts && this.history.length === 2) {
      let sum = 0, n = 0;
      for (let k = 0; k < pts.length; k++) {
        const a = this.history[0][k], b = this.history[1][k], c = pts[k];
        if (!a || !b || !c) continue;
        sum += Math.hypot(c.x - 2 * b.x + a.x, c.y - 2 * b.y + a.y);
        n++;
      }
      if (n) jitter = 1000 * sum / n;
    }
    this.history = pts ? [...this.history.slice(-1), pts.map(p => (p ? { x: p.x, y: p.y } : null))] : [];
    this.trial.record(validity.subjectLost ? {
      meanConfidence: 0, validFraction: 0, jitterPx: null, latencyMs,
    } : {
      meanConfidence: validity.coreMeanConfidence, validFraction: validity.coreValidFraction, jitterPx: jitter, latencyMs,
    });
    if (this.trial.currentArm !== armUsed) this.history = []; // next arm: do not difference across arms
    if (this.trial.done) {
      this.trialLuma = (this.profile.responsiveLighting ? illuminationMeter(this.imageQuality) : this.imageQuality?.meanLuma) ?? this.trialLuma;
      this.trialFinishedAt = timeMs;
    }
  }

  /**
   * Stage 2, once this frame's angles exist.
   * @returns {{ usable: boolean, reasons: string[], excludeFromCounts: boolean, sustained: boolean, lost: boolean }}
   */
  judge({ timeMs, measurementAvailable = true }) {
    const verdict = this.gate.evaluate({ validity: this.validity, imageQuality: this.imageQuality, timeMs, measurementAvailable });
    this.recent.push(verdict.usable);
    if (this.recent.length > RECENT_FRAMES) this.recent.shift();
    this.lastReasons = verdict.reasons;
    this.lost = verdict.reasons[0] === 'subject-lost';
    return verdict;
  }

  /**
   * What the app does with a judged frame.
   *  - `held`: a brief failure; the exercise is not updated, so the movement in progress is
   *    neither advanced nor ended.
   *  - `lost`: the exercise is told tracking is lost. Always when nobody is there. For a timed
   *    hold also once a failure has outlasted the hold time: rejected frames must not add hold
   *    time, and the short bridge is the one the balance exercise already allows for a gap
   *    between camera frames.
   *  - otherwise the exercise sees the frame as it would without the gate (its own
   *    partial-tracking rules decide); `rejected` still marks it as not a measurement.
   * @param {{ usable: boolean, sustained: boolean, lost: boolean }} verdict
   * @param {{ timed?: boolean }} [movement] timed: the exercise measures a duration, not repetitions
   */
  dispatch(verdict, { timed = false } = {}) {
    const rejected = !verdict.usable;
    if (this.profile.responsiveLighting && rejected) {
      // Unknown time is never added to a balance hold. Other movements may wait
      // briefly for a fresh observation, but sustained failure aborts the cycle.
      const lost = timed || verdict.sustained;
      return { held: !lost, lost, rejected: true };
    }
    const lost = verdict.lost || (timed && rejected && verdict.sustained);
    return { held: rejected && !verdict.sustained && !lost, lost, rejected };
  }

  /**
   * Plain-language state for the quality panel. Levels are categories of how many recent
   * frames passed the checks; none of this is an accuracy figure.
   */
  status() {
    const rejected = this.recent.length ? this.recent.filter(u => !u).length / this.recent.length : 0;
    const level = this.lost || !this.recent.length ? 'waiting'
      : rejected < 0.05 ? 'good' : rejected < 0.3 ? 'limited' : 'unreliable';
    const summary = this.gate.summary();
    const top = Object.entries(summary.reasons).filter(([r]) => r !== 'subject-lost').sort((a, b) => b[1] - a[1])[0];
    return {
      mode: this.mode,
      modeLabel: this.profile.label,
      level,
      levelText: LEVEL_TEXT[level],
      // Why the current frame is held back, else the most frequent cause this session.
      reason: this.lastReasons.length ? GATE_REASON_TEXT[this.lastReasons[0]]
        : level !== 'good' && top ? GATE_REASON_TEXT[top[0]] : null,
      framesMeasured: summary.availability,
      frames: summary.frames,
      lighting: this.imageQuality?.level ?? 'unknown',
      lightingGuidance: this.imageQuality?.issues?.[0]?.guidance ?? null,
      enhancement: this.enhancementState,
      enhancementArm: this.trial?.done ? this.trial.decision.arm : null,
    };
  }
}
