import { ANGLE_DEFINITIONS } from '../biomechanics/angle-calculations.mjs';
import { SessionRecorder } from '../sessions/session-recorder.mjs';
import { sameCapture, validBaseId } from './anatomy-session-store.mjs';
import { createDevPrivacyControls } from './dev-privacy-controls.mjs';
import { createDevelopmentReplay } from './dev-replay-runtime.mjs';
import { hasRecordingGrant, MAX_VISUAL_TIME_MS, ownValue } from './visual-frame.mjs';

const STORAGE_KEY = 'kinelab_motion_dev_recordings_v1';
const WRITE_LOCK = 'kinelab-motion-dev-recordings-v1';
const VERSION = 1;
const MAX_ROWS = 8;
const MAX_FRAMES = 1800;
const MAX_BASE_UNITS = 512 * 1024; // UTF-16 code units; no quota assumption.
const MAX_STORE_UNITS = 1024 * 1024;
const MAX_LANDMARKS = 33;
const ANGLE_KEYS = new Set(ANGLE_DEFINITIONS.map(({ key }) => key));
const GRANT = Object.freeze({ consent: true, manualRecording: true });
const RECORD_KEYS = ['id', 'recordedAt', 'exerciseId', 'frameCount', 'durationMs', 'finalReps', 'frames',
  'hasVideo', 'videoMimeType']; // SessionStorage's returned shape, without the Blob.
const FRAME_KEYS = ['timeMs', 'landmarks', 'angles', 'phase', 'status', 'reps'];
const RAW_FRAME_KEYS = [...FRAME_KEYS, 'rawAngles'];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const uuidV4 = value => typeof value === 'string' && value.length === 36 && UUID_V4.test(value);
const nonnegativeInt = n => Number.isSafeInteger(n) && n >= 0;
const validTime = n => nonnegativeInt(n) && n <= MAX_VISUAL_TIME_MS;
const stampOf = validatedId => Number(validatedId.slice('session_'.length));
const label = value => typeof value === 'string' && value.length >= 1 && value.length <= 64 &&
  !/[^a-z0-9_-]/u.test(value);
const plain = obj => obj !== null && typeof obj === 'object' && Object.getPrototypeOf(obj) === Object.prototype;
const exact = (obj, keys) => plain(obj) && Reflect.ownKeys(obj).length === keys.length &&
  keys.every(key => Object.getOwnPropertyDescriptor(obj, key)?.enumerable && ownValue(obj, key) !== undefined);
const dense = (arr, max) => Array.isArray(arr) && arr.length <= max && Object.keys(arr).length === arr.length;
const angles = obj => plain(obj) && Object.keys(obj).every(key =>
  ANGLE_KEYS.has(key) && (obj[key] === null || Number.isFinite(obj[key])));
const points = arr => arr === null || (dense(arr, MAX_LANDMARKS) && arr.every(point => point === null ||
  (dense(point, 4) && point.length === 4 && point.every(Number.isFinite) && point[3] >= 0 && point[3] <= 1)));
const token = (kind, stamp, uuid) => `${kind}-${stamp}-${uuid}`;
const opaque = () => Object.freeze(Object.create(null));
const result = status => ({ status });

function exactToken(value, kind, stamp) {
  const prefix = `${kind}-${stamp}-`;
  return typeof value === 'string' && value.startsWith(prefix) && uuidV4(value.slice(prefix.length));
}

