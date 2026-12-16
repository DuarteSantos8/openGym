import { createProjection } from './projection.mjs';
import { associateHand } from './subject-association.mjs';

const INDEX_TIP = 8;
const MIN_TIP_CONFIDENCE = 0.5;
const MAX_VIEWPORT_AXIS = 4096;
const MAX_VIEW_CHAIN = 64;
const BINARY64_SHIFT = 1074n;
const BINARY64_ONE = 1n << BINARY64_SHIFT;
const SIGNIFICAND_BIT = 1n << 52n;
const INVALID = Symbol('invalid data field');

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const unit = value => Number.isFinite(value) && value >= 0 && value <= 1;
const positiveAtMost = (value, max) => Number.isFinite(value) && value > 0 && value <= max;
const sourceAxis = value => Number.isSafeInteger(value) && value > 0;
const admitsConfidence = value => value === undefined || (Number.isFinite(value) && value >= MIN_TIP_CONFIDENCE);

// Missing data can take a default. A supplied accessor is invalid, not a default.
function ownData(record, key, fallback) {
  try {
    if (!isRecord(record)) return INVALID;
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (!descriptor) return fallback;
    if (!Object.hasOwn(descriptor, 'value')) return INVALID;
    return descriptor.value === undefined ? fallback : descriptor.value;
  } catch {
    return INVALID;
  }
}

function isUntransformedView(raw) {
  try {
    if (!isRecord(raw) || 'follow' in raw) return false;
    // A proxy can disagree across `in`, descriptors, and own-key enumeration.
    const seen = new Set();
    for (let node = raw; node !== null; node = Object.getPrototypeOf(node)) {
      if (seen.size >= MAX_VIEW_CHAIN || seen.has(node) ||
          Object.getOwnPropertyDescriptor(node, 'follow') ||
          Reflect.ownKeys(node).includes('follow')) return false;
      seen.add(node);
    }
    return true;
  } catch {
    return false;
  }
}

function projectView(raw) {
  // T19's canvas is untransformed. Reject even a null or inherited follow field.
  if (!isUntransformedView(raw)) return null;
  const sourceWidth = ownData(raw, 'sourceWidth');
  const sourceHeight = ownData(raw, 'sourceHeight');
  const viewportWidth = ownData(raw, 'viewportWidth');
  const viewportHeight = ownData(raw, 'viewportHeight');
  const fit = ownData(raw, 'fit', 'contain');
  const mirrored = ownData(raw, 'mirrored', false);
  if (!sourceAxis(sourceWidth) || !sourceAxis(sourceHeight) ||
      !positiveAtMost(viewportWidth, MAX_VIEWPORT_AXIS) || !positiveAtMost(viewportHeight, MAX_VIEWPORT_AXIS) ||
      (fit !== 'contain' && fit !== 'cover') || typeof mirrored !== 'boolean') return null;

  const view = Object.freeze({ sourceWidth, sourceHeight, viewportWidth, viewportHeight, fit, mirrored });
  const map = createProjection(view);
  return map ? { view, map } : null;
}

// Every nonnegative finite binary64 is an exact integer in units of 2^-1074.
function binary64Units(bits, value) {
  bits.setFloat64(0, value);
  const raw = bits.getBigUint64(0);
  const exponent = (raw >> 52n) & 0x7ffn;
  const fraction = raw & (SIGNIFICAND_BIT - 1n);
  return exponent === 0n ? fraction : (SIGNIFICAND_BIT | fraction) << (exponent - 1n);
}

// null: outside; undefined: strict interior; 0/1: exact viewport edge.
function edgeForAxis(u, axisScale, fitScale, mirrored, bits) {
  if (axisScale > fitScale) return undefined; // Letterbox: the whole image axis is interior.
  if (axisScale === fitScale) {
    if (u !== 0 && u !== 1) return undefined;
  } else {
    const centered = (binary64Units(bits, u) << 1n) - BINARY64_ONE;
    const distance = (centered < 0n ? -centered : centered) * fitScale;
    const edge = axisScale << BINARY64_SHIFT;
    if (distance > edge) return null;
    if (distance < edge) return undefined;
  }
  return Number((u > 0.5) !== mirrored);
}

