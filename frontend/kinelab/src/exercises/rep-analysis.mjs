/**
 * Per-repetition metrics and quality gating.
 *
 * Each completed repetition gets range of motion, phase timing (tempo) and a
 * confidence verdict. Single-camera validity depends heavily on detection quality:
 * gating out low-confidence frames moved MediaPipe squat knee RMSE from 25.4° to
 * 8.8° (Yue et al., JMIR Rehabil Assist Technol 2026). Reps that fall below the
 * gate are therefore flagged and left out of session averages instead of being
 * reported with false precision.
 *
 * The same functions run live (RepTracker) and on recorded sessions (analyzeReps),
 * so a replay reports the numbers that were shown during the set.
 */

import { angleAt, bilateralSide, kneeImageWidth } from '../biomechanics/angle-calculations.mjs';
import { JOINTS } from '../biomechanics/landmark-indices.mjs';

/**
 * direction: whether the working phase drives the primary angle to a 'min'
 * (knee flexion) or a 'max' (sit-to-stand knee extension, shoulder elevation).
 * phases: labels for the motion toward and away from that extreme.
 */
// commitStatuses: the exercise's statuses from the moment its counter commits to a rep
// (depth or peak reached) until it counts. restStatuses: the counter is back at its
// start posture. A rep starts at the last return to rest before the commit, so an
// abandoned attempt is excluded while reversals within one attempt are kept.
const SHOULDER_COMMIT = ['peak-reached', 'lowering'];
const SHOULDER_REST = ['arms-down', 'completed'];
export const REP_PROFILES = Object.freeze({
  squat: { joint: 'Knee', direction: 'min', phases: ['down', 'up'], commitStatuses: ['rise', 'finishing'], restStatuses: ['ready', 'completed'] },
  lunge: {
    joint: 'Knee', direction: 'min', phases: ['down', 'up'], pick: 'min',
    commitStatuses: ['depth-reached', 'rising'], restStatuses: ['standing-ready', 'completed'],
  },
  // Until the seated start is confirmed the person is still setting up (often standing);
  // those frames must not become the first rep's extreme.
  sit_to_stand: {
    joint: 'Knee', direction: 'max', phases: ['rise', 'sit'],
    setupStatuses: ['waiting', 'sit-to-begin'], commitStatuses: ['standing-hold', 'lowering'],
    restStatuses: ['seated-ready', 'completed'],
  },
  // New shoulder counts identify the confirmed arm; max is the fallback for older frames.
  shoulder_abduction: { joint: 'Shoulder', direction: 'max', phases: ['raise', 'lower'], pick: 'max', commitStatuses: SHOULDER_COMMIT, restStatuses: SHOULDER_REST },
  shoulder_flexion: {
    joint: 'Shoulder', direction: 'max', phases: ['raise', 'lower'], pick: 'max',
    commitStatuses: SHOULDER_COMMIT, restStatuses: SHOULDER_REST,
  },
});

export const DEFAULT_QUALITY_GATE = 0.7;
const SETTLE_TIMEOUT_MS = 1500;
const MAX_LOW_FRACTION = 0.25;
const REST_TOLERANCE_DEG = 10;

const JOINT_POINTS = {
  Knee: { left: [JOINTS.leftHip, JOINTS.leftKnee, JOINTS.leftAnkle], right: [JOINTS.rightHip, JOINTS.rightKnee, JOINTS.rightAnkle] },
  Shoulder: { left: [JOINTS.leftElbow, JOINTS.leftShoulder, JOINTS.leftHip], right: [JOINTS.rightElbow, JOINTS.rightShoulder, JOINTS.rightHip] },
};

export function profileFor(exerciseId) {
  return REP_PROFILES[String(exerciseId || '').replace(/-/g, '_')] ?? null;
}

/**
 * Landmark confidence for the quality gate: min(visibility, presence), quantized to
 * 0.01. Recorded sessions store the same quantized value, so a replay makes exactly
 * the same gate decisions as the live session.
 */
export function landmarkConfidence(p) {
  if (!p) return 0;
  const v = Array.isArray(p) ? (p[3] ?? 1) : Math.min(p.visibility ?? 1, p.presence ?? 1);
  return Math.round(v * 100) / 100;
}

const visibilityOf = landmarkConfidence;

function sideConfidence(landmarks, indices) {
  if (!Array.isArray(landmarks)) return null;
  // Sum in the existing quantization units so three 0.70 inputs average to 0.70.
  const hundredths = indices.reduce((sum, i) => sum + Math.round(100 * visibilityOf(landmarks[i])), 0);
  return hundredths / (100 * indices.length);
}

function asVisibilityLandmarks(landmarks) {
  // Live landmarks and recorded [x, y, z, conf] arrays (which may hold nulls, even at
  // index 0) are both reduced to the quantized gate confidence, so side selection and
  // the quality gate see identical inputs live and on replay.
  if (!Array.isArray(landmarks)) return landmarks;
  return landmarks.map(p => (p ? { visibility: landmarkConfidence(p) } : p));
}

/**
 * Reduces one frame to the primary angle for the exercise plus its confidence.
 * @returns {{ t: number, angle: number|null, conf: number|null, reps: number }}
 */
