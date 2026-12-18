/**
 * Continuity bundle: versioned export-all / import for origin migration.
 *
 * Settings, sessions (localStorage) and session videos (IndexedDB) are
 * origin-scoped, so moving KineLab between origins strands them. This module
 * packs them into one local file (JSON, or a zip when videos are included)
 * and merges a bundle back in on another origin. Nothing here touches the
 * network: export is a download, import reads a user-picked file.
 *
 * Import guarantees:
 * - The whole bundle is validated before any write; format/version failures
 *   abort with zero writes.
 * - Existing ids with different recording content are conflicts and are never
 *   replaced. A matching recording can recover a missing video.
 * - Invalid entries and sessions beyond the count cap are skipped and reported.
 * - Each new session is read back and checksum-verified before attaching video.
 * - An imported video is only marked after its IndexedDB transaction commits.
 *   A retry can repair stale flags only for an exact recording and committed
 *   media match; the two stores do not share a transaction.
 * - Import never evicts. Session storage failure stops the import and reports
 *   what landed and what was not attempted.
 * - Imported settings pass through validateSettings() and Anatomy is forced
 *   off: a bundle can never smuggle an Anatomy enablement past the preview
 *   gate, whatever settings version it carries.
 */

import { SETTINGS_VERSION, STORAGE_KEY, validateSettings } from '../settings/settings-schema.mjs';
import {
  createZip, readZip, isSafeZipEntryName, MAX_IMPORT_ENTRIES, MAX_IMPORT_ENTRY_BYTES, MAX_IMPORT_TOTAL_BYTES,
} from './zip-store.mjs';
import { MAX_SESSIONS } from './session-storage.mjs';
export { MAX_SESSIONS };

export const BUNDLE_FORMAT = 'kinelab-continuity-bundle';
export const BUNDLE_VERSION = 1;
export const MAX_BUNDLE_JSON_BYTES = 50 * 1024 * 1024;
export const CONTINUITY_NOTICE_KEY = 'kinelab_continuity_notice_dismissed_v1';

/** Session ids become localStorage keys and zip paths; keep them inert. */
export function isSafeSessionId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && !id.includes('..');
}

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  // Bundle v1 uses UTF-16 code-unit order, independent of the browser locale.
  const keys = Object.keys(value).filter(k => value[k] !== undefined).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}

/**
 * FNV-1a 64-bit over the canonical JSON form, feeding each UTF-16 code unit low byte then high byte.
 * Corruption check, not a MAC. The 64-bit state is kept in four 16-bit limbs (h0 lowest) so no BigInt is
 * allocated per byte; the digest is bit-identical to the v1 BigInt definition.
 * Multiplying by the FNV prime 2^40 + 0x1b3 is hash * 0x1b3 + (hash << 40) mod 2^64.
 */
export function checksum(value) {
  const text = typeof value === 'string' ? value : canonical(value);
  let h0 = 0x2325, h1 = 0x8422, h2 = 0x9ce4, h3 = 0xcbf2; // offset basis 0xcbf29ce484222325
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    for (let k = 0; k < 2; k++) {
      h0 ^= k === 0 ? unit & 0xff : unit >>> 8;
      let t0 = h0 * 0x1b3;
      let t1 = h1 * 0x1b3;
      let t2 = h2 * 0x1b3 + (h0 << 8);
      let t3 = h3 * 0x1b3 + (h1 << 8);
      t1 += t0 >>> 16; h0 = t0 & 0xffff;
      t2 += t1 >>> 16; h1 = t1 & 0xffff;
      t3 += t2 >>> 16; h2 = t2 & 0xffff;
      h3 = t3 & 0xffff;
    }
  }
  const hex = limb => limb.toString(16).padStart(4, '0');
  return hex(h3) + hex(h2) + hex(h1) + hex(h0);
}

function videoExtension(mimeType) {
  if (mimeType?.includes('mp4')) return 'mp4';
  if (mimeType?.includes('webm')) return 'webm';
  return 'bin';
}

