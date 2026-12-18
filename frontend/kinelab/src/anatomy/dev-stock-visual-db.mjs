import { decodeVisualPayload, validBaseId } from './anatomy-session-store.mjs';
import { validCaptureId } from './dev-stock-visual-base.mjs';

const CAPACITY = 20; // Bound orphaned rows, too; never evict another recording's payload for space.
// Allow a multi-second grace period for transient storage stalls, but don't
// hold the caller's lock indefinitely for discovery. Five seconds per check is
// a local availability safeguard, not a performance threshold or a deadline
// for an already-started schema or data write.
const DISCOVERY_WAIT_MS = 5_000;
const status = value => ({ status: value });
const failure = error => error?.name === 'QuotaExceededError' ? 'quota' : 'unavailable';
export const validDigest = value => typeof value === 'string' && value.length === 64 && /^[0-9a-f]{64}$/u.test(value);

function identity(row) {
  return !!row && validBaseId(row.baseId) && validCaptureId(row.captureId);
}

function validRow(row) {
  return identity(row) && Object.getPrototypeOf(row) === Object.prototype && Object.keys(row).length === 4 &&
    validDigest(row.baseDigest) && typeof row.framesJson === 'string';
}

const coordinates = ({ baseId, captureId, baseDigest }) => ({ baseId, captureId, baseDigest });

function matches(row, expected) {
  return validRow(row) && row.baseId === expected.baseId && row.captureId === expected.captureId &&
    row.baseDigest === expected.baseDigest;
}

function allowed(access) {
  try { return !access?.signal?.aborted && (!access?.allow || access.allow() === true); }
  catch { return false; }
}

// A successful native listing proves absence without opening a DB. A missing,
// rejected or malformed listing permits a non-creating probe; silence does not.
// Authority writers hold the origin-wide stock lock across this check and the
// stock mutation or enrollment. The upgrade guard still rejects a raced miss.
function presence(factory, name, access) {
  if (!allowed(access)) return 'stale';
  return new Promise(resolve => {
    let settled = false;
    const signal = access?.signal;
    const abort = () => finish('stale');
    const timer = setTimeout(() => finish(allowed(access) ? 'unavailable' : 'stale'), DISCOVERY_WAIT_MS);
    function finish(outcome) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      resolve(outcome);
    }
    signal?.addEventListener('abort', abort, { once: true });
    async function list() {
      if (!allowed(access)) return 'stale';
      const databases = await factory.databases();
      if (settled || !allowed(access)) return 'stale';
      if (!Array.isArray(databases)) return 'probe';
      let found = false;
      // Check every slot before using the listing as evidence. Array.every()
      // skips holes, so an incomplete listing could look like an empty one.
      for (let i = 0; i < databases.length; i++) {
        if (!Object.hasOwn(databases, i)) return 'probe';
        const db = databases[i];
        const dbName = db?.name, version = db?.version;
        if (typeof dbName !== 'string' || !Number.isSafeInteger(version) || version <= 0) return 'probe';
        if (dbName === name) found = true;
      }
      return found ? 'present' : 'missing';
    }
    void list().then(finish, () => finish('probe'));
  });
}

