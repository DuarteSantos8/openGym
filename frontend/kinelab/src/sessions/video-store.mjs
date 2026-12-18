import { studioKey } from '../ironvane-profile.mjs';
/**
 * VideoStore: IndexedDB-backed local storage for session video recordings.
 * Allows persisting large binary video blobs (WebM/MP4) without hitting
 * localStorage's 5MB character quota or transmitting data outside the browser.
 */

const DB_NAME = studioKey('kinelab_motion_media_v1');
const DB_VERSION = 1;
const STORE_NAME = 'session_videos';

export class VideoStore {
  constructor({ useMemoryFallback = false } = {}) {
    this.useMemoryFallback = useMemoryFallback || typeof indexedDB === 'undefined';
    this.memoryStore = new Map();
    this._dbPromise = null;
  }

  _getDB() {
    if (this.useMemoryFallback) return Promise.resolve(null);
    if (this._dbPromise) return this._dbPromise;

    this._dbPromise = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'sessionId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          console.warn('[VideoStore] IndexedDB open error, falling back to in-memory store:', req.error);
          this.useMemoryFallback = true;
          resolve(null);
        };
      } catch (err) {
        console.warn('[VideoStore] IndexedDB unavailable, falling back:', err);
        this.useMemoryFallback = true;
        resolve(null);
      }
    });

    return this._dbPromise;
  }

  async saveVideo(sessionId, blob) {
    if (!sessionId || !blob) return false;

    if (this.useMemoryFallback) {
      this.memoryStore.set(sessionId, blob);
      return true;
    }

    const db = await this._getDB();
    if (!db) {
      this.memoryStore.set(sessionId, blob);
      return true;
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const record = {
          sessionId,
          blob,
          createdAt: Date.now(),
          mimeType: blob.type,
          size: blob.size,
        };
        const req = store.put(record);
        req.onsuccess = () => resolve(true);
        req.onerror = (e) => {
          console.warn('[VideoStore] Error saving video blob:', e.target.error);
          this.memoryStore.set(sessionId, blob);
          resolve(true);
        };
      } catch (err) {
        console.warn('[VideoStore] Transaction failure:', err);
        this.memoryStore.set(sessionId, blob);
        resolve(true);
      }
    });
  }

  /** Insert without replacing local media or falling back to volatile memory. */
  async saveImportedVideo(sessionId, blob) {
    if (!sessionId || !blob || this.useMemoryFallback) return false;
    const db = await this._getDB();
    if (!db || this.memoryStore.has(sessionId)) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        // Request success is not a commit: the transaction can still abort.
        tx.oncomplete = () => resolve(true);
        tx.onabort = () => resolve(false);
        const req = tx.objectStore(STORE_NAME).add({
          sessionId,
          blob,
          createdAt: Date.now(),
          mimeType: blob.type,
          size: blob.size,
        });
        req.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  /** Import retry only: compare committed native bytes, never fallback media. */
  async matchesCommittedVideo(sessionId, expected) {
    if (!sessionId || !(expected instanceof Blob) || this.useMemoryFallback || this.memoryStore.has(sessionId)) {
      return false;
    }
    const db = await this._getDB();
    if (!db) return false;
    const stored = await new Promise(resolve => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(sessionId);
        tx.oncomplete = () => resolve(req.result?.blob ?? null);
        tx.onabort = req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (!(stored instanceof Blob) || stored.size !== expected.size || stored.type !== expected.type) return false;

    // Compare exact bytes without allocating two full-size copies of a video.
    const chunkSize = 1024 * 1024;
    for (let offset = 0; offset < expected.size; offset += chunkSize) {
      const end = offset + chunkSize;
      const [a, b] = await Promise.all([stored.slice(offset, end).arrayBuffer(), expected.slice(offset, end).arrayBuffer()]);
      const existing = new Uint8Array(a);
      const incoming = new Uint8Array(b);
      if (!existing.every((byte, i) => byte === incoming[i])) return false;
    }
    return !this.memoryStore.has(sessionId); // replay prefers fallback if one appeared during the read
  }

  async getVideo(sessionId) {
    if (!sessionId) return null;

    if (this.useMemoryFallback || this.memoryStore.has(sessionId)) {
      return this.memoryStore.get(sessionId) || null;
    }

    const db = await this._getDB();
    if (!db) return this.memoryStore.get(sessionId) || null;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(sessionId);
        req.onsuccess = () => {
          const res = req.result;
          resolve(res ? res.blob : null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async hasVideo(sessionId) {
    if (!sessionId) return false;
    if (this.useMemoryFallback || this.memoryStore.has(sessionId)) {
      return this.memoryStore.has(sessionId);
    }

    const db = await this._getDB();
    if (!db) return this.memoryStore.has(sessionId);

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.count(sessionId);
        req.onsuccess = () => resolve(req.result > 0);
        req.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async removeMedia(sessionId) {
    if (this.useMemoryFallback) return false;
    const db = await this._getDB();
    if (!db) return false;
    return new Promise(resolve => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.oncomplete = () => {
          if (sessionId) this.memoryStore.delete(sessionId);
          else this.memoryStore.clear();
          resolve(true);
        };
        tx.onabort = tx.onerror = () => resolve(false);
        const store = tx.objectStore(STORE_NAME);
        if (sessionId) store.delete(sessionId);
        else store.clear();
      } catch {
        resolve(false);
      }
    });
  }

  deleteVideo(sessionId) {
    return sessionId ? this.removeMedia(sessionId) : Promise.resolve(false);
  }

  clearAll() {
    return this.removeMedia(null);
  }
}

export const defaultVideoStore = new VideoStore();
