import { studioKey } from '../ironvane-profile.mjs';
/**
 * Local session storage and index management.
 */

const SESSIONS_INDEX_KEY = studioKey('kinelab_sessions_index_v1');
const SESSION_DATA_PREFIX = studioKey('kinelab_session_data_');
export const MAX_SESSIONS = 20;

export class SessionStorage {
  constructor({ storage = (typeof localStorage !== 'undefined' ? localStorage : null) } = {}) {
    this.storage = storage;
  }

  getIndex() {
    if (!this.storage) return [];
    try {
      const raw = this.storage.getItem(SESSIONS_INDEX_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  /**
   * Persists a session and its index entry. Session data is written before the
   * index so the index never references missing data. When localStorage runs out
   * of quota, the oldest sessions are evicted until the new one fits.
   * @param {Object} session
   * @param {Object} [options]
   * @param {(id: string) => void} [options.onEvict] Called for each evicted session id
   *   so callers can delete associated data (e.g. stored videos).
   * @param {(session: Object) => Object} [options.compact] Smaller form of the session
   *   (e.g. without optional fields). When given, the full session is stored only if it
   *   fits without evicting anything; otherwise the compact form is saved with the
   *   normal eviction, so optional data never costs the user older sessions.
   * @param {boolean} [options.evict=true] Set false for a non-evicting update that
   *   retains the session's position in the index.
   * @returns {boolean} true when the session was stored
   */
  saveSession(session, { onEvict = null, compact = null, evict = true } = {}) {
    if (!evict) return this._save(session, { evictForSpace: false, evictAtLimit: false });
    if (typeof compact === 'function') {
      if (this._save(session, { onEvict, evictForSpace: false })) return true;
      return this._save(compact(session) ?? session, { onEvict, evictForSpace: true });
    }
    return this._save(session, { onEvict, evictForSpace: true });
  }

  /** Insert without evicting or overwriting any indexed or unindexed data. */
  insertSession(session) {
    if (!this.storage || !session?.id) return 'failed';
    try {
      const rawIndex = this.storage.getItem(SESSIONS_INDEX_KEY);
      const index = rawIndex === null ? [] : JSON.parse(rawIndex);
      if (!Array.isArray(index) || index.some(item => typeof item?.id !== 'string')) return 'failed';
      if (index.some(item => item.id === session.id) ||
          this.storage.getItem(`${SESSION_DATA_PREFIX}${session.id}`) !== null) return 'conflict';
      if (index.length >= MAX_SESSIONS) return 'capacity';
      return this.saveSession(session, { evict: false }) ? 'saved' : 'failed';
    } catch {
      return 'failed';
    }
  }

  /** Import only: recheck the recording and change only its existing video flags. */
  markImportedVideo(id, matchesRecording) {
    if (!this.storage || !id) return 'failed';
    const dataKey = `${SESSION_DATA_PREFIX}${id}`;
    try {
      const raw = this.storage.getItem(dataKey);
      const current = JSON.parse(raw);
      const index = JSON.parse(this.storage.getItem(SESSIONS_INDEX_KEY));
      if (!matchesRecording(current) || !Array.isArray(index) ||
          index.some(item => typeof item?.id !== 'string')) return 'failed';
      const entries = index.filter(item => item.id === id);
      if (entries.length !== 1) return 'failed';

      const dataUpdate = current.hasVideo === true ? null : JSON.stringify({ ...current, hasVideo: true });
      const indexUpdate = entries[0].hasVideo === true ? null : JSON.stringify(index.map(item =>
        item.id === id ? { ...item, hasVideo: true } : item));
      if (dataUpdate === null && indexUpdate === null) return 'unchanged';
      if (dataUpdate !== null) this.storage.setItem(dataKey, dataUpdate);
      try {
        if (indexUpdate !== null) this.storage.setItem(SESSIONS_INDEX_KEY, indexUpdate);
      } catch {
        // Best-effort rollback, not a transaction. Don't restore over a changed record.
        if (dataUpdate !== null && this.storage.getItem(dataKey) === dataUpdate) this.storage.setItem(dataKey, raw);
        return 'failed';
      }
      return 'marked';
    } catch {
      return 'failed';
    }
  }

  _save(session, { onEvict, evictForSpace, evictAtLimit = true }) {
    if (!this.storage || !session || !session.id) return false;

    const summary = {
      id: session.id,
      recordedAt: session.recordedAt,
      exerciseId: session.exerciseId,
      frameCount: session.frameCount,
      durationMs: session.durationMs,
      finalReps: session.finalReps,
      hasVideo: Boolean(session.hasVideo),
    };
    // Blobs serialize to "{}"; video bytes live in the VideoStore, not here.
    const { videoBlob, ...persisted } = session;
    const serialized = JSON.stringify(persisted);
    const dataKey = `${SESSION_DATA_PREFIX}${session.id}`;

    const originalDataRaw = this.storage.getItem(dataKey);
    const originalIndex = this.getIndex();
    const index = originalIndex.filter(s => s.id !== session.id);
    const keepPosition = !evictAtLimit && index.length !== originalIndex.length;
    if (!evictAtLimit && !keepPosition && index.length >= MAX_SESSIONS) return false;
    // Evictions are tentative until the new data and index are both written:
    // removed entries are kept in memory and restored if the save fails, so a
    // recording that can never fit does not destroy existing sessions.
    const evicted = [];
    const evictOldest = () => {
      const item = index.pop();
      const key = `${SESSION_DATA_PREFIX}${item.id}`;
      evicted.push({ item, key, raw: this.storage.getItem(key) });
      this.storage.removeItem(key);
    };
    let dataWritten = false;
    const restoreData = () => {
      if (!dataWritten) return; // A failed Storage.setItem leaves the key untouched.
      if (originalDataRaw === null) this.storage.removeItem(dataKey);
      else this.storage.setItem(dataKey, originalDataRaw);
      dataWritten = false;
    };

    // The stock recording path still evicts at the count cap.
    if (evictAtLimit) {
      for (let remaining = index.length - MAX_SESSIONS + 1; remaining > 0; remaining--) evictOldest();
    }

    let committed = false;
    for (;;) {
      try {
        this.storage.setItem(dataKey, serialized);
        dataWritten = true;
        const nextIndex = keepPosition
          ? originalIndex.map(item => item.id === session.id ? summary : item)
          : [summary, ...index];
        if (this._writeIndex(nextIndex, { throwOnError: true })) {
          committed = true;
          break;
        }
      } catch (err) {
        if (index.length === 0 || !evictForSpace) {
          if (evictForSpace) console.warn('Failed to save session to local storage:', err);
          break;
        }
        try { restoreData(); } catch (err) {
          console.warn('Failed to restore the previous recording before retry:', err);
          break;
        }
        evictOldest(); // free space by dropping the oldest session, then retry
      }
    }

    if (!committed) {
      try { restoreData(); } catch (err) { console.warn('Failed to restore previous recording:', err); }
      for (const { key, raw } of evicted.reverse()) {
        if (raw !== null) {
          try { this.storage.setItem(key, raw); } catch (err) { console.warn('Failed to restore session:', err); }
        }
      }
      // A failed index setItem is atomic: it needs no write to roll it back.
      return false;
    }
    if (typeof onEvict === 'function') {
      for (const { item } of evicted) {
        try { onEvict(item.id); } catch (err) { console.warn('onEvict failed:', err); }
      }
    }
    return true;
  }

  _writeIndex(index, { throwOnError = false } = {}) {
    try {
      this.storage.setItem(SESSIONS_INDEX_KEY, JSON.stringify(index));
      return true;
    } catch (err) {
      if (throwOnError) throw err;
      console.warn('Failed to write session index:', err);
      return false;
    }
  }

  getSession(id) {
    if (!this.storage || !id) return null;
    try {
      const raw = this.storage.getItem(`${SESSION_DATA_PREFIX}${id}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  deleteSession(id) {
    if (!this.storage || !id) return false;
    try {
      const index = this.getIndex().filter(s => s.id !== id);
      this.storage.setItem(SESSIONS_INDEX_KEY, JSON.stringify(index));
      this.storage.removeItem(`${SESSION_DATA_PREFIX}${id}`);
      return true;
    } catch {
      return false;
    }
  }

  clearAll() {
    if (!this.storage) return false;
    try {
      const index = this.getIndex();
      for (const item of index) {
        this.storage.removeItem(`${SESSION_DATA_PREFIX}${item.id}`);
      }
      this.storage.removeItem(SESSIONS_INDEX_KEY);
      return true;
    } catch (err) {
      console.warn('Failed to clear sessions:', err);
      return false;
    }
  }

  getStorageEstimate() {
    if (!this.storage) return { count: 0, bytes: 0 };
    const index = this.getIndex();
    let totalBytes = 0;
    try {
      for (const item of index) {
        const itemRaw = this.storage.getItem(`${SESSION_DATA_PREFIX}${item.id}`);
        if (itemRaw) totalBytes += itemRaw.length * 2; // rough UTF-16 byte estimate
      }
    } catch {}
    return { count: index.length, bytes: totalBytes };
  }
}

export const defaultSessionStorage = new SessionStorage();
