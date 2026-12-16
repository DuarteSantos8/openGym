import { applyFixtureReveal } from './dev-fixture-reveal.mjs';
import { fixtureSurfaceLease } from './dev-fixture-scene.mjs';
import { isHandPoseLeaseWinner } from './dev-hand-pose-lease.mjs';
import { selectFingertipLens } from './fingertip-lens.mjs';

const SELECTOR_FIELDS = ['mode', 'radius', 'view', 'hand', 'body', 'previous', 'manualCenter'];
const HAND_FIELDS = ['side', 'candidates', 'nowMs'];
const INVALID_FIELD = { value: Symbol('invalid selector field') };

function descriptor(object, key) {
  try {
    return isRecord(object) ? Object.getOwnPropertyDescriptor(object, key) : undefined;
  } catch {
    return INVALID_FIELD;
  }
}

function own(object, key) {
  const field = descriptor(object, key);
  return field && field !== INVALID_FIELD && Object.hasOwn(field, 'value') ? field.value : undefined;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function snapshot(preferred, defaults, fields) {
  const result = Object.create(null);
  for (const key of fields) {
    let field = descriptor(preferred, key) ?? descriptor(defaults, key);
    if (!field) continue;
    // Both the lease check and selector use this side. Read it from the caller once.
    if (key === 'hand' && Object.hasOwn(field, 'value')) {
      field = { ...field, value: snapshot(field.value, null, HAND_FIELDS) };
    }
    // Preserve accessors as invalid descriptors for the selector, never as values.
    // Pass nested views through so its transform/prototype checks still apply.
    Object.defineProperty(result, key, field);
  }
  return result;
}

function revealOptions(reveal) {
  const options = Object.create(null);
  for (const key of Reflect.ownKeys(reveal)) {
    if (key === 'surface') continue;
    const value = own(reveal, key);
    if (value !== undefined) options[key] = value;
  }
  return options;
}

function withoutLens(options) {
  const next = { ...options };
  delete next.lens;
  if (next.mode === 'lens' || next.mode === 'fingertip' || next.mode === undefined) next.mode = 'solid';
  return next;
}

function outcome(source, { lens = null, center = null, mapped = null, view = null, reveal = null } = {}) {
  return Object.freeze({ source, lens, center, mapped, view, reveal });
}

function applySelection(surface, fixture, transaction, options, selected) {
  const applied = applyFixtureReveal(surface, selected ? {
    ...options, mode: 'lens', lens: selected.lens, view: selected.view,
  } : withoutLens(options));
  // Context loss can fire before T19 publishes this handle to the fixture.
  if (applied && fixture.application === applied && !transaction.isPaintReady()) {
    if (fixture.application === applied) applied.dispose();
    return null;
  }
  return applied;
}

function isLens(applied) {
  return applied?.mode === 'lens' && applied.mask?.kind === 'lens' && applied.fallback === null;
}

function applyEnabled(input, options, surface, fixture, transaction, reveal) {
  const previous = fixture.application;
  try {
    const selector = snapshot(options, own(input, 'projection'), SELECTOR_FIELDS);
    const handObservation = own(input, 'handObservation');
    const side = own(own(selector, 'hand'), 'side');
    const lease = own(input, 'lease');
    const isCurrent = () => isHandPoseLeaseWinner(lease, side, handObservation);
    let selected = selectFingertipLens(isCurrent() ? handObservation : null, selector);
    const settings = revealOptions(reveal);
    if (!transaction.isPaintReady()) return outcome('manual');
    if (selected?.source === 'fingertip' && !isCurrent()) selected = selectFingertipLens(null, selector);

    // Caller-owned descriptors can install a different application before T19 runs.
    if (fixture.application !== previous) return outcome('manual');
    let applied = applySelection(surface, fixture, transaction, settings, selected);
    if (fixture.application !== (applied ?? previous)) return outcome('manual');

    if (selected?.source === 'fingertip' && !isCurrent()) {
      // Constructors, attachment and retiring T19's previous material can all
      // reenter capture. Remove only the lens returned by this transaction.
      if (isLens(applied)) {
        applied.dispose();
        if (fixture.application !== null) return outcome('manual');
        applied = null;
      }
      const beforeFallback = fixture.application;
      selected = selectFingertipLens(null, selector);
      if (!transaction.isPaintReady() || fixture.application !== beforeFallback) {
        transaction.retire(previous);
        return outcome('manual');
      }
      const fallback = applySelection(surface, fixture, transaction, settings, selected);
      if (fixture.application !== (fallback ?? beforeFallback)) return outcome('manual');
      if (!fallback) selected = null;
      applied = fallback ?? applied; // Keep a solid T19 fallback if it is already attached.
    }

    if (!applied) transaction.retire(previous);
    if (!selected || !isLens(applied)) return outcome('manual', { reveal: applied });
    if (selected.source === 'fingertip' && !transaction.track(applied, isCurrent)) {
      if (fixture.application === applied) applied.dispose();
      return outcome('manual');
    }
    return outcome(selected.source, {
      lens: selected.lens,
      center: selected.center,
      mapped: selected.source === 'fingertip' ? selected.center : null,
      view: selected.view,
      reveal: applied,
    });
  } catch {
    transaction.retire(previous);
    return outcome('manual');
  }
}

/**
 * Apply a current tracked lens or a safe manual/non-lens reveal. Default-OFF
 * is a no-op. Same-surface synchronous reentry does not start a second T19
 * transaction while the first is in flight; other fixture surfaces can apply.
 */
export function applyFixtureFingertipLens(input = {}) {
  const options = own(input, 'options');
  if (own(options, 'visual') !== true) return null;
  const reveal = own(input, 'reveal');
  const surface = own(reveal, 'surface');
  const fixture = fixtureSurfaceLease(surface);
  if (!fixture) return outcome('manual');
  const transaction = fixture.beginLensUpdate();
  if (!transaction) return null;
  try {
    return applyEnabled(input, options, surface, fixture, transaction, reveal);
  } finally {
    transaction.end();
  }
}
