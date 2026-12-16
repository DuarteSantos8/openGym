import {
  createAnatomySessionStore, MAX_VISUAL_FRAMES, MAX_VISUAL_PAYLOAD_BYTES,
  readCaptureIdentity, readReplayBinding, sameCapture, sameReplayBinding, validBaseId,
} from './anatomy-session-store.mjs';
import { createDevVisualDb } from './dev-visual-db.mjs';
import { selectVisualFrame } from './select-visual-frame.mjs';
import { encodeVisualFrame, hasRecordingGrant, MAX_VISUAL_TIME_MS, ownValue } from './visual-frame.mjs';

const grant = Object.freeze({ consent: true, manualRecording: true });
const elapsedTime = n => Number.isFinite(n) && n >= 0 && n <= MAX_VISUAL_TIME_MS;
const bindingKey = ({ baseId, captureId, baseVersion }) => `${baseId}/${captureId}/${baseVersion}`;

/**
 * Development-only, unwired composition. Inject an IDBFactory and synchronous trusted
 * authority: getCapture(opaqueReceipt) returns {baseId,captureId} for the exact, uniquely
 * reserved manual capture, and matchBase(baseRecord) returns {baseId,captureId,baseVersion}
 * only for the exact current committed, recorder-owned record. Return null when unknown,
 * retired, contested, or unavailable. Never implement either by looking up an ID alone.
 *
 * begin({consent,manualRecording,receipt}) -> {status, lease?}; call at explicit REC.
 * offer(lease, elapsedNowMs, () => ({timeMs,quality,rigTransforms})) -> status; sync and lazy.
 * finish(lease, exactSavedBaseRecordOrPromise) -> Promise<status>; null on base save failure.
 * open({consent,manualRecording,baseRecord}) -> Promise<{status, lease?}>.
 * seek(lease, timelineSampleTimeMs) -> Promise<VisualFrame|null>; only latest seek is current.
 * delete({consent,manualRecording,confirmed,baseRecord}) -> Promise<status>; no base deletion.
 * revoke(lease?) -> status; cancels pending work and drops the view. An approved
 * confirmation can still abort; if its commit wins, 'saved' is reported at completion.
 * Revoke does not erase committed clips. Use a separate, exact delete for erasure.
 * For read/delete, manualRecording attests the original capture, not a live recorder.
 * Caller owns UI render generations, the opt-in, base uniqueness, and base save/read/delete.
 */
