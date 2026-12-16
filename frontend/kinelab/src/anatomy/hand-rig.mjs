import { createProjection } from './projection.mjs';
import { associateHand } from './subject-association.mjs';

const AXES = 'x-along-segment-y-neutral-z-toward-viewer';
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const POINT_COUNT = 21;
const MAX_SEGMENTS = 27;
const MAX_VIEW_AXIS = 4096; // T11 buffer cap, at a minimum DPR of 1.
const MIN_CONFIDENCE = 0.5;
const ENDPOINT_TOLERANCE_PX = 1e-6;
const EMPTY = Object.freeze([]);
const INVALID = Symbol('not own data');

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const landmarkIndex = value => Number.isInteger(value) && value >= 0 && value < POINT_COUNT;
const positiveFinite = value => Number.isFinite(value) && value > 0;
const normalized = value => Number.isFinite(value) && value >= 0 && value <= 1;

function ownData(record, key, fallback) {
  const field = Object.getOwnPropertyDescriptor(record, key);
  if (!field) return key in record ? INVALID : fallback;
  if (!Object.hasOwn(field, 'value')) return INVALID;
  return field.value === undefined ? fallback : field.value;
}

function arrayLength(array) {
  return Array.isArray(array) && Object.getPrototypeOf(array) === Array.prototype
    ? ownData(array, 'length') : undefined;
}

function readRig(rig) {
  if (!isRecord(rig) || ownData(rig, 'unit') !== 'm' || ownData(rig, 'axes') !== AXES) return null;
  const side = ownData(rig, 'side');
  if (side !== 'left' && side !== 'right') return null;
  const rows = ownData(rig, 'segments');
  const length = arrayLength(rows);
  if (!Number.isInteger(length) || length < 1 || length > MAX_SEGMENTS) return null;

  const segments = [];
  const earlier = new Map();
  for (let i = 0; i < length; i++) {
    const row = ownData(rows, i);
    if (!isRecord(row)) return null;
    const id = ownData(row, 'id'), from = ownData(row, 'from'), to = ownData(row, 'to');
    const authoredPivot = ownData(row, 'pivot'), spanM = ownData(row, 'spanM');
    const supportParent = ownData(row, 'supportParent');
    if (typeof id !== 'string' || !ID.test(id) || earlier.has(id) ||
        !landmarkIndex(from) || !landmarkIndex(to) || from === to ||
        !positiveFinite(spanM) || arrayLength(authoredPivot) !== 3 ||
        (supportParent !== null && !earlier.has(supportParent))) return null;
    const pivot = [ownData(authoredPivot, 0), ownData(authoredPivot, 1), ownData(authoredPivot, 2)];
    if (!pivot.every(Number.isFinite)) return null;
    segments.push({ id, from, to, pivot, spanM, parentIndex: earlier.get(supportParent) });
    earlier.set(id, i);
  }
  return { side, segments };
}

function readView(view) {
  if (!isRecord(view) || Object.getOwnPropertyDescriptor(view, 'follow') || 'follow' in view) return null;
  const viewportWidth = ownData(view, 'width'), viewportHeight = ownData(view, 'height');
  if (!positiveFinite(viewportWidth) || viewportWidth > MAX_VIEW_AXIS ||
      !positiveFinite(viewportHeight) || viewportHeight > MAX_VIEW_AXIS) return null;
  return { viewportWidth, viewportHeight, fit: ownData(view, 'fit', 'contain'), mirrored: ownData(view, 'mirrored', false) };
}

function projectJoint(point, projection, center) {
  if (!point || !normalized(point.x) || !normalized(point.y) ||
      (point.visibility !== undefined && point.visibility < MIN_CONFIDENCE) ||
      (point.presence !== undefined && point.presence < MIN_CONFIDENCE)) return null;
  // T16 elected an immutable T05 point array; only its image x/y support placement.
  const css = projection.imageToDisplay(point);
  return css && { x: css.x - center.x, y: center.y - css.y, css };
}

const f32 = Math.fround;
const PRODUCT_FRACTION_BITS = 298; // Every finite binary32 product is an integer times 2^-298.
const F64_HIDDEN_BIT = 1n << 52n;

