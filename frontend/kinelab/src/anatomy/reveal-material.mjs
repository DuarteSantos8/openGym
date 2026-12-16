import { createProjection } from './projection.mjs';

const SOLID_RGB = 0xe6e6e6;
const REVEAL_RGB = 0x70d6ff;
const METADATA = Object.freeze({ referenceOnly: true, label: 'Educational reference anatomy; not a real X-ray.' });
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const normalized = value => Number.isFinite(value) && value >= 0 && value <= 1;
const positiveFinite = value => Number.isFinite(value) && value > 0;
const f32 = Math.fround;
const finiteF32 = value => Number.isFinite(f32(value));

// T11's orthographic world already includes the lease and T13 transform.
// CSS moves the parent independently; no backing-pixel or second mirror here.
const VERTEX_SHADER = `
varying vec2 vRevealCss;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vRevealCss = vec2(world.x, -world.y);
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

// uMask selects empty (0), whole (1), partial split (2), or manual lens (3).
const FRAGMENT_SHADER = `
varying vec2 vRevealCss;
uniform int uMask;
uniform float uSplitXCss;
uniform float uMirrorSign;
uniform vec2 uLensCenterCss;
uniform float uLensRadiusCss;
uniform vec3 uTint;
uniform float uAlpha;

// Exact lens is a separately proven variant of the static shader. Keep the
// split program independent of this GLSL ES 3.00 binary32 bit-view requirement.
#ifdef T19_EXACT_LENS
#if __VERSION__ < 300
#error T19 exact lens requires GLSL ES 3.00
#endif

const int LENS_WORDS = 35;
const uint LENS_WORD_MASK = 65535u;
struct LensNumber {
  uint mantissa;
  int shift;
  int polarity;
};

LensNumber lensNumber(uint raw) {
  uint exponent = (raw >> 23u) & 255u;
  uint mantissa = (raw & 0x7fffffu) | (exponent == 0u ? 0u : 0x800000u);
  // All finite binary32 values are signed integers in units of 2^-149.
  return LensNumber(mantissa, max(int(exponent) - 1, 0), (raw >> 31u) == 0u ? 1 : -1);
}

void addLensProduct(inout int words[LENS_WORDS], LensNumber a, LensNumber b, int extraShift, int signFactor) {
  // Exact 24 x 24 bit multiplication in three base-2^16 digits. Each
  // intermediate fits uint32; the shifted product occupies at most four words.
  uint aLow = a.mantissa & LENS_WORD_MASK, aHigh = a.mantissa >> 16u;
  uint bLow = b.mantissa & LENS_WORD_MASK, bHigh = b.mantissa >> 16u;
  uint low = aLow * bLow;
  uint mid = aLow * bHigh + aHigh * bLow + (low >> 16u);
  uint high = aHigh * bHigh + (mid >> 16u);
  int start = a.shift + b.shift + extraShift;
  int word = start >> 4;
  uint bits = uint(start & 15);
  low = (low & LENS_WORD_MASK) << bits;
  mid = (mid & LENS_WORD_MASK) << bits;
  high <<= bits;
  int s = signFactor * a.polarity * b.polarity;
  words[word] += s * int(low & LENS_WORD_MASK);
  words[word + 1] += s * int((low >> 16u) | (mid & LENS_WORD_MASK));
  words[word + 2] += s * int((mid >> 16u) | (high & LENS_WORD_MASK));
  words[word + 3] += s * int(high >> 16u);
}

bool lensAxisOutside(uint at, uint center, uint radius) {
  uint a = at & 0x7fffffffu, b = center & 0x7fffffffu;
  // Exact early component rejection when one operand is zero, or when
  // opposite signs make their distance strictly larger than either magnitude.
  if (min(a, b) == 0u) return max(a, b) > radius;
  return ((at ^ center) & 0x80000000u) != 0u && max(a, b) >= radius;
}

