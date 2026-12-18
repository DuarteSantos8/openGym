import { SessionStorage } from '../sessions/session-storage.mjs';
import { validBaseId } from './anatomy-session-store.mjs';
import { MAX_VISUAL_TIME_MS } from './visual-frame.mjs';

const INDEX = 'kinelab_sessions_index_v1';
const DATA = 'kinelab_session_data_';
const OLD_MARKER = 'kinelab_motion_stock_visual_binding_v1_';
const MAX_BASE_UNITS = 5 * 1024 * 1024;
const dataKey = id => DATA + id;
export const validCaptureId = id => typeof id === 'string' && id.length === 36 &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(id);

function index(raw) {
  const rows = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(rows)) throw Error('Invalid stock index');
  return rows;
}

function indexed(rows, { baseId, summary }) {
  const found = rows.filter(row => row?.id === baseId);
  return found.length === 1 && JSON.stringify(found[0]) === summary;
}

function snapshot(baseId, raw, rows) {
  if (typeof raw !== 'string' || raw.length > MAX_BASE_UNITS) return null;
  const record = JSON.parse(raw);
  if (record?.id !== baseId || !Number.isSafeInteger(record.durationMs) || record.durationMs < 0 ||
      record.durationMs > MAX_VISUAL_TIME_MS || !Array.isArray(record.frames) || !record.frames.length ||
      record.frameCount !== record.frames.length || record.frames.at(-1)?.timeMs !== record.durationMs ||
      typeof record.hasVideo !== 'boolean' || JSON.stringify(record) !== raw) return null;
  const { id, recordedAt, exerciseId, frameCount, durationMs, finalReps, hasVideo } = record;
  const summary = JSON.stringify({ id, recordedAt, exerciseId, frameCount, durationMs, finalReps, hasVideo });
  const proof = { baseId, raw, summary, durationMs, telemetryOnly: hasVideo === false && record.videoMimeType === null };
  return indexed(rows, proof) ? { proof, record } : null;
}

function freezeTree(record) {
  const pending = [record];
  while (pending.length) {
    const object = pending.pop();
    for (const value of Object.values(object)) if (value && typeof value === 'object') pending.push(value);
    Object.freeze(object);
  }
}