function productUnits(bits, value) {
  if (value === 0) return 0n;
  bits.setFloat64(0, value);
  const raw = bits.getBigUint64(0);
  const significand = F64_HIDDEN_BIT | (raw & (F64_HIDDEN_BIT - 1n));
  const shift = ((raw >> 52n) & 0x7ffn) - BigInt(1023 + 52 - PRODUCT_FRACTION_BITS);
  // Nonzero terms are normal in binary64, and any right shift here is exact.
  const magnitude = significand << shift;
  return (raw >> 63n) === 0n ? magnitude : -magnitude;
}

function roundProductUnits(value) {
  if (value === 0n) return 0;
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  const shift = BigInt(Math.max(PRODUCT_FRACTION_BITS - 149, magnitude.toString(2).length - 24));
  let retained = magnitude >> shift;
  const remainder = magnitude - (retained << shift), halfway = 1n << (shift - 1n);
  if (remainder > halfway || (remainder === halfway && (retained & 1n) !== 0n)) retained++;
  // The integer and power of two encode the chosen value exactly in binary64.
  // f32 handles a carry above the finite binary32 range; smaller values include subnormals.
  const rounded = f32(Number(retained) * 2 ** (Number(shift) - PRODUCT_FRACTION_BITS));
  return negative ? -rounded : rounded;
}

function makeSum32() {
  let bits;
  return (a, b, c) => {
    // Products of two binary32 operands are exact binary64 numbers. The up to
    // two adds here needn't be exact. Each binary64 add has error < epsilon
    // times its rounded magnitude (zero is exact on this dyadic grid). The
    // factor 4 encloses both errors even after rounding the interval endpoints.
    const first = a + b, sum = c === undefined ? first : first + c;
    const rounded = f32(sum);
    if (!Number.isFinite(sum) || (first === 0 && sum === 0) ||
        (c === undefined && (a === 0 || b === 0))) return rounded;
    const error = 4 * Number.EPSILON * (Math.abs(first) + Math.abs(sum));
    if (Object.is(f32(sum - error), rounded) && Object.is(f32(sum + error), rounded)) return rounded;
    bits ??= new DataView(new ArrayBuffer(8));
    const exact = productUnits(bits, a) + productUnits(bits, b) + (c === undefined ? 0n : productUnits(bits, c));
    return roundProductUnits(exact);
  };
}

function groupedEyes(sum32, p, q, t) {
  return [sum32(sum32(p, q), t), sum32(sum32(p, t), q), sum32(sum32(q, t), p), sum32(p, q, t)];
}

function modelViewPairs(sum32, pA, pB, q, translation) {
  const fpA = f32(pA), fpB = f32(pB), fq = f32(q);
  // An overflowing staged multiply makes the row unsafe even if contraction could avoid it.
  if (![fpA, fpB, fq, translation].every(Number.isFinite)) return null;
  // Four exact/staged product choices × four sum groupings, with the same
  // choices at both endpoints. Dropping duplicate pairs leaves all outcomes.
  const pPairs = pA === fpA && pB === fpB ? [[pA, pB]] : [[pA, pB], [fpA, fpB]];
  const qs = q === fq ? [q] : [q, fq];
  const pairs = [];
  for (const [p, nextP] of pPairs) {
    for (const commonQ of qs) {
      const a = groupedEyes(sum32, p, commonQ, translation);
      const b = p === nextP ? a : groupedEyes(sum32, nextP, commonQ, translation);
      for (let i = 0; i < a.length; i++) {
        if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) return null;
        if (!pairs.some(([left, right]) => left === a[i] && right === b[i])) pairs.push([a[i], b[i]]);
      }
    }
  }
  return pairs;
}

function orthographicClips(sum32, eye, scale, bias) {
  const product = eye * scale, staged = f32(product);
  const fusedClip = sum32(product, bias);
  return [staged === product ? fusedClip : sum32(staged, bias), fusedClip];
}

