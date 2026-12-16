// Adapted from the frozen L07 codec: transform-only v1 for the eight T23 limbs.
export const MAX_VISUAL_TIME_MS = 86_400_000;
export const MAX_VISUAL_GAP_MS = 250;
const VERSION = 1;
const MAX_FRAME_BYTES = 1024;
const UNIT_TOLERANCE = 1e-9;
const IDS = new Set([
  'left-upper-arm', 'right-upper-arm', 'left-forearm', 'right-forearm',
  'left-thigh', 'right-thigh', 'left-shank', 'right-shank',
]);
const QUALITIES = new Set(['good', 'partial', 'lost']);
const FRAME_FIELDS = ['version', 'timeMs', 'quality', 'rigTransforms'];
const TRANSFORM_FIELDS = ['id', 'translation', 'rotation'];
const own = (obj, key) => Object.getOwnPropertyDescriptor(obj, key);
const plain = obj => obj !== null && typeof obj === 'object' && Object.getPrototypeOf(obj) === Object.prototype;
const sourceClock = n => Number.isFinite(n) && n >= 0;
const zero = n => n === 0 ? 0 : n;

// Never invoke accessors or accept inherited values for flags or identity fields.
export function ownValue(object, key) {
  try {
    if (object === null || typeof object !== 'object') return undefined;
    const d = own(object, key);
    return d && Object.hasOwn(d, 'value') ? d.value : undefined;
  } catch {
    return undefined;
  }
}

export function hasRecordingGrant(options) {
  return ownValue(options, 'consent') === true && ownValue(options, 'manualRecording') === true;
}

function data(obj, key) {
  const d = own(obj, key);
  return d?.enumerable && Object.hasOwn(d, 'value') ? d : null;
}

function readRecord(obj, keys) {
  if (!plain(obj) || Reflect.ownKeys(obj).length !== keys.length) return null;
  const out = Object.create(null);
  for (const key of keys) {
    const d = data(obj, key);
    if (!d) return null;
    out[key] = d.value;
  }
  return out;
}

function readArray(src, cap) {
  if (!Array.isArray(src) || Object.getPrototypeOf(src) !== Array.prototype) return null;
  const length = own(src, 'length')?.value;
  if (!Number.isInteger(length) || length < 0 || length > cap ||
      Reflect.ownKeys(src).length !== length + 1) return null;
  const out = [];
  for (let i = 0; i < length; i++) {
    const d = data(src, i);
    if (!d) return null;
    out.push(d.value);
  }
  return out;
}

function readVector(src, size, bound) {
  const xs = readArray(src, size);
  if (!xs || xs.length !== size || !xs.every(x => Number.isFinite(x) && Math.abs(x) <= bound)) return null;
  return Object.freeze(xs.map(zero));
}

function projectFrame(timeMs, quality, rawTransforms) {
  if (!sourceClock(timeMs) || timeMs > MAX_VISUAL_TIME_MS || !QUALITIES.has(quality)) return null;
  const rows = readArray(rawTransforms, IDS.size);
  if (!rows || (quality === 'lost') !== (rows.length === 0)) return null;
  const seen = new Set();
  const rigTransforms = [];
  for (const row of rows) {
    const t = readRecord(row, TRANSFORM_FIELDS);
    if (!t || !IDS.has(t.id) || seen.has(t.id)) return null;
    const translation = readVector(t.translation, 3, 10);
    const rotation = readVector(t.rotation, 4, 1);
    if (!translation || !rotation || Math.abs(Math.hypot(...rotation) - 1) > UNIT_TOLERANCE) return null;
    seen.add(t.id);
    rigTransforms.push(Object.freeze({ id: t.id, translation, rotation }));
  }
  const frame = Object.freeze({ version: VERSION, timeMs: zero(timeMs), quality,
    rigTransforms: Object.freeze(rigTransforms) });
  // Rebuilt values are ASCII, so canonical JSON length is its UTF-8 byte length.
  return JSON.stringify(frame).length <= MAX_FRAME_BYTES ? frame : null;
}

/** Validate and detach an already-parsed v1 frame. No legacy record or raw extra fields. */
export function decodeVisualFrame(payload) {
  try {
    const f = readRecord(payload, FRAME_FIELDS);
    return f?.version === VERSION ? projectFrame(f.timeMs, f.quality, f.rigTransforms) : null;
  } catch {
    return null;
  }
}

/** Project opted-in, manually recorded transforms on the recorder-relative clock. */
export function encodeVisualFrame(input, sourceNowMs) {
  try {
    if (!hasRecordingGrant(input) || !plain(input) || !sourceClock(sourceNowMs)) return null;
    const timeMs = data(input, 'timeMs')?.value;
    if (!sourceClock(timeMs) || timeMs > sourceNowMs || sourceNowMs - timeMs > MAX_VISUAL_GAP_MS) return null;
    return projectFrame(timeMs, data(input, 'quality')?.value, data(input, 'rigTransforms')?.value);
  } catch {
    return null;
  }
}
