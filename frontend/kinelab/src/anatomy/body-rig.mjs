import { isCurrentObservation } from './observation.mjs';

// T23/L05 limb identities, source slots and fixed illustrative bind lengths.
// The display mirror does not change any anatomical side or world orientation.
export const BODY_SEGMENTS = Object.freeze([
  ['left-upper-arm', 11, 13, 0.31], ['right-upper-arm', 12, 14, 0.32],
  ['left-forearm', 13, 15, 0.27], ['right-forearm', 14, 16, 0.28],
  ['left-thigh', 23, 25, 0.42], ['right-thigh', 24, 26, 0.43],
  ['left-shank', 25, 27, 0.41], ['right-shank', 26, 28, 0.44],
].map(([id, from, to, bindLength]) => Object.freeze({ id, from, to, bindLength })));

// Schematic teaching hierarchy only. Replay v1 still consumes BODY_SEGMENTS.
export const BODY_CHAIN = Object.freeze([
  ['pelvis', null, 23, 24], ['left-thigh', 'pelvis', 23, 25], ['left-shank', 'left-thigh', 25, 27],
  ['right-thigh', 'pelvis', 24, 26], ['right-shank', 'right-thigh', 26, 28],
  ['shoulder-girdle', null, 11, 12], ['left-upper-arm', 'shoulder-girdle', 11, 13],
  ['left-forearm', 'left-upper-arm', 13, 15], ['right-upper-arm', 'shoulder-girdle', 12, 14],
  ['right-forearm', 'right-upper-arm', 14, 16],
].map(([id, parentId, from, to]) => Object.freeze({ id, parentId, from, to })));

const shoulders = Object.freeze([11, 12]);
const hips = Object.freeze([23, 24]);
// View-only teaching marks. The centerline is a midpoint connector, not the spine
// or another measured joint. These three links never enter replay v1.
export const TORSO_REFERENCE = Object.freeze([
  Object.freeze({ id: 'shoulder-line', from: 11, to: 12 }),
  Object.freeze({ id: 'pelvis-line', from: 23, to: 24 }),
  Object.freeze({ id: 'trunk-centerline', from: shoulders, to: hips }),
]);

export const CENTRAL_MUSCLE_REGIONS = Object.freeze([
  TORSO_REFERENCE[2],
  Object.freeze({ id: 'left-hip-region', from: hips, to: 23 }),
  Object.freeze({ id: 'right-hip-region', from: hips, to: 24 }),
]);

const LANDMARK_COUNT = 33;
const MIN_CONFIDENCE = 0.5;
const MIN_WORLD_SPAN = 1e-8;
const reliable = point => point != null && (point.visibility ?? 1) >= MIN_CONFIDENCE &&
  (point.presence ?? 1) >= MIN_CONFIDENCE;
const inFrame = ({ x, y }) => x >= 0 && x <= 1 && y >= 0 && y <= 1;
const visibleImagePoint = point => reliable(point) && inFrame(point) ? point : null;

function endpointPoint(points, endpoint, predicate) {
  const read = (index) => predicate(points[index]) ? points[index] : null;
  if (endpoint !== shoulders && endpoint !== hips) return read(endpoint);
  const a = read(endpoint[0]), b = read(endpoint[1]);
  return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: a.z / 2 + b.z / 2 } : null;
}

// Only use these endpoints within a draw whose observation has been admitted.
export function readBodyImageSegment(observation, { from, to }) {
  const points = observation.landmarks.image;
  if (points.length !== LANDMARK_COUNT) return null;
  const a = endpointPoint(points, from, visibleImagePoint), b = endpointPoint(points, to, visibleImagePoint);
  return a && b && (a.x !== b.x || a.y !== b.y) ? [a, b] : null;
}

function readWorldSegment(observation, { from, to }) {
  const points = observation.landmarks.world;
  if (points?.length !== LANDMARK_COUNT) return null;
  const a = endpointPoint(points, from, reliable), b = endpointPoint(points, to, reliable);
  if (!a || !b) return null;
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const span = Math.hypot(dx, dy, dz);
  return Number.isFinite(span) && span >= MIN_WORLD_SPAN ? { a, dx, dy, dz, span } : null;
}

export function hasBodyWorldSegment(observation, segment) {
  return readWorldSegment(observation, segment) !== null;
}

function swingFromX(ux, uy, uz) {
  const transverse = Math.hypot(uy, uz);
  if (transverse === 0) return ux < 0 ? [0, 0, 1, 0] : [0, 0, 0, 1];
  // The L05 half-angle split avoids cancellation near either X pole.
  const sine = ux < 0 ? Math.sqrt((1 - ux) / 2) : transverse / (2 * Math.sqrt((1 + ux) / 2));
  const cosine = ux < 0 ? transverse / (2 * sine) : Math.sqrt((1 + ux) / 2);
  return [0, (-uz / transverse) * sine, (uy / transverse) * sine, cosine];
}

export function solveBodyRig(observation, { sessionToken, nowMs } = {}) {
  const admitted = isCurrentObservation(observation, { sessionToken, nowMs }) &&
    observation.source === 'body' && observation.quality !== 'lost';
  return BODY_SEGMENTS.map(segment => {
    const { id, bindLength } = segment;
    const endpoints = admitted ? readWorldSegment(observation, segment) : null;
    if (!endpoints) return { id, visible: false };
    const { a, dx, dy, dz, span } = endpoints;
    return {
      id, visible: true, bindLength, origin: { x: a.x, y: a.y, z: a.z },
      rotation: swingFromX(dx / span, dy / span, dz / span),
    };
  });
}

export function solveBodyChain(observation, { sessionToken, nowMs } = {}) {
  const admitted = isCurrentObservation(observation, { sessionToken, nowMs }) &&
    observation.source === 'body' && observation.quality !== 'lost';
  const visible = new Set();
  return BODY_CHAIN.map(node => {
    const { id, parentId } = node;
    const endpoints = admitted && (parentId === null || visible.has(parentId))
      ? readWorldSegment(observation, node) : null;
    if (!endpoints) return { id, parentId, visible: false };
    visible.add(id);
    const { a, dx, dy, dz, span } = endpoints;
    return {
      id, parentId, visible: true, origin: { x: a.x, y: a.y, z: a.z },
      rotation: swingFromX(dx / span, dy / span, dz / span),
    };
  });
}