// Model only the authored vertex endpoints in the accepted T11/r160 seam.
// This isn't a claim about a GPU's treatment of subnormals or future meshes.
function stableEndpointTransport(matrix, vertices, targets, center) {
  const uploaded = vertices.map(vertex => vertex.map(f32));
  if (!uploaded.every(vertex => vertex.every(Number.isFinite)) || uploaded[0][0] >= uploaded[1][0]) return false;
  const halfView = [center.x, center.y];
  const cameraZ = 1000, near = 0.1, far = 2000;
  const scales = [1 / center.x, 1 / center.y, -2 / (far - near)].map(f32);
  if (!halfView.every(positiveFinite) || !scales.every(Number.isFinite)) return false;
  const biases = [-1, 1, f32(-(far + near) / (far - near))];
  const mv = matrix.map(f32);
  // Compose the lease and camera in binary64 first, just as r160 does.
  mv[3] = f32(matrix[3] + center.x);
  mv[7] = f32(matrix[7] - center.y);
  mv[11] = f32(matrix[11] - cameraZ);
  const relativeBudget = 8 * 2 ** -23;
  const sum32 = makeSum32();
  const [[x, y, z], [tipX]] = uploaded;
  let forward = false;
  for (let axis = 0; axis < 3; axis++) {
    const depth = axis === 2, i = 4 * axis;
    const p = depth ? mv[i + 2] * z : mv[i] * x;
    const nextP = depth ? p : mv[i] * tipX;
    const pairs = modelViewPairs(sum32, p, nextP, depth ? 0 : mv[i + 1] * y, mv[i + 3]);
    if (!pairs) return false;
    const targetA = targets[0][axis], targetB = targets[1][axis];
    const direction = Math.sign(targetB - targetA);
    const half = halfView[axis] ?? 0, bias = biases[axis];
    // The viewport/target terms, never the cancelling model terms, bound CSS error.
    const budgetA = relativeBudget * Math.max(1, 2 * half, Math.abs(targetA));
    const budgetB = relativeBudget * Math.max(1, 2 * half, Math.abs(targetB));
    let alwaysForward = direction !== 0;
    for (const [eyeA, eyeB] of pairs) {
      if (depth && (Math.abs(eyeA + cameraZ) > relativeBudget * cameraZ ||
          Math.abs(eyeB + cameraZ) > relativeBudget * cameraZ)) return false;
      const a = orthographicClips(sum32, eyeA, scales[axis], bias);
      const b = eyeA === eyeB ? a : orthographicClips(sum32, eyeB, scales[axis], bias);
      // Pair the two projection modes as well: staged with staged, fused with fused.
      for (let mode = 0; mode < a.length; mode++) {
        const cA = a[mode], cB = b[mode];
        if (!Number.isFinite(cA) || !Number.isFinite(cB)) return false;
        if (depth) {
          if (cA <= -1 || cA >= 1 || cB <= -1 || cB >= 1) return false;
        } else {
          if (!(Math.abs((cA - bias) * half - targetA) <= budgetA &&
                Math.abs((cB - bias) * half - targetB) <= budgetB)) return false;
          // Compare in clip space: the positive viewport factor preserves the
          // sign, without losing tiny differences when adding the CSS origin.
          const pairedSign = Math.sign(cB - cA) * direction;
          if (pairedSign < 0) return false;
          if (pairedSign === 0) alwaysForward = false;
        }
      }
    }
    // Only the first product varies between vertices. Its sign follows the
    // target direction, and every finite staged/contracted step is monotone.
    // The two direction-weighted row minima are thus nonnegative. If either
    // is strict, their sum is positive even with independent row policies.
    forward ||= alwaysForward;
  }
  return forward;
}

