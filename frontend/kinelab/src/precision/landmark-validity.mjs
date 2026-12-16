/**
 * Per-landmark validity and tracking-integrity events, computed from the RAW model
 * output before any smoothing (a filter would hide the very discontinuities this looks for).
 *
 * Keeps visibility and presence separately for every landmark, and detects subject loss,
 * left/right swaps, joint-position jumps and implausible limb-length changes.
 */
import { JOINTS } from '../biomechanics/landmark-indices.mjs';

export const CORE_LANDMARKS = Object.freeze([
  JOINTS.leftShoulder, JOINTS.rightShoulder, JOINTS.leftHip, JOINTS.rightHip,
  JOINTS.leftKnee, JOINTS.rightKnee, JOINTS.leftAnkle, JOINTS.rightAnkle,
]);
/** Upper-body movements: seated or waist-up framing must not be judged on hidden legs. */
export const UPPER_CORE_LANDMARKS = Object.freeze([
  JOINTS.leftShoulder, JOINTS.rightShoulder, JOINTS.leftElbow, JOINTS.rightElbow,
  JOINTS.leftWrist, JOINTS.rightWrist, JOINTS.leftHip, JOINTS.rightHip,
]);
const TORSO = [JOINTS.leftShoulder, JOINTS.rightShoulder, JOINTS.leftHip, JOINTS.rightHip];
const DISTAL = new Set([JOINTS.leftElbow, JOINTS.rightElbow, JOINTS.leftWrist, JOINTS.rightWrist]);
const TRACKED = [...CORE_LANDMARKS, ...DISTAL];
const PAIRS = [
  [JOINTS.leftShoulder, JOINTS.rightShoulder], [JOINTS.leftHip, JOINTS.rightHip],
  [JOINTS.leftKnee, JOINTS.rightKnee], [JOINTS.leftAnkle, JOINTS.rightAnkle],
];
const LIMBS = Object.freeze({
  leftThigh: [JOINTS.leftHip, JOINTS.leftKnee], rightThigh: [JOINTS.rightHip, JOINTS.rightKnee],
  leftShank: [JOINTS.leftKnee, JOINTS.leftAnkle], rightShank: [JOINTS.rightKnee, JOINTS.rightAnkle],
  leftUpperArm: [JOINTS.leftShoulder, JOINTS.leftElbow], rightUpperArm: [JOINTS.rightShoulder, JOINTS.rightElbow],
  leftForearm: [JOINTS.leftElbow, JOINTS.leftWrist], rightForearm: [JOINTS.rightElbow, JOINTS.rightWrist],
});

// Body speeds in torso lengths per second. Trunk and leg joints rarely exceed ~4 during
// exercise; hands are several times faster. Limits sit well above that so only tracking
// failures trip them.
const MAX_SPEED_CORE = 8;
const MAX_SPEED_FOOT = 14; // a lunge step or jump tuck moves the ankle faster than the trunk
const MAX_SPEED_DISTAL = 20;
const FEET = new Set([JOINTS.leftAnkle, JOINTS.rightAnkle]);
const MIN_JUMP = 0.25; // torso lengths; below this a "jump" is just noise at a tiny dt
const MAX_GAP_MS = 250; // older history is not comparable (covers inference down to ~4 fps)
const NOMINAL_FRAME_MS = 33; // the limb-length limits below are stated per 30 fps frame
// A detected swap stays in force until the sides cross back. If they never do, the labels are
// accepted again after this long: the swap cannot be told from a real turn any more.
const SWAP_LATCH_MS = 3000;
// Frame-to-frame projected length change: [min ratio, max ratio, min absolute change in torso
// lengths]. Arms get wider limits: wrists are the noisiest landmarks and forearms foreshorten
// quickly, which at 45-60° camera angles tripped the leg limits on clean frames.
const LIMB_LIMIT_LEG = [0.7, 1.4, 0.1];
const LIMB_LIMIT_ARM = [0.5, 2, 0.2];
// A discontinuity only counts against the whole frame when the model reported the joint as
// clearly seen. A joint it already marked uncertain (typically the far, hidden limb side-on)
// is invalidated on its own: that limb is not the one being measured, and its noise would
// otherwise reject about a third of clean side-view frames (bench/precision-validation.mjs).
const CONFIDENT = 0.8;

const LOST = Object.freeze({
  landmarks: Object.freeze([]), subjectLost: true, swapped: false, jumps: Object.freeze([]), limbChanges: Object.freeze([]), integrityChecked: false,
  coreValidFraction: 0, coreMeanConfidence: 0, scored: Object.freeze([]), recoveredAfterMs: null,
});

/** The model returned no person at all, as opposed to a person whose torso is not visible. */
const NO_DETECTION = Object.freeze({ ...LOST, noDetection: true });

const conf = v => (v === undefined || v === null ? 1 : Number.isFinite(v) ? v : 0);

