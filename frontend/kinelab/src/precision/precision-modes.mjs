/**
 * The three measurement modes. A profile only carries policy (thresholds and preferences);
 * the modules that act on it live elsewhere.
 */

function deepFreeze(obj) {
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') deepFreeze(value);
  }
  return Object.freeze(obj);
}

export const PRECISION_MODES = deepFreeze({
  maximum: {
    label: 'Maximum enhancement',
    description: 'Heavy model preference, responsive lighting assistance, joint-angle checks and brief visual tracking continuity. Adapts to the performance your device can sustain.',
    preferredModel: 'heavy',
    minSubjectPx: 480,
    enhancement: true,
    responsiveLighting: true,
    controller: { highLatencyThresholdMs: 140, lowFpsThreshold: 8, allowUpgrade: true },
    // Illumination is guidance, not ground truth. Confidence and raw landmark integrity
    // still decide what is measurable after tone mapping, exactly as in Precision.
    gate: { minCoreConfidence: 0.6, minCoreValidFraction: 0.75, imageQuality: false, holdMs: 400 },
  },
  adaptive: {
    label: 'Adaptive',
    description: 'Balanced speed and strictness. Steps down to a faster model when the device cannot keep up.',
    preferredModel: null, // device default (Heavy on desktop, Full on phones)
    minSubjectPx: 320, // source pixels kept on the person for the landmark crop
    enhancement: false,
    controller: { highLatencyThresholdMs: 110, lowFpsThreshold: 8, allowUpgrade: true },
    gate: { minCoreConfidence: 0.5, minCoreValidFraction: 0.6, imageQuality: false, holdMs: 400 },
  },
  precision: {
    label: 'Precision',
    description: 'Strictest checks the device can sustain: asks for the Heavy model when Model is set to Auto, more subject pixels, slower frame rate tolerated.',
    preferredModel: 'heavy',
    minSubjectPx: 400,
    enhancement: false,
    controller: { highLatencyThresholdMs: 160, lowFpsThreshold: 6, allowUpgrade: true },
    gate: { minCoreConfidence: 0.6, minCoreValidFraction: 0.75, imageQuality: false, holdMs: 400 },
  },
  lowLight: {
    label: 'Low Light',
    description: 'Tests image enhancement on your camera and keeps it only if the model reports higher tracking confidence. Stricter checks on what counts as a measurement.',
    preferredModel: null,
    minSubjectPx: 320,
    enhancement: true,
    controller: { highLatencyThresholdMs: 110, lowFpsThreshold: 8, allowUpgrade: true },
    gate: { minCoreConfidence: 0.7, minCoreValidFraction: 0.75, imageQuality: true, holdMs: 400 },
  },
});

export const PRECISION_MODE_IDS = Object.freeze(Object.keys(PRECISION_MODES));

export function resolvePrecisionProfile(mode) {
  return Object.hasOwn(PRECISION_MODES, mode) ? PRECISION_MODES[mode] : PRECISION_MODES.adaptive;
}
