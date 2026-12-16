import { SessionRecorder } from '../sessions/session-recorder.mjs';
import { TimelinePlayer } from '../sessions/timeline-player.mjs';
import { VideoStore } from '../sessions/video-store.mjs';
import { stripRawAngles } from '../sessions/offline-analysis.mjs';
import { MAX_VISUAL_FRAMES, MAX_VISUAL_PAYLOAD_BYTES, validBaseId } from './anatomy-session-store.mjs';
import { createStockBaseWitness, validCaptureId } from './dev-stock-visual-base.mjs';
import { createStockVisualDb, createStockVideoProbe } from './dev-stock-visual-db.mjs';
import { createStockVisualAuthority } from './dev-stock-visual-authority.mjs';
import { selectVisualFrame } from './select-visual-frame.mjs';
import { encodeVisualFrame, MAX_VISUAL_TIME_MS, ownValue } from './visual-frame.mjs';

const STOCK_LOCK = 'kinelab-motion-stock-visual-v1';
const CHANGES = 'kinelab-motion-stock-visual-retirement-v2';
const GRANT = Object.freeze({ consent: true, manualRecording: true });
const MAX_IN_FLIGHT = 20;
const handle = () => Object.freeze(Object.create(null));
const result = status => ({ status });
const validTime = ms => Number.isFinite(ms) && ms >= 0 && ms <= MAX_VISUAL_TIME_MS;
const noWork = (visualStatus = 'skipped', cleanupStatus = 'skipped') => ({ visualStatus, cleanupStatus });
const isRemoved = ({ status }) => status === 'removed' || status === 'missing';

/**
 * Unwired preview bridge. `cooperatingRealm:true` asserts an isolated origin
 * where all stock save/delete/clear writers use this protocol, even with consent
 * off. Inject the real same-context recorder, storage, IndexedDB, locks, crypto,
 * VideoStore, and optionally Window/onInvalidate. `coordinatingMedia:true`
 * additionally requires every association writer to use this bridge's
 * `saveVideo` and playback to use that context's same VideoStore (native keys
 * are shared; fallback memory is not). Without this boundary visuals stay off.
 * Do not bypass a failed fence in a qualified realm.
 *
 * `prepare({consent:true})` arms in memory only. A successful literal manual
 * `start` with its own literal consent queues durable enrollment in stock-writer
 * order. `visualReady` also requires same-id media proof and liveness. `offer`
 * never calls the producer
 * without it. `offer` takes an exact receipt and recorder-relative time.
 * `finish(receipt,{onEvict})` returns
 * untouched stock sessionData/Blob before optional `completion`; `authority-
 * unavailable` means stock was not written, not permission to bypass the fence.
 * `completion` separates visualStatus from cleanupStatus (clean/pending/skipped).
 *
 * `getSession` is ordinary, unbranded stock read. `select(id)` binds current
 * native generation for optional `open({consent:true,telemetryOnly:true,
 * baseRecord,player})` on the exact TimelinePlayer session with no video. Use
 * `seek(lease,player.playbackTimeMs)` and an app-owned render epoch. Video-driven,
 * memory-fallback and uncertain media associations do not release visual frames.
 * `erase({confirmed:true,baseRecord})` withdraws only the exact selected sidecar,
 * even with consent OFF. `deleteSession(id,{baseRecord})` optionally requires the
 * selected generation; the id-only call is the ordinary stock current-id action.
 * `clearSessions` cuts off earlier visual epochs, not ordinary late stock saves.
 * Delete/clear expose provisional `cleanupStatus:'pending'` in this realm;
 * only `completion` or `sweep()` can confirm applicable native cleanup. Sweep
 * does not certify stock deletion; quarantined rows need a verified delete or
 * clear. `revoke(receiptOrLease?)` is local; propagate shared consent separately.
 *
 * Real IDB completion is authoritative. Optional digest, payload, media probes
 * and physical cleanup do not hold the stock lock. A mandatory native catalog
 * journal fences stock mutations; interruptions may leave unpublished orphans.
 * A same-id media writer cannot cross the guarded capture or release point.
 * This is not cross-store atomicity, a mixed-build guarantee, or a defense
 * against arbitrary same-origin code. Storage/BroadcastChannel events only hide UI.
 */
