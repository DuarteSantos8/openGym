/**
 * Inference-only image enhancement and the trial that decides whether to use it.
 *
 * Enhancements are applied in place to the downscaled inference buffer only. They never
 * change geometry, so landmark coordinates stay aligned with the camera frame, and they
 * never touch the camera stream, the on-screen video or a recording.
 *
 * A brighter image is not assumed to give better landmarks. EnhancementTrial runs each
 * candidate on live frames and adopts one only when the measured tracking signals improve.
 * Those signals (landmark confidence, valid-landmark share, jitter while still, latency)
 * are proxies available without ground truth; they are not an accuracy measurement.
 */

export const ENHANCEMENT_ARMS = Object.freeze(['none', 'gamma', 'gamma+clahe', 'gamma+denoise']);
export const RESPONSIVE_ENHANCEMENT_ARMS = Object.freeze(['none', 'adaptive', 'adaptive+clahe']);

/** Bounded luminance tone curve. Brightens shadows and reduces bright-scene gain;
 * clipped sensor data stays clipped. Alpha and geometry are never changed. */
export function adaptiveToneMap(rgba, quality = {}) {
  const meter = Number.isFinite(quality.subjectLuma) ? quality.subjectLuma : quality.meanLuma;
  if (!Number.isFinite(meter)) return rgba;
  const luma = Math.max(1, Math.min(254, meter));
  const gamma = luma >= 90 && luma <= 170 ? 1
    : Math.max(0.55, Math.min(1.8, Math.log(125 / 255) / Math.log(luma / 255)));
  // A mild contrast lift only when the image actually lacks contrast. Strong CLAHE
  // remains a separately evaluated arm so sensor noise is not automatically amplified.
  const contrast = Number.isFinite(quality.contrast) && quality.contrast < 24 ? 1.08 : 1;
  if (gamma === 1 && contrast === 1) return rgba;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = Math.max(0, Math.min(255, (255 * (v / 255) ** gamma - 125) * contrast + 125));
  for (let p = 0; p < rgba.length; p += 4) {
    rgba[p] = lut[rgba[p]];
    rgba[p + 1] = lut[rgba[p + 1]];
    rgba[p + 2] = lut[rgba[p + 2]];
  }
  return rgba;
}

/** Gamma (<1 brightens) that would move the mean toward mid-grey. Never darkens; clamped. */
export function gammaFor(meanLuma) {
  if (!Number.isFinite(meanLuma) || meanLuma >= 118) return 1;
  const m = Math.max(1, meanLuma) / 255;
  return Math.min(1, Math.max(0.4, Math.log(0.5) / Math.log(m)));
}

export function applyGamma(rgba, gamma) {
  if (!(gamma > 0) || gamma === 1) return rgba;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = 255 * (v / 255) ** gamma;
  for (let p = 0; p < rgba.length; p += 4) {
    rgba[p] = lut[rgba[p]];
    rgba[p + 1] = lut[rgba[p + 1]];
    rgba[p + 2] = lut[rgba[p + 2]];
  }
  return rgba;
}

/**
 * Contrast-limited adaptive histogram equalization on luminance (CLAHE): per-tile clipped
 * histograms, bilinearly blended between tile centres, applied as a per-pixel RGB gain.
 */
export function equalizeLocalContrast(rgba, width, height, { tiles = 4, clipLimit = 2.5 } = {}) {
  const tw = Math.ceil(width / tiles), th = Math.ceil(height / tiles);
  const maps = [];
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const hist = new Float32Array(256);
      let count = 0;
      for (let y = ty * th; y < Math.min(height, (ty + 1) * th); y++) {
        for (let x = tx * tw; x < Math.min(width, (tx + 1) * tw); x++) {
          const p = (y * width + x) * 4;
          hist[Math.round(0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2])]++;
          count++;
        }
      }
      const limit = Math.max(1, clipLimit * count / 256);
      let excess = 0;
      for (let v = 0; v < 256; v++) if (hist[v] > limit) { excess += hist[v] - limit; hist[v] = limit; }
      const share = excess / 256;
      const map = new Float32Array(256);
      let acc = 0;
      for (let v = 0; v < 256; v++) { acc += hist[v] + share; map[v] = count ? 255 * acc / count : v; }
      maps.push(map);
    }
  }
  for (let y = 0; y < height; y++) {
    const fy = Math.min(tiles - 1, Math.max(0, (y + 0.5) / th - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(tiles - 1, y0 + 1), wy = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.min(tiles - 1, Math.max(0, (x + 0.5) / tw - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(tiles - 1, x0 + 1), wx = fx - x0;
      const p = (y * width + x) * 4;
      const l = Math.round(0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]);
      const mapped = (1 - wy) * ((1 - wx) * maps[y0 * tiles + x0][l] + wx * maps[y0 * tiles + x1][l]) +
        wy * ((1 - wx) * maps[y1 * tiles + x0][l] + wx * maps[y1 * tiles + x1][l]);
      const gain = l > 0 ? mapped / l : 1;
      rgba[p] *= gain;
      rgba[p + 1] *= gain;
      rgba[p + 2] *= gain;
    }
  }
  return rgba;
}

/** 3x3 box filter on RGB. Reduces sensor noise at the cost of fine detail. */
export function denoise3x3(rgba, width, height) {
  const src = rgba.slice();
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += src[p + (dy * width + dx) * 4 + c];
        rgba[p + c] = s / 9;
      }
    }
  }
  return rgba;
}

