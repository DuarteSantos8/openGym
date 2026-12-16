import {
  accessAllowed, decodeVisualPayload, readReplayBinding, sameReplayBinding, VISUAL_REPLAY_NAMESPACE,
} from './anatomy-session-store.mjs';
import { ownValue } from './visual-frame.mjs';

const DB_NAME = 'kinelab_motion_visual_replay_v1';
const DB_VERSION = 1;
const STORE = 'sidecars';
const BASE_INDEX = 'by_base_id';
const CONTESTED = 'contested_keys';
const cleanupAccess = Object.freeze({ consent: true, manualRecording: true, allow: () => true });
const hasPayload = state => state === 'staged' || state === 'confirmed' || state === 'ready';

function record(binding, state, framesJson) {
  const row = { namespace: VISUAL_REPLAY_NAMESPACE, baseId: binding.baseId,
    captureId: binding.captureId, baseVersion: binding.baseVersion, state };
  if (hasPayload(state)) row.framesJson = framesJson;
  return row;
}

function readRow(row) {
  if (!row || Object.getPrototypeOf(row) !== Object.prototype ||
      ownValue(row, 'namespace') !== VISUAL_REPLAY_NAMESPACE) return null;
  const binding = readReplayBinding(row);
  const state = ownValue(row, 'state');
  const framesJson = ownValue(row, 'framesJson');
  if (!binding) return null;
  const size = Reflect.ownKeys(row).length;
  if (hasPayload(state) && size === 6 && typeof framesJson === 'string') return { ...binding, state, framesJson };
  if ((state === 'deleted' || state === 'collision') && size === 5) return { ...binding, state };
  return null;
}