function placeSegment(a, b, { pivot: [px, py, pz], spanM }, center, mirrorSign) {
  if (!a || !b) return null;
  const tipX = px + spanM;
  if (!Number.isFinite(tipX) || tipX <= px) return null;
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (!positiveFinite(length)) return null;
  const scale = length / spanM;
  if (!positiveFinite(Math.fround(scale))) return null;

  // T06 reflected the endpoints. Flip the perpendicular's sign to reflect the
  // whole transverse frame once, while authored +Z still points toward the viewer.
  const sx = scale * (dx / length), sy = scale * (dy / length);
  const matrix = [
    sx, -mirrorSign * sy, 0, 0,
    sy, mirrorSign * sx, 0, 0,
    0, 0, scale, 0,
    0, 0, 0, 1,
  ];
  const localA = [a.x, a.y, 0], localB = [b.x, b.y, 0];
  const worldA = [a.css.x, -a.css.y, 0], worldB = [b.css.x, -b.css.y, 0];
  const lease = [center.x, -center.y, 0];
  let hasLocalSpan = false, hasWorldSpan = false;
  for (let axis = 0; axis < 3; axis++) {
    const i = 4 * axis;
    const x = matrix[i], y = matrix[i + 1], z = matrix[i + 2];
    const dotA = x * px + y * py + z * pz;
    const dotB = x * tipX + y * py + z * pz;
    const translation = localA[axis] - dotA;
    matrix[i + 3] = translation;
    // T11 adds the center to the child translation before applying the matrix.
    // Finite coefficients alone do not guarantee that either endpoint survives.
    const translated = translation + lease[axis];
    const at = dotA + translation, end = dotB + translation;
    const atWorld = dotA + translated, endWorld = dotB + translated;
    if (!(Math.abs(at - localA[axis]) <= ENDPOINT_TOLERANCE_PX &&
          Math.abs(end - localB[axis]) <= ENDPOINT_TOLERANCE_PX &&
          Math.abs(atWorld - worldA[axis]) <= ENDPOINT_TOLERANCE_PX &&
          Math.abs(endWorld - worldB[axis]) <= ENDPOINT_TOLERANCE_PX)) return null;
    hasLocalSpan ||= at !== end;
    hasWorldSpan ||= atWorld !== endWorld;
  }
  return hasLocalSpan && hasWorldSpan && matrix.every(value => Number.isFinite(f32(value))) &&
    stableEndpointTransport(matrix, [[px, py, pz], [tipX, py, pz]], [worldA, worldB], center)
    ? Object.freeze(matrix) : null;
}

/** Place authored planar reference links as flat children of the centered T11 lease.
 * An empty result means clear old drawing. This does not infer depth, twist or anatomy.
 */
export function solveHandRig(observation, rigConfig) {
  try {
    if (!isRecord(rigConfig)) return EMPTY;
    const catalog = readRig(ownData(rigConfig, 'rig'));
    const view = readView(ownData(rigConfig, 'view'));
    const previous = ownData(rigConfig, 'previous', null);
    if (!catalog || !view || previous === INVALID) return EMPTY;
    const { side, segments } = catalog;
    // Do not narrow the batch to the requested observation: other rows can veto it.
    const match = associateHand(ownData(rigConfig, 'hand'), ownData(rigConfig, 'body'), previous);
    if (!match || match.observation !== observation || match.side !== side) return EMPTY;

    const { width, height, landmarks: { image } } = observation;
    const projection = createProjection({ ...view, sourceWidth: width, sourceHeight: height });
    if (!projection) return EMPTY;
    const center = projection.imageToDisplay({ x: 0.5, y: 0.5 });
    const first = projection.imageToDisplay({ x: 0, y: 0.5 });
    const last = projection.imageToDisplay({ x: 1, y: 0.5 });
    if (!center || !first || !last) return EMPTY;
    const horizontal = last.x - first.x;
    if (!Number.isFinite(horizontal) || horizontal === 0) return EMPTY;
    const mirrorSign = Math.sign(horizontal);

    const points = [];
    const pointAt = index => {
      if (!Object.hasOwn(points, index)) points[index] = projectJoint(image[index], projection, center);
      return points[index];
    };
    const transforms = [];
    for (const segment of segments) {
      const { id, from, to, parentIndex } = segment;
      const supported = parentIndex === undefined || transforms[parentIndex].visible;
      const matrix = supported ? placeSegment(pointAt(from), pointAt(to), segment, center, mirrorSign) : null;
      transforms.push(Object.freeze({ id, side, visible: matrix !== null, matrix }));
    }
    return Object.freeze(transforms);
  } catch {
    // Descriptor inspection of exotic caller inputs can throw. No partial result escapes.
    return EMPTY;
  }
}