/**
 * Build a bundle from live stores. Index entries whose data key is missing
 * are skipped and reported, never fatal. Videos are only fetched when
 * includeVideos is set; otherwise the bundle lists them as metadata so a
 * later zip import of the same library can restore them.
 * @returns {Promise<{bundle: Object, videoBlobs: Map<string, Blob>, report: Object}>}
 */
export async function buildBundle({
  sessionStorage,
  videoStore = null,
  storage = null, // localStorage-like, for raw settings
  settings = null, // explicit settings object overrides storage read
  sourceOrigin = null,
  includeVideos = false,
  now = new Date(),
} = {}) {
  const report = { missingSessionIds: [], videosMissing: [], videosIncluded: 0, sessionCount: 0 };
  let rawSettings = settings;
  if (rawSettings === null && storage) {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      rawSettings = raw ? JSON.parse(raw) : null;
    } catch {
      rawSettings = null; // unparseable settings are reset to defaults on load anyway
    }
  }

  const sessions = {};
  const sessionsIndex = [];
  const videos = [];
  const videoBlobs = new Map();
  for (const item of sessionStorage.getIndex()) {
    const session = isSafeSessionId(item?.id) ? sessionStorage.getSession(item.id) : null;
    if (!session) {
      report.missingSessionIds.push(item?.id ?? '(unknown)');
      continue;
    }
    const { videoBlob, ...persisted } = session;
    sessions[item.id] = persisted;
    sessionsIndex.push({ ...item, hasVideo: Boolean(session.hasVideo) });
    if (session.hasVideo) {
      let blob = null;
      if (includeVideos && videoStore) blob = await videoStore.getVideo(item.id);
      if (includeVideos && blob) {
        videoBlobs.set(item.id, blob);
        report.videosIncluded++;
        videos.push({
          sessionId: item.id,
          mimeType: blob.type || 'video/webm',
          size: blob.size,
          file: `videos/${item.id}.${videoExtension(blob.type)}`,
        });
      } else {
        if (includeVideos) report.videosMissing.push(item.id);
        videos.push({ sessionId: item.id, mimeType: null, size: null, file: null });
      }
    }
  }
  report.sessionCount = sessionsIndex.length;

  const checksums = {};
  for (const [id, session] of Object.entries(sessions)) checksums[id] = checksum(session);
  const bundle = {
    format: BUNDLE_FORMAT,
    bundleVersion: BUNDLE_VERSION,
    exportedAt: now.toISOString(),
    sourceOrigin,
    app: { settingsVersion: SETTINGS_VERSION },
    settings: rawSettings,
    sessionsIndex,
    sessions,
    videos,
    integrity: {
      algorithm: 'fnv1a64-canonical-json',
      sessionCount: sessionsIndex.length,
      videoCount: videos.filter(v => v.file).length,
      checksums,
    },
  };
  bundle.integrity.bundleChecksum = checksum({
    settings: bundle.settings, sessionsIndex, sessions, videos,
  });
  return { bundle, videoBlobs, report };
}

const TOO_LARGE = 'This backup would be too large to import';
const RETRY_WITHOUT_VIDEOS = ' Export again without videos; the source recordings are unchanged.';

function verifiedBundle(bundle) {
  const expected = bundle?.integrity?.bundleChecksum;
  return typeof expected === 'string' && expected === checksum({
    settings: bundle.settings, sessionsIndex: bundle.sessionsIndex, sessions: bundle.sessions, videos: bundle.videos,
  });
}

/**
 * Serialize a built bundle to a downloadable Blob (zip when videos ride along).
 * Refuses, before reading video bytes, any backup that the importer would reject.
 */