function validDate(value) {
  if (typeof value !== 'string' || value.length > 27) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function validFrame(frame, previous) {
  const raw = Object.hasOwn(frame, 'rawAngles');
  return exact(frame, raw ? RAW_FRAME_KEYS : FRAME_KEYS) && validTime(frame.timeMs) && frame.timeMs >= previous &&
    points(frame.landmarks) && angles(frame.angles) && (!raw || angles(frame.rawAngles)) &&
    label(frame.phase) && label(frame.status) && nonnegativeInt(frame.reps);
}

function validBase(base) {
  if (!exact(base, RECORD_KEYS) || !validBaseId(base.id) || !validDate(base.recordedAt) || !label(base.exerciseId) ||
      base.hasVideo !== false || base.videoMimeType !== null || !dense(base.frames, MAX_FRAMES) ||
      base.frames.length === 0 || base.frameCount !== base.frames.length) return false;
  let previous = 0;
  for (const frame of base.frames) {
    if (!plain(frame) || !validFrame(frame, previous)) return false;
    previous = frame.timeMs;
  }
  return base.durationMs === previous && base.finalReps === base.frames.at(-1).reps;
}

function decode(raw, highest, previous) {
  if (typeof raw !== 'string' || raw.length > MAX_STORE_UNITS) return null;
  const envelope = JSON.parse(raw);
  if (!exact(envelope, ['version', 'highWaterMs', 'rows']) || envelope.version !== VERSION ||
      !nonnegativeInt(envelope.highWaterMs) || envelope.highWaterMs < highest || !dense(envelope.rows, MAX_ROWS)) return null;
  const byId = new Map(), rows = [];
  let lastStamp = -1;
  for (const disk of envelope.rows) {
    if (!exact(disk, ['base', 'captureId', 'baseVersion', 'visualMayExist']) ||
        typeof disk.visualMayExist !== 'boolean' || !validBase(disk.base) ||
        JSON.stringify(disk.base).length > MAX_BASE_UNITS) return null;
    const baseId = disk.base.id;
    const stamp = stampOf(baseId);
    if (stamp <= lastStamp || stamp > envelope.highWaterMs || !exactToken(disk.captureId, 'cap', stamp) ||
        !exactToken(disk.baseVersion, 'ver', stamp)) return null;
    lastStamp = stamp;
    const bytes = JSON.stringify(disk);
    const prior = previous?.byId.get(baseId);
    // Preserve the row incarnation through unrelated writes, not through removal/replacement.
    const row = prior?.bytes === bytes ? prior : { bytes, disk,
      binding: Object.freeze({ baseId, captureId: disk.captureId, baseVersion: disk.baseVersion }) };
    byId.set(baseId, row);
    rows.push(row);
  }
  // Also rejects duplicate JSON keys, dropped numbers and non-canonical serialization.
  if (JSON.stringify(envelope) !== raw) return null;
  return { raw, highWaterMs: envelope.highWaterMs, rows, byId };
}

function freezeJson(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeJson(child);
    Object.freeze(value);
  }
  return value;
}

function injectedPorts(localPreview, storage, lockManager, crypto) {
  if (localPreview !== true) return null;
  try {
    return { get: storage.getItem.bind(storage), set: storage.setItem.bind(storage),
      request: lockManager.request.bind(lockManager), uuid: crypto.randomUUID.bind(crypto) };
  } catch { return null; }
}

/**
 * Unwired preview-only composition. Parent checks the loopback preview gate and passes
 * coherent platform dependencies from the same context. No default globals or stock stores.
 * reserve() is the manual start command and owns the real, telemetry-only SessionRecorder.
 * Only app receipts leave this module; the adapter's narrower receipt and REC lease stay private.
 */
