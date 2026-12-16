import { BODY_SEGMENTS } from './body-rig.mjs';
import { measuredJointGuide } from './educational-overlays.mjs';
import { isCurrentObservation } from './observation.mjs';
import { createProjection } from './projection.mjs';

// This adapter is deliberately not an inverse-kinematics or patient-registration
// solver. Reviewed, rigid bone frames can be illustrated in the image plane;
// axial twist, internal joint centres and muscle deformation are not observed.
export const REFERENCE_ORIENTATION = 'image-plane-neutral-twist';
export const REFERENCE_LIVE_NOTICE = 'Generic bone illustration; axial rotation and internal anatomy are not measured.';

const EMPTY = Object.freeze([]);
const UNAVAILABLE = Object.freeze({ placements: EMPTY, labels: EMPTY, frame: null,
  mode: 'illustration-only', orientation: REFERENCE_ORIENTATION });
const STATES = new Set(['observed', 'held', 'predicted', 'rejected', 'missing']);
const evidenceSnapshots = new WeakSet();
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const finite = value => Number.isFinite(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => finite(value) && value > 0;
const own = (value, key) => Object.getOwnPropertyDescriptor(value, key)?.value;
const vector = value => Array.isArray(value) && value.length === 3 && value.every(finite) ? [...value] : null;
const dot = (a, b) => a.reduce((n, value, i) => n + value * b[i], 0);
const subtract = (a, b) => a.map((value, i) => value - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = value => Math.hypot(...value);
const normalize = value => { const size = norm(value); return positive(size) ? value.map(x => x / size) : null; };
const chains = Object.freeze({
  'left-upper-arm': [11, 13, 15], 'left-forearm': [11, 13, 15],
  'right-upper-arm': [12, 14, 16], 'right-forearm': [12, 14, 16],
  'left-thigh': [23, 25, 27], 'left-shank': [23, 25, 27],
  'right-thigh': [24, 26, 28], 'right-shank': [24, 26, 28],
});

/**
 * Capture explicit per-frame source evidence. The caller must obtain states
 * from current raw detector/guard results, never promote a continuity hold to
 * observed. This function snapshots provenance; it cannot infer those states.
 */
export function createReferenceEvidence(raw) {
  try {
    const { sessionToken, frameId, timeMs, states } = raw ?? {};
    if (!integer(sessionToken) || !integer(frameId) || !finite(timeMs) || timeMs < 0 ||
        !Array.isArray(states) || states.length !== 33) return null;
    const copy = [];
    for (let i = 0; i < 33; i++) {
      const value = own(states, String(i));
      if (!STATES.has(value)) return null;
      copy.push(value);
    }
    const result = Object.freeze({ sessionToken, frameId, timeMs, states: Object.freeze(copy) });
    evidenceSnapshots.add(result);
    return result;
  } catch { return null; }
}

function snapshotBinding(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { assetId, segmentId, side, kind, unit, proximal, distal, up, orientation } = raw;
  const segment = BODY_SEGMENTS.find(row => row.id === segmentId);
  if (!segment || typeof assetId !== 'string' || !ID.test(assetId) || kind !== 'bone' || unit !== 'm' ||
      side !== (segmentId.startsWith('left-') ? 'left' : 'right') || orientation !== REFERENCE_ORIENTATION) return null;
  const p = vector(proximal), q = vector(distal), authoredUp = vector(up);
  if (!p || !q || !authoredUp || [...p, ...q].some(x => Math.abs(x) > 10)) return null;
  const delta = subtract(q, p), length = norm(delta);
  if (!finite(length) || length < 1e-5 || length > 4) return null;
  const x = normalize(delta);
  const y = normalize(authoredUp.map((value, i) => value - dot(authoredUp, x) * x[i]));
  if (!y || norm(cross(x, y)) < 0.999999) return null;
  const z = cross(x, y);
  return Object.freeze({ assetId, segmentId, side, from: segment.from, to: segment.to,
    chain: chains[segmentId], proximal: Object.freeze(p), length,
    basis: Object.freeze([Object.freeze(x), Object.freeze(y), Object.freeze(z)]) });
}

function currentEvidence(evidence, observation) {
  return evidenceSnapshots.has(evidence) && evidence.sessionToken === observation.sessionToken &&
    evidence.frameId === observation.frameId && evidence.timeMs === observation.timeMs;
}

function readView(view, observation) {
  if (!view || Object.hasOwn(view, 'follow')) return null; // CSS already owns follow-layer.
  const { width, height, sourceWidth, sourceHeight, mirrored = false, fit = 'contain' } = view;
  if (![width, height].every(value => positive(value) && value <= 4096) ||
      sourceWidth !== observation.width || sourceHeight !== observation.height || typeof mirrored !== 'boolean') return null;
  const projection = createProjection({ sourceWidth, sourceHeight, viewportWidth: width,
    viewportHeight: height, fit, mirrored });
  return projection ? { width, height, projection, mirrored } : null;
}

function observedPoint(point, state, confidence) {
  return state === 'observed' && point && [point.x, point.y, point.z].every(finite) &&
    point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1 &&
    (point.visibility ?? 1) >= confidence && (point.presence ?? 1) >= confidence;
}

function placement(binding, from, to, view) {
  const dx = to.x - from.x, dy = from.y - to.y;
  const length = Math.hypot(dx, dy);
  if (!finite(length) || length < 2) return null;
  const x = [dx / length, dy / length, 0];
  // A presentation reflection, never an anatomical-side swap. A negative
  // determinant mirrors the mesh too, rather than merely moving its endpoints.
  const mirror = view.mirrored ? -1 : 1;
  const y = [-x[1] * mirror, x[0] * mirror, 0], z = [0, 0, 1];
  const target = [x, y, z], source = binding.basis;
  const scale = length / binding.length;
  const origin = [from.x - view.width / 2, view.height / 2 - from.y, 0];
  const matrix = [];
  for (let r = 0; r < 3; r++) {
    const row = [0, 1, 2].map(c => scale * (target[0][r] * source[0][c] +
      target[1][r] * source[1][c] + target[2][r] * source[2][c]));
    matrix.push(...row, origin[r] - dot(row, binding.proximal));
  }
  matrix.push(0, 0, 0, 1);
  return matrix.every(value => finite(value) && finite(Math.fround(value)))
    ? Object.freeze({ id: binding.assetId, matrix: Object.freeze(matrix) }) : null;
}

/**
 * Compile explicit source-space bone frames. Mesh bounding boxes are not joint
 * centres: an exporter must not manufacture bindings from box extrema. Empty or
 * malformed inventories are unavailable. This module grants no asset rights;
 * createQualifiedLiveScene still verifies the separately reviewed asset bytes.
 */
export function createReferenceRetarget(options = {}) {
  try {
    const { bindings, minConfidence = 0.65 } = options ?? {};
    if (!Array.isArray(bindings) || bindings.length < 1 || bindings.length > 32 ||
        !finite(minConfidence) || minConfidence < 0.5 || minConfidence > 1) return null;
    const rows = [];
    for (let i = 0; i < bindings.length; i++) {
      if (!Object.hasOwn(bindings, i)) return null;
      rows.push(snapshotBinding(bindings[i]));
    }
    if (rows.some(row => row === null) || new Set(rows.map(row => row.assetId)).size !== rows.length) return null;
    const assetIds = Object.freeze(rows.map(row => row.assetId));
    return Object.freeze({ assetIds, orientation: REFERENCE_ORIENTATION,
      place(observation, options = {}) {
        try {
          const { sessionToken, nowMs, view, evidence, measuredLabels, maxPlacements = 8 } = options ?? {};
          if (!isCurrentObservation(observation, { sessionToken, nowMs }) || observation.source !== 'body' ||
              observation.quality === 'lost' || observation.landmarks.image.length !== 33 ||
              !currentEvidence(evidence, observation) || !Number.isSafeInteger(maxPlacements) ||
              maxPlacements < 1 || maxPlacements > 32) return UNAVAILABLE;
          const viewport = readView(view, observation);
          if (!viewport) return UNAVAILABLE;
          const placements = [], labels = [], labelled = new Set();
          for (const row of rows) {
            if (!row.chain.every(i => observedPoint(observation.landmarks.image[i], evidence.states[i], minConfidence))) continue;
            const from = viewport.projection.imageToDisplay(observation.landmarks.image[row.from]);
            const to = viewport.projection.imageToDisplay(observation.landmarks.image[row.to]);
            const transform = from && to && placement(row, from, to, viewport);
            if (!transform) continue;
            placements.push(transform);
            const text = measuredJointGuide(row.segmentId, measuredLabels);
            if (text && !labelled.has(row.segmentId)) {
              labels.push(Object.freeze({ segmentId: row.segmentId, text }));
              labelled.add(row.segmentId);
            }
            if (placements.length === maxPlacements) break;
          }
          return Object.freeze({ placements: Object.freeze(placements), labels: Object.freeze(labels),
            frame: Object.freeze({ sessionToken, frameId: observation.frameId, timeMs: observation.timeMs }),
            mode: 'illustration-only', orientation: REFERENCE_ORIENTATION });
        } catch { return UNAVAILABLE; }
      },
    });
  } catch { return null; }
}
