/**
 * Lightweight image-quality assessment on a small RGBA thumbnail of the camera frame
 * (about 96x54). Pure function of the pixels: no state, no DOM.
 *
 * The thresholds are engineering heuristics for guidance. They describe the image, not
 * landmark accuracy: whether an enhancement actually helps is decided by measurement in
 * image-enhance.mjs (EnhancementTrial), never assumed from these numbers.
 */

const UNKNOWN = Object.freeze({
  level: 'unknown', meanLuma: null, p05: null, p95: null, underFraction: null, overFraction: null,
  contrast: null, sharpness: null, noiseSigma: null, backlightRatio: null, subjectLuma: null, issues: Object.freeze([]),
});

const GUIDANCE = Object.freeze({
  underexposed: 'Too dark — add light in front of you or move toward a window or lamp',
  overexposed: 'Too bright — reduce direct light on the camera or move out of the glare',
  backlit: 'Bright light behind you — turn so the window or lamp is behind the camera',
  lowContrast: 'Flat, low-contrast image — add light and stand against a plainer, contrasting background',
  blurred: 'Image is soft or motion-blurred — add light, steady the camera and clean the lens',
  noisy: 'Grainy image — the camera is struggling in low light; add light',
});

function percentile(hist, total, q) {
  const target = total * q;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= target) return v;
  }
  return 255;
}

/**
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 * @param {{ subjectBox?: {left:number,right:number,top:number,bottom:number}|null }} [options] subject box in 0..1 image coordinates
 */
export function assessImageQuality(rgba, width, height, { subjectBox = null } = {}) {
  const n = width * height;
  if (!rgba || !(width >= 8) || !(height >= 8) || rgba.length < n * 4) return UNKNOWN;

  const luma = new Float32Array(n);
  const hist = new Uint32Array(256);
  let sum = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const y = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    luma[i] = y;
    hist[Math.min(255, Math.round(y))]++;
    sum += y;
  }
  const meanLuma = sum / n;
  let variance = 0;
  for (let i = 0; i < n; i++) variance += (luma[i] - meanLuma) ** 2;
  const contrast = Math.sqrt(variance / n);
  let under = 0, over = 0;
  for (let v = 0; v < 24; v++) under += hist[v];
  for (let v = 232; v < 256; v++) over += hist[v];
  const underFraction = under / n;
  const overFraction = over / n;

  // Sharpness: variance of the 4-neighbour Laplacian. Noise: Immerkaer's estimator, whose
  // kernel cancels smooth image structure and leaves sensor noise.
  let lapSum = 0, lapSq = 0, noiseAbs = 0, count = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const c = luma[i], l = luma[i - 1], r = luma[i + 1], u = luma[i - width], d = luma[i + width];
      const lap = l + r + u + d - 4 * c;
      lapSum += lap;
      lapSq += lap * lap;
      noiseAbs += Math.abs(
        luma[i - width - 1] - 2 * u + luma[i - width + 1] - 2 * l + 4 * c - 2 * r + luma[i + width - 1] - 2 * d + luma[i + width + 1],
      );
      count++;
    }
  }
  const sharpness = lapSq / count - (lapSum / count) ** 2;
  const noiseSigma = Math.sqrt(Math.PI / 2) * noiseAbs / (6 * count);

  // Backlighting: subject region much darker than everything around it.
  let backlightRatio = null;
  let subjectLuma = null;
  if (subjectBox) {
    const x0 = Math.max(0, Math.floor(subjectBox.left * width)), x1 = Math.min(width, Math.ceil(subjectBox.right * width));
    const y0 = Math.max(0, Math.floor(subjectBox.top * height)), y1 = Math.min(height, Math.ceil(subjectBox.bottom * height));
    let inside = 0, insideN = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { inside += luma[y * width + x]; insideN++; }
    const outsideN = n - insideN;
    if (insideN > 0 && insideN <= n) subjectLuma = inside / insideN;
    if (insideN > 0 && outsideN > n * 0.1) {
      backlightRatio = ((sum - inside) / outsideN) / Math.max(1, inside / insideN);
    }
  }

  const issues = [];
  const add = (code, severity) => issues.push({ code, severity, guidance: GUIDANCE[code] });
  if (meanLuma < 45 || underFraction > 0.5) add('underexposed', 'poor');
  else if (meanLuma < 75) add('underexposed', 'fair');
  if (overFraction > 0.35) add('overexposed', 'poor');
  else if (overFraction > 0.18 || meanLuma > 205) add('overexposed', 'fair');
  if (backlightRatio !== null && backlightRatio > 2.5) add('backlit', backlightRatio > 4 ? 'poor' : 'fair');
  if (contrast < 12) add('lowContrast', 'poor');
  else if (contrast < 22) add('lowContrast', 'fair');
  // Noise raises Laplacian variance, so judge blur on what is left after removing it.
  // Laplacian variance depends on the sample size: these limits are for the ~320 px wide
  // copy the app assesses (QUALITY_SAMPLE_WIDTH in app.mjs), not for full-resolution frames.
  const structure = sharpness - 20 * noiseSigma * noiseSigma;
  if (contrast >= 12 && structure < 12) add('blurred', structure < 4 ? 'poor' : 'fair');
  if (noiseSigma > 9) add('noisy', noiseSigma > 16 ? 'poor' : 'fair');

  const level = issues.some(i => i.severity === 'poor') ? 'poor' : issues.length ? 'fair' : 'good';
  return {
    level, meanLuma, p05: percentile(hist, n, 0.05), p95: percentile(hist, n, 0.95),
    underFraction, overFraction, contrast, sharpness, noiseSigma, backlightRatio, subjectLuma, issues,
  };
}

// Keep optional lighting readback off the inference-to-paint path. Only the
// current session can sample and a busy browser gets at most one pending job.
export function scheduleLighting(session, sample, enqueue) {
  const token = session.sessionToken;
  if (!session.active || session.pendingLighting === token) return;
  session.pendingLighting = token;
  const run = () => {
    if (session.pendingLighting !== token) return;
    session.pendingLighting = null;
    if (session.active && session.sessionToken === token) sample();
  };
  if (typeof enqueue !== 'function') return run();
  try { enqueue(run, { timeout: 150 }); } catch { run(); }
}

/** Display only. Separate entry and exit thresholds limit exposure flicker. */
export function previewTone({ meanLuma, backlightRatio }, previous) {
  if (!Number.isFinite(meanLuma)) return 'balanced';
  if (backlightRatio > (previous === 'backlit' ? 2.1 : 2.5)) return 'backlit';
  if (meanLuma < (previous === 'dim' ? 90 : 75)) return 'dim';
  if (meanLuma > (previous === 'bright' ? 155 : 180)) return 'bright';
  return 'balanced';
}

export function previewBackground(mode, tone, tracking) {
  if (!tracking) return 'clear';
  return mode === 'auto' ? tone : mode;
}