export class LandmarkValidator {
  /** @param {ReadonlyArray<number>} [core] landmarks the active movement is measured on */
  constructor(core = CORE_LANDMARKS) {
    this.setCore(core);
    this.reset();
  }

  /**
   * @param {ReadonlyArray<number>} core
   * @param {ReadonlyArray<number>|null} [alternate] a second set that is equally acceptable
   *   (free tracking: whichever of legs or arms is in view)
   */
  setCore(core, alternate = null) {
    this.core = Array.isArray(core) && core.length ? core : CORE_LANDMARKS;
    // MediaPipe numbers left landmarks odd and right landmarks even.
    const sides = set => [set, set.filter(i => i % 2 === 1), set.filter(i => i % 2 === 0)];
    this.coreSets = [...sides(this.core), ...(alternate?.length ? sides(alternate) : [])].filter(s => s.length);
  }

  reset() {
    this.prev = null;
    this.prevTimeMs = null;
    this.lostSinceMs = null;
    this.torsoRef = null;
    this.swappedSinceMs = null;
  }

  /**
   * @param {Array<Object>|null} raw unfiltered image landmarks
   * @param {number} timeMs
   * @param {number} [threshold=0.55] visibility/presence threshold
   * @param {number} [aspect=1] width/height, so distances are isotropic
   */
  update(raw, timeMs, threshold = 0.55, aspect = 1) {
    if (!Array.isArray(raw) || raw.length === 0) return this.#lost(timeMs, NO_DETECTION);

    const landmarks = raw.map((p) => {
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        return { visibility: null, presence: null, valid: false, reason: 'missing' };
      }
      // Absent means the model does not report it; present but not a number is no evidence.
      const visibility = conf(p.visibility);
      const presence = conf(p.presence);
      const reason = presence < threshold ? 'low-presence' : visibility < threshold ? 'occluded' : null;
      return { visibility, presence, valid: reason === null, reason };
    });
    const ok = i => landmarks[i]?.valid === true;
    // Fixed before the checks below invalidate anything, so one bad joint is reported both as
    // a jump and as the limb-length change it causes.
    const confident = landmarks.map(l => l.valid && Math.min(l.visibility, l.presence) >= CONFIDENT);
    const sure = i => confident[i] === true;
    if (TORSO.filter(ok).length < 2) return this.#lost(timeMs);

    const pt = (set, i) => ({ x: set[i].x * aspect, y: set[i].y });
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    // The last fully seen torso length is kept as the yardstick, so one hidden shoulder or hip
    // (routine side-on) does not switch every integrity check off.
    if (TORSO.every(ok)) {
      this.torsoRef = dist(mid(pt(raw, TORSO[0]), pt(raw, TORSO[1])), mid(pt(raw, TORSO[2]), pt(raw, TORSO[3])));
    } else if (this.torsoRef === null) {
      // Side-on from the first frame the far shoulder and hip may never be seen. The near
      // side's shoulder-to-hip span is the same length to within the checks' tolerance.
      const side = [[TORSO[0], TORSO[2]], [TORSO[1], TORSO[3]]].find(([s, h]) => ok(s) && ok(h));
      if (side) this.torsoRef = dist(pt(raw, side[0]), pt(raw, side[1]));
    }
    const torso = this.torsoRef;

