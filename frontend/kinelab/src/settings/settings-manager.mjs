/**
 * Settings persistence, event dispatching, and state management.
 */

import {
  createDefaultSettings,
  STORAGE_KEY,
  validateSettings,
} from './settings-schema.mjs';

export class SettingsManager {
  constructor({ storage = (typeof localStorage !== 'undefined' ? localStorage : null) } = {}) {
    this.storage = storage;
    this.listeners = new Set();
    this.current = this.load();
  }

  load() {
    if (!this.storage) return createDefaultSettings();
    try {
      const serialized = this.storage.getItem(STORAGE_KEY);
      const parsed = serialized ? JSON.parse(serialized) : null;
      const current = validateSettings(parsed);
      if (parsed?.overlays?.angleSize != null) return current;
      try {
        const legacy = JSON.parse(this.storage.getItem('kinelab.angleDisplay') || 'null');
        if (legacy) {
          const migrated = validateSettings({ ...current, overlays: { ...current.overlays,
            angleSize: legacy.size, angleContrast: legacy.contrast } });
          if (this.persist(migrated)) this.storage.removeItem?.('kinelab.angleDisplay');
          return migrated;
        }
      } catch { /* Ignore unreadable legacy preferences. */ }
      return current;
    } catch (err) {
      console.warn('Failed to parse stored settings, restoring defaults:', err);
      return createDefaultSettings();
    }
  }

  save() {
    this.persist(this.current);
  }

  persist(next) {
    if (!this.storage) return false;
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(next));
      return true;
    } catch (err) {
      console.warn('Failed to persist settings:', err);
      return false;
    }
  }

  /** Apply a validated backup only after it has been stored successfully. */
  restoreFromBackup(backup) {
    const next = validateSettings(backup);
    if (!this.persist(next)) return false;
    this.current = next;
    this.notify();
    return true;
  }

  get() {
    return this.current;
  }

  update(partial) {
    const merged = {
      ...this.current,
      camera: { ...this.current.camera, ...(partial.camera || {}) },
      tracking: { ...this.current.tracking, ...(partial.tracking || {}) },
      overlays: { ...this.current.overlays, ...(partial.overlays || {}) },
      exercise: { ...this.current.exercise, ...(partial.exercise || {}) },
      privacy: { ...this.current.privacy, ...(partial.privacy || {}) },
      anatomy: {
        ...this.current.anatomy,
        ...partial.anatomy,
        layers: { ...this.current.anatomy?.layers, ...partial.anatomy?.layers },
      },
    };
    this.current = validateSettings(merged);
    this.save();
    this.notify();
    return this.current;
  }

  reset() {
    this.current = createDefaultSettings();
    this.save();
    this.notify();
    return this.current;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify() {
    for (const listener of this.listeners) {
      try {
        listener(this.current);
      } catch (err) {
        console.error('Error in settings listener:', err);
      }
    }
  }
}

export const defaultSettingsManager = new SettingsManager();
