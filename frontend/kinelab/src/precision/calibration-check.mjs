/**
 * Guided setup check. Collects a few seconds of frames while the person stands still and
 * turns them into a short list of checks, each with one specific correction.
 *
 * A check whose signal is unavailable (no motion sensor, no image sample) is reported as
 * 'unknown' — "not checked" — never as a pass.
 */
import { JOINTS, LANDMARKS } from '../biomechanics/landmark-indices.mjs';

const REQUIRED = Object.freeze([
  [LANDMARKS.NOSE, 'head'],
  [JOINTS.leftShoulder, 'left shoulder'], [JOINTS.rightShoulder, 'right shoulder'],
  [JOINTS.leftHip, 'left hip'], [JOINTS.rightHip, 'right hip'],
  [JOINTS.leftKnee, 'left knee'], [JOINTS.rightKnee, 'right knee'],
  [JOINTS.leftAnkle, 'left ankle'], [JOINTS.rightAnkle, 'right ankle'],
]);
const LEG_LANDMARKS = new Set([JOINTS.leftKnee, JOINTS.rightKnee, JOINTS.leftAnkle, JOINTS.rightAnkle]);
const MIN_FRAMES = 10;

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const std = (xs) => {
  const mean = xs.reduce((s, v) => s + v, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, v) => s + (v - mean) ** 2, 0) / xs.length);
};
const pass = (id, label, guidance) => ({ id, label, status: 'pass', guidance });
const adjust = (id, label, guidance) => ({ id, label, status: 'adjust', guidance });
const unknown = (id, label, guidance) => ({ id, label, status: 'unknown', guidance });

export class CalibrationCheck {
  /**
   * @param {Object} [o]
   * @param {'side'|'front'|'any'} [o.recommendedView='any'] the active exercise's camera view
   * @param {number} [o.minSubjectPx=320] person height in source pixels the tracker needs
   * @param {number} [o.threshold=0.55] landmark confidence threshold
   * @param {boolean} [o.upperBody=false] the movement is measured on arms and trunk, so
   *   waist-up framing is acceptable and legs are not required
   */
  constructor({ recommendedView = 'any', minSubjectPx = 320, threshold = 0.55, upperBody = false } = {}) {
    this.upperBody = upperBody === true;
    this.recommendedView = recommendedView;
    this.minSubjectPx = minSubjectPx;
    this.threshold = threshold;
    this.samples = [];
  }

  /** @param {{ landmarks, timeMs, width, height, yawDeg, tilt, imageQuality }} sample */
  add(sample) {
    this.samples.push(sample);
  }

  get frameCount() { return this.samples.length; }