export function createDevRecordingAuthority({ localPreview, storage, lockManager, crypto, indexedDB } = {}) {
  const ports = injectedPorts(localPreview, storage, lockManager, crypto);
  const brands = new WeakMap();
  const privacy = createDevPrivacyControls();
  const empty = { raw: null, highWaterMs: -1, rows: [], byId: new Map() };
  let cached = empty;
  let highest = -1;
  const live = new Set();
  const visualDbAvailable = () => {
    try { return typeof indexedDB?.open === 'function'; } catch { return false; }
  };

  function load() {
    if (!ports) return result('unavailable');
    let raw;
    try { raw = ports.get(STORAGE_KEY); } catch { return result('unavailable'); }
    if (cached && cached.raw === raw) return { status: 'loaded', snapshot: cached };
    let snapshot;
    try { snapshot = raw === null && highest === -1 ? empty : decode(raw, highest, cached); }
    catch { /* unreadable envelope, never reset or rewrite it */ }
    cached = snapshot ?? null;
    if (!snapshot) return result('malformed');
    highest = snapshot.highWaterMs;
    return { status: 'loaded', snapshot };
  }

  // Native Storage.setItem is atomic on failure. Do not roll back, evict, split writes,
  // or assume success on a return value; verify the complete envelope under the same lock.
  function store(highWaterMs, rows) {
    const raw = JSON.stringify({ version: VERSION, highWaterMs, rows });
    if (raw.length > MAX_STORE_UNITS) return result('full');
    try { ports.set(STORAGE_KEY, raw); }
    catch (error) { return result(error?.name === 'QuotaExceededError' ? 'quota' : 'unavailable'); }
    const { snapshot } = load();
    return snapshot?.raw === raw ? { status: 'written', snapshot } : result('unverified');
  }

  async function exclusive(operation) {
    if (!ports) return result('unavailable');
    let handled, accepting = true;
    try {
      const pending = ports.request(WRITE_LOCK, { mode: 'exclusive' }, lock => {
        if (!accepting || handled || lock?.name !== WRITE_LOCK || lock.mode !== 'exclusive') return result('unavailable');
        handled = Promise.resolve().then(() => accepting ? operation() : result('unavailable'));
        return handled;
      });
      if (typeof pending?.then !== 'function') return result('unavailable');
      const returned = await pending;
      return handled && returned === await handled ? returned : result('unavailable');
    } catch { return result('unavailable'); }
    finally { accepting = false; }
  }

  function brand(row) {
    const base = freezeJson(JSON.parse(JSON.stringify(row.disk.base)));
    brands.set(base, row);
    return base;
  }

  function matched(base) {
    const row = brands.get(base);
    if (!row) return null;
    const { snapshot } = load(); // A fresh synchronous getItem, not a storage-event cache.
    return snapshot?.byId.get(row.binding.baseId) === row ? row : null;
  }

  function liveOf(receipt) {
    if (!receipt) return null;
    for (const state of live) if (state.receipt === receipt) return state;
    return null;
  }

  function liveForCapture(capture) {
    for (const state of live) if (sameCapture(state.capture, capture)) return state;
    return null;
  }

  function visualOf(receipt) {
    if (!receipt) return null;
    for (const state of live) if (state.visualReceipt === receipt) return state;
    return null;
  }

  function getCapture(receipt) {
    const state = visualOf(receipt);
    if (!state || state.failure || state.phase === 'reserving') return null;
    const { snapshot } = load();
    return snapshot?.highWaterMs >= state.stamp && live.has(state) ? state.capture : null;
  }

  const replayAuthority = {
    getCapture, matchBase: base => {
      const row = matched(base);
      return row?.disk.visualMayExist ? row.binding : null;
    },
  };
  const replay = createDevelopmentReplay({ indexedDB: ports ? indexedDB : undefined, authority: replayAuthority });

  function dropVisual(state) {
    if (!state?.lease) return;
    try { (state.visual ?? replay).revoke(state.lease); } catch { /* fail closed; stock path continues */ }
    state.lease = null;
    state.visualStatus = 'revoked';
  }

  function stop(state) {
    const recorder = state.recorder;
    state.recorder = null;
    return recorder?.stop();
  }

  function retire(state) {
    live.delete(state);
    if (state.lease) (state.visual ?? replay).revoke(state.lease);
    try { stop(state); } catch { /* Unavailable telemetry clock; there is no media to release. */ }
  }

  async function reserve(options) {
    if (!hasRecordingGrant(options)) return result('skipped');
    if (!ports) return result('unavailable');
    const exerciseId = ownValue(options, 'exerciseId') ?? 'free';
    const wantsVisual = ownValue(options, 'visualReplay') === true;
    if (!label(exerciseId)) return result('invalid');
    const recorder = new SessionRecorder({ MediaRecorderClass: null });
    try { recorder.start({ exerciseId }); }
    catch { retire({ recorder }); return result('unavailable'); }
    const baseId = recorder.sessionId;
    if (!validBaseId(baseId) || !Number.isFinite(recorder.startTimeMs)) { retire({ recorder }); return result('invalid'); }
    const stamp = stampOf(baseId);
    const state = { recorder, stamp, phase: 'reserving', lastTime: 0, frameUnits: 2 };
    live.add(state);

    const reservation = await exclusive(() => {
      if (!live.has(state)) return result('stale');
      const loaded = load();
      if (!loaded.snapshot) return loaded;
      const { highWaterMs, rows } = loaded.snapshot;
      if (stamp <= highWaterMs) return result('collision');
      if (rows.length >= MAX_ROWS) return result('full');
      const uuid = ports.uuid();
      if (!uuidV4(uuid)) return result('unavailable');
      const persisted = store(stamp, rows.map(row => row.disk));
      if (persisted.status !== 'written') return persisted;
      state.capture = Object.freeze({ baseId, captureId: token('cap', stamp, uuid) });
      return result('reserved');
    });
    if (!live.has(state)) return result('stale');
    if (reservation.status !== 'reserved') { retire(state); return reservation; }

    state.phase = 'recording';
    state.receipt = opaque();
    state.visualStatus = 'skipped';
    if (wantsVisual) {
      state.visual = createDevelopmentReplay({
        indexedDB: ports ? indexedDB : undefined, authority: replayAuthority,
      });
      state.visualReceipt = opaque();
      const started = state.visual.begin({ ...GRANT, receipt: state.visualReceipt });
      state.lease = started.lease;
      state.visualStatus = started.status;
    }
    privacy.remember(state.receipt, state.capture, wantsVisual);
    return { status: 'reserved', receipt: state.receipt, startTimeMs: recorder.startTimeMs, visualStatus: state.visualStatus };
  }

  function failFrame(state, failure) {
    state.failure = failure;
    if (state.lease) (state.visual ?? replay).revoke(state.lease);
    stop(state);
    return failure;
  }

  function recordFrame(receipt, input) {
    const state = liveOf(receipt);
    if (!state || state.phase !== 'recording') return 'stale';
    if (state.failure) return state.failure;
    if (state.collecting) return 'busy';
    const recorder = state.recorder;
    if (recorder.frames.length >= MAX_FRAMES) return failFrame(state, 'full');
    state.collecting = true;
    try {
      const landmarks = ownValue(input, 'landmarks');
      const angles = ownValue(input, 'angles');
      const rawAngles = ownValue(input, 'rawAngles');
      const timestampMs = ownValue(input, 'timestampMs');
      if (!input || typeof input !== 'object' || (Array.isArray(landmarks) && landmarks.length > MAX_LANDMARKS) ||
          [angles, rawAngles].some(map => map && typeof map === 'object' && Object.keys(map).length > ANGLE_KEYS.size) ||
          (timestampMs !== undefined && (!Number.isFinite(timestampMs) || timestampMs < 0))) return failFrame(state, 'invalid');
      recorder.recordFrame({ landmarks, angles, rawAngles, timestampMs, phase: ownValue(input, 'phase'),
        status: ownValue(input, 'status'), reps: ownValue(input, 'reps') });
      if (!live.has(state)) return 'stale';
      const frame = recorder.frames.at(-1);
      if (!frame || !validFrame(frame, state.lastTime)) return failFrame(state, 'invalid');
      state.frameUnits += JSON.stringify(frame).length + 1;
      if (state.frameUnits > MAX_BASE_UNITS) return failFrame(state, 'full');
      state.lastTime = frame.timeMs;
      return 'accepted';
    } catch { return live.has(state) ? failFrame(state, 'invalid') : 'stale'; }
    finally { state.collecting = false; }
  }

  function offerVisual(receipt, elapsedNowMs, produce) {
    const state = liveOf(receipt);
    if (!state || state.phase !== 'recording' || state.failure || !state.lease) return 'stale';
    return state.visual.offer(state.lease, elapsedNowMs, produce);
  }

  function commit(state, stopped) {
    if (state.failure) return result(state.failure);
    if (!stopped || stopped.id !== state.capture.baseId || stopped.hasVideo !== false || stopped.videoBlob !== null) {
      return result('invalid');
    }
    if (stopped.frameCount === 0) return result('empty');
    const { videoBlob, ...base } = stopped;
    if (!validBase(base)) return result('invalid');
    if (JSON.stringify(base).length > MAX_BASE_UNITS) return result('full');
    return exclusive(() => {
      if (!live.has(state)) return result('stale');
      const loaded = load();
      if (!loaded.snapshot) return loaded;
      const { highWaterMs, byId, rows } = loaded.snapshot;
      if (highWaterMs < state.stamp) return result('unverified');
      if (byId.has(base.id)) return result('collision');
      if (rows.length >= MAX_ROWS) return result('full');
      const uuid = ports.uuid();
      if (!uuidV4(uuid)) return result('unavailable');
      const inserted = { base, captureId: state.capture.captureId, baseVersion: token('ver', state.stamp, uuid),
        visualMayExist: !!state.lease };
      const next = [...rows.map(row => row.disk), inserted];
      next.sort((a, b) => stampOf(a.base.id) - stampOf(b.base.id));
      const persisted = store(highWaterMs, next);
      if (persisted.status !== 'written') return persisted;
      return { status: 'saved', baseRecord: brand(persisted.snapshot.byId.get(base.id)) };
    });
  }

  async function finalize(receipt) {
    const state = liveOf(receipt);
    if (!state || state.phase !== 'recording') return result('stale');
    if (state.collecting) return result('busy');
    // Close both app input routes now. The native finish alone retains the private
    // receipt until it can recheck the verified base through transaction completion.
    state.phase = 'finishing';
    try {
      const saving = Promise.resolve(commit(state, stop(state)));
      const finishing = state.lease
        ? state.visual.finish(state.lease, saving.then(outcome => outcome.baseRecord ?? null)).catch(() => 'unavailable')
        : state.visualStatus;
      state.finishing = Promise.all([saving, finishing]);
      const [saved, visualStatus] = await state.finishing;
      if (saved.status === 'saved' && !matched(saved.baseRecord)) return { status: 'unverified', visualStatus };
      return { ...saved, visualStatus };
    } catch { return { status: 'unavailable', visualStatus: 'unavailable' }; }
    finally { retire(state); }
  }

  function cancel(receipt) {
    if (receipt !== undefined) {
      const state = liveOf(receipt);
      if (!state) return 'stale';
      retire(state);
      return 'canceled';
    }
    if (!live.size) return 'stale';
    for (const state of [...live]) retire(state);
    return 'canceled';
  }

  function read(id) {
    if (!validBaseId(id)) return result('invalid');
    const loaded = load();
    if (!loaded.snapshot) return loaded;
    const row = loaded.snapshot.byId.get(id);
    return row ? { status: 'loaded', baseRecord: brand(row) } : result('missing');
  }

  function list() {
    const loaded = load();
    if (!loaded.snapshot) return loaded;
    const entries = loaded.snapshot.rows.map(({ disk: { base } }) => {
      const { frames, videoMimeType, ...summary } = base;
      return summary;
    }).reverse();
    return { status: 'loaded', entries };
  }

  async function remove(options) {
    if (!hasRecordingGrant(options) || ownValue(options, 'confirmed') !== true) return 'skipped';
    if (!ports) return 'unavailable';
    const baseRecord = ownValue(options, 'baseRecord');
    const row = brands.get(baseRecord);
    if (!row) return 'unbound';
    const removed = await exclusive(async () => {
      const before = load();
      if (!before.snapshot) return before;
      if (before.snapshot.byId.get(row.binding.baseId) !== row) return result('unbound');
      if (row.disk.visualMayExist) {
        // Only an exact, transaction-complete native removal can authorize dropping
        // a potentially linked base. A missing payload is fenced by the native tombstone.
        let cleanup;
        try { cleanup = await replay.delete({ ...GRANT, confirmed: true, baseRecord }); }
        catch { return result('cleanup-unavailable'); }
        if (cleanup !== 'removed') return result('cleanup-unavailable');
      }
      const after = load();
      if (!after.snapshot) return after;
      if (after.snapshot !== before.snapshot) return result('unverified');
      const persisted = store(after.snapshot.highWaterMs, after.snapshot.rows.filter(item => item !== row).map(item => item.disk));
      return persisted.status === 'written' ? result('removed') : persisted;
    });
    return removed.status;
  }

  function reportStatus(receipt) {
    try {
      if (!ports) return result('unavailable');
      return privacy.status(receipt);
    } catch { return result('unavailable'); }
  }

  function revokeVisual(selector) {
    try {
      if (!ports) return 'unavailable';
      const { status, record } = privacy.lookup(selector);
      if (status !== 'owned') return status;
      privacy.setConsent(record, false);
      dropVisual(liveForCapture(record));
      return 'revoked';
    } catch { return 'unavailable'; }
  }

  async function erase(selector) {
    try {
      if (!ports) return 'unavailable';
      const { status, record } = privacy.lookup(selector);
      if (status !== 'owned') return status;
      if (record.erased) return 'missing';
      const state = liveForCapture(record);
      if (state) {
        privacy.setConsent(record, false);
        dropVisual(state);
      }
      if (!visualDbAvailable()) return 'unavailable';
      if (state?.phase === 'recording') {
        privacy.markErased(record); // No visual persistence can have started.
        return 'removed';
      }
      let saved;
      if (state) {
        // Abort what is still pending, but do not acknowledge erasure until
        // any winning commit (or leftover staging) is removed separately.
        const completed = await Promise.resolve().then(() => state.finishing);
        saved = completed?.[0];
        if (record.erased) return 'missing';
      }
      const loaded = read(record.baseId);
      if (loaded.status !== 'loaded') return loaded.status === 'missing' ? 'missing' : 'unavailable';
      const row = matched(loaded.baseRecord);
      if (!row) return 'unbound';
      if (!sameCapture(row.binding, record)) return 'mismatch';
      const baseRecord = state ? saved?.baseRecord : loaded.baseRecord;
      if (state) {
        // The fresh read proves what is current, not what this capture saved.
        // Only the verified save's exact row can attest that no lease existed at insert.
        if (saved?.status !== 'saved' || brands.get(baseRecord) !== row) return 'unavailable';
        if (!row.disk.visualMayExist) {
          privacy.markErased(record);
          return 'removed';
        }
      }
      let cleanup;
      try { cleanup = await replay.delete({ ...GRANT, confirmed: true, baseRecord }); }
      catch { return 'unavailable'; }
      if (cleanup === 'removed') {
        privacy.markErased(record);
        return 'removed';
      }
      if (cleanup === 'missing' || cleanup === 'unbound') return 'missing';
      if (cleanup === 'mismatch') return 'mismatch';
      return 'unavailable';
    } catch { return 'unavailable'; }
  }

  return Object.freeze({ reserve, recordFrame, offerVisual, finalize, cancel, read, list, delete: remove,
    status: reportStatus, revoke: revokeVisual, erase,
    matchBase: base => matched(base)?.binding ?? null,
    replay: Object.freeze({ open: replay.open, seek: replay.seek, revoke: replay.revoke }),
  });
}