export function createDevelopmentReplay({ indexedDB, authority } = {}) {
  const db = createDevVisualDb({ indexedDB });
  const store = createAnatomySessionStore({ db });
  const deleting = new Set();
  let active = null;

  function cancel(state) {
    state?.cancel.abort();
    state?.read?.abort();
    if (state?.frames) state.frames.length = 0;
  }

  function retire(state) {
    if (active !== state) return;
    active = null;
    cancel(state);
  }

  function advance(phase) {
    const previous = active;
    const state = { phase, lease: Object.freeze(Object.create(null)), cancel: new AbortController() };
    active = state;
    cancel(previous);
    return state;
  }

  function captureFor(receipt) {
    if (receipt === null || typeof receipt !== 'object') return null;
    try { return readCaptureIdentity(authority?.getCapture(receipt)); }
    catch { return null; }
  }

  function snapshotFor(baseRecord) {
    const id = ownValue(baseRecord, 'id');
    const durationMs = ownValue(baseRecord, 'durationMs');
    if (!validBaseId(id) || !elapsedTime(durationMs)) return null;
    try {
      const binding = readReplayBinding(authority?.matchBase(baseRecord));
      return binding?.baseId === id ? { binding, durationMs } : null;
    } catch { return null; }
  }

  function exactSnapshot(baseRecord, expected) {
    const current = snapshotFor(baseRecord);
    return sameReplayBinding(expected.binding, current?.binding) && expected.durationMs === current.durationMs;
  }

  function current(state) {
    return active === state && !state.cancel.signal.aborted &&
      (!state.snapshot || !deleting.has(bindingKey(state.snapshot.binding)));
  }

  const access = (signal, allow) => ({ ...grant, signal, allow });

  function canRecord(state) {
    return current(state) && sameCapture(state.capture, captureFor(state.receipt)) && current(state);
  }

  function canPlay(state) {
    return current(state) && exactSnapshot(state.baseRecord, state.snapshot) && current(state);
  }

  function available() {
    try {
      return db.available() && typeof authority?.getCapture === 'function' &&
        typeof authority?.matchBase === 'function';
    } catch { return false; }
  }

  function begin(options) {
    const state = advance('recording');
    const deny = status => { retire(state); return { status }; };
    if (!hasRecordingGrant(options)) return deny('skipped');
    if (!available()) return deny('unavailable');
    state.receipt = ownValue(options, 'receipt');
    state.capture = captureFor(state.receipt);
    if (!state.capture) return deny('unbound');
    if (!current(state)) return deny('stale');
    state.frames = [];
    state.bytes = 2; // JSON brackets; each subsequent sample adds a comma.
    return { status: 'ready', lease: state.lease };
  }

  function offer(lease, sourceNowMs, produce) {
    const state = active;
    if (!state || state.lease !== lease || state.phase !== 'recording') return 'stale';
    if (!canRecord(state)) { retire(state); return 'stale'; }
    if (state.offering) return 'busy';
    const overBudget = () => { state.full = true; state.frames.length = 0; return 'full'; };
    if (state.full || state.frames.length === MAX_VISUAL_FRAMES) return overBudget();
    if (!elapsedTime(sourceNowMs) || typeof produce !== 'function') return 'invalid';
    state.offering = true;
    try {
      const sample = produce();
      if (sample instanceof Promise) {
        // A wiring error must not cause late collection or an unhandled rejection.
        void Promise.prototype.then.call(sample, undefined, () => {});
        return 'invalid';
      }
      if (state.phase !== 'recording') return 'stale';
      if (!canRecord(state)) { retire(state); return 'stale'; }
      const frame = encodeVisualFrame({ ...grant, timeMs: ownValue(sample, 'timeMs'),
        quality: ownValue(sample, 'quality'), rigTransforms: ownValue(sample, 'rigTransforms') }, sourceNowMs);
      if (state.phase !== 'recording') return 'stale';
      if (!canRecord(state)) { retire(state); return 'stale'; }
      if (!frame || (state.frames.length && frame.timeMs <= state.frames.at(-1).timeMs)) return 'invalid';
      const bytes = state.bytes + JSON.stringify(frame).length + (state.frames.length ? 1 : 0);
      if (bytes > MAX_VISUAL_PAYLOAD_BYTES) return overBudget();
      state.frames.push(frame);
      state.bytes = bytes;
      return 'accepted';
    } catch { return 'invalid'; }
    finally { state.offering = false; }
  }

  async function finish(lease, savedBase) {
    const state = active;
    if (!state || state.lease !== lease || state.phase !== 'recording') return 'stale';
    const end = status => { retire(state); return status; };
    if (!canRecord(state)) return end('stale');
    state.phase = 'finishing'; // Stops new offers before waiting for the base result.
    let baseRecord;
    try { baseRecord = await savedBase; }
    catch { return end(canRecord(state) ? 'base-unsaved' : 'stale'); }
    if (!canRecord(state)) return end('stale');
    if (!baseRecord) return end('base-unsaved');
    if (state.full) return end('full');
    if (!state.frames.length) return end('empty');
    const snapshot = snapshotFor(baseRecord);
    if (!sameCapture(state.capture, snapshot?.binding)) return end('unbound');
    state.snapshot = snapshot;
    if (!canRecord(state)) return end('stale');
    if (state.frames.at(-1).timeMs > snapshot.durationMs) return end('invalid');
    const allow = () => canRecord(state) && exactSnapshot(baseRecord, snapshot) && current(state);
    return end(await store.save(snapshot.binding, state.frames, access(state.cancel.signal, allow)));
  }

  async function open(options) {
    const state = advance('opening');
    const deny = status => { retire(state); return { status }; };
    if (!hasRecordingGrant(options)) return deny('skipped');
    if (!available()) return deny('unavailable');
    state.baseRecord = ownValue(options, 'baseRecord');
    state.snapshot = snapshotFor(state.baseRecord);
    if (!state.snapshot) return deny('unbound');
    state.capture = state.snapshot.binding;
    const allow = () => canPlay(state);
    const { status, frames } = await store.load(state.capture, access(state.cancel.signal, allow));
    if (!allow()) return deny('stale');
    if (status !== 'loaded') return deny(status);
    if (frames.at(-1).timeMs > state.snapshot.durationMs) return deny('invalid');
    state.phase = 'playback';
    return { status: 'loaded', lease: state.lease };
  }

  async function seek(lease, timeMs) {
    const state = active;
    if (!state || state.lease !== lease || state.phase !== 'playback') return null;
    state.read?.abort();
    state.read = null;
    if (!elapsedTime(timeMs) || timeMs > state.snapshot.durationMs) return null;
    const pending = new AbortController();
    state.read = pending;
    const allow = () => state.read === pending && canPlay(state) && state.read === pending;
    // No cached payload: each sample sees the transactionally current claim and can
    // detect deletion/collision by another connection before using its visual data.
    const { status, frames } = await store.load(state.capture, access(pending.signal, allow));
    if (!allow()) {
      if (active === state && state.read === pending) retire(state);
      return null;
    }
    state.read = null;
    if (status !== 'loaded' || frames.at(-1).timeMs > state.snapshot.durationMs) {
      retire(state);
      return null;
    }
    return selectVisualFrame(frames, timeMs);
  }

  async function remove(options) {
    if (!hasRecordingGrant(options) || ownValue(options, 'confirmed') !== true) return 'skipped';
    const baseRecord = ownValue(options, 'baseRecord');
    const snapshot = snapshotFor(baseRecord);
    if (!snapshot) return 'unbound';
    const binding = snapshot.binding;
    const key = bindingKey(binding);
    if (deleting.has(key)) return 'busy';
    deleting.add(key);
    const selection = active;
    if (selection?.snapshot ? sameReplayBinding(selection.snapshot.binding, binding) :
      sameCapture(selection?.capture, binding)) retire(selection);
    try {
      return await store.remove(binding, access(undefined, () => exactSnapshot(baseRecord, snapshot)));
    } finally { deleting.delete(key); }
  }

  function revoke(lease) {
    if (!active || (lease !== undefined && active.lease !== lease)) return 'stale';
    retire(active);
    return 'revoked';
  }

  return Object.freeze({ begin, offer, finish, open, seek, delete: remove, revoke });
}
