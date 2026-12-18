import { checkedVisualFrames, readCaptureIdentity, sameCapture } from './anatomy-session-store.mjs';
import { selectVisualFrame } from './select-visual-frame.mjs';
import { hasRecordingGrant, ownValue } from './visual-frame.mjs';

/**
 * Capture-scoped seek over committed visual frames.
 * createReplayView opens by baseRecord only and cannot bind baseId+captureId.
 * No camera, no stock JSON/CSV, no recording-authority writes.
 */
export function createReplayTimeline({ surface } = {}) {
  const byBase = new Map();
  const byCap = new Map();
  let current = null;
  let disposed = false;

  function clear() {
    try { surface?.clear(); } catch { /* Optional display only. */ }
  }

  function lookup(input) {
    try {
      const identity = readCaptureIdentity(input);
      if (!identity) return { status: 'unbound' };
      const atBase = byBase.get(identity.baseId);
      const atCap = byCap.get(identity.captureId);
      if (atBase && atCap && sameCapture(atBase, identity) && sameCapture(atCap, identity)) {
        return { status: 'owned', record: atBase };
      }
      if (atBase || atCap) return { status: 'mismatch' };
      return { status: 'missing' };
    } catch {
      return { status: 'unavailable' };
    }
  }

  function remember(input) {
    try {
      const identity = readCaptureIdentity(input);
      const frames = checkedVisualFrames(ownValue(input, 'frames'));
      if (!identity || !frames) return 'unbound';
      const record = { baseId: identity.baseId, captureId: identity.captureId, frames,
        visualConsent: ownValue(input, 'visualConsent') === true };
      byBase.set(record.baseId, record);
      byCap.set(record.captureId, record);
      return 'ok';
    } catch {
      return 'unavailable';
    }
  }

  function close() {
    current = null;
    clear();
  }

  function open(options) {
    if (disposed) return 'stale';
    close();
    if (!hasRecordingGrant(options)) return 'skipped';
    const found = lookup(options);
    if (found.status !== 'owned') return found.status;
    if (found.record.visualConsent !== true) return 'skipped';
    current = found.record;
    return 'loaded';
  }

  function seek(sample) {
    if (disposed || !current) return;
    if (ownValue(sample, 'baseId') !== undefined || ownValue(sample, 'captureId') !== undefined) {
      if (!sameCapture(readCaptureIdentity(sample), current)) { clear(); return; }
    }
    const selected = selectVisualFrame(current.frames, ownValue(sample, 'timeMs'));
    if (!selected) { clear(); return; }
    try { surface.draw(selected); } catch { clear(); }
  }

  return Object.freeze({
    remember, open, seek, close,
    dispose() {
      if (disposed) return;
      disposed = true;
      close();
      try { surface?.dispose(); } catch { /* Optional display only. */ }
    },
  });
}