export async function bundleToBlob(bundle, videoBlobs = new Map()) {
  const json = JSON.stringify(bundle, null, 2);
  const data = new TextEncoder().encode(json);
  if (data.length > MAX_BUNDLE_JSON_BYTES) {
    throw new Error(`${TOO_LARGE}: its session data exceeds 50 MB. Nothing was downloaded.`);
  }
  if (videoBlobs.size === 0) return new Blob([data], { type: 'application/json' });
  const selected = [];
  let total = data.length;
  for (const video of bundle.videos) {
    const blob = video.file && videoBlobs.get(video.sessionId);
    if (!blob) continue;
    total += blob.size;
    if (blob.size > MAX_IMPORT_ENTRY_BYTES || total > MAX_IMPORT_TOTAL_BYTES ||
        selected.length + 2 > MAX_IMPORT_ENTRIES) {
      throw new Error(`${TOO_LARGE} with its videos.${RETRY_WITHOUT_VIDEOS}`);
    }
    selected.push({ name: video.file, blob });
  }
  const entries = [{ name: 'bundle.json', data }];
  for (const { name, blob } of selected) entries.push({ name, data: new Uint8Array(await blob.arrayBuffer()) });
  return new Blob([createZip(entries)], { type: 'application/zip' });
}

export function bundleFilename(bundle, { withVideos = false } = {}) {
  const stamp = String(bundle.exportedAt || new Date().toISOString())
    .replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
  return `kinelab-export-${stamp}.${withVideos ? 'zip' : 'json'}`;
}

/**
 * Parse an import file (JSON bundle or zip with bundle.json + videos/).
 * @returns {Promise<{bundle: Object, videoBlobs: Map<string, Blob>}>}
 */
export async function parseBundleFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip) {
    if (bytes.length > MAX_BUNDLE_JSON_BYTES) {
      throw new Error(`Bundle is ${(bytes.length / 1048576).toFixed(1)} MB; the limit is 50 MB.`);
    }
    let bundle;
    try {
      bundle = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new Error('That file is not valid JSON. Pick a KineLab export (.json or .zip).');
    }
    return { bundle, videoBlobs: new Map() };
  }
  const entries = await readZip(bytes);
  const bundleBytes = entries.get('bundle.json');
  if (!bundleBytes) throw new Error('Zip has no bundle.json; pick a KineLab export zip.');
  if (bundleBytes.length > MAX_BUNDLE_JSON_BYTES) throw new Error('Bundle JSON inside the zip exceeds 50 MB.');
  let bundle;
  try {
    bundle = JSON.parse(new TextDecoder().decode(bundleBytes));
  } catch {
    throw new Error('bundle.json inside the zip is not valid JSON.');
  }
  // Only videos/<safe-id>.<ext> entries named by the bundle are accepted;
  // anything else in the archive is ignored, never extracted to a path.
  const videoBlobs = new Map();
  const declared = new Map((Array.isArray(bundle?.videos) ? bundle.videos : [])
    .filter(v => v && typeof v.file === 'string')
    .map(v => [v.file, v]));
  for (const [name, data] of entries) {
    if (name === 'bundle.json') continue;
    const meta = declared.get(name);
    if (!meta || !isSafeZipEntryName(name) || !isSafeSessionId(meta.sessionId) ||
        !name.startsWith(`videos/${meta.sessionId}.`)) continue;
    videoBlobs.set(meta.sessionId, new Blob([data], { type: meta.mimeType || 'video/webm' }));
  }
  return { bundle, videoBlobs };
}

function validateSessionEntry(id, session) {
  if (!isSafeSessionId(id)) return 'unsafe session id';
  if (!session || typeof session !== 'object' || Array.isArray(session)) return 'session data is not an object';
  if (session.id !== id) return 'session id does not match its bundle key';
  if (!Number.isFinite(Date.parse(session.recordedAt))) return 'recordedAt is not a parseable date';
  for (const field of ['frameCount', 'durationMs', 'finalReps']) {
    if (!Number.isFinite(session[field]) || session[field] < 0) return `${field} is not a non-negative number`;
  }
  if (session.frames !== undefined && !Array.isArray(session.frames)) return 'frames is not an array';
  if (typeof session.exerciseId !== 'string' || session.exerciseId.length === 0) return 'exerciseId missing';
  return null;
}