/** Applies one arm in place. `meanLuma` is the unprocessed frame's mean luminance. */
export function enhanceFrame(rgba, width, height, arm, meanLuma, quality = {}) {
  if (!ENHANCEMENT_ARMS.includes(arm) && !RESPONSIVE_ENHANCEMENT_ARMS.includes(arm)) throw new RangeError(`Unknown enhancement arm: ${arm}`);
  if (arm === 'none') return rgba;
  if (arm.startsWith('adaptive')) {
    adaptiveToneMap(rgba, { ...quality, meanLuma });
    if (arm === 'adaptive+clahe') {
      const toned = rgba.slice();
      equalizeLocalContrast(rgba, width, height, { tiles: 4, clipLimit: 1.5 });
      for (let p = 0; p < rgba.length; p++) if (p % 4 !== 3) rgba[p] = 0.75 * toned[p] + 0.25 * rgba[p];
    }
    return rgba;
  }
  applyGamma(rgba, gammaFor(meanLuma));
  if (arm === 'gamma+clahe') equalizeLocalContrast(rgba, width, height);
  if (arm === 'gamma+denoise') denoise3x3(rgba, width, height);
  return rgba;
}

const mean = (xs) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 0);

/**
 * Live A/B trial over consecutive frame windows, one window per arm. Feed it one record()
 * per inference frame taken with `currentArm` applied (null when no pose was returned).
 * A candidate is adopted only if, against unprocessed input, it:
 *   - keeps at least as many valid landmarks,
 *   - raises mean landmark confidence by at least `minConfidenceGain`,
 *   - does not add more than `maxJitterIncrease` jitter (and jitter was measured for both),
 *   - costs no more than `maxLatencyCostMs` per frame.
 * Otherwise the decision is 'none' (unprocessed input).
 */
export class EnhancementTrial {
  constructor({ arms = ENHANCEMENT_ARMS, framesPerArm = 24, minConfidenceGain = 0.05, maxJitterIncrease = 0.1, maxLatencyCostMs = 12, allowRecovery = false } = {}) {
    this.arms = arms.includes('none') ? [...arms] : ['none', ...arms];
    this.framesPerArm = framesPerArm;
    this.minConfidenceGain = minConfidenceGain;
    this.maxJitterIncrease = maxJitterIncrease;
    this.maxLatencyCostMs = maxLatencyCostMs;
    this.allowRecovery = allowRecovery;
    this.samples = Object.fromEntries(this.arms.map(a => [a, []]));
    this.index = 0;
    this.decision = null;
  }

  get done() { return this.decision !== null; }
  get currentArm() { return this.done ? this.decision.arm : this.arms[this.index]; }

  record(frame) {
    if (this.done) return this.decision;
    const bucket = this.samples[this.arms[this.index]];
    bucket.push(frame ?? { meanConfidence: 0, validFraction: 0, jitterPx: null, latencyMs: null });
    if (bucket.length >= this.framesPerArm) {
      this.index++;
      if (this.index >= this.arms.length) this.decision = this.#decide();
    }
    return this.decision;
  }

  #summary(arm) {
    const s = this.samples[arm];
    const finite = key => s.map(f => f[key]).filter(Number.isFinite);
    return {
      meanConfidence: mean(s.map(f => f.meanConfidence || 0)),
      validFraction: mean(s.map(f => f.validFraction || 0)),
      jitterPx: finite('jitterPx').length ? mean(finite('jitterPx')) : null,
      latencyMs: finite('latencyMs').length ? mean(finite('latencyMs')) : null,
    };
  }

  #decide() {
    const base = this.#summary('none');
    const evidence = { none: { ...base, rejectedBecause: [] } };
    let best = null;
    for (const arm of this.arms) {
      if (arm === 'none') continue;
      const s = this.#summary(arm);
      const why = [];
      if (s.validFraction < base.validFraction - 1e-9) why.push('fewer valid landmarks');
      if (s.meanConfidence - base.meanConfidence < this.minConfidenceGain) why.push('no confidence gain');
      // Without jitter for both arms there is no evidence the candidate is not shakier.
      const recovery = this.allowRecovery && base.validFraction === 0 && s.validFraction >= 0.8 && s.meanConfidence >= 0.65;
      if (s.jitterPx === null || (base.jitterPx === null && !recovery)) why.push('jitter not measured');
      else if (recovery && s.jitterPx > 30) why.push('unstable reacquisition');
      else if (!recovery && s.jitterPx > base.jitterPx * (1 + this.maxJitterIncrease)) why.push('more jitter');
      if (s.latencyMs !== null && base.latencyMs !== null && s.latencyMs - base.latencyMs > this.maxLatencyCostMs) why.push('latency cost');
      if (recovery && (s.latencyMs === null || base.latencyMs === null)) why.push('latency not measured');
      evidence[arm] = { ...s, rejectedBecause: why };
      if (!why.length && (!best || s.meanConfidence > best.meanConfidence)) best = { arm, meanConfidence: s.meanConfidence };
    }
    // Without a tracked baseline there is nothing to compare against: stay unprocessed.
    const adopted = Boolean(best) && (base.validFraction > 0 || this.allowRecovery);
    return { arm: adopted ? best.arm : 'none', adopted, evidence };
  }
}