export function sampleFrame(profile, { angles, liveAngles, landmarks, timestampMs, reps = 0, status = null, repSide = null, repStartMs, frameIndex, repStartFrame, rejectedAngles, rejected = false }) {
  // A frame the measurement gate rejected (swap, jump, implausible limb length, …) counts as
  // zero confidence, so it is excluded from depth/ROM/tempo exactly like a low-visibility frame.
  const lm = rejected ? (Array.isArray(landmarks) ? landmarks.map(p => (p ? { visibility: 0 } : p)) : landmarks) : asVisibilityLandmarks(landmarks);
  // A visible hip and ankle cannot compensate for an obscured knee.
  const confidence = indices => profile === REP_PROFILES.lunge && Array.isArray(lm)
    ? Math.min(...indices.map(i => landmarkConfidence(lm[i])))
    : sideConfidence(lm, indices);
  const blocked = key => profile === REP_PROFILES.lunge &&
    Array.isArray(rejectedAngles) && rejectedAngles.includes(key);
  const leftBlocked = blocked('leftKnee'), rightBlocked = blocked('rightKnee');
  const l = leftBlocked ? null : angles?.[`left${profile.joint}`];
  const r = rightBlocked ? null : angles?.[`right${profile.joint}`];
  const pts = JOINT_POINTS[profile.joint];
  let angle = null;
  let conf = null;

  if (profile.pick === 'min' || profile.pick === 'max') {
    // Default to the more flexed knee or elevated arm when no measured side is available.
    const better = profile.pick === 'min' ? (a, b) => a < b : (a, b) => a > b;
    const candidates = [[l, pts.left], [r, pts.right]].filter(([a]) => Number.isFinite(a));
    if (candidates.length) {
      const [a, idx] = candidates.reduce((best, c) => (better(c[0], best[0]) ? c : best));
      angle = a;
      conf = confidence(idx);
    }
  } else {
    const side = bilateralSide(angles, lm, profile.joint);
    if (side === 'left' || side === 'right') {
      angle = side === 'left' ? l : r;
      conf = sideConfidence(lm, pts[side]);
    } else if (side === 'both') {
      angle = (l + r) / 2;
      const cl = sideConfidence(lm, pts.left);
      const cr = sideConfidence(lm, pts.right);
      conf = cl === null || cr === null ? null : (cl + cr) / 2;
    }
  }
  return {
    t: timestampMs,
    // A rejected frame contributes no angle at all: zero confidence alone would still let a
    // wrong value set the repetition's depth, range of motion and tempo.
    // Without a counted side a rejected knee makes the minimum ambiguous.
    // _samplesForCount replaces both fields when the counter identifies a side.
    blocked: leftBlocked || rightBlocked,
    angle: !rejected && !leftBlocked && !rightBlocked && Number.isFinite(angle) ? angle : null,
    conf,
    reps,
    lost: status === 'tracking-lost',
    status,
    setup: status !== null && (profile.setupStatuses ?? []).includes(status),
    ...(profile.joint === 'Shoulder' || profile.pick === 'min' ? {
      // A count can identify the arm or knee only after the movement.
      // Keep both samples so the complete window uses the confirmed side.
      bySide: {
        left: { angle: !rejected && Number.isFinite(l) ? l : null, conf: confidence(pts.left), blocked: leftBlocked },
        right: { angle: !rejected && Number.isFinite(r) ? r : null, conf: confidence(pts.right), blocked: rightBlocked },
      },
      liveShoulders: liveAngles && !rejected ? { left: liveAngles.leftShoulder, right: liveAngles.rightShoulder } : null,
      repSide: repSide === 'left' || repSide === 'right' ? repSide : null,
      repStartMs,
      frameIndex,
      repStartFrame,
    } : {}),
  };
}

const round1 = v => Math.round(v * 10) / 10;