/**
 * Structural validation. Fatal problems (format/version/shape) abort before
 * any write; per-session problems skip-and-report.
 */
export function validateBundle(bundle) {
  const result = { ok: false, fatal: [], valid: [], invalid: [], warnings: [] };
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
    result.fatal.push('Bundle is not a JSON object.');
    return result;
  }
  if (bundle.format !== BUNDLE_FORMAT) {
    result.fatal.push(`Not a KineLab continuity bundle (format: ${JSON.stringify(bundle.format ?? null)}).`);
    return result;
  }
  if (!Number.isInteger(bundle.bundleVersion) || bundle.bundleVersion < 1) {
    result.fatal.push('Bundle version is missing or invalid.');
    return result;
  }
  if (bundle.bundleVersion > BUNDLE_VERSION) {
    result.fatal.push(`Bundle was created by a newer KineLab (version ${bundle.bundleVersion}); update first. Nothing was imported.`);
    return result;
  }
  if (!Array.isArray(bundle.sessionsIndex) || !bundle.sessions ||
      typeof bundle.sessions !== 'object' || Array.isArray(bundle.sessions)) {
    result.fatal.push('Bundle is missing its session index or session data.');
    return result;
  }
  const indexIds = new Set();
  for (const item of bundle.sessionsIndex) {
    if (!isSafeSessionId(item?.id)) {
      result.invalid.push({ id: String(item?.id ?? '(unknown)'), reason: 'unsafe session id in index' });
      continue;
    }
    if (indexIds.has(item.id)) {
      result.invalid.push({ id: item.id, reason: 'duplicate id in bundle index' });
      continue;
    }
    indexIds.add(item.id);
    const session = bundle.sessions[item.id];
    if (!session) {
      result.invalid.push({ id: item.id, reason: 'index entry has no session data' });
      continue;
    }
    const problem = validateSessionEntry(item.id, session);
    if (problem) {
      result.invalid.push({ id: item.id, reason: problem });
      continue;
    }
    const expected = bundle.integrity?.checksums?.[item.id];
    if (expected && expected !== checksum(session)) {
      result.invalid.push({ id: item.id, reason: 'checksum mismatch (corrupt or edited session data)' });
      continue;
    }
    if (Array.isArray(session.frames) && session.frameCount !== session.frames.length) {
      result.warnings.push(`Session ${item.id}: frameCount ${session.frameCount} differs from ${session.frames.length} stored frames.`);
    }
    result.valid.push(session);
  }
  for (const id of Object.keys(bundle.sessions)) {
    if (!indexIds.has(id)) result.invalid.push({ id, reason: 'session data has no index entry' });
  }
  if (bundle.integrity?.sessionCount !== undefined &&
      bundle.integrity.sessionCount !== bundle.sessionsIndex.length) {
    result.warnings.push('Bundle session count does not match its index; importing the entries that validate.');
  }
  result.ok = true;
  return result;
}

/** Count prospective inserts before any write (the live store enforces the cap). */
export function planImport(bundle, existingIds) {
  const validation = validateBundle(bundle);
  const existing = new Set(existingIds);
  const fresh = validation.valid.filter(s => !existing.has(s.id));
  const duplicates = validation.valid.filter(s => existing.has(s.id));
  const seats = Math.max(0, MAX_SESSIONS - existing.size);
  return {
    validation,
    freshCount: fresh.length,
    duplicateCount: duplicates.length,
    invalidCount: validation.invalid.length,
    overCapacityCount: Math.max(0, fresh.length - seats),
  };
}

/**
 * Settings from a bundle, made safe to apply: validated/coerced by the
 * existing schema, with Anatomy forced off regardless of bundle contents.
 */