function connect(factory, access) {
  return new Promise(resolve => {
    let settled = false;
    const signal = access.signal;
    const onAbort = () => settle(null);
    function settle(connection) {
      if (settled) { connection?.close(); return; }
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      resolve(connection);
    }
    if (!accessAllowed(access)) { settle(null); return; }
    try {
      const request = factory.open(DB_NAME, DB_VERSION);
      signal?.addEventListener('abort', onAbort, { once: true });
      request.onblocked = request.onerror = () => settle(null);
      request.onupgradeneeded = event => {
        try {
          if (settled || !accessAllowed(access) || event.oldVersion !== 0 ||
              event.newVersion !== DB_VERSION || request.result.objectStoreNames.length !== 0) {
            request.transaction.abort();
            return;
          }
          const store = request.result.createObjectStore(STORE, { keyPath: 'captureId' });
          store.createIndex(BASE_INDEX, 'baseId', { unique: true });
          request.result.createObjectStore(CONTESTED);
        } catch {
          try { request.transaction.abort(); } catch { /* no usable schema */ }
          settle(null);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (settled || !accessAllowed(access)) { db.close(); settle(null); return; }
        db.onversionchange = () => db.close();
        settle(db);
      };
      if (signal?.aborted) settle(null);
    } catch {
      settle(null);
    }
  });
}

function runTransaction(db, binding, mode, access, execute) {
  return new Promise(resolve => {
    let tx;
    let result = { status: 'unavailable' };
    let failure = 'unavailable';
    const signal = access.signal;
    const onAbort = () => abort('stale');
    function abort(status) {
      failure = status;
      try { tx.abort(); } catch { /* native commit may already have won; see oncomplete */ }
    }
    function finish(value) {
      signal?.removeEventListener('abort', onAbort);
      resolve(value);
    }
    function watch(request, next = () => {}) {
      request.onsuccess = () => {
        if (!accessAllowed(access)) { abort('stale'); return; }
        try { next(request.result); } catch { abort('unavailable'); }
      };
      // Leave request errors uncanceled, so IndexedDB aborts the entire transaction.
    }
    try {
      if (!accessAllowed(access)) { finish({ status: 'stale' }); return; }
      if (db.version !== DB_VERSION || db.objectStoreNames.length !== 2 ||
          !db.objectStoreNames.contains(STORE) || !db.objectStoreNames.contains(CONTESTED)) {
        finish(result); return;
      }
      tx = db.transaction([STORE, CONTESTED], mode);
      // Only completion acknowledges committed staging, confirmation or deletion.
      tx.oncomplete = () => finish(result);
      tx.onabort = () => finish({ status: accessAllowed(access) ? failure : 'stale' });
      signal?.addEventListener('abort', onAbort, { once: true });
      const store = tx.objectStore(STORE);
      const index = store.index(BASE_INDEX);
      const contested = tx.objectStore(CONTESTED);
      if (store.keyPath !== 'captureId' || store.autoIncrement || index.keyPath !== 'baseId' ||
          index.unique !== true || index.multiEntry || contested.keyPath !== null ||
          contested.autoIncrement) { abort('unavailable'); return; }
      if (!accessAllowed(access)) { abort('stale'); return; }
      // Requests and any follow-up mutations stay within this one native transaction.
      const captureKey = ['capture', binding.captureId];
      const baseKey = ['base', binding.baseId];
      const reads = [store.get(binding.captureId), index.get(binding.baseId), contested.get(captureKey), contested.get(baseKey)];
      const values = [];
      let remaining = reads.length;
      reads.forEach((request, i) => watch(request, value => {
        values[i] = value;
        if (--remaining !== 0) return;
        const [rawCapture, rawBase, captureBlock, baseBlock] = values;
        const atCapture = readRow(rawCapture);
        const atBase = readRow(rawBase);
        if ((rawCapture !== undefined && atCapture?.captureId !== binding.captureId) ||
            (rawBase !== undefined && atBase?.baseId !== binding.baseId) ||
            (captureBlock !== undefined && captureBlock !== true) || (baseBlock !== undefined && baseBlock !== true)) {
          result = { status: 'invalid' };
          return;
        }
        const exact = sameReplayBinding(binding, atCapture) && sameReplayBinding(binding, atBase) &&
          atCapture.state === atBase.state && atCapture.framesJson === atBase.framesJson;
        const vacant = !atCapture && !atBase;
        // Only add absent entries. Replace known rows for confirmation or tombstoning.
        result = execute({ atCapture, atBase, exact, vacant, blocked: captureBlock || baseBlock,
          add: row => watch(store.add(row)), replace: row => watch(store.put(row)),
          approve: row => watch(store.put(row), () => {
            // This is the final request, after watch rechecked capture, base version
            // and lease. Revoke can still abort until commit wins. No readiness
            // or 'saved' acknowledgment comes from this request alone.
            result = { status: 'saved' };
          }),
          contest() {
            if (captureBlock !== true) watch(contested.add(true, captureKey));
            if (baseBlock !== true) watch(contested.add(true, baseKey));
          } });
      }));
    } catch {
      if (tx) abort('unavailable');
      else finish(result);
    }
  });
}

/** Local, v1-only IDBFactory adapter. No global lookup, memory fallback or legacy stores. */
export function createDevVisualDb({ indexedDB } = {}) {
  function available() {
    try { return typeof indexedDB?.open === 'function'; } catch { return false; }
  }

  async function transact(input, mode, access, execute) {
    if (!accessAllowed(access)) return { status: 'stale' };
    const binding = readReplayBinding(input);
    if (!binding) return { status: 'invalid' };
    if (!available()) return { status: 'unavailable' };
    const db = await connect(indexedDB, access);
    if (!db) return { status: accessAllowed(access) ? 'unavailable' : 'stale' };
    try {
      return await runTransaction(db, binding, mode, access, rows => execute(binding, rows));
    } finally { db.close(); }
  }

  return Object.freeze({
    available,
    async claim(input, framesJson, access) {
      if (!accessAllowed(access)) return 'stale';
      const binding = readReplayBinding(input);
      if (!binding || !decodeVisualPayload(framesJson)) return 'invalid';
      const { status } = await transact(binding, 'readwrite', access, (identity, rows) => {
        if (rows.vacant && !rows.blocked) {
          rows.add(record(identity, 'staged', framesJson));
          return { status: 'staged' };
        }
        if (rows.exact && rows.atCapture.state === 'deleted' && !rows.blocked) return { status: 'removed' };
        // Burn every occupied side of a collision, in this same transaction;
        // never replace either occupant with the contender or adopt an old key.
        // Also burn the contender's axes, including any which were vacant.
        rows.contest();
        const occupied = new Map([rows.atCapture, rows.atBase].filter(Boolean).map(row => [row.captureId, row]));
        for (const row of occupied.values()) {
          if (row.state !== 'collision') rows.replace(record(row, 'collision'));
        }
        return { status: 'collision' };
      });
      if (status !== 'staged') return accessAllowed(access) ? status : 'stale';

      // Only this invocation observed its successful stage. Its exact, non-reusable
      // binding and bytes stay private; there is no resume, adoption or promotion on read.
      const ourStage = rows => rows.exact && rows.atCapture.state === 'staged' && rows.atCapture.framesJson === framesJson;
      const confirmed = await transact(binding, 'readwrite', access, (identity, rows) => {
        if (rows.blocked || (rows.exact && rows.atCapture.state === 'collision')) return { status: 'collision' };
        if (rows.exact && rows.atCapture.state === 'deleted') return { status: 'removed' };
        if (!ourStage(rows)) return { status: rows.vacant ? 'missing' : 'mismatch' };
        rows.approve(record(identity, 'confirmed', framesJson));
        return { status: 'unavailable' }; // The guarded final request sets the outcome.
      });
      if (confirmed.status === 'saved') return 'saved';

      // This internal capability only removes this still-staged payload. It cannot
      // authorize viewing, touch an approved row, or tombstone a slot that's absent.
      const cleanup = await transact(binding, 'readwrite', cleanupAccess, (identity, rows) => {
        if (rows.vacant) return { status: 'removed' };
        if (!ourStage(rows)) return { status: 'mismatch' };
        rows.replace(record(identity, 'deleted'));
        return { status: 'removed' };
      });
      if (cleanup.status !== 'removed' && cleanup.status !== 'mismatch') return 'cleanup-unavailable';
      return accessAllowed(access) ? confirmed.status : 'stale';
    },
    read: (binding, access) => transact(binding, 'readonly', access, (_identity, rows) => {
      if (rows.blocked) return { status: 'collision' };
      if (rows.vacant) return { status: 'missing' };
      if (!rows.exact) return { status: 'mismatch' };
      if (rows.atCapture.state === 'collision') return { status: 'collision' };
      if (rows.atCapture.state === 'deleted') return { status: 'missing' };
      // 'ready' is the old single-phase state: deletable, but not evidence of approval.
      if (rows.atCapture.state !== 'confirmed') return { status: 'unconfirmed' };
      return { status: 'loaded', framesJson: rows.atCapture.framesJson };
    }),
    async remove(binding, access) {
      const { status } = await transact(binding, 'readwrite', access, (identity, rows) => {
        if (rows.vacant) {
          if (rows.blocked) return { status: 'collision' };
          // For an explicit removal, fence a late writer even before it claims an address.
          rows.add(record(identity, 'deleted'));
        } else if (!rows.exact) return { status: 'mismatch' };
        else if (hasPayload(rows.atCapture.state)) rows.replace(record(identity, 'deleted'));
        return { status: 'removed' };
      });
      return status;
    },
  });
}
