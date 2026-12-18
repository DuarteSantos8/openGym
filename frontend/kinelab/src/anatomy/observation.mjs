const SOURCES = new Set(['body', 'face', 'hand']);
const QUALITIES = new Set(['good', 'partial', 'lost']);
const MAX_LANDMARKS = 478;
const DEFAULT_MAX_AGE_MS = 250;
const snapshots = new WeakSet();
const lostLandmarks = Object.freeze({ image: Object.freeze([]), world: null });

const nonnegativeInteger = value => Number.isSafeInteger(value) && value >= 0;
const nonnegativeFinite = value => Number.isFinite(value) && value >= 0;

// Undefined means malformed; null is a valid missing point in a tracked array.
function copyPoint(raw) {
  if (raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const { x, y, z, visibility, presence } = raw;
  if (![x, y, z].every(Number.isFinite)) return undefined;
  const point = { x, y, z };
  for (const [key, value] of [['visibility', visibility], ['presence', presence]]) {
    if (value === undefined) continue;
    if (!nonnegativeFinite(value) || value > 1) return undefined;
    point[key] = value;
  }
  return Object.freeze(point);
}

function copyPoints(raw, expectedLength = null) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_LANDMARKS ||
      (expectedLength !== null && raw.length !== expectedLength)) return null;
  const length = raw.length;
  const points = [];
  for (let i = 0; i < length; i++) {
    if (!Object.hasOwn(raw, i)) return null;
    const point = copyPoint(raw[i]);
    if (point === undefined) return null;
    points.push(point);
  }
  return Object.freeze(points);
}

function copyLandmarks(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const image = copyPoints(raw.image);
  if (!image || !image.some(point => point !== null)) return null;
  const inputWorld = raw.world;
  const world = inputWorld == null ? null : copyPoints(inputWorld, image.length);
  if (inputWorld != null && !world) return null;
  return Object.freeze({ image, world });
}

/**
 * Make a read-only, in-memory observation from the source-frame clock. Image x/y
 * may lie outside [0, 1]; world coordinates are detector-relative, not display
 * pixels. Missing points keep their indexes. A lost observation retains no points.
 */
export function createObservation(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { sessionToken, frameId, timeMs, source, width, height, quality } = raw;
  if (!nonnegativeInteger(sessionToken) || !nonnegativeInteger(frameId) || !nonnegativeFinite(timeMs) ||
      !SOURCES.has(source) || !QUALITIES.has(quality) ||
      !Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) return null;
  const landmarks = quality === 'lost' ? lostLandmarks : copyLandmarks(raw.landmarks);
  if (!landmarks) return null;
  const observation = Object.freeze({ sessionToken, frameId, timeMs, source, width, height, quality, landmarks });
  snapshots.add(observation);
  return observation;
}

/**
 * Check an observation made by this module. nowMs must use the frame's monotonic
 * clock. If supplied, previous is the last accepted frame for this generation
 * and source; clear it at reset. A fresh loss marker should clear visuals.
 */
export function isCurrentObservation(observation, options) {
  if (!snapshots.has(observation) || !options || typeof options !== 'object') return false;
  const { sessionToken, nowMs, maxAgeMs = DEFAULT_MAX_AGE_MS, previous = null } = options;
  if (observation.sessionToken !== sessionToken || !nonnegativeFinite(nowMs) || !nonnegativeFinite(maxAgeMs)) return false;
  const ageMs = nowMs - observation.timeMs;
  if (ageMs < 0 || ageMs > maxAgeMs) return false;
  return previous === null || (snapshots.has(previous) && previous.sessionToken === sessionToken &&
    previous.source === observation.source && observation.frameId > previous.frameId && observation.timeMs > previous.timeMs);
}