export function sanitizeImportedSettings(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const validated = validateSettings(raw);
  validated.anatomy = { ...validated.anatomy, enabled: false, mode: 'motion', replayConsent: false };
  return validated;
}

function sameRecording(a, b) {
  if (!a || !b) return false;
  // Attachment state can differ after a JSON-only import. Compare the exact
  // canonical recording content, not only the id or a finite hash.
  const { hasVideo: aVideo, videoBlob: aBlob, ...aRecord } = a;
  const { hasVideo: bVideo, videoBlob: bBlob, ...bRecord } = b;
  return canonical(aRecord) === canonical(bRecord);
}

/** Merge a bundle into the live stores. See module header for guarantees. */
export async function importBundle({
  bundle,
  videoBlobs = new Map(),
  sessionStorage,
  videoStore = null,
  settingsManager = null,
  storage = null,
  importSettings = false,
} = {}) {
  const summary = {
    fatal: [], imported: [], skippedDuplicates: [], conflicts: [], invalid: [],
    evicted: [], skippedAtCapacity: [],
    videosRestored: [], videosMissing: [], failed: [], notAttempted: [],
    settingsApplied: false, settingsFailed: false, warnings: [], stoppedEarly: false,
  };
  const validation = validateBundle(bundle);
  summary.invalid = validation.invalid;
  summary.warnings = validation.warnings;
  if (!validation.ok) {
    summary.fatal = validation.fatal;
    return summary;
  }

  const ordered = [...validation.valid].sort(
    (a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt)); // oldest first
  const conflict = (id, reason) => summary.conflicts.push({ id, reason });

  for (let i = 0; i < ordered.length; i++) {
    const session = ordered[i];
    const { id } = session;
    const blob = videoBlobs.get(id) || null;
    const index = sessionStorage.getIndex();
    const entry = Array.isArray(index) ? index.find(item => item?.id === id) : null;
    const indexed = Boolean(entry);
    if (indexed) {
      if (!sameRecording(sessionStorage.getSession(id), session)) {
        conflict(id, 'same id, but the local recording differs or cannot be read');
        continue;
      }
      summary.skippedDuplicates.push(id);
    } else {
      // Replay can look up media by id even without a hasVideo flag. Do not
      // turn unowned local video bytes into a different recording's video.
      if (videoStore && await videoStore.hasVideo(id)) {
        conflict(id, 'local video already uses this id');
        continue;
      }
      const { videoBlob, ...toStore } = { ...session, hasVideo: false };
      const result = sessionStorage.insertSession(toStore);
      if (result === 'conflict') {
        conflict(id, 'local session data already uses this id');
        continue;
      }
      if (result === 'capacity') {
        summary.skippedAtCapacity.push(id);
        continue;
      }
      if (result !== 'saved') {
        summary.failed.push({ id, reason: 'storage full or unavailable' });
        summary.notAttempted = ordered.slice(i + 1).map(s => s.id);
        summary.stoppedEarly = true;
        break;
      }
      const landed = sessionStorage.getSession(id);
      if (!landed || checksum(landed) !== checksum(toStore)) {
        const rolledBack = sessionStorage.deleteSession(id); // only the new telemetry key; never delete video
        summary.failed.push({ id, reason: rolledBack
          ? 'integrity check failed after save; rolled back'
          : 'integrity check failed after save; could not roll back the new session' });
        continue;
      }
      summary.imported.push(id);
    }

    if (!blob || !videoStore) {
      if (!indexed && (session.hasVideo || blob)) summary.videosMissing.push(id);
      continue;
    }
    try {
      const present = await videoStore.hasVideo(id);
      // Recheck after the async read so a same-tab change cannot authorize a
      // video write or metadata repair based on a stale recording snapshot.
      const local = sessionStorage.getSession(id);
      if (present && (!indexed || (local?.hasVideo === true && entry.hasVideo === true))) continue;
      const matchesLocal = current => sameRecording(current, session);
      // Keep the frame requirement for adding missing media to an existing
      // record. Repairing flags cannot attach new bytes, even without frames.
      if (!matchesLocal(local) || (!present && indexed && !local.frames?.length)) {
        summary.videosMissing.push(id);
        summary.warnings.push(`Video for ${id} skipped: could not match the local recording's frames.`);
        continue;
      }
      if (present) {
        if (await videoStore.matchesCommittedVideo?.(id, blob) !== true) {
          summary.videosMissing.push(id);
          summary.warnings.push(`Video for ${id} left untouched: existing media could not be verified against the bundle.`);
          continue;
        }
      } else if (await videoStore.saveImportedVideo?.(id, blob) !== true) {
        summary.videosMissing.push(id);
        continue;
      }
      const marked = sessionStorage.markImportedVideo(id, matchesLocal);
      if (marked === 'failed') {
        summary.videosMissing.push(id);
        summary.warnings.push(`Video for ${id} is stored, but could not be marked in the session list.`);
        continue;
      }
      if (!present || marked === 'marked') summary.videosRestored.push(id);
    } catch {
      summary.videosMissing.push(id);
    }
  }

  if (importSettings && !summary.stoppedEarly) {
    // Verify before looking at settings, so removing or nulling them cannot pass as a clean import.
    if (!verifiedBundle(bundle)) {
      summary.settingsFailed = true;
      summary.warnings.push('Settings were not restored because the backup integrity could not be verified. Existing settings were kept.');
      return summary;
    }
    if (bundle.settings == null) return summary; // Verified backup exported without settings: nothing to restore.
    let sanitized;
    try {
      sanitized = sanitizeImportedSettings(bundle.settings);
    } catch { /* Unsupported settings data must not discard session results. */ }
    if (!sanitized) {
      summary.settingsFailed = true;
      summary.warnings.push('Settings in the backup are invalid. Existing settings were kept.');
      return summary;
    }
    try {
      if (settingsManager) summary.settingsApplied = settingsManager.restoreFromBackup(sanitized) === true;
      else if (storage) {
        storage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
        summary.settingsApplied = true;
      }
    } catch { /* Preserve completed session results if settings storage fails. */ }
    if (!summary.settingsApplied) {
      summary.settingsFailed = true;
      summary.warnings.push('Settings could not be saved. Existing settings were kept.');
    }
  }
  return summary;
}