// A nearly straight neighboring leg can have the same angle and lie
// inside the position tolerance. Compare both tracks on the same canvas.
// Missing opposite-side landmarks supply no evidence of a swap.
function ambiguousLeg(sample, side, candidate) {
  const { landmarks, width, height } = sample;
  const other = side === 'left' ? 'right' : 'left';
  const distance = leg => JOINT_POINTS.Knee[leg].reduce((total, id, i) => {
    const p = landmarks?.[id];
    if (!Number.isFinite(p?.x) || !Number.isFinite(p.y) ||
        p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return NaN;
    return total + Math.hypot((p.x - candidate[i].x) * width, (p.y - candidate[i].y) * height);
  }, 0);
  return distance(other) <= distance(side);
}

// A separate inference of the same side-camera frame can recover a hidden
// resting knee. The weak primary observation can veto a mismatch, but never
// supplies the reported angle. Neither camera may substitute the opposite leg.
function alternateRest(rest, depth, side) {
  const { alternate, camera, width, height } = rest;
  if (!alternate || alternate.rejected || rest.rejected ||
      camera == null || camera === '' || camera !== alternate.camera || camera !== depth.camera ||
      alternate.subjectId !== rest.subjectId || alternate.frame !== rest.frame || rest.view?.sagittal2DWeight !== 1 ||
      rest.angles?.[side + 'Knee'] != null || rest.sources?.[side + 'Knee'] != null) return null;
  const ids = JOINT_POINTS.Knee[side];
  const primary = ids.map(i => rest.landmarks?.[i]);
  const backup = ids.map(i => alternate.landmarks?.[i]);
  const confident = score => Number.isFinite(score) && score >= DEFAULT_QUALITY_GATE && score <= 1;
  const inFrame = p => confident(p?.presence) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
  if (!primary.every(inFrame) || !confident(primary[0].visibility) ||
      !backup.every(p => inFrame(p) && confident(p.visibility))) return null;
  if (ambiguousLeg(rest, side, backup)) return null;
  const projectedWidth = kneeImageWidth(width, rest.view);
  const angle = angleAt(...backup, projectedWidth, height, DEFAULT_QUALITY_GATE);
  const check = angleAt(...primary, projectedWidth, height, 0);
  if (!Number.isFinite(angle) || !Number.isFinite(check) || angle < 150 ||
      Math.abs(angle - check) > REST_TOLERANCE_DEG) return null;
  const tolerance = Math.min(width, height) * .05;
  if (primary.some((p, i) => Math.hypot((p.x - backup[i].x) * width,
      (p.y - backup[i].y) * height) > tolerance)) return null;
  return angle;
}

// Independent model agreement is a diagnostic, never a replacement for
// ground truth. Ignore incomplete checks. A complete contradiction vetoes
// the recovered span even if its two endpoint errors cancel out.
function checkRecovery(pair, side, restAngle, depthAngle) {
  const family = pair[0].check?.family;
  const known = name => typeof name === 'string' && name.trim().length > 0;
  const distinct = name => known(name) && name.trim().toLowerCase() !== family.trim().toLowerCase();
  if (!known(family) || !distinct(pair[0].alternate.family)) return null;
  const ids = JOINT_POINTS.Knee[side];
  const angles = [];
  let conflict = false;
  for (const [i, sample] of pair.entries()) {
    const { check, width, height } = sample;
    if (!distinct(sample.family) || check?.family !== family || check.rejected ||
        check.subjectId !== sample.subjectId || check.camera !== sample.camera || check.frame !== sample.frame) return null;
    const points = ids.map(id => check.landmarks?.[id]);
    const reference = ids.map(id => (i ? sample : sample.alternate).landmarks?.[id]);
    const inside = p => Number.isFinite(p?.x) && Number.isFinite(p.y) &&
      p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
    // SimCC peak scores are model-specific, not visibility probabilities.
    if (!points.every(p => inside(p) && Number.isFinite(p.score) && p.score >= .3) ||
        !reference.every(inside)) return null;
    const angle = angleAt(...points, kneeImageWidth(width, sample.view), height);
    if (!Number.isFinite(angle)) return null;
    if (ambiguousLeg(sample, side, points)) conflict = true;
    angles.push(angle);
    const tolerance = Math.min(width, height) * .05;
    if (points.some((p, j) => Math.hypot((p.x - reference[j].x) * width,
        (p.y - reference[j].y) * height) > tolerance)) conflict = true;
  }
  const span = angles[0] - angles[1];
  const delta = Math.abs(span - (restAngle - depthAngle));
  if (conflict || span < 0 || delta > REST_TOLERANCE_DEG ||
      Math.abs(angles[0] - restAngle) > REST_TOLERANCE_DEG ||
      Math.abs(angles[1] - depthAngle) > REST_TOLERANCE_DEG) return { conflict: true };
  return { family, spanDeg: round1(span), differenceDeg: round1(delta) };
}

/**
 * Estimate an explicitly marked rest-to-depth span in synchronized lunge footage.
 * Both cameras supply [rest, depth] using the same aligned frame IDs and
 * computeFrameAngles output with source metadata and the corresponding view.
 * Optional side rest alternate = {frame, camera, landmarks} uses the same
 * normalized canvas. Provide camera on both side samples plus rest landmarks,
 * width and height. Recovered estimates stay out of trusted averages.
 * For a cross-check, specify family on both samples and the alternate. Supply
 * check {family, camera, frame, landmarks} on each side sample, using normalized
 * coordinates with SimCC peak scores and the same joint indexing and canvas.
 * This is a projected or monocular estimate, not a calibrated stereo result.
 */
export function pairedLungeSpan(front, sideView, side) {
  if (!['left', 'right'].includes(side) ||
      ![front, sideView].every(pair => Array.isArray(pair) && pair.length === 2)) return null;
  for (const i of [0, 1]) {
    const id = front[i]?.frame;
    if (!Number.isSafeInteger(id) || id < 0 || id !== sideView[i]?.frame) return null;
  }
  if (front[0].frame >= front[1].frame) return null;
  const key = side + 'Knee';
  const usable = (sample, source) => {
    const angle = sample.angles?.[key];
    return !sample.rejected && sample.sources?.[key] === source &&
      Number.isFinite(angle) && angle >= 0 && angle <= 180;
  };
  const projected = s => usable(s, '2d') && s.view?.sagittal2DWeight === 1;
  // Older recordings omit both IDs. Never join a labeled endpoint to
  // an unknown one, or combine endpoints from different cameras.
  const sameCamera = pair => pair[0].camera === pair[1].camera &&
    pair[0].subjectId === pair[1].subjectId;
  if (front[0].subjectId != null && sideView[0].subjectId != null &&
      front[0].subjectId !== sideView[0].subjectId) return null;
  const sagittal = sameCamera(sideView) && sideView.every(projected);
  if (!sagittal && sameCamera(sideView) && projected(sideView[1])) {
    const recovered = alternateRest(sideView[0], sideView[1], side);
    if (recovered !== null && recovered >= sideView[1].angles[key]) {
      const crossCheck = checkRecovery(sideView, side, recovered, sideView[1].angles[key]);
      if (!crossCheck?.conflict) return {
        ...(crossCheck ? { crossCheck } : {}),
        romDeg: round1(recovered - sideView[1].angles[key]),
        source: 'side-2d-recovered',
        quality: 'low-confidence',
      };
    }
  }
  if (!sagittal && (!sameCamera(front) || !front.every(s => usable(s, '3d')))) return null;
  const [start, depth] = sagittal ? sideView : front;
  const span = start.angles[key] - depth.angles[key];
  if (span < 0) return null;
  return {
    romDeg: round1(span),
    source: sagittal ? 'side-2d' : 'front-3d',
    quality: sagittal ? 'projected' : 'low-confidence',
  };
}

/**
 * Summarizes one repetition from its samples (in time order, rest to rest).
 * @returns {Object|null}
 */
export function summarizeRep(samples, profile, { gate = DEFAULT_QUALITY_GATE, startLimit = null, fixedStart = false, fixedEnd = false } = {}) {
  const valid = samples.map((s, i) => [s, i]).filter(([s]) => s.angle !== null);
  if (valid.length < 3) return null;
  const isMin = profile.direction === 'min';
  // If the deepest frame is unreliable, report the observed supported
  // excursion as a lower bound and keep the rep out of trusted averages.
  const deepest = pool => pool.reduce((best, cur) => (
    (isMin ? cur[0].angle < best[0].angle : cur[0].angle > best[0].angle) ? cur : best
  ));
  const rawExtreme = deepest(valid);
  const supported = profile === REP_PROFILES.lunge && rawExtreme[0].conf !== null &&
    rawExtreme[0].conf < gate ? valid.filter(([s]) =>
      s.status === 'depth-reached' && s.conf !== null && s.conf >= gate) : [];
  const [extSample, extIdx] = supported.length ? deepest(supported) : rawExtreme;
  // Start posture = most extended (min-direction) / least elevated point before the
  // extreme; the return is judged against the same posture.
  const before = valid.filter(([, i]) => i <= extIdx);
  // Prefer a credible resting endpoint. A low-confidence spike before
  // descent must not inflate the span of an otherwise reliable movement.
  const reliableStarts = before.filter(([s, i]) => i < extIdx && s.conf !== null && s.conf >= gate &&
    (startLimit === null || i <= startLimit) && (profile.restStatuses ?? []).includes(s.status));
  const pool = fixedStart ? [valid[0]] : reliableStarts.length ? reliableStarts : before;
  const [startSample] = pool.reduce((best, cur) => (
    (isMin ? cur[0].angle > best[0].angle : cur[0].angle < best[0].angle) ? cur : best
  ));
  const startAngle = startSample.angle;
  const atRest = a => (isMin ? a >= startAngle - REST_TOLERANCE_DEG : a <= startAngle + REST_TOLERANCE_DEG);

  // Movement starts when the angle last left rest before the extreme and ends when it
  // first returns after it, so pauses between reps don't inflate the tempo.
  let startIdx = valid[0][1];
  for (const [s, i] of valid) {
    // startLimit: the counter's commit; a rebound after it is inside the rep.
    if (fixedStart || i >= extIdx || (startLimit !== null && i >= startLimit)) break;
    if (atRest(s.angle)) startIdx = i;
  }
  // For explicitly bounded reps, the counter confirms return. An earlier
  // near-rest frame may be a rebound, not the end of the attempt.
  let endIdx = samples.length - 1;
  if (!fixedEnd) {
    endIdx = valid[valid.length - 1][1];
    for (const [s, i] of valid) {
      if (i > extIdx && atRest(s.angle)) { endIdx = i; break; }
    }
  }

  const window = samples.slice(startIdx, endIdx + 1);
  const low = window.filter(s => s.angle === null || s.conf === null || s.conf < gate).length;
  const lowFraction = window.length ? low / window.length : 1;
  const extremeConf = extSample.conf;
  const reliable = !supported.length && startSample.conf !== null && startSample.conf >= gate &&
    extremeConf !== null && extremeConf >= gate && lowFraction <= MAX_LOW_FRACTION;

  return {
    startMs: samples[startIdx].t,
    extremeMs: extSample.t,
    endMs: samples[endIdx].t,
    durationMs: Math.round(samples[endIdx].t - samples[startIdx].t),
    phase1Ms: Math.round(extSample.t - samples[startIdx].t),
    phase2Ms: Math.round(samples[endIdx].t - extSample.t),
    extremeAngle: round1(extSample.angle),
    startAngle: round1(startAngle),
    romDeg: round1(Math.abs(startAngle - extSample.angle)),
    extremeConfidence: extremeConf === null ? null : Math.round(extremeConf * 100) / 100,
    lowConfidenceFraction: Math.round(lowFraction * 100) / 100,
    quality: reliable ? 'ok' : 'low-confidence',
  };
}

/**
 * Exercise counters fire before the movement has fully returned (e.g. a squat counts
 * once the knee passes 155°). After a count, the rep stays open while the limb keeps
 * returning and closes at the return's turning point: when the angle is back near the
 * start posture, when it reverses by REST_TOLERANCE_DEG (the next rep has begun), when
 * the next rep is counted, or after a timeout. Closing at the turning point keeps the
 * next rep's start and descent in the next rep's window.
 */
function returnPeakIndex(samples, countIdx, i, isMin) {
  let peak = countIdx;
  for (let k = countIdx; k <= i; k++) {
    const a = samples[k].angle;
    if (a === null) continue;
    const pa = samples[peak].angle;
    if (pa === null || (isMin ? a > pa : a < pa)) peak = k;
  }
  return peak;
}

function settleIndex(samples, countIdx, i, profile) {
  if (!samples[countIdx] || !samples[i]) return i >= 0 ? i : null; // defensive: never throw in the frame loop
  const isMin = profile.direction === 'min';
  const peak = returnPeakIndex(samples, countIdx, i, isMin);
  const s = samples[i];
  if (i > countIdx && s.reps > samples[countIdx].reps) return peak;
  if (s.t - samples[countIdx].t >= SETTLE_TIMEOUT_MS) return peak;
  if (s.angle === null) return null;
  const pa = samples[peak].angle;
  if (pa !== null && (isMin ? pa - s.angle : s.angle - pa) >= REST_TOLERANCE_DEG) return peak; // next rep began
  const angles = samples.slice(0, countIdx + 1).map(x => x.angle).filter(a => a !== null);
  if (!angles.length) return i;
  const startAngle = isMin ? Math.max(...angles) : Math.min(...angles);
  const back = isMin ? s.angle >= startAngle - REST_TOLERANCE_DEG / 2 : s.angle <= startAngle + REST_TOLERANCE_DEG / 2;
  return back ? i : null;
}

/** Swing (deg) needed to confirm a turning point; filters jitter around thresholds. */
const SWING_DEG = 2 * REST_TOLERANCE_DEG;

/**
 * Zig-zag turning points of the angle over samples[0..endIdx] with SWING_DEG
 * hysteresis. Each point is { idx, extreme } where extreme marks the working end of
 * the movement (minimum for 'min' profiles, maximum for 'max').
 */
function turningPoints(samples, endIdx, isMin) {
  const pts = [];
  let lo = null;
  let hi = null;
  let cand = null;
  let trend = 0; // +1 rising, -1 falling, 0 undecided
  const ang = k => samples[k].angle;
  for (let k = 0; k <= endIdx; k++) {
    const a = ang(k);
    if (a === null) continue;
    if (trend === 0) {
      if (lo === null || a < ang(lo)) lo = k;
      if (hi === null || a > ang(hi)) hi = k;
      if (ang(hi) - ang(lo) >= SWING_DEG) {
        trend = hi > lo ? 1 : -1;
        pts.push(trend === 1 ? lo : hi);
        cand = trend === 1 ? hi : lo;
      }
    } else if (trend === 1) {
      if (a >= ang(cand)) cand = k;
      else if (ang(cand) - a >= SWING_DEG) { pts.push(cand); trend = -1; cand = k; }
    } else if (a <= ang(cand)) cand = k;
    else if (a - ang(cand) >= SWING_DEG) { pts.push(cand); trend = 1; cand = k; }
  }
  if (cand !== null) pts.push(cand);
  return pts.map(idx => {
    const prev = pts[pts.indexOf(idx) - 1];
    const next = pts[pts.indexOf(idx) + 1];
    const ref = prev ?? next;
    const isLow = ref === undefined ? false : ang(idx) < ang(ref);
    return { idx, extreme: isMin ? isLow : !isLow };
  });
}

/** First frame of the commit-status run that ends at the count, or null. */
function commitIndex(samples, countIdx, profile) {
  const commit = profile.commitStatuses;
  if (!commit) return null;
  const inCommit = k => commit.includes(samples[k].status);
  let k = countIdx;
  // The count frame itself (e.g. 'completed') and a few settling frames may precede the run.
  while (k >= 0 && countIdx - k <= 2 && !inCommit(k)) k--;
  if (k < 0 || !inCommit(k)) return null;
  // Partial-tracking frames are bridged only when committed frames precede them (a
  // dropout inside the commitment); a dropout before the first committed frame is not
  // evidence of commitment and must not move the start cap earlier.
  let first = k;
  for (let j = k - 1; j >= 0 && (inCommit(j) || samples[j].status === 'partial-tracking'); j--) {
    if (inCommit(j)) first = j;
  }
  return first;
}

/**
 * Bounds the counted movement: its working extreme is the last turning point at or
 * before the count, and it starts at the rest turning point just before that. Earlier
 * movements in the window (an aborted raise, a previous return) are excluded, and
 * small wobbles near a threshold cannot become a boundary.
 * @returns {{ idx: number, startObserved: boolean, commit: number|null }}
 */
function movementStart(samples, countIdx, endIdx, profile) {
  const isMin = profile.direction === 'min';
  const pts = turningPoints(samples, endIdx, isMin);
  // The commit caps the start search in summarizeRep, so every return carries it.
  const commit = commitIndex(samples, countIdx, profile);
  let p = -1;
  for (let j = 0; j < pts.length; j++) if (pts[j].extreme && pts[j].idx <= countIdx) p = j;
  if (p < 0) return { idx: 0, startObserved: false, commit };
  const at = j => samples[pts[j].idx].angle;
  const better = (a, b, wantMin) => b === null || (wantMin ? a < b : a > b);
  let r = -1;
  let extRef = null;
  if (commit !== null) {
    // The counted rep starts at the last rest turning point before the commit where the
    // counter was back at rest (an abandoned attempt ended there). Reversals inside the
    // same attempt, before or after the commit, are not boundaries. Without such a
    // return, the attempt started at the window's first rest turning point.
    // The counter is at rest anywhere in the turning point's plateau (frames within
    // REST_TOLERANCE_DEG of it); a partial-tracking frame at the exact minimum still counts.
    const restSet = profile.restStatuses ?? [];
    const rested = j => {
      const i0 = pts[j].idx;
      const near = k => samples[k].angle === null || Math.abs(samples[k].angle - samples[i0].angle) <= REST_TOLERANCE_DEG;
      for (let k = i0; k >= 0 && near(k); k--) if (restSet.includes(samples[k].status)) return true;
      for (let k = i0 + 1; k < commit && near(k); k++) if (restSet.includes(samples[k].status)) return true;
      return false;
    };
    for (let j = p; j >= 0; j--) if (!pts[j].extreme && pts[j].idx < commit && rested(j)) { r = j; break; }
    if (r < 0) r = pts.findIndex((q, j) => j <= p && !q.extreme && q.idx < commit);
    for (let j = Math.max(r, 0); j <= p; j++) if (pts[j].extreme && better(at(j), extRef, isMin)) extRef = at(j);
  } else {
    // No exercise statuses (older recordings): a rest turning point is a boundary only
    // if it is near the most rested posture seen.
    let restRef = null;
    for (let j = 0; j <= p; j++) {
      if (pts[j].extreme) { if (better(at(j), extRef, isMin)) extRef = at(j); }
      else if (better(at(j), restRef, !isMin)) restRef = at(j);
    }
    if (restRef === null) return { idx: 0, startObserved: false, commit };
    const slack = Math.max(REST_TOLERANCE_DEG, 0.25 * Math.abs(restRef - extRef));
    for (let j = p - 1; j >= 0; j--) {
      if (!pts[j].extreme && Math.abs(at(j) - restRef) <= slack) { r = j; break; }
    }
  }
  if (r < 0) return { idx: 0, startObserved: false, commit };
  const rest = pts[r];
  if (r > 0) return { idx: rest.idx, startObserved: true, commit }; // preceded by an earlier movement
  // The start is the window's first posture. If the window may have begun mid-movement,
  // accept it only if it is about as rested as the return (a more relaxed return is fine).
  const ext = extRef;
  let back = null;
  for (let k = pts[p].idx; k <= endIdx; k++) {
    const a = samples[k].angle;
    if (a !== null && (back === null || (isMin ? a > back : a < back))) back = a;
  }
  const start = samples[rest.idx].angle;
  const shortfall = isMin ? back - start : start - back;
  const allowed = Math.max(REST_TOLERANCE_DEG, 0.25 * Math.abs(back - ext));
  return { idx: rest.idx, startObserved: shortfall <= allowed, commit };
}

/** Rep count across counter resets: the final value plus each value before a reset. */
export function countedReps(frames) {
  let total = 0;
  let prev = null;
  for (const f of frames || []) {
    const r = f?.reps ?? 0;
    if (prev !== null && r < prev) total += prev;
    prev = r;
  }
  return total + (prev ?? 0);
}

/**
 * Splits samples at rep-counter increments (extended until settled, see hasSettled)
 * and summarizes each completed rep.
 * @param {Array<Object>} frames recorded or live frames { timeMs|timestampMs, angles, landmarks, reps }
 */
export function analyzeReps(frames, exerciseId, options = {}) {
  const profile = profileFor(exerciseId);
  if (!profile || !Array.isArray(frames) || frames.length === 0) return [];
  const tracker = new RepTracker(options);
  tracker.reset(exerciseId);
  for (const [frameIndex, f] of frames.entries()) {
    tracker.update({
      angles: f.angles, liveAngles: f.liveAngles, landmarks: f.landmarks, timestampMs: f.timestampMs ?? f.timeMs,
      reps: f.reps ?? 0, status: f.status, repSide: f.repSide, repStartMs: f.repStartMs,
      frameIndex, rejectedAngles: f.rejectedAngles, repStartFrame: f.repStartFrame, rejected: f.rejected === 1 || f.rejected === true,
    });
  }
  tracker.flush();
  return tracker.reps;
}

/** Session-level aggregates; averages use reliable reps only. */
export function summarizeSession(reps) {
  const ok = reps.filter(r => r.quality === 'ok');
  const mean = arr => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  const avgRom = mean(ok.map(r => r.romDeg));
  const sdRom = ok.length > 1
    ? Math.sqrt(ok.reduce((s, r) => s + (r.romDeg - avgRom) ** 2, 0) / (ok.length - 1))
    : null;
  // Cadence from rep-start to rep-start intervals within each set (excludes the last
  // rep's own duration and rests between sets).
  let intervals = 0;
  let span = 0;
  for (let k = 1; k < reps.length; k++) {
    if ((reps[k].set ?? 1) !== (reps[k - 1].set ?? 1)) continue;
    // Counter steps, not pairs: a counted rep that produced no summary still took a cycle.
    intervals += Math.max(1, (reps[k].index ?? 1) - (reps[k - 1].index ?? 0));
    span += reps[k].startMs - reps[k - 1].startMs;
  }
  return {
    total: reps.length,
    reliable: ok.length,
    lowConfidence: reps.length - ok.length,
    avgRomDeg: avgRom === null ? null : round1(avgRom),
    romCvPct: sdRom === null || !avgRom ? null : round1((sdRom / avgRom) * 100),
    avgPhase1Ms: ok.length ? Math.round(mean(ok.map(r => r.phase1Ms))) : null,
    avgPhase2Ms: ok.length ? Math.round(mean(ok.map(r => r.phase2Ms))) : null,
    repsPerMin: intervals && span > 0 ? round1((intervals / span) * 60000) : null,
  };
}

// Estimate rest and depth from a short median within the same phase.
// Use a full window at the edges, where a single early rest measurement
// can otherwise set the whole range. Leave short or interrupted runs alone.
function stabilizeLunge(samples, gate) {
  const result = samples.slice();
  const usable = s => s.angle !== null && s.conf !== null && s.conf >= gate;
  for (let start = 0; start < samples.length;) {
    const first = samples[start];
    if (!usable(first) || !['standing-ready', 'depth-reached'].includes(first.status)) {
      start++;
      continue;
    }
    let end = start + 1;
    while (end < samples.length && samples[end].status === first.status && usable(samples[end])) {
      const dt = samples[end].t - samples[end - 1].t;
      if (!(dt > 0 && dt <= 100)) break;
      end++;
    }
    if (end - start >= 5) {
      for (let i = start; i < end; i++) {
        const center = Math.max(start + 2, Math.min(end - 3, i));
        const angles = samples.slice(center - 2, center + 3).map(s => s.angle);
        const [lo, , median, , hi] = angles.sort((a, b) => a - b);
        // Do not flatten a rapid descent or ascent. Require at least three
        // mutually consistent observations on the opposite side of a spike.
        const rest = first.status === 'standing-ready';
        if ((rest ? median - lo : hi - median) > REST_TOLERANCE_DEG) continue;
        // Limit outliers only. Replacing every local turn with a median
        // clips normal extension and shifts the time of maximum flexion.
        const excursion = rest ? samples[i].angle - median : median - samples[i].angle;
        if (excursion > REST_TOLERANCE_DEG / 2) result[i] = { ...samples[i], angle: median };
      }
    }
    start = end;
  }
  return result;
}

/**
 * Incremental analysis: feed every analysed frame. A rep is reported once its
 * movement has settled after the counter increments (usually a fraction of a second).
 * Buffers one small sample per frame (bounded).
 */
export class RepTracker {
  constructor({ gate = DEFAULT_QUALITY_GATE, maxSamples = 1800 } = {}) {
    this.gate = gate;
    this.maxSamples = maxSamples;
    this.reset(null);
  }

  reset(exerciseId = this.exerciseId) {
    this.exerciseId = exerciseId;
    this.profile = profileFor(exerciseId);
    this.samples = [];
    this.shoulderSamples = this.profile?.joint === 'Shoulder' ? [] : null;
    this.pendingCountIdx = null;
    this.postLoss = false;
    this.partialRep = false;
    // The current window may begin mid-movement (start of tracking, a new set, or
    // history evicted from the buffer).
    this.openStart = true;
    this.set = 1;
    this.lastReps = null;
    this.reps = [];
  }

  /** Clears in-progress segmentation but keeps completed reps (counter reset mid-recording). */
  _startNewSet() {
    this.samples = [];
    if (this.shoulderSamples) this.shoulderSamples.length = 0;
    this.pendingCountIdx = null;
    this.postLoss = false;
    this.partialRep = false;
    this.openStart = true;
    this.set += 1;
  }

  _samplesForCount() {
    const side = this.samples[this.pendingCountIdx]?.repSide;
    if (!side) return this.samples;
    return this.samples.map(s => ({ ...s, ...s.bySide[side] }));
  }

  _finalizeShoulder(count) {
    const { repSide: side } = count;
    const recorded = count.repStartFrame !== undefined;
    const start = recorded ? count.repStartFrame : count.repStartMs;
    const position = recorded ? s => s.frameIndex : s => s.t;
    const hasStart = (recorded ? Number.isInteger(start) : Number.isFinite(start)) && start >= 0 && start < position(count);
    const frames = hasStart ? this.shoulderSamples.filter(s => position(s) >= start) : this.shoulderSamples;
    const observedStart = hasStart && frames.length > 0 && position(frames[0]) === start;
    // An explicitly bounded shoulder rep uses the measurements that drove the
    // counter. Whole-session smoothing could leak an aborted peak across this boundary.
    const window = frames.map(s => {
      const { angle, conf } = s.bySide[side];
      const observed = s.liveShoulders ? s.liveShoulders[side] : angle;
      return { t: s.t, angle: Number.isFinite(observed) ? observed : null, conf };
    });
    const rep = summarizeRep(window, this.profile, { gate: this.gate, fixedStart: observedStart, fixedEnd: true });
    if (!rep) return null;
    const entry = { set: this.set, index: count.reps, ...rep };
    if (!observedStart || window[0]?.angle === null) {
      entry.quality = 'low-confidence';
      entry.partial = true;
    }
    this.reps.push(entry);
    // Do not discard the other arm's already-observed start. The normal buffer
    // cap still applies and the next explicit boundary selects its own window.
    return entry;
  }

  _finalize(endIdx) {
    const countIdx = this.pendingCountIdx;
    const selected = this._samplesForCount();
    const samples = this.profile === REP_PROFILES.lunge && selected[countIdx].repSide
      ? stabilizeLunge(selected, this.gate) : selected;
    const index = samples[countIdx].reps;
    // Consume the recovery flag for this rep whether or not it yields a summary, so it
    // can never carry over to the next, fully observed rep.
    let partial = this.partialRep;
    this.partialRep = false;
    const start = movementStart(samples, countIdx, endIdx, this.profile);
    // In a window that may have begun mid-movement (tracking start, new set, evicted
    // history), a counted rep without an observed rest start has incomplete ROM/tempo.
    if (!start.startObserved && this.openStart) partial = true;
    const startLimit = Number.isInteger(start.commit) ? start.commit - start.idx : null;
    const rep = summarizeRep(samples.slice(start.idx, endIdx + 1), this.profile, { gate: this.gate, startLimit });
    this.samples = this.samples.slice(endIdx);
    this.pendingCountIdx = null;
    this.openStart = false;
    if (!rep) return null;
    const entry = { set: this.set, index, ...rep };
    // A masked working knee can hide the true depth even for one frame.
    if (this.profile === REP_PROFILES.lunge &&
        samples.slice(start.idx, endIdx + 1).some(s => s.blocked)) partial = true;
    if (partial) {
      entry.quality = 'low-confidence';
      entry.partial = true;
    }
    this.reps.push(entry);
    return entry;
  }

  /** @returns {Object|null} the rep that just finished settling, if any */
  update(frame) {
    if (!this.profile) return null;
    const sample = sampleFrame(this.profile, { ...frame, reps: frame.reps ?? 0 });
    const countedShoulder = this.shoulderSamples && sample.repSide && (sample.repStartFrame !== undefined || sample.repStartMs !== undefined) &&
      sample.reps > (this.lastReps ?? sample.reps);
    const resetDetected = this.lastReps !== null && sample.reps < this.lastReps;
    this.lastReps = sample.reps;
    let finished = null;
    // Compared with the last counter value seen, even if the window was just cleared.
    if (resetDetected) {
      // Counter reset (e.g. "Reset count" during a recording): keep earlier sets.
      if (this.pendingCountIdx !== null) finished = this._finalize(this.samples.length - 1);
      this._startNewSet();
    }

    if (sample.lost) {
      // The exercise aborted its movement: close a counted rep, drop any unfinished one
      // so it cannot lend its depth or timing to the next counted rep.
      if (this.pendingCountIdx !== null) finished = this._finalize(this.samples.length - 1);
      this.samples = [];
      if (this.shoulderSamples) this.shoulderSamples.length = 0;
      this.postLoss = true;
      this.openStart = true; // tracking may resume mid-movement
      return finished;
    }

    // Legacy heuristics can trim their own view, not an arm's independently observed history.
    if (this.shoulderSamples) {
      this.shoulderSamples.push(sample);
      if (this.shoulderSamples.length > this.maxSamples) this.shoulderSamples.shift();
    }

    if (sample.setup && this.pendingCountIdx === null) {
      // Setup posture before the start position is confirmed: not part of any rep.
      this.samples = [];
      return finished;
    }

    if (this.postLoss && (this.pendingCountIdx !== null || sample.reps > (this.samples[this.samples.length - 1]?.reps ?? sample.reps))) {
      // A rep was counted during recovery: stop trimming (that would also invalidate
      // pendingCountIdx). Its movement was only partly observed, so it is flagged.
      this.postLoss = false;
      this.partialRep = true;
    }
    if (this.postLoss && sample.angle !== null) {
      // After an abort the person may still be mid-movement (e.g. at the bottom).
      // Restart the window at the most rested posture seen since, and resume normal
      // tracking once the next movement starts away from it.
      const isMin = this.profile.direction === 'min';
      const rest = this.samples.reduce((best, x) => (x.angle !== null && (best === null || (isMin ? x.angle > best : x.angle < best)) ? x.angle : best), null);
      if (rest === null || (isMin ? sample.angle >= rest : sample.angle <= rest)) {
        this.samples = [];
      } else if (isMin ? rest - sample.angle >= REST_TOLERANCE_DEG : sample.angle - rest >= REST_TOLERANCE_DEG) {
        this.postLoss = false;
      }
    }

    this.samples.push(sample);
    if (this.samples.length > this.maxSamples) {
      this.samples.shift();
      this.openStart = true;
      if (this.pendingCountIdx !== null) this.pendingCountIdx = Math.max(0, this.pendingCountIdx - 1);
    }
    const i = this.samples.length - 1;

    if (countedShoulder) {
      // A legacy pending count, if any, ends before the explicitly marked count.
      if (this.pendingCountIdx !== null) finished = this._finalize(i - 1);
      this.postLoss = false;
      this.partialRep = false;
      return this._finalizeShoulder(sample) ?? finished;
    }

    if (this.pendingCountIdx !== null) {
      const end = settleIndex(this._samplesForCount(), this.pendingCountIdx, i, this.profile);
      if (end !== null) finished = this._finalize(end);
    }
    const last = this.samples.length - 1;
    if (last > 0 && this.samples[last].reps > this.samples[last - 1].reps && this.pendingCountIdx === null) {
      this.pendingCountIdx = last;
    }
    return finished;
  }

  /** Finalizes a pending rep at the end of a set or recording. */
  flush() {
    if (this.pendingCountIdx === null || !this.samples.length) return null;
    return this._finalize(this.samples.length - 1);
  }

  summary() {
    return summarizeSession(this.reps);
  }
}