bool lensOutside(vec2 css, vec2 center, float radius) {
  uvec2 at = floatBitsToUint(css), origin = floatBitsToUint(center);
  uint rBits = floatBitsToUint(radius);
  if ((at.x & 0x7fffffffu) >= 0x7f800000u || (at.y & 0x7fffffffu) >= 0x7f800000u) return true;
  if (lensAxisOutside(at.x, origin.x, rBits) || lensAxisOutside(at.y, origin.y, rBits)) return true;

  LensNumber x = lensNumber(at.x), y = lensNumber(at.y);
  LensNumber cx = lensNumber(origin.x), cy = lensNumber(origin.y), r = lensNumber(rBits);
  int firstShift = min(r.shift, min(min(x.shift, y.shift), min(cx.shift, cy.shift)));
  int lastShift = max(r.shift, max(max(x.shift, y.shift), max(cx.shift, cy.shift)));
  int first = (2 * firstShift) >> 4;
  int end = ((2 * lastShift + 1) >> 4) + 4; // Include the cross term's factor of two.
  int words[LENS_WORDS];
  for (int i = first; i < end; ++i) words[i] = 0;

  // Evaluate (x-cx)^2 + (y-cy)^2 - r^2 exactly in units of 2^-298.
  // Distribute the differences before multiplying: neither a CSS subtraction
  // nor squaring can round, underflow or overflow. The sign fits 560 bits and
  // at most seven signed 16-bit digits accumulate in any one int32 word.
  addLensProduct(words, x, x, 0, 1);
  addLensProduct(words, x, cx, 1, -1);
  addLensProduct(words, cx, cx, 0, 1);
  addLensProduct(words, y, y, 0, 1);
  addLensProduct(words, y, cy, 1, -1);
  addLensProduct(words, cy, cy, 0, 1);
  addLensProduct(words, r, r, 0, -1);

  int carry = 0;
  bool nonzero = false;
  for (int i = first; i < end; ++i) {
    int digit = words[i] + carry;
    nonzero = nonzero || (digit & 65535) != 0;
    carry = digit >> 16;
  }
  return carry > 0 || (carry == 0 && nonzero); // Strictly positive; equality stays visible.
}
#endif