/** One-line human summary for the status region. */
export function describeImportSummary(summary) {
  if (summary.fatal.length) return summary.fatal.join(' ');
  const parts = [
    `${summary.imported.length} imported`,
    `${summary.skippedDuplicates.length} already present (skipped)`,
    `${summary.invalid.length} invalid (skipped)`,
    `${summary.videosRestored.length} videos restored`,
  ];
  if (summary.conflicts.length) parts.push(`${summary.conflicts.length} conflicts skipped (local data kept): ${summary.conflicts.map(c => c.id).join(', ')}`);
  if (summary.skippedAtCapacity.length) parts.push(`${summary.skippedAtCapacity.length} skipped (the ${MAX_SESSIONS}-session limit was reached; local data kept)`);
  if (summary.videosMissing.length) parts.push(`${summary.videosMissing.length} videos not restored`);
  if (summary.failed.length) parts.push(`${summary.failed.length} failed: ${summary.failed.map(f => `${f.id} (${f.reason})`).join(', ')}`);
  if (summary.notAttempted.length) parts.push(`${summary.notAttempted.length} not attempted after the storage failure`);
  if (summary.settingsApplied) parts.push('settings restored (Anatomy stays off)');
  const status = summary.stoppedEarly ? 'Import stopped' :
    summary.settingsFailed ? 'Import partially complete' : 'Import complete';
  const retry = summary.videosMissing.length
    ? ' Keep the original bundle and retry with a ZIP that includes the videos.' : '';
  const notes = summary.warnings.length ? ` ${summary.warnings.join(' ')}` : '';
  return `${status}: ${parts.join('; ')}.${retry}${notes}`;
}