/** Stock bytes corroborate native generations; they never establish one alone. */
export function createStockBaseWitness(storage) {
  const stock = new SessionStorage({ storage });
  const get = key => storage.getItem(key);
  const getIndex = () => stock.getIndex();
  const getSession = id => stock.getSession(id);

  function matchesProof(proof) {
    try { return get(dataKey(proof.baseId)) === proof.raw && indexed(index(get(INDEX)), proof); }
    catch { return false; }
  }

  function selection(id) {
    if (!validBaseId(id)) return null;
    try {
      const selected = snapshot(id, get(dataKey(id)), index(get(INDEX)));
      if (!selected || !matchesProof(selected.proof)) return null;
      freezeTree(selected.record);
      return selected;
    } catch { return null; }
  }

  function ordinary(operation) {
    try { return operation(stock); } catch { return false; }
  }

  function stockKeys() {
    const ids = [];
    const count = storage.length;
    if (!Number.isSafeInteger(count) || count < 0) throw Error('Stock keys unavailable');
    for (let i = 0; i < count; i++) {
      const key = storage.key(i);
      if (typeof key !== 'string') throw Error('Stock keys changed during observation');
      if (key.startsWith(DATA)) ids.push(key.slice(DATA.length));
    }
    return ids;
  }

  function mutate(operation, { candidateId, target, clear, occupied }) {
    const evidence = { value: false, proof: null, vacant: false, removed: [], ambiguous: [], uncertain: false };
    let originalIndex, originalIds, observedIndex, indexWrote = false, indexIntent;
    const touches = new Map();
    try {
      originalIndex = observedIndex = get(INDEX);
      const ids = index(originalIndex).map(row => row?.id);
      originalIds = new Set(ids);
      if (ids.some(id => typeof id !== 'string' || !id) || ids.length !== originalIds.size ||
          occupied.some(id => id !== target && !originalIds.has(id)) ||
          (clear && stockKeys().some(id => !originalIds.has(id)))) throw Error('Unverified stock index');
      evidence.vacant = validBaseId(candidateId) && get(dataKey(candidateId)) === null && !originalIds.has(candidateId);
      if (get(INDEX) !== originalIndex) throw Error('Stock index changed before mutation');
    } catch { return { ...evidence, uncertain: true }; }

    function write(key, raw, operation) {
      const isIndex = key === INDEX;
      let touch;
      if (isIndex) indexIntent = raw;
      else if (key.startsWith(DATA)) {
        const id = key.slice(DATA.length);
        touch = touches.get(id);
        if (!touch) {
          touch = { before: get(key), writes: [] };
          touches.set(id, touch); // A throwing adapter may have partially applied a write.
        }
      }
      operation();
      if (isIndex) { observedIndex = raw; indexWrote = true; }
      else touch?.writes.push(raw);
    }
    const facade = {
      // The real stock algorithm reads twice and silently maps a failed read to
      // []. Only feed it the validated preimage (or its own successful write).
      getItem: key => key === INDEX ? observedIndex : get(key),
      setItem: (key, raw) => write(key, raw, () => storage.setItem(key, raw)),
      removeItem: key => write(key, null, () => storage.removeItem(key)),
    };
    try { evidence.value = operation(new SessionStorage({ storage: facade })); }
    catch { evidence.uncertain = true; }

    let rows, finalIds, verified = false;
    try {
      const finalIndex = get(INDEX);
      if (finalIndex === observedIndex && (indexIntent === undefined || (indexWrote && indexIntent === observedIndex))) {
        rows = index(finalIndex);
        finalIds = new Set(rows.map(row => row.id));
        verified = true;
      }
      if (clear) evidence.value = verified && indexWrote && finalIndex === null &&
        [...originalIds].every(id => touches.get(id)?.writes.at(-1) === null && get(dataKey(id)) === null) &&
        stockKeys().length === 0;
    } catch { verified = false; }
    if (clear && !verified) evidence.value = false;
    if (!verified || (clear && !evidence.value)) evidence.uncertain = true;

    for (const [id, { before, writes }] of touches) {
      if (!validBaseId(id)) continue;
      let after;
      try { after = get(dataKey(id)); } catch { /* An unknown postimage is never erasure evidence. */ }
      const last = writes.at(-1);
      if (verified && evidence.value === true && indexWrote && writes.length && last === after &&
          (last === null ? !finalIds.has(id) : id === candidateId && finalIds.has(id))) {
        evidence.removed.push(id); // Committed stock replacement or explicit data removal/eviction.
        if (id === candidateId && evidence.vacant && last !== null) {
          try { evidence.proof = snapshot(id, last, rows)?.proof ?? null; } catch { /* Not a visual base. */ }
        }
      } else if (!(verified && observedIndex === originalIndex && before === after &&
          (!writes.length || (id !== candidateId && writes[0] === null && writes.length >= 2 && last === before)))) {
        evidence.ambiguous.push(id);
        evidence.uncertain = true;
      }
    }
    // Stock delete rewrites the index first. If that write can have withdrawn
    // the target's entry but the matching data removal didn't verify, fence
    // exactly that target even when the data-key write was never reached.
    if (validBaseId(target) && originalIds.has(target) && indexIntent !== undefined &&
        !evidence.removed.includes(target) && !evidence.ambiguous.includes(target)) {
      evidence.ambiguous.push(target);
      evidence.uncertain = true;
    }
    // A contradictory index can deny corroboration, never erase an owner.
    if (verified && occupied.some(id => !finalIds.has(id) && !evidence.removed.includes(id))) evidence.uncertain = true;
    return evidence;
  }

  // These v1 markers are not credentials. Only exact, owned residue is removed;
  // no marker is created or trusted by the new protocol.
  function removeOldMarkers(ids) {
    try {
      const keys = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key?.startsWith(OLD_MARKER)) keys.push(key);
      }
      for (const key of keys) {
        const id = key.slice(OLD_MARKER.length);
        if (!validBaseId(id) || (ids && !ids.has(id))) continue;
        const old = get(key);
        if (old === null) return false; // The key was enumerated but its current value is uncertain.
        if (!validCaptureId(old)) continue;
        storage.removeItem(key);
        if (get(key) === old) return false;
      }
      return true;
    } catch { return false; }
  }

  function relevantEvent(event, id) {
    return event.storageArea === storage && (event.key === null || event.key === dataKey(id));
  }

  function cleared() {
    try { return get(INDEX) === null; } catch { return false; }
  }

  return { getIndex, getSession, cleared, matchesProof, selection, mutate, ordinary, removeOldMarkers, relevantEvent };
}
