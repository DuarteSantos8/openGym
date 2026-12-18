// Explicit, in-memory development diagnostics. Delivery clocks are relative to
// Start; capture/presentation/callback labels belong to each measured stage.
// These are not a qualified T22 window, and contain no frames or angles.
export const RUNTIME_TIMING_SCHEMA = 'kinelab.dev.runtime-taps/v1';
export const RUNTIME_TIMING_MS = 15_000;
export const RUNTIME_TIMING_MAX_EVENTS = 4096;
const EMPTY = Object.freeze([]);
const FIELDS = Object.freeze({
  attempt: Object.freeze(['attemptId', 'clock', 'detectMs', 'landmarksMs', 'poseDetected', 'coreFrame', 'usableCore', 'tracking']),
  overlay: Object.freeze(['attemptId', 'clock', 'ms']),
  options: Object.freeze(['enabled']),
  'render-callback': EMPTY,
  'anatomy-request': EMPTY,
  'anatomy-allocation': EMPTY,
  'anatomy-draw': EMPTY,
  'identity-changed': EMPTY,
});
const finite = value => Number.isFinite(value) && value >= 0;
const CLOCKS = ['capture', 'presentation', 'callback'];
const bool = value => typeof value === 'boolean';
const count = value => Number.isSafeInteger(value) && value >= 0;

export function runtimeTimingEventFields(kind) {
  return typeof kind === 'string' && Object.hasOwn(FIELDS, kind) ? FIELDS[kind] : null;
}

function eventData(kind, input) {
  const fields = runtimeTimingEventFields(kind);
  if (!fields) return null;
  const out = {};
  for (const key of fields) {
    const d = Object.getOwnPropertyDescriptor(input, key);
    if (!d || !Object.hasOwn(d, 'value')) return null;
    const value = d.value;
    if (key === 'clock' ? !CLOCKS.includes(value) : key === 'attemptId' ? !count(value) :
      key.endsWith('Ms') || key === 'ms' ? !(value === null || finite(value)) :
        !(bool(value) || key === 'tracking' && value === null)) return null;
    out[key] = value;
  }
  return out;
}

export function runtimeTimingIdentity({ width, height, cameraHz, model, delegate, sdkVersion }) {
  return Object.freeze({
    width: count(width) && width > 0 ? width : null,
    height: count(height) && height > 0 ? height : null,
    cameraHz: finite(cameraHz) && cameraHz > 0 ? cameraHz : null,
    model: ['heavy', 'full', 'lite'].includes(model) ? model : null,
    delegate: ['CPU', 'GPU'].includes(delegate) ? delegate : null,
    sdkVersion: typeof sdkVersion === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(sdkVersion) ? sdkVersion : null,
  });
}

export function createRuntimeTiming({ clock = () => performance.now(), rawIdentity, optionalEnabled }) {
  const startedAt = clock();
  if (!finite(startedAt) || !rawIdentity || !bool(optionalEnabled)) throw new TypeError('Timing sample needs a live source');
  const identity = runtimeTimingIdentity(rawIdentity);
  const events = [];
  let last = 0, ended = false, omission = null;
  const issues = new Set();
  return Object.freeze({
    observe(kind, input = {}) {
      if (ended || omission) return false;
      const atMs = clock() - startedAt;
      const data = input && typeof input === 'object' ? eventData(kind, input) : null;
      omission = !finite(atMs) || atMs < last || !data ? 'INVALID_TAP' : atMs > RUNTIME_TIMING_MS ? 'DURATION_LIMIT' :
        events.length === RUNTIME_TIMING_MAX_EVENTS ? 'EVENT_LIMIT' : null;
      if (omission) { issues.add(omission); return false; }
      if (kind === 'identity-changed') issues.add('IDENTITY_CHANGED');
      if ((kind === 'attempt' && (data.detectMs === null || data.landmarksMs === null)) ||
          (kind === 'overlay' && data.ms === null)) issues.add('UNOBSERVED_STAGE');
      events.push(Object.freeze({ kind, atMs, data: Object.freeze(data) }));
      last = atMs;
      return true;
    },
    finish(interrupted = false) {
      if (ended) return null;
      ended = true;
      const durationMs = clock() - startedAt;
      if (interrupted) issues.add('INTERRUPTED');
      if (!finite(durationMs) || durationMs < last) issues.add('INVALID_STOP');
      if (durationMs > RUNTIME_TIMING_MS) issues.add('DURATION_LIMIT');
      return Object.freeze({ schema: RUNTIME_TIMING_SCHEMA, formalAcceptance: false, identity,
        initialOptionalEnabled: optionalEnabled, durationMs: finite(durationMs) ? durationMs : null,
        issues: Object.freeze([...issues]), events: Object.freeze(events) });
    },
  });
}