function connect(factory, schema, create, access) {
  return new Promise(resolve => {
    let settled = false, schemaWriteStarted = false, timer, upgradeFailure;
    let rejectedMissing = false, missingAbort = false;
    const finish = (value, db) => {
      if (settled) { db?.close(); return; }
      settled = true;
      clearTimeout(timer);
      access?.signal?.removeEventListener('abort', onAbort);
      resolve({ status: value, db });
    };
    const onAbort = () => { if (!schemaWriteStarted) finish('stale'); };
    try {
      if (!allowed(access)) return finish('stale');
      const request = factory.open(schema.name, 1);
      request.onblocked = () => { if (!schemaWriteStarted) finish('unavailable'); };
      request.onerror = event => {
        if (settled) return;
        if (!allowed(access)) return finish('stale');
        // A request AbortError on its own proves nothing about existence.
        if (event?.isTrusted && event.target === request && rejectedMissing && missingAbort &&
            request.error?.name === 'AbortError' && !upgradeFailure) return finish('raced-miss');
        finish(upgradeFailure ?? failure(request.error));
      };
      // IDBOpenDBRequest cannot be canceled. Keep the guards installed after
      // caller retirement to abort a late upgrade or close a late connection.
      request.onupgradeneeded = event => {
        try {
          const tx = request.transaction;
          const mayUpgrade = !settled && allowed(access);
          if (!mayUpgrade || settled) {
            tx.abort();
          } else if (!create && event.isTrusted && event.target === request &&
              event.oldVersion === 0 && event.newVersion === 1 && tx.mode === 'versionchange') {
            tx.addEventListener('abort', abort => {
              missingAbort = abort.isTrusted && abort.target === tx && tx.error === null;
            }, { once: true });
            tx.abort();
            rejectedMissing = true;
          } else if (!create || event.oldVersion !== 0) {
            tx.abort();
          } else {
            request.result.createObjectStore(schema.store, { keyPath: schema.keyPath });
            // Schema creation is already in-flight. Only the native open
            // success/error after the versionchange transaction can settle it.
            schemaWriteStarted = true;
            clearTimeout(timer);
          }
        } catch (error) {
          upgradeFailure = failure(error);
          try { request.transaction.abort(); } catch { /* Already inactive. */ }
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (settled || !allowed(access)) { db.close(); finish('stale'); return; }
        db.onversionchange = () => db.close();
        finish('opened', db);
      };
      timer = setTimeout(() => finish(allowed(access) ? 'unavailable' : 'stale'), DISCOVERY_WAIT_MS);
      access?.signal?.addEventListener('abort', onAbort, { once: true });
      if (!allowed(access)) onAbort();
    } catch (error) { finish(failure(error)); }
  });
}

function transaction(db, schema, mode, access, fn) {
  return new Promise(resolve => {
    let tx, outcome = status('unavailable'), failed = 'unavailable';
    const finish = value => {
      access?.signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const abort = cause => {
      failed = cause;
      try { tx.abort(); } catch { /* A native commit can already have won. */ }
    };
    const onAbort = () => abort('stale');
    function watch(request, next) {
      request.onsuccess = () => {
        if (!allowed(access)) return abort('stale');
        try { next(request.result); } catch (error) { abort(failure(error)); }
      };
      // Uncanceled request errors cause the native transaction to abort.
    }
    try {
      if (!allowed(access)) return finish(status('stale'));
      if (db.version !== 1 || db.objectStoreNames.length !== 1 || !db.objectStoreNames.contains(schema.store)) {
        return finish(outcome);
      }
      tx = mode === 'readwrite' ? db.transaction(schema.store, mode, { durability: 'strict' }) : db.transaction(schema.store, mode);
      tx.oncomplete = () => finish(outcome); // Request success is not commit.
      tx.onerror = event => { failed = failure(event.target.error); };
      tx.onabort = () => finish(status(allowed(access) ? (tx.error ? failure(tx.error) : failed) : 'stale'));
      access?.signal?.addEventListener('abort', onAbort, { once: true });
      const store = tx.objectStore(schema.store);
      if (store.keyPath !== schema.keyPath || store.autoIncrement || store.indexNames.length !== 0) return abort('unavailable');
      if (!allowed(access)) return abort('stale');
      fn(store, watch, value => { outcome = value; });
    } catch (error) {
      if (tx) abort(failure(error));
      else finish(status(failure(error)));
    }
  });
}

export function createVisualNativeStore(factory, schema) {
  return async function run(mode, create, access, fn) {
    if (typeof factory?.open !== 'function') return status('unavailable');
    const existing = await presence(factory, schema.name, access);
    let connection;
    if (existing === 'probe') {
      // Listing missing, rejected or malformed (owner decision D-1, option B1):
      // one non-creating probe open. It either returns the existing store,
      // which is then fenced as usual, or a trusted v0 upgrade that this call
      // aborted. That establishes absence without committing a logical DB or
      // application data; the browser can retain internal metadata. Anything else
      // (blocked, failed, stale, wrong version) stays fail-closed. Only a
      // create after a proven miss opens a second time.
      connection = await connect(factory, schema, false, access);
      if (connection.status === 'raced-miss') {
        if (!create) return status('missing');
        connection = await connect(factory, schema, true, access);
      }
      if (!connection.db) return status(connection.status === 'raced-miss' ? 'unavailable' : connection.status);
    } else {
      if (existing !== 'present' && !(create && existing === 'missing')) return status(existing);
      connection = await connect(factory, schema, create, access);
    }
    if (connection.status === 'raced-miss') {
      // The same fence still owns the stock write. Never probe with a second
      // open, and do not treat a recreated catalog or an unknown listing as empty.
      const rechecked = await presence(factory, schema.name, access);
      return status(rechecked === 'missing' || rechecked === 'stale' ? rechecked : 'unavailable');
    }
    if (!connection.db) return status(connection.status);
    try { return await transaction(connection.db, schema, mode, access, fn); }
    finally { connection.db.close(); }
  };
}

/** Payload DB is deliberately separate from the mandatory stock-mutation fence. */
export function createStockVisualDb(factory) {
  const run = createVisualNativeStore(factory, { name: 'kinelab_motion_stock_visual_replay_v1', store: 'sidecars', keyPath: 'captureId' });
  function at(captureId, access, read) {
    return run('readonly', false, access, (store, watch, result) => watch(store.get(captureId), row => {
      result(row === undefined ? status('missing') : validRow(row) ? read(row) : status('invalid'));
    }));
  }
  return {
    add(row, access) {
      if (!validRow(row) || !decodeVisualPayload(row.framesJson)) return status('invalid');
      return run('readwrite', true, access, (store, watch, result) => watch(store.count(), count => {
        if (count >= CAPACITY) result(status('full'));
        else watch(store.add(row), () => result(status('saved')));
      }));
    },
    read(expected, access) {
      return at(expected.captureId, access, row => {
        if (!matches(row, expected)) return status('mismatch');
        const frames = decodeVisualPayload(row.framesJson);
        return frames ? { status: 'loaded', frames } : status('invalid');
      });
    },
    metadata: captureId => at(captureId, undefined, row => ({ status: 'loaded', row: coordinates(row) })),
    remove(expected) {
      if (!identity(expected) || !validDigest(expected.baseDigest)) return status('invalid');
      return run('readwrite', false, undefined, (store, watch, result) => watch(store.get(expected.captureId), row => {
        if (row === undefined) result(status('missing'));
        else if (!matches(row, expected)) result(status('mismatch'));
        else watch(store.delete(expected.captureId), () => result(status('removed')));
      }));
    },
    list: () => run('readonly', false, undefined, (store, watch, result) => watch(store.getAll(undefined, CAPACITY + 1), rows => {
      if (rows.length > CAPACITY || !rows.every(validRow)) result(status('invalid'));
      else result({ status: 'loaded', rows: rows.map(coordinates) });
    })),
  };
}

/** Read only the native stock video key, never its Blob and never create its DB. */
export function createStockVideoProbe(factory) {
  const run = createVisualNativeStore(factory, { name: 'kinelab_motion_media_v1', store: 'session_videos', keyPath: 'sessionId' });
  return (baseId, access) => run('readonly', false, access, (store, watch, result) =>
    watch(store.count(baseId), count => result(status(count === 0 ? 'absent' : 'present'))));
}