export function createDevStockVisualReplay({ localPreview, cooperatingRealm, coordinatingMedia, recorder, storage,
  indexedDB, locks, crypto, videoStore, eventTarget, onInvalidate } = {}) {
  const realm = cooperatingRealm === true;
  const enabled = localPreview === true && realm;
  const base = createStockBaseWitness(storage);
  const makeId = () => crypto.randomUUID();
  const authority = createStockVisualAuthority(indexedDB, makeId);
  const payload = createStockVisualDb(indexedDB);
  const probeVideo = createStockVideoProbe(indexedDB);
  const captures = new Map(), selections = new WeakMap();
  let recording, view, armed, starting = false, disposed = false, channel;

  const native = () => realm && typeof locks?.request === 'function' && typeof indexedDB?.open === 'function' &&
    typeof crypto?.randomUUID === 'function';
  const visuals = () => enabled && !disposed && native() && typeof crypto?.subtle?.digest === 'function';
  async function withLock(name, work, { mode = 'exclusive', signal, ifAvailable = false } = {}) {
    if (!native()) return result('unavailable');
    let accepting = true, entered = false;
    try {
      return await locks.request(name, { mode, ...(signal ? { signal } : {}),
        ...(ifAvailable ? { ifAvailable: true } : {}) }, lock => {
        if (!lock && ifAvailable) return result('pending');
        if (!accepting || entered || lock?.name !== name || lock.mode !== mode) return result('unavailable');
        entered = true;
        return work();
      });
    } catch { return result(signal?.aborted ? 'stale' : 'unavailable'); }
    finally { accepting = false; }
  }
  const stockLock = (work, options) => withLock(STOCK_LOCK, work, options);
  const generationLock = (captureId, work, options) => withLock(`${STOCK_LOCK}:generation:${captureId}`, work, options);
  const mediaLock = (baseId, work, options) => withLock(`${STOCK_LOCK}:media:${baseId}`, work, options);
  const mediaPath = () => realm && coordinatingMedia === true && videoStore instanceof VideoStore;
  const nativeMediaPath = baseId => mediaPath() && videoStore.useMemoryFallback === false &&
    videoStore.memoryStore instanceof Map && !videoStore.memoryStore.has(baseId);

  // Call only inside the same-id gate. Its readonly transaction is ordered
  // after any earlier participating stock put, even though stock resolves the
  // writer on request success rather than transaction completion.
  async function noMedia(baseId, access) {
    if (!access.allow() || !nativeMediaPath(baseId)) return false;
    const { status } = await probeVideo(baseId, access);
    return (status === 'absent' || status === 'missing') && access.allow() && nativeMediaPath(baseId);
  }

  async function saveVideo(baseId, blob) {
    if (!mediaPath() || !validBaseId(baseId) || !blob) return false;
    return await mediaLock(baseId, async () => {
      notify(baseId);
      return videoStore.saveVideo(baseId, blob);
    }) === true;
  }

  async function digest(captureId, bytes) {
    const value = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${captureId}\0${bytes}`)));
    if (value.length !== 32) throw Error('Invalid stock visual digest');
    return Array.from(value, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function retireView(state = view) {
    if (!state || view !== state) return false;
    view = null;
    state.cancel.abort();
    state.query?.abort();
    try { onInvalidate?.(); } catch { /* The optional renderer is not stock state. */ }
    return true;
  }

  function retireCapture(state) {
    if (captures.get(state.receipt) !== state) return false;
    captures.delete(state.receipt);
    state.cancel.abort();
    state.frames.length = 0;
    if (state.phase === 'recording') state.releasePermit?.();
    return true;
  }

  function revoke(receiptOrLease) {
    let changed = receiptOrLease === undefined && !!armed;
    if (receiptOrLease === undefined) armed = undefined;
    for (const state of captures.values()) {
      if (receiptOrLease === undefined || state.receipt === receiptOrLease) changed = retireCapture(state) || changed;
    }
    if (view && (receiptOrLease === undefined || view.lease === receiptOrLease)) changed = retireView() || changed;
    return changed ? 'revoked' : 'stale';
  }

  function hint(message) {
    if (view && (message === '*' || message === view.ref.baseId)) retireView();
  }
  function notify(message) {
    hint(message);
    try { channel?.postMessage(message); } catch { /* Only a UI hint. */ }
  }
  function onStorage(event) {
    if (view && base.relevantEvent(event, view.ref.baseId)) retireView();
  }
  if (enabled) {
    eventTarget?.addEventListener('storage', onStorage);
    try {
      if (eventTarget?.BroadcastChannel) {
        channel = new eventTarget.BroadcastChannel(CHANGES);
        channel.onmessage = ({ data }) => hint(data);
      }
    } catch { /* Seeks still verify native state. */ }
  }

  async function prepare(options) {
    if (ownValue(options, 'consent') !== true) return result('skipped');
    if (!visuals()) return result('unavailable');
    if (!mediaPath()) return result('video-unproven');
    armed = handle();
    return result('ready');
  }

  const ownsRecorder = state => recorder.sessionId === state.baseId && recorder.startTimeMs === state.startTimeMs &&
    recorder.frames === state.stockFrames;
  const currentCapture = state => !!state?.cancel && captures.get(state.receipt) === state &&
    !state.cancel.signal.aborted && !disposed;

  function capturePermit(state) {
    const signal = state.cancel.signal;
    let ready;
    const verdict = new Promise(resolve => { ready = resolve; });
    const hold = new Promise(resolve => { state.releasePermit = resolve; });
    const allow = () => currentCapture(state) && state.phase === 'recording' && recorder.isRecording && ownsRecorder(state);
    const access = { signal, allow };
    // Request at REC, not after the asynchronous media check: a later clear
    // must advance this capture's epoch, rather than let it enroll after clear.
    const enrollment = stockLock(() => authority.arm({ create: true, access }), { signal });
    state.permitDone = enrollment.then(armedState => {
      if (!allow()) return result('stale');
      if (armedState.status !== 'ready') return armedState;
      state.epoch = armedState.epoch;
      // Liveness precedes a durable `bound` row and is held through completion.
      return generationLock(state.captureId, () => mediaLock(state.baseId, async () => {
        if (!await noMedia(state.baseId, access) || !allow()) return result('video-unproven');
        state.visualStatus = 'ready';
        ready('ready');
        await hold;
        return result('released');
      }, { mode: 'shared', ifAvailable: true }), { ifAvailable: true });
    }).then(outcome => {
      if (outcome.status === 'released') return;
      if (state.visualStatus === 'checking-media') state.visualStatus = !allow() ? 'stale' :
        outcome.status === 'pending' ? 'video-unproven' : outcome.status;
      ready(state.visualStatus);
    });
    return verdict;
  }

  function start(options) {
    if (starting) return result('busy');
    starting = true;
    try { return startOnce(options); }
    finally { starting = false; }
  }

  function startOnce(options) {
    const intent = armed;
    if (ownValue(options, 'manualRecording') !== true) return result('skipped');
    if (!(recorder instanceof SessionRecorder)) return result('unavailable');
    if (recording || recorder.isRecording) return result('busy');
    // Snapshot both own-data flags before crossing stock REC. Descriptor traps
    // and recorder callbacks may re-enter; never observe a grant after REC.
    const consent = localPreview === true && ownValue(options, 'consent') === true;
    const mediaStream = ownValue(options, 'mediaStream'), exerciseId = ownValue(options, 'exerciseId');
    if (recording || recorder.isRecording) return result('busy');
    const previousFrames = recorder.frames;
    try {
      recorder.start({ exerciseId, mediaStream });
      if (!recorder.isRecording || recorder.frames === previousFrames) return result('unavailable');
    } catch { return result('unavailable'); }
    const state = { receipt: handle(), baseId: recorder.sessionId, startTimeMs: recorder.startTimeMs,
      stockFrames: recorder.frames, phase: 'recording', visualStatus: 'skipped' };
    recording = state;
    if (consent) {
      state.visualStatus = 'unavailable';
      if (visuals() && Number.isFinite(state.startTimeMs) && state.startTimeMs >= 0 && validBaseId(state.baseId)) {
        if (mediaStream != null || recorder.isRecordingVideo || recorder.videoMimeType !== null || !nativeMediaPath(state.baseId)) {
          state.visualStatus = 'video-unproven';
        } else if (!intent || armed !== intent) state.visualStatus = 'unarmed';
        else if (captures.size >= MAX_IN_FLIGHT) state.visualStatus = 'full';
        else {
          try {
            const captureId = makeId();
            if (validCaptureId(captureId) && !disposed && armed === intent && recording === state &&
                recorder.isRecording && ownsRecorder(state)) {
              Object.assign(state, { captureId, cancel: new AbortController(), frames: [], visualStatus: 'checking-media' });
              captures.set(state.receipt, state);
              state.visualReady = capturePermit(state);
            }
          } catch { /* Stock has already started. */ }
        }
      }
    }
    retireView(); // Do not revoke a different, already-finishing capture.
    return { status: 'started', receipt: state.receipt, startTimeMs: state.startTimeMs, visualStatus: state.visualStatus,
      ...(state.visualReady && { visualReady: state.visualReady }) };
  }

  function offer(receipt, sourceNowMs, produce) {
    const state = captures.get(receipt);
    const willing = () => state?.visualStatus === 'ready' && state.phase === 'recording' && currentCapture(state) &&
      nativeMediaPath(state.baseId) && recorder.isRecording && !recorder.isRecordingVideo &&
      recorder.videoMimeType === null && ownsRecorder(state);
    if (!willing()) return 'stale';
    if (state.offering) return 'busy';
    if (typeof produce !== 'function' || !validTime(sourceNowMs)) return 'invalid';
    state.offering = true;
    try {
      const sample = produce();
      if (sample instanceof Promise) { void Promise.prototype.then.call(sample, undefined, () => {}); return 'invalid'; }
      const frame = encodeVisualFrame({ ...GRANT, timeMs: ownValue(sample, 'timeMs'), quality: ownValue(sample, 'quality'),
        rigTransforms: ownValue(sample, 'rigTransforms') }, sourceNowMs);
      if (!willing()) return 'stale';
      if (!frame || (state.frames.length && frame.timeMs <= state.frames.at(-1).timeMs)) return 'invalid';
      state.frames.push(frame);
      while (state.frames.length > MAX_VISUAL_FRAMES || JSON.stringify(state.frames).length > MAX_VISUAL_PAYLOAD_BYTES) state.frames.shift();
      return 'accepted';
    } catch { return 'invalid'; }
    finally { state.offering = false; }
  }

  async function stockMutate(operation, { clear, target, selected, state, candidateId } = {}) {
    if (!realm) return { status: 'completed', value: base.ordinary(operation), visualStatus: state?.visualStatus };
    const outcome = await stockLock(async () => {
      const access = selected ? { allow: () => base.matchesProof(selected.proof) } : undefined;
      const fence = await authority.begin({ clear, target, expect: selected?.ref }, access);
      if (fence.status === 'missing' && !selected) {
        // The catalog has no authoritative owners. Keep the stock lock through
        // the mutation: another participant cannot enroll until it completes.
        const observed = base.mutate(operation, { clear, target, candidateId, occupied: [] });
        return { status: 'completed', value: observed.value, evidencePending: observed.uncertain,
          visualStatus: state?.visualStatus === 'ready' ? 'stale' : state?.visualStatus };
      }
      if (fence.status !== 'fenced') return result(fence.status === 'stale' ? 'stale' : 'authority-unavailable');
      const observed = base.mutate(operation, { candidateId, clear, target, occupied: fence.indexedOwners });
      let visualStatus = state?.visualStatus, candidate;
      if (visualStatus === 'ready') {
        if (!currentCapture(state) || state.epoch !== fence.epoch) visualStatus = 'stale';
        else if (observed.value !== true) visualStatus = 'base-unsaved';
        else if (!observed.vacant || fence.occupied.includes(state.baseId)) visualStatus = 'collision';
        else if (!observed.proof || observed.uncertain) visualStatus = 'unverified';
        else if (!observed.proof.telemetryOnly || !nativeMediaPath(state.baseId)) visualStatus = 'video-unproven';
        else if (!state.frames.length) visualStatus = 'empty';
        else if (state.frames.at(-1).timeMs > observed.proof.durationMs) visualStatus = 'invalid';
        else candidate = state;
      }
      const catalog = await authority.end(fence, { ...observed, candidate });
      // If end fails, the already-committed journal denies all releases. A
      // later cooperating writer/sweep quarantines potentially affected owners.
      const reconciled = catalog.status === 'committed';
      return { status: 'completed', value: observed.value, proof: observed.proof,
        visualStatus: candidate && !catalog.binding ? (reconciled ? 'full' : 'unavailable') : visualStatus,
        binding: catalog.binding, retired: catalog.retired, quarantined: catalog.quarantined,
        evidencePending: observed.uncertain || catalog.quarantined?.some(ref => !target || ref.baseId === target),
        journalPending: !reconciled };
    });
    if (outcome.status === 'completed') {
      if (clear || outcome.journalPending) { armed = undefined; notify('*'); }
      else for (const refs of [outcome.retired, outcome.quarantined]) for (const ref of refs ?? []) notify(ref.baseId);
    }
    return outcome.status === 'unavailable' ? result('authority-unavailable') : outcome;
  }

  async function persist(state, { proof, binding }) {
    const signal = state.cancel.signal;
    // Both exact-generation liveness and the same-id media gate were acquired
    // before the first sample; completion releases them, not this function.
    let row, added = false, failure = 'stale';
    const allow = () => currentCapture(state) && nativeMediaPath(binding.baseId) && base.matchesProof(proof);
    const access = { signal, allow };
    try {
      if (allow()) {
        const baseDigest = await digest(binding.captureId, proof.raw); // No stock writer lock.
        if (allow()) {
          const stage = await stockLock(() => authority.stage(binding, baseDigest, access), { signal });
          failure = stage.status;
          if (stage.status === 'pending' && allow()) {
            row = { captureId: binding.captureId, baseId: binding.baseId, baseDigest, framesJson: JSON.stringify(state.frames) };
            const outcome = await payload.add(row, access); // Independent DB and lock lane.
            added = outcome.status === 'saved';
            failure = outcome.status;
            if (added && allow()) {
              const commit = await stockLock(() => authority.confirm(binding, baseDigest, access), { signal });
              if (commit.status === 'confirmed' && allow()) return { status: 'saved' };
              failure = commit.status;
            }
          }
        }
      }
    } catch { failure = 'unavailable'; }
    // Never touch payload before the authoritative withdrawal is confirmed.
    const withdrawal = await stockLock(() => authority.withdraw(binding));
    const gone = ['withdrawn', 'gone', 'missing'].includes(withdrawal.status);
    const cleaned = gone && (!added || isRemoved(await payload.remove(row)));
    return { status: allow() && failure !== 'saved' && failure !== 'confirmed' ? failure : 'stale', pending: !cleaned };
  }

  async function cleanOne(ref, recover) {
    const outcome = await generationLock(ref.captureId, async () => {
      const found = await payload.metadata(ref.captureId);
      if (found.status !== 'loaded' && found.status !== 'missing') return result('pending');
      const row = found.row;
      if (row && (row.baseId !== ref.baseId || (ref.baseDigest && row.baseDigest !== ref.baseDigest))) return result('pending');
      const owner = await authority.reconcile(ref, row, recover);
      if (owner.status === 'keep') return result('clean');
      if (owner.status !== 'orphan' && owner.status !== 'missing') return result('pending');
      return result(!row || isRemoved(await payload.remove(row)) ? 'clean' : 'pending');
    }, { ifAvailable: true });
    return outcome.status === 'clean';
  }

  async function cleanScope(targets, scope) {
    const work = new Map(targets.map(ref => [ref.captureId, ref]));
    let clean = true;
    if (scope) {
      const [catalog, rows] = await Promise.all([authority.catalog(), payload.list()]);
      if (!['loaded', 'missing'].includes(catalog.status) || catalog.state?.journal ||
          !['loaded', 'missing'].includes(rows.status)) return 'pending';
      const relevant = ref => scope === '*' || ref.baseId === scope;
      const active = new Map((catalog.state?.active ?? []).map(ref => [ref.captureId, ref]));
      const listed = new Set();
      for (const row of rows.rows ?? []) {
        listed.add(row.captureId);
        if (!relevant(row)) continue;
        const owner = active.get(row.captureId);
        if (!work.has(row.captureId) &&
            (!owner || owner.baseId !== row.baseId || owner.phase !== 'confirmed' || owner.baseDigest !== row.baseDigest)) {
          work.set(row.captureId, row);
        }
      }
      for (const ref of catalog.state?.retired ?? []) {
        if (relevant(ref) && !work.has(ref.captureId)) work.set(ref.captureId, ref);
      }
      for (const ref of active.values()) {
        if (relevant(ref) && !listed.has(ref.captureId)) work.set(ref.captureId, ref);
      }
      clean = base.removeOldMarkers(scope === '*' ? undefined : new Set([scope]));
    }
    for (const ref of work.values()) if (!(await cleanOne(ref, !!scope))) clean = false;
    return clean ? 'clean' : 'pending';
  }

  async function completion(outcome, state, scope) {
    if (outcome.status !== 'completed') {
      if (state) retireCapture(state);
      state?.releasePermit?.();
      return noWork(outcome.status, realm ? 'pending' : 'skipped');
    }
    const retired = outcome.retired ?? [];
    const verifiedScope = !outcome.evidencePending && outcome.value === true ? scope : undefined;
    const cleanup = async () => outcome.journalPending ? 'pending' : realm && (verifiedScope || retired.length)
      ? cleanScope(retired, verifiedScope) : 'skipped';
    const cleaning = cleanup().catch(() => 'pending');
    let visualStatus = outcome.visualStatus ?? 'skipped', pending = false;
    try {
      if (state && outcome.value !== true) visualStatus = 'base-unsaved';
      else if (state && outcome.binding) ({ status: visualStatus, pending } = await persist(state, outcome));
    } catch { visualStatus = 'unavailable'; pending = true; }
    finally {
      if (state) retireCapture(state);
      state?.releasePermit?.();
      await state?.permitDone;
    }
    const cleanupStatus = await cleaning;
    return { visualStatus, cleanupStatus: pending || outcome.evidencePending || (realm && scope && !verifiedScope)
      ? 'pending' : cleanupStatus };
  }

  async function finish(receipt, options) {
    const state = recording;
    if (!state || receipt !== state.receipt || state.phase !== 'recording' || !recorder.isRecording || !ownsRecorder(state)) {
      return { status: 'stale', completion: Promise.resolve(noWork('stale')) };
    }
    state.phase = 'finishing';
    if (state.visualStatus === 'checking-media') {
      state.visualStatus = 'video-unproven';
      retireCapture(state); // Stop never waits for optional media proof.
      state.releasePermit?.();
    }
    try {
      const sessionData = await recorder.stop();
      if (!sessionData?.frameCount) {
        retireCapture(state);
        state.releasePermit?.();
        return { status: 'empty', sessionData, completion: Promise.resolve(noWork('empty')) };
      }
      if (sessionData.id !== state.baseId || sessionData.frames !== state.stockFrames || !ownsRecorder(state)) retireCapture(state);
      if (state.visualStatus === 'ready' && (sessionData.hasVideo !== false || sessionData.videoBlob !== null || sessionData.videoMimeType !== null)) {
        state.visualStatus = 'video-unproven';
        retireCapture(state);
        state.releasePermit?.();
      }
      const onEvict = ownValue(options, 'onEvict');
      const outcome = await stockMutate(stock => stock.saveSession(sessionData, { compact: stripRawAngles, onEvict }),
        { candidateId: sessionData.id, state });
      const status = outcome.status === 'completed' ? (outcome.value === true ? 'saved' : 'base-unsaved') : outcome.status;
      return { status, sessionData, completion: completion(outcome, state) };
    } catch {
      retireCapture(state);
      state.releasePermit?.();
      return { status: 'base-unsaved', completion: Promise.resolve(noWork('base-unsaved')) };
    } finally {
      state.stockFrames = null;
      if (recording === state) recording = null;
    }
  }

  async function select(id) {
    if (realm && validBaseId(id)) {
      const chosen = await stockLock(async () => {
        const current = await authority.current(id);
        const observed = current.status === 'confirmed' && base.selection(id);
        if (!observed) return result('unbound');
        selections.set(observed.record, { ref: current.ref, proof: observed.proof });
        return { status: 'selected', baseRecord: observed.record };
      });
      if (chosen.status === 'selected') return chosen;
    }
    return { status: 'unbound', baseRecord: base.getSession(id) };
  }

  function telemetry(state) {
    return state.proof.telemetryOnly && state.player instanceof TimelinePlayer && state.player.session === state.baseRecord &&
      state.player.videoEl === null && nativeMediaPath(state.ref.baseId);
  }

  function visualRead(state, signal, current) {
    return new Promise(resolve => {
      async function read() {
        const allow = () => !signal.aborted && current() && telemetry(state);
        if (!allow()) return result('video-unproven');
        const access = { signal, allow };
        const outcome = await payload.read(state.ref, access);
        if (outcome.status !== 'loaded') return outcome;
        if (outcome.frames.at(-1).timeMs > state.proof.durationMs) return result('invalid');
        return mediaLock(state.ref.baseId, async () => {
          if (!await noMedia(state.ref.baseId, access)) return result('video-unproven');
          const release = { signal, allow: () => allow() && base.matchesProof(state.proof) };
          return stockLock(async () => {
            const confirmed = await authority.release(state.ref, release);
            if (!release.allow() || confirmed.status !== 'confirmed') return result('stale');
            // Deliver under both gates, not after locks.request returns. A
            // queued same-id writer cannot associate media before release.
            resolve(outcome);
          }, { signal });
        }, { mode: 'shared', signal });
      }
      void read().then(resolve, () => resolve(result('unavailable')));
    });
  }

  async function open(options) {
    retireView();
    if (ownValue(options, 'consent') !== true) return result('skipped');
    const baseRecord = ownValue(options, 'baseRecord');
    const pinned = selections.get(baseRecord);
    if (!pinned || !base.matchesProof(pinned.proof)) return result('unbound');
    if (!visuals()) return result('unavailable');
    const state = { ...pinned, baseRecord, player: ownValue(options, 'player'), lease: handle(), cancel: new AbortController() };
    if (ownValue(options, 'telemetryOnly') !== true || !telemetry(state)) return result('video-unproven');
    view = state;
    try {
      if (await digest(state.ref.captureId, state.proof.raw) !== state.ref.baseDigest) {
        retireView(state); return result('mismatch');
      }
      const outcome = await visualRead(state, state.cancel.signal, () => view === state);
      if (view !== state || state.cancel.signal.aborted) return result('stale');
      if (outcome.status !== 'loaded') { retireView(state); return result(outcome.status); }
      state.playing = true;
      return { status: 'loaded', lease: state.lease };
    } catch { retireView(state); return result('unavailable'); }
  }

  async function seek(lease, timeMs) {
    const state = view;
    if (!state?.playing || state.lease !== lease) return null;
    state.query?.abort();
    state.query = null;
    if (!validTime(timeMs) || timeMs > state.proof.durationMs) return null;
    const query = new AbortController();
    state.query = query;
    const current = () => view === state && state.query === query && !state.cancel.signal.aborted;
    const outcome = await visualRead(state, query.signal, current);
    if (!current()) return null;
    state.query = null;
    if (outcome.status !== 'loaded') { retireView(state); return null; }
    return selectVisualFrame(outcome.frames, timeMs);
  }

  async function exactSelection(baseRecord) {
    const selected = selections.get(baseRecord);
    if (!selected || !base.matchesProof(selected.proof)) return null;
    try {
      return await digest(selected.ref.captureId, selected.proof.raw) === selected.ref.baseDigest ? selected : null;
    } catch { return null; }
  }

  async function erase(options) {
    if (ownValue(options, 'confirmed') !== true) return 'skipped';
    const selected = await exactSelection(ownValue(options, 'baseRecord'));
    if (!selected) return 'unbound';
    const { ref, proof } = selected;
    const access = { allow: () => base.matchesProof(proof) };
    const withdrawal = await stockLock(() => authority.withdraw(ref, { publishedOnly: true, access }));
    if (withdrawal.status === 'gone' || withdrawal.status === 'stale') return 'unbound';
    if (withdrawal.status !== 'withdrawn') return 'pending';
    notify(ref.baseId);
    return await cleanOne(ref, false) ? 'removed' : 'pending';
  }

  async function deleteSession(id, options) {
    const exact = ownValue(options, 'baseRecord');
    const selected = exact === undefined ? undefined : await exactSelection(exact);
    if (exact !== undefined && selected?.ref.baseId !== id) return { status: 'stale', completion: Promise.resolve(noWork('stale')) };
    const outcome = await stockMutate(stock => stock.deleteSession(id), { target: id, selected });
    return { status: outcome.status === 'completed' ? (outcome.value ? 'removed' : 'unavailable') : outcome.status,
      cleanupStatus: realm && validBaseId(id) ? 'pending' : 'skipped',
      completion: completion(outcome, undefined, validBaseId(id) ? id : undefined) };
  }

  async function clearSessions() {
    const outcome = await stockMutate(stock => { stock.clearAll(); return base.cleared(); }, { clear: true });
    return { status: outcome.status === 'completed' ? (outcome.value ? 'removed' : 'unavailable') : outcome.status,
      cleanupStatus: realm ? 'pending' : 'skipped',
      completion: completion(outcome, undefined, '*') };
  }

  async function sweep() {
    if (!native()) return 'unavailable';
    const armedState = await stockLock(() => authority.arm());
    if (armedState.status !== 'ready' && armedState.status !== 'missing') return 'pending';
    return cleanScope([], '*');
  }

  function dispose() {
    disposed = true;
    revoke();
    if (enabled) eventTarget?.removeEventListener('storage', onStorage);
    channel?.close();
  }

  return Object.freeze({ prepare, start, offer, finish, getIndex: base.getIndex, getSession: base.getSession, select,
    open, seek, revoke, erase, deleteSession, clearSessions, sweep, saveVideo, dispose });
}
