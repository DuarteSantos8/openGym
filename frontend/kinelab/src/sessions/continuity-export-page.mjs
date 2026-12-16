import { requireProfile } from '../ironvane-profile.mjs';
/**
 * Standalone continuity export page logic (export.html).
 *
 * This page exists so the ORIGINAL Motion origin can serve an export path
 * even while its wildcard redirect sends everything else to the canonical
 * origin: the edge rule needs a path exception for /export.html plus the
 * exact module files this page imports (listed in
 * docs/continuity-export-import.md). It reads only this origin's
 * localStorage/IndexedDB, starts no camera, mounts no Anatomy surface, and
 * uploads nothing — export is a local file download.
 */

import { SessionStorage } from './session-storage.mjs';
import { VideoStore } from './video-store.mjs';
import { buildBundle, bundleToBlob, bundleFilename } from './continuity-bundle.mjs';
import { downloadBlob } from './export-helpers.mjs';

export async function exportThisOrigin({
  sessionStorage,
  videoStore,
  storage,
  sourceOrigin,
  includeVideos,
  download = downloadBlob,
} = {}) {
  requireProfile();
  const { bundle, videoBlobs, report } = await buildBundle({
    sessionStorage, videoStore, storage, sourceOrigin, includeVideos,
  });
  const withVideos = videoBlobs.size > 0;
  const blob = await bundleToBlob(bundle, videoBlobs);
  requireProfile();
  download(blob, bundleFilename(bundle, { withVideos }));
  return { bundle, report, withVideos };
}

function init() {
  const status = document.getElementById('export-status');
  const summary = document.getElementById('export-summary');
  const includeVideos = document.getElementById('export-include-videos');
  const button = document.getElementById('export-all-btn');
  const sessionStorage = new SessionStorage();
  const videoStore = new VideoStore();
  const index = sessionStorage.getIndex();
  const withVideo = index.filter(item => item.hasVideo).length;
  summary.textContent = index.length === 0
    ? `No saved sessions found on ${location.origin}. Settings can still be exported.`
    : `${index.length} saved session${index.length === 1 ? '' : 's'} on ${location.origin}` +
      (withVideo ? `, ${withVideo} with video.` : '.');
  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = 'Preparing export…';
    try {
      const { report, withVideos } = await exportThisOrigin({
        sessionStorage,
        videoStore,
        storage: localStorage,
        sourceOrigin: location.origin,
        includeVideos: includeVideos.checked,
      });
      const notes = [];
      if (report.missingSessionIds.length) notes.push(`${report.missingSessionIds.length} index entries had no data and were skipped`);
      if (report.videosMissing.length) notes.push(`${report.videosMissing.length} videos could not be read`);
      status.textContent =
        `Exported ${report.sessionCount} sessions${withVideos ? ` with ${report.videosIncluded} videos (zip)` : ' (JSON)'}. ` +
        `Import the file from the Sessions panel on the current KineLab address.` +
        (notes.length ? ` Note: ${notes.join('; ')}.` : '');
    } catch (err) {
      status.textContent = `Export failed: ${err?.message || err}`;
    } finally {
      button.disabled = false;
    }
  });
}

if (typeof document !== 'undefined' && document.getElementById('export-all-btn')) init();
