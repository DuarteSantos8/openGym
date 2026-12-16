import { LANDMARKS } from '../biomechanics/landmark-indices.mjs';
import { isCurrentObservation } from './observation.mjs';

const MAX_AGE_MS = 250;
const MIN_WRIST_CONFIDENCE = 0.5;
const MIN_HANDEDNESS_SCORE = 0.7;
const HAND_POINT_COUNT = 21;
const COORDINATE_SHIFT = 1074n;
const HIDDEN_BIT = 1n << 52n;
const issuedMatches = new WeakSet();

const isSide = value => value === 'left' || value === 'right';
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const inUnitInterval = value => Number.isFinite(value) && value >= 0 && value <= 1;

function ownData(record, key) {
  const property = Object.getOwnPropertyDescriptor(record, key);
  return property && Object.hasOwn(property, 'value') ? property.value : undefined;
}

function readRequest(hand, body) {
  try {
    if (!isRecord(hand) || !isRecord(body) || ownData(body, 'subjectCount') !== 1) return null;
    const side = ownData(hand, 'side');
    const batch = ownData(hand, 'candidates');
    const bodyObservation = ownData(body, 'observation');
    if (!isSide(side) || !Array.isArray(batch) || !isRecord(bodyObservation)) return null;
    const length = ownData(batch, 'length');
    if (length !== 1 && length !== 2) return null;

    const candidates = [];
    for (let i = 0; i < length; i++) {
      // Own data slots only: a hole, inherited value or accessor is not a candidate.
      const record = ownData(batch, i);
      if (!isRecord(record) || !Object.isFrozen(record)) return null;
      const handedness = ownData(record, 'handedness');
      const score = ownData(record, 'score');
      if (!isSide(handedness) || !inUnitInterval(score)) return null;
      candidates.push({ observation: ownData(record, 'observation'), handedness, score });
    }
    const clock = {
      sessionToken: ownData(bodyObservation, 'sessionToken'),
      nowMs: ownData(hand, 'nowMs'),
      maxAgeMs: MAX_AGE_MS,
    };
    return { side, candidates, bodyObservation, clock };
  } catch {
    // An exotic/malformed record can throw even when inspecting its descriptors.
    return null;
  }
}

function isCurrent(observation, source, clock) {
  return isCurrentObservation(observation, clock) && observation.source === source && observation.quality !== 'lost';
}

function sameDimensions(a, b) {
  return a.width === b.width && a.height === b.height;
}

function usableWrist(wrist, requireVisibility = false) {
  if (!inUnitInterval(wrist?.x) || !inUnitInterval(wrist.y)) return false;
  const visibility = ownData(wrist, 'visibility');
  const presence = ownData(wrist, 'presence');
  return (visibility === undefined ? !requireVisibility : visibility >= MIN_WRIST_CONFIDENCE) &&
    (presence === undefined || presence >= MIN_WRIST_CONFIDENCE);
}

// For coordinates already validated in [0,1], binary64 can be read exactly in
// units of 2^-1074. Subnormals already use this unit; normals have a hidden bit.
function coordinateUnits(view, value) {
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const exponent = (bits >> 52n) & 0x7ffn;
  const fraction = bits & (HIDDEN_BIT - 1n);
  return exponent === 0n ? fraction : (HIDDEN_BIT | fraction) << (exponent - 1n);
}

function scaledDistanceSquared(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  // 25² clears the denominators of the 3/25 radius and 1/25 margin.
  return 625n * (dx * dx + dy * dy);
}

/** Match authored hand evidence to a trusted single body on the same source frame.
 * A null result does not carry continuity. The caller clears previous on loss or reset.
 */
export function associateHand(hand, body, previous = null) {
  const request = readRequest(hand, body);
  if (!request) return null;
  const { side, candidates, bodyObservation, clock } = request;
  if (!isCurrent(bodyObservation, 'body', clock)) return null;

  const { frameId, timeMs, width, height, landmarks } = bodyObservation;
  const left = landmarks.image[LANDMARKS.LEFT_WRIST];
  const right = landmarks.image[LANDMARKS.RIGHT_WRIST];
  if (!usableWrist(left, true) || !usableWrist(right, true)) return null;
  const [requested, opposite] = side === 'left' ? [left, right] : [right, left];
  const view = new DataView(new ArrayBuffer(8));
  const widthPixels = BigInt(width);
  const heightPixels = BigInt(height);
  const toPixelUnits = point => ({
    x: coordinateUnits(view, point.x) * widthPixels,
    y: coordinateUnits(view, point.y) * heightPixels,
  });
  const requestedWrist = toPixelUnits(requested);
  const shortAxis = BigInt(Math.min(width, height)) << COORDINATE_SHIFT;
  const shortAxisSquared = shortAxis * shortAxis;
  const radiusLimit = 9n * shortAxisSquared;

  let elected = null;
  for (const { observation, handedness, score } of candidates) {
    if (!isCurrent(observation, 'hand', clock) || observation.frameId !== frameId ||
        observation.timeMs !== timeMs || !sameDimensions(observation, bodyObservation)) return null;
    const image = observation.landmarks.image;
    if (image.length !== HAND_POINT_COUNT || image.some(point => point === null)) return null;
    const wrist = image[0];
    if (score < MIN_HANDEDNESS_SCORE || !usableWrist(wrist)) continue;
    const wristInUnits = toPixelUnits(wrist);
    const requestedSquared = scaledDistanceSquared(wristInUnits, requestedWrist);
    if (requestedSquared > radiusLimit) continue;

    // Any other eligible candidate in range is ambiguous, regardless of its label.
    if (elected !== null) return null;
    elected = { observation, handedness, wristInUnits, requestedSquared };
  }
  if (!elected || elected.handedness !== side) return null;

  // For scaled distance squares U and V, the margin requires
  // sqrt(U) >= sqrt(V) + sqrt(S). Check the cross term's sign before squaring.
  const { wristInUnits, requestedSquared } = elected;
  const oppositeSquared = scaledDistanceSquared(wristInUnits, toPixelUnits(opposite));
  const remainder = oppositeSquared - requestedSquared - shortAxisSquared;
  if (remainder < 0n || remainder * remainder < 4n * requestedSquared * shortAxisSquared) return null;

  if (previous !== null) {
    if (!issuedMatches.has(previous) || previous.side !== side) return null;
    const prior = previous.observation;
    if (!isCurrent(prior, 'hand', clock) || !sameDimensions(prior, bodyObservation) ||
        prior.frameId >= frameId || prior.timeMs >= timeMs ||
        scaledDistanceSquared(toPixelUnits(prior.landmarks.image[0]), wristInUnits) > radiusLimit) return null;
  }

  const result = Object.freeze({ side, observation: elected.observation });
  issuedMatches.add(result);
  return result;
}