function viewportEdges(x, y, view) {
  const bits = new DataView(new ArrayBuffer(8));
  // Clear the common sourceWidth*sourceHeight denominator of the two fit ratios.
  const scaleX = binary64Units(bits, view.viewportWidth) * BigInt(view.sourceHeight);
  const scaleY = binary64Units(bits, view.viewportHeight) * BigInt(view.sourceWidth);
  const useX = view.fit === 'contain' ? scaleX <= scaleY : scaleX >= scaleY;
  const fitScale = useX ? scaleX : scaleY;
  const xEdge = edgeForAxis(x, scaleX, fitScale, view.mirrored, bits);
  if (xEdge === null) return null;
  const yEdge = edgeForAxis(y, scaleY, fitScale, false, bits);
  return yEdge === null ? null : { x: xEdge, y: yEdge };
}

function normalizeAxis(css, viewport, exactEdge) {
  // Membership is already exact. Limit only the rounded T06 output of an
  // admitted interior; a tiny round-off excursion is not tracking loss.
  return exactEdge ?? Math.max(0, Math.min(1, css / viewport));
}

function projectPoint(x, y, { map, view }) {
  if (!unit(x) || !unit(y)) return null;
  const edges = viewportEdges(x, y, view);
  if (!edges) return null;
  const display = map.imageToDisplay({ x, y });
  if (!display) return null;
  const { viewportWidth, viewportHeight } = view;
  const center = Object.freeze({ x: normalizeAxis(display.x, viewportWidth, edges.x),
    y: normalizeAxis(display.y, viewportHeight, edges.y) });
  return { x, y, center };
}

function trackedPoint(handObservation, options, projected) {
  if (handObservation == null) return null;
  const previous = ownData(options, 'previous', null);
  if (previous === INVALID) return null;
  const match = associateHand(ownData(options, 'hand'), ownData(options, 'body'), previous);
  if (!match || match.observation !== handObservation) return null;

  // An exact T16 winner is a frozen, branded T05 observation.
  const { width, height, landmarks } = match.observation;
  if (width !== projected.view.sourceWidth || height !== projected.view.sourceHeight) return null;
  const tip = landmarks.image[INDEX_TIP];
  if (!tip || !admitsConfidence(ownData(tip, 'visibility')) || !admitsConfidence(ownData(tip, 'presence'))) return null;
  return projectPoint(tip.x, tip.y, projected);
}

/** Map only an explicitly enabled, uniquely associated fingertip to viewport units. */
export function mapFingertipLens(handObservation, projection) {
  if (ownData(projection, 'mode') !== 'fingertip') return null;
  const projected = projectView(ownData(projection, 'view'));
  return projected ? trackedPoint(handObservation, projection, projected)?.center ?? null : null;
}

/** Select the current lens without retaining it. A null result means clear the old mask. */
export function selectFingertipLens(handObservation, options) {
  const mode = ownData(options, 'mode');
  if (mode !== 'fingertip' && mode !== 'manual') return null;
  const radius = ownData(options, 'radius');
  if (!positiveAtMost(radius, 0.5)) return null;
  const projected = projectView(ownData(options, 'view'));
  if (!projected) return null;

  let source = 'fingertip';
  let point = mode === 'fingertip' ? trackedPoint(handObservation, options, projected) : null;
  if (!point) {
    source = 'manual';
    const manual = ownData(options, 'manualCenter');
    point = projectPoint(ownData(manual, 'x'), ownData(manual, 'y'), projected);
  }
  if (!point) return null;

  // T19 projects its own mask. Passing viewport center here would project twice.
  const { x, y, center } = point;
  const lens = Object.freeze({ x, y, radius });
  return Object.freeze({ source, center, lens, view: projected.view });
}
