/**
 * Camera acquisition: adaptive size request, capability-aware track tuning and a
 * report of what the camera actually delivers. Every optional control degrades to
 * "not applied"; nothing here can stop the camera from starting.
 */

const SIZES = Object.freeze({
  '1080p': { width: 1920, height: 1080 },
  '720p': { width: 1280, height: 720 },
  '480p': { width: 640, height: 480 },
});
const ORDER = ['1080p', '720p', '480p'];

/**
 * getUserMedia constraint sets from most to least demanding. Sizes use `ideal`, so a
 * camera normally satisfies the first rung with its nearest mode; later rungs exist for
 * drivers that reject the request outright.
 */
export function buildConstraintLadder({ facingMode = 'environment', resolution = '720p' } = {}) {
  let start = ORDER.indexOf(resolution);
  if (start < 0) start = ORDER.indexOf('720p');
  const base = { facingMode: { ideal: facingMode }, frameRate: { ideal: 30, max: 60 }, resizeMode: { ideal: 'none' } };
  const ladder = ORDER.slice(start).map(key => ({
    audio: false,
    video: { ...base, width: { ideal: SIZES[key].width }, height: { ideal: SIZES[key].height } },
  }));
  ladder.push({ audio: false, video: { facingMode: { ideal: facingMode } } });
  return ladder;
}

const RETRYABLE = new Set(['OverconstrainedError', 'ConstraintNotSatisfiedError', 'NotReadableError', 'AbortError']);

/** Tries each rung; only constraint/device-mode failures move on. Permission and no-device errors surface at once. */
export async function acquireCamera(mediaDevices, ladder) {
  let lastError = null;
  for (let rung = 0; rung < ladder.length; rung++) {
    try {
      const stream = await mediaDevices.getUserMedia(ladder[rung]);
      return { stream, rung, fellBack: rung > 0, constraints: ladder[rung] };
    } catch (error) {
      lastError = error;
      if (!RETRYABLE.has(error?.name)) throw error;
    }
  }
  throw lastError ?? new Error('Camera unavailable');
}

const supports = (caps, key, value) => Array.isArray(caps?.[key]) && caps[key].includes(value);

/**
 * Controls worth applying, given what the track says it supports.
 * Continuous focus/exposure/white balance keep the subject sharp and evenly exposed.
 * A higher frame rate shortens exposure (less motion blur) on capable hardware; it is
 * skipped in low light, where the sensor needs the longer exposure.
 */
export function planTrackTuning(capabilities, mode = 'adaptive') {
  const caps = capabilities && typeof capabilities === 'object' ? capabilities : {};
  const plan = [];
  // Preserve the physical field of view. Unsupported controls are simply omitted.
  if (Number.isFinite(caps.zoom?.min) && Number.isFinite(caps.zoom?.max) && caps.zoom.min >= 0 && caps.zoom.max >= caps.zoom.min) {
    plan.push({ control: 'zoom', constraint: { advanced: [{ zoom: caps.zoom.min }] } });
  }
  for (const control of ['focusMode', 'exposureMode', 'whiteBalanceMode']) {
    if (supports(caps, control, 'continuous')) plan.push({ control, constraint: { advanced: [{ [control]: 'continuous' }] } });
  }
  if (mode === 'precision' && Number.isFinite(caps.frameRate?.max) && caps.frameRate.max >= 50) {
    plan.push({ control: 'frameRate', constraint: { frameRate: { ideal: Math.min(60, caps.frameRate.max) } } });
  }
  return plan;
}

/**
 * Applies each planned control separately so one unsupported control cannot undo the others.
 * applyConstraints() replaces the track's whole constraint set, so every request carries the
 * constraints already in force (the negotiated size) plus the controls accepted so far.
 */
export async function tuneTrack(track, mode = 'adaptive') {
  const result = { applied: [], rejected: [] };
  let caps;
  try { caps = track?.getCapabilities?.(); } catch { caps = null; }
  if (!caps || typeof track.applyConstraints !== 'function') return result;
  let current;
  try { current = track.getConstraints?.(); } catch { current = null; }
  let { advanced = [], ...basic } = current && typeof current === 'object' ? current : {};
  if (!Array.isArray(advanced)) advanced = [];
  for (const { control, constraint } of planTrackTuning(caps, mode)) {
    const { advanced: more = [], ...rest } = constraint;
    const nextBasic = { ...basic, ...rest };
    const nextAdvanced = [...advanced, ...more];
    try {
      await track.applyConstraints({ ...nextBasic, ...(nextAdvanced.length ? { advanced: nextAdvanced } : {}) });
      basic = nextBasic;
      advanced = nextAdvanced;
      result.applied.push(control);
    } catch {
      result.rejected.push(control);
    }
  }
  return result;
}

/**
 * What the camera actually delivers versus what was asked for. The frame rate here is
 * the track's reported format, not a measurement; CadenceMeter measures it.
 */
export function describeCapture(track, requested, video) {
  let settings = {};
  try { settings = track?.getSettings?.() ?? {}; } catch { settings = {}; }
  const width = video?.videoWidth || settings.width || null;
  const height = video?.videoHeight || settings.height || null;
  const reportedFrameRate = Number.isFinite(settings.frameRate) && settings.frameRate > 0 ? settings.frameRate : null;
  // Compare the long and short sides so a rotated (portrait) stream is not called a downgrade.
  const got = width && height ? [Math.max(width, height), Math.min(width, height)] : null;
  const want = requested?.width && requested?.height
    ? [Math.max(requested.width, requested.height), Math.min(requested.width, requested.height)] : null;
  const downgraded = Boolean(got && want && (got[0] < want[0] || got[1] < want[1]));
  const note = !got ? 'Camera size unknown'
    : downgraded ? `Camera delivers ${width}×${height} (requested ${requested.width}×${requested.height})`
      : `Camera delivers ${width}×${height}`;
  return { width, height, reportedFrameRate, downgraded, note };
}

/** Measured camera cadence from requestVideoFrameCallback's presentedFrames counter. */
export class CadenceMeter {
  constructor({ windowMs = 2000 } = {}) {
    this.windowMs = windowMs;
    this.reset();
  }

  reset() {
    this.startFrames = null;
    this.startMs = null;
    this.lastFrames = null;
    this.fps = null;
  }

  sample(presentedFrames, nowMs) {
    if (!Number.isFinite(presentedFrames) || !Number.isFinite(nowMs)) return this.fps;
    if (this.startFrames === null || presentedFrames < this.lastFrames) {
      this.reset();
      this.startFrames = presentedFrames;
      this.startMs = nowMs;
      this.lastFrames = presentedFrames;
      return this.fps;
    }
    this.lastFrames = presentedFrames;
    const elapsed = nowMs - this.startMs;
    if (elapsed >= this.windowMs) {
      this.fps = Math.round(((presentedFrames - this.startFrames) * 1000 / elapsed) * 10) / 10;
      this.startFrames = presentedFrames;
      this.startMs = nowMs;
    }
    return this.fps;
  }
}
