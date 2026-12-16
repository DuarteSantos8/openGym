// IronVane stages checksum-pinned models and the telemetry-free SDK at build time.
export const assetBase = () => new URL('../mediapipe/', document.baseURI).href;
export const MODEL_URLS = Object.freeze({
  heavy: 'pose_landmarker_heavy.task',
  full: 'pose_landmarker_full.task',
  lite: 'pose_landmarker_lite.task',
});

// Keep each static asset below the host's single-file limit.
export async function readModel(file, options, base = assetBase()) {
  const parts = file === MODEL_URLS.heavy ? [file + '.0', file + '.1'] : [file];
  const buffers = [];
  for (const part of parts) {
    const response = await fetch(new URL(part, base), options);
    if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
      throw new Error('Local pose model unavailable');
    }
    buffers.push(await response.arrayBuffer());
  }
  return new Response(new Blob(buffers));
}