    const jumps = [];
    const limbChanges = [];
    const gross = new Set(); // teleports of joints the model was unsure about
    let swapEvent = false;
    let swappedPairs = 0;
    const prev = this.prev;
    const dtMs = prev ? timeMs - this.prevTimeMs : Infinity;
    // False when this frame could not be compared with the one before (first frame, long gap,
    // or the torso has never been fully seen): nothing below ran, so nothing was ruled out.
    const integrityChecked = Boolean(prev && torso > 0 && dtMs > 0 && dtMs <= MAX_GAP_MS);
    if (integrityChecked) {
      const had = i => prev.valid[i];
      const before = i => ({ x: prev.raw[i].x * aspect, y: prev.raw[i].y });

      for (const [l, r] of PAIRS) {
        if (!(ok(l) && ok(r) && had(l) && had(r))) continue;
        if (dist(before(l), before(r)) < 0.15 * torso) continue; // side-on: the pair overlaps anyway
        const crossed = dist(pt(raw, l), before(r)) + dist(pt(raw, r), before(l));
        const straight = dist(pt(raw, l), before(l)) + dist(pt(raw, r), before(r));
        if (crossed < 0.5 * straight) swappedPairs++;
      }
      swapEvent = swappedPairs >= 2;

      // A swap moves every swapped joint; report it as a swap, not as that many jumps.
      if (!swapEvent) {
        for (const i of TRACKED) {
          if (!(landmarks[i]?.reason === null && had(i))) continue;
          const speed = DISTAL.has(i) ? MAX_SPEED_DISTAL : FEET.has(i) ? MAX_SPEED_FOOT : MAX_SPEED_CORE;
          const limit = Math.max(MIN_JUMP, speed * dtMs / 1000) * torso;
          const moved = dist(pt(raw, i), before(i));
          if (moved > limit) {
            if (sure(i)) jumps.push(i);
            else if (moved > 2 * limit) gross.add(i);
            landmarks[i] = { ...landmarks[i], valid: false, reason: 'discontinuity' };
          }
        }
        for (const [name, [a, b]] of Object.entries(LIMBS)) {
          if (!(sure(a) && sure(b) && had(a) && had(b))) continue;
          const was = dist(before(a), before(b));
          // A limb pointing at the camera projects to a few pixels, where noise alone swings the
          // ratio. Judge only limbs with real projected length, and require a real change.
          if (was < 0.3 * torso) continue;
          const now = dist(pt(raw, a), pt(raw, b));
          const ratio = now / was;
          // The limits are per 30 fps frame; a longer interval allows proportionally more change.
          // Proportional, not compounded: compounding made the limits meaningless at the longest
          // comparable gap (1.4 per frame became 12.9 at 250 ms).
          const steps = Math.max(1, dtMs / NOMINAL_FRAME_MS);
          const [lo, hi, minChange] = DISTAL.has(b) ? LIMB_LIMIT_ARM : LIMB_LIMIT_LEG;
          const lower = Math.max(0, 1 - (1 - lo) * steps), upper = 1 + (hi - 1) * steps;
          if (Math.abs(now - was) > minChange * steps * torso && (ratio < lower || ratio > upper)) limbChanges.push(name);
        }
      }
    }

    // An unmistakable swap (at least three pairs exchanged at once) stays in force until the
    // sides cross back. A two-pair event is flagged for its own frame only: in noisy light it
    // is too often a false alarm to hold the session on.
    if (swapEvent && (swappedPairs >= 3 || this.swappedSinceMs !== null)) this.swappedSinceMs = this.swappedSinceMs === null ? timeMs : null;
    else if (this.swappedSinceMs !== null && timeMs - this.swappedSinceMs > SWAP_LATCH_MS) this.swappedSinceMs = null;
    const swapped = swapEvent || this.swappedSinceMs !== null;

    // History follows the observation, so a real change is flagged once, not forever. A joint
    // that just jumped is not a reference for the next frame: otherwise its return to the true
    // position would be flagged as a second jump and a good frame rejected.
    this.prev = { raw: raw.map(p => (p ? { x: p.x, y: p.y } : null)), valid: landmarks.map(l => l.reason === null) };
    this.prevTimeMs = timeMs;

    // Side-on, the far arm and leg are hidden behind the body and the near side alone carries
    // the measurement. So the frame is scored on whichever is best seen: both sides together,
    // or the left or right side on its own.
    let coreValidFraction = 0, coreMeanConfidence = 0, scored = this.coreSets[0];
    const scoreBefore = l => l?.valid || l?.reason === 'discontinuity';
    for (const set of this.coreSets) {
      let conf = 0;
      for (const i of set) {
        const l = landmarks[i];
        conf += l && l.visibility !== null ? Math.min(l.visibility, l.presence) : 0;
      }
      // Chosen as the side was seen before the jump check, so a jumping joint cannot hide
      // itself by making the other side look better.
      const fraction = set.filter(i => scoreBefore(landmarks[i])).length / set.length;
      const mean = conf / set.length;
      if (fraction > coreValidFraction || (fraction === coreValidFraction && mean > coreMeanConfidence)) {
        coreValidFraction = fraction;
        coreMeanConfidence = mean;
        scored = set;
      }
    }
    // On the side that carries the measurement a gross teleport counts whatever confidence the
    // model reported: an ankle that moved twice the speed limit at 0.7 is still a wrong angle.
    // Smaller spikes on uncertain joints are left to the existing outlier filter; rejecting on
    // them cost ~8% of dim-light frames for no measurable gain (bench/precision-validation.mjs).
    for (const i of scored) if (gross.has(i)) jumps.push(i);
    coreValidFraction = scored.filter(i => landmarks[i]?.valid).length / scored.length;
    const recoveredAfterMs = this.lostSinceMs !== null ? timeMs - this.lostSinceMs : null;
    this.lostSinceMs = null;
    return {
      landmarks, subjectLost: false, swapped, jumps, limbChanges, integrityChecked,
      coreValidFraction, coreMeanConfidence,
      scored, // the landmark set (both sides, or one) this frame was judged on
      recoveredAfterMs,
    };
  }

  #lost(timeMs, result = LOST) {
    if (this.lostSinceMs === null) this.lostSinceMs = timeMs;
    this.swappedSinceMs = null;
    this.prev = null;
    this.prevTimeMs = null;
    return result;
  }
}