  result() {
    // The model extrapolates joints beyond the picture; those are guesses, not seen.
    const seen = (p) => p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 &&
      Math.min(p.visibility ?? 1, p.presence ?? 1) >= this.threshold;
    const frames = this.samples.filter(s => Array.isArray(s.landmarks) && s.landmarks.length > 0);
    const labels = {
      visibility: 'Full body visible', distance: 'Camera distance', height: 'Camera height', tilt: 'Camera level',
      plane: 'Body direction', lighting: 'Lighting', subjectSize: 'Your size in the picture', stability: 'Tracking steadiness',
    };

    // Lighting is judged from the image itself, so it is reported even when nobody is tracked
    // (too little light is a common reason nobody is).
    const quality = [...this.samples].reverse().find(s => s.imageQuality && s.imageQuality.level !== 'unknown')?.imageQuality ?? null;
    const worst = quality?.issues?.find(i => i.severity === 'poor') ?? quality?.issues?.[0] ?? null;
    const lighting = !quality ? unknown('lighting', labels.lighting, 'Not checked — no image sample')
      : worst ? adjust('lighting', labels.lighting, worst.guidance)
        : pass('lighting', labels.lighting, 'Even, sufficient light');

    if (frames.length < MIN_FRAMES) {
      const items = Object.entries(labels).map(([id, label]) => (id === 'visibility'
        ? adjust(id, label, frames.length === 0
          ? 'No person tracked — step into view so your whole body is in the frame'
          : 'You were tracked only for a moment — stay in view and hold still for the whole check')
        : id === 'lighting' ? lighting
          : unknown(id, label, 'Not checked — no person tracked')));
      return { ready: false, items };
    }

    // 1. Visibility
    // Out of every sample taken, so frames with nobody tracked count against it.
    const required = this.upperBody ? REQUIRED.filter(([i]) => !LEG_LANDMARKS.has(i)) : REQUIRED;
    const hidden = required.filter(([i]) => frames.filter(f => seen(f.landmarks[i])).length < this.samples.length * 0.8).map(([, name]) => name);
    const visibility = hidden.length
      ? adjust('visibility', labels.visibility, `Not consistently visible: ${hidden.join(', ')} — step back or re-aim the camera so they stay in frame`)
      : pass('visibility', labels.visibility, this.upperBody ? 'Head to hips visible' : 'Head to ankles visible');

    // 2-3. Distance and camera height, from the body's extent and hip position in the frame.
    const extents = [], hipYs = [], hipXs = [], shoulderXs = [], shoulderYs = [];
    for (const f of frames) {
      let top = Infinity, bottom = -Infinity;
      for (const p of f.landmarks) if (seen(p)) { top = Math.min(top, p.y); bottom = Math.max(bottom, p.y); }
      if (bottom > top) extents.push(bottom - top);
      const lh = f.landmarks[JOINTS.leftHip], rh = f.landmarks[JOINTS.rightHip];
      const ls = f.landmarks[JOINTS.leftShoulder], rs = f.landmarks[JOINTS.rightShoulder];
      if (seen(lh) && seen(rh)) { hipYs.push((lh.y + rh.y) / 2); hipXs.push((lh.x + rh.x) / 2); }
      if (seen(ls) && seen(rs)) { shoulderXs.push((ls.x + rs.x) / 2); shoulderYs.push((ls.y + rs.y) / 2); }
    }
    const fill = median(extents);
    const pct = fill === null ? null : Math.round(fill * 100);
    const distance = fill === null ? unknown('distance', labels.distance, 'Not checked — body extent unavailable')
      : fill < 0.45 ? adjust('distance', labels.distance, `Move closer — you fill about ${pct}% of the frame height; aim for 60–85%`)
        : fill > 0.92 ? adjust('distance', labels.distance, `Step back — you fill about ${pct}% of the frame height and joints may leave the frame when you move`)
          : pass('distance', labels.distance, `You fill about ${pct}% of the frame height`);

    const hipY = median(hipYs);
    const height = hipY === null ? unknown('height', labels.height, 'Not checked — hips not visible')
      : hipY < 0.35 ? adjust('height', labels.height, 'Hips sit high in the frame — raise the camera to about hip height or tilt it up')
        : hipY > 0.7 ? adjust('height', labels.height, 'Hips sit low in the frame — lower the camera to about hip height or tilt it down')
          : pass('height', labels.height, 'Hips near the middle of the frame');

    // 4. Tilt (gravity sensor; absent on most laptops)
    const tilts = this.samples.map(s => s.tilt).filter(t => t && Number.isFinite(t.rollDeg));
    let tilt;
    if (!tilts.length) {
      tilt = unknown('tilt', labels.tilt, 'Not checked — this device has no motion sensor; level the camera by eye');
    } else {
      const roll = median(tilts.map(t => t.rollDeg));
      const pitch = median(tilts.map(t => t.pitchDeg).filter(Number.isFinite));
      tilt = Math.abs(roll) > 5
        ? adjust('tilt', labels.tilt, `Camera is rolled ${Math.round(Math.abs(roll))}° — rotate it until it is level`)
        : pitch !== null && Math.abs(pitch) > 15
          ? adjust('tilt', labels.tilt, `Camera is tipped ${Math.round(Math.abs(pitch))}° — stand it upright`)
          : pass('tilt', labels.tilt, 'Camera is level');
    }

    // 5. Movement plane
    const yaws = frames.map(f => f.yawDeg).filter(Number.isFinite);
    const yaw = median(yaws);
    const plane = this.recommendedView === 'any' ? pass('plane', labels.plane, 'Any view works for this movement')
      : yaw === null ? unknown('plane', labels.plane, 'Not checked — body orientation unavailable')
        : this.recommendedView === 'side' && yaw > 30
          ? adjust('plane', labels.plane, `Turn side-on to the camera — you are about ${Math.round(yaw)}° away from side-on, which foreshortens knee and hip angles`)
          : this.recommendedView === 'front' && yaw < 60
            ? adjust('plane', labels.plane, `Face the camera squarely — you are turned about ${Math.round(90 - yaw)}° away from it`)
            : pass('plane', labels.plane, this.recommendedView === 'side' ? 'Side-on to the camera' : 'Facing the camera');

    // 6. Lighting: computed above.

    // 7. Subject size in source pixels
    const frameHeight = median(frames.map(f => f.height).filter(Number.isFinite));
    const px = fill !== null && frameHeight ? Math.round(fill * frameHeight) : null;
    const subjectSize = px === null ? unknown('subjectSize', labels.subjectSize, 'Not checked — frame size unavailable')
      : px < this.minSubjectPx
        ? adjust('subjectSize', labels.subjectSize, `You are about ${px} px tall in the image; the tracker needs ${this.minSubjectPx} — move closer or choose a higher camera resolution`)
        : pass('subjectSize', labels.subjectSize, `About ${px} px tall in the image`);

    // 8. Stability: spread of the trunk centre while standing still, as a share of frame height
    // (x is normalized to the width, so it is rescaled before it is compared).
    const aspect = median(frames.map(f => f.width / f.height).filter(Number.isFinite)) ?? 1;
    const spreads = [hipXs.map(x => x * aspect), hipYs, shoulderXs.map(x => x * aspect), shoulderYs].filter(a => a.length >= MIN_FRAMES).map(std);
    const spread = spreads.length ? Math.max(...spreads) : null;
    const stability = spread === null ? unknown('stability', labels.stability, 'Not checked — trunk not visible')
      : spread > 0.008
        ? adjust('stability', labels.stability, 'Landmarks are wandering — stand still for a moment, steady the camera on a firm surface, and add light')
        : pass('stability', labels.stability, 'Landmarks hold steady');

    const items = [visibility, distance, height, tilt, plane, lighting, subjectSize, stability];
    return { ready: items.every(i => i.status !== 'adjust'), items };
  }
}