void main() {
  if (uMask == 0) discard;
  if (uMask == 2) {
    if (uMirrorSign > 0.0 ? vRevealCss.x > uSplitXCss : vRevealCss.x < uSplitXCss) discard;
  }
  #ifdef T19_EXACT_LENS
  if (uMask == 3) {
    if (lensOutside(vRevealCss, uLensCenterCss, uLensRadiusCss)) discard;
  }
  #endif
  gl_FragColor = vec4(uTint, uAlpha);
  #include <colorspace_fragment>
}`;

function readActiveMask(options, mode) {
  try {
    if (mode === 'split') {
      const { split = 0.5 } = options;
      return normalized(split) ? { fraction: split } : null;
    }
    const { lens = null } = options;
    if (!isRecord(lens)) return null;
    const { x, y, radius } = lens;
    return normalized(x) && normalized(y) && positiveFinite(radius) && radius <= 0.5 ? { x, y, radius } : null;
  } catch {
    return null;
  }
}

function projectView(options) {
  try {
    const { view = null } = options;
    if (!isRecord(view) || 'follow' in view) return null;
    const { sourceWidth, sourceHeight, viewportWidth, viewportHeight, fit = 'contain', mirrored = false } = view;
    const map = createProjection({ sourceWidth, sourceHeight, viewportWidth, viewportHeight, fit, mirrored });
    if (!map) return null;
    const [left, right, top, bottom] = [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0.5, y: 0 }, { x: 0.5, y: 1 }]
      .map(point => map.imageToDisplay(point));
    if (![left, right, top, bottom].every(point => point && finiteF32(point.x) && finiteF32(point.y))) return null;
    const dx = right.x - left.x;
    const widthCssPx = Math.abs(dx);
    const heightCssPx = bottom.y - top.y;
    const scaleCssPxPerSourcePx = widthCssPx / sourceWidth;
    if (![widthCssPx, heightCssPx, scaleCssPxPerSourcePx].every(positiveFinite) ||
        !positiveFinite(f32(widthCssPx)) || !positiveFinite(f32(heightCssPx)) ||
        f32(left.x) === f32(right.x) || f32(top.y) === f32(bottom.y)) return null;
    const projection = Object.freeze({ widthCssPx, heightCssPx, scaleCssPxPerSourcePx, mirrorSign: Math.sign(dx) });
    return { map, projection };
  } catch {
    return null;
  }
}

function projectMask(mode, input, { map, projection }) {
  if (mode === 'split') {
    const { fraction } = input;
    const point = map.imageToDisplay({ x: fraction, y: 0.5 });
    if (!point || !finiteF32(point.x)) return null;
    return Object.freeze({ kind: 'split', fraction, xCssPx: point.x, sourceSide: 'low-x',
      displaySide: projection.mirrorSign > 0 ? 'left' : 'right' });
  }
  const center = map.imageToDisplay(input);
  const radiusCssPx = input.radius * Math.min(projection.widthCssPx, projection.heightCssPx);
  const radius32 = f32(radiusCssPx);
  if (!center || !positiveFinite(radiusCssPx) || !positiveFinite(radius32)) return null;
  for (const coordinate of [center.x, center.y]) {
    const narrow = f32(coordinate);
    // Test both sides using the uploaded center/radius. Bounds themselves are
    // not uploaded; they are only the existing Float32 collapse check.
    if (!Number.isFinite(narrow) || !(coordinate - radiusCssPx < coordinate && coordinate + radiusCssPx > coordinate) ||
        !(f32(narrow - radius32) < narrow && f32(narrow + radius32) > narrow)) return null;
  }
  return Object.freeze({ kind: 'lens', xCssPx: center.x, yCssPx: center.y, radiusCssPx });
}

function flags(three, alpha) {
  return { opacity: alpha, transparent: alpha < 1, depthTest: true, depthWrite: alpha === 1,
    visible: alpha > 0, toneMapped: false, side: three.FrontSide, premultipliedAlpha: false };
}

function construct(Material, parameters) {
  let material;
  try {
    // Acquire the identity before setValues, so a configuration failure can be retired.
    material = new Material();
    if (typeof material.dispose !== 'function') return null;
    material.setValues(parameters);
    return material;
  } catch {
    try { material?.dispose(); } catch { /* Failed cleanup does not prevent fallback. */ }
    return null;
  }
}

function result(mode, opacity, alpha, material, fallback = null, mask = null, projection = null) {
  return Object.freeze({ mode, opacity, alpha, fallback, material, mask, projection,
    metadata: METADATA, ownedResources: Object.freeze([material]) });
}

function basic(three, mode, opacity, fallback) {
  const alpha = mode === 'xray' ? 0.5 * opacity : opacity;
  const material = construct(three.MeshBasicMaterial, { ...flags(three, alpha), color: mode === 'solid' ? SOLID_RGB : REVEAL_RGB });
  return material ? result(mode, opacity, alpha, material, fallback) : null;
}

function shaderConstructors(three, options) {
  try {
    const { shaderSupported = false } = options;
    if (shaderSupported !== true) return null;
    const { ShaderMaterial, Color } = three;
    return typeof ShaderMaterial === 'function' && typeof Color === 'function' ? { ShaderMaterial, Color } : null;
  } catch {
    return null;
  }
}

function masked(three, { ShaderMaterial, Color }, mask, projection, opacity) {
  try {
    const split = mask.kind === 'split';
    // Select split endpoints in JS before Float32 rounding can turn an
    // interior fraction into an endpoint. Only the CSS boundary is uploaded.
    const selector = split ? (mask.fraction === 0 ? 0 : mask.fraction === 1 ? 1 : 2) : 3;
    return construct(ShaderMaterial, {
      ...flags(three, opacity), precision: 'highp', vertexShader: VERTEX_SHADER, fragmentShader: FRAGMENT_SHADER,
      // Support must be proven by the caller for the requested variant on its
      // current context. The factory does not probe GL or assume WebGL1 support.
      ...(split ? {} : { defines: { T19_EXACT_LENS: 1 } }),
      uniforms: {
        uMask: { value: selector },
        uSplitXCss: { value: split ? f32(mask.xCssPx) : 0 },
        uMirrorSign: { value: projection.mirrorSign },
        uLensCenterCss: { value: split ? [0, 0] : [f32(mask.xCssPx), f32(mask.yCssPx)] },
        uLensRadiusCss: { value: split ? 1 : f32(mask.radiusCssPx) },
        // r160 interprets the hex as sRGB and stores the working-space color;
        // colorspace_fragment then applies the renderer's output transform.
        uTint: { value: new Color(REVEAL_RGB) },
        uAlpha: { value: opacity },
      },
    });
  } catch {
    return null;
  }
}

/** Build an unattached reference material; only a successful T11 lease transfers ownership. */
export function createRevealMaterial(options = {}) {
  try {
    // Validate the container before destructuring; inactive mask inputs are not read.
    if (!isRecord(options)) return null;
    const { three, mode = 'solid', opacity: requestedOpacity = 0.5 } = options;
    if (three?.REVISION !== '160' || typeof three.MeshBasicMaterial !== 'function' || three.FrontSide == null) return null;
    const opacity = normalized(requestedOpacity) ? requestedOpacity : 0.5;
    if (mode === 'solid' || mode === 'xray' || mode === 'whole') return basic(three, mode, opacity);
    if (mode !== 'split' && mode !== 'lens') return basic(three, 'solid', opacity, 'invalid-mode');
    const input = readActiveMask(options, mode);
    if (!input) return basic(three, 'solid', opacity, 'invalid-mask');
    const view = projectView(options);
    if (!view) return basic(three, 'solid', opacity, 'invalid-projection');
    const mask = projectMask(mode, input, view);
    if (!mask) return basic(three, 'solid', opacity, 'invalid-mask');
    // Constructor presence is not a shader-support check. The caller's proof
    // is explicit, scoped to its current context, and never retained here.
    const shaders = shaderConstructors(three, options);
    if (!shaders) return basic(three, 'solid', opacity, 'shader-unsupported');
    const material = masked(three, shaders, mask, view.projection, opacity);
    return material ? result(mode, opacity, opacity, material, null, mask, view.projection) :
      basic(three, 'solid', opacity, 'shader-construction-failed');
  } catch {
    return null;
  }
}
