/**
 * Authorization gate for the Anatomy development surface.
 *
 * The surface may mount in exactly two environments:
 *
 * 1. The opt-in loopback development server (`serve.py --anatomy-dev`), which
 *    stamps the entry with the local marker and serves it over http on the
 *    literal 127.0.0.1 host.
 * 2. The dedicated KineLab Anatomy Cloud Preview deployment, whose build
 *    stamps the entry with the cloud-preview marker and which is served over
 *    https from that single Pages project's hosts.
 *
 * Both environments require a top-level window. The gate reads only the
 * protocol, the hostname, the framing state, and the build-stamped marker:
 * neither persisted settings nor query strings/fragments can satisfy it, and
 * copying a stamped entry to another origin does not authorize it there.
 */

export const ANATOMY_LOCAL_MARKER = Object.freeze({ name: 'kinelab-anatomy-dev', content: 'local-preview-v1' });
export const ANATOMY_CLOUD_PREVIEW_MARKER = Object.freeze({ name: 'kinelab-anatomy-preview', content: 'cloud-preview-v1' });

// The one Pages project authorized to host the cloud preview. Its deployment
// and branch hosts are subdomains of this project host.
export const ANATOMY_CLOUD_PREVIEW_HOST = 'kinelab-anatomy-preview.pages.dev';

function isCloudPreviewHost(hostname) {
  return hostname === ANATOMY_CLOUD_PREVIEW_HOST ||
    (typeof hostname === 'string' && hostname.endsWith(`.${ANATOMY_CLOUD_PREVIEW_HOST}`));
}

/** The original loopback rule, unchanged. */
export function isLoopbackAnatomyPage({ protocol, hostname, topIsSelf, hasLocalMarker } = {}) {
  return protocol === 'http:' && hostname === '127.0.0.1' && topIsSelf === true && hasLocalMarker === true;
}

/** The authorized HTTPS preview rule: marker + allowlisted host + top window. */
export function isCloudPreviewAnatomyPage({ protocol, hostname, topIsSelf, hasPreviewMarker } = {}) {
  return protocol === 'https:' && topIsSelf === true && hasPreviewMarker === true && isCloudPreviewHost(hostname);
}

export function isAnatomySurfaceAuthorized(env) {
  const page = env !== null && typeof env === 'object' ? env : {};
  return isLoopbackAnatomyPage(page) || isCloudPreviewAnatomyPage(page);
}

function hasMarker(doc, { name, content }) {
  try {
    return doc?.head?.querySelector(`meta[name="${name}"][content="${content}"]`) != null;
  } catch {
    return false;
  }
}

/** Read the live page environment and decide whether the surface may mount. */
export function readAnatomySurfaceAuthorization() {
  const location = globalThis.location;
  let topIsSelf = false;
  try { topIsSelf = globalThis.window?.top === globalThis.window; } catch { topIsSelf = false; }
  return isAnatomySurfaceAuthorized({
    protocol: location?.protocol,
    hostname: location?.hostname,
    topIsSelf,
    hasLocalMarker: hasMarker(globalThis.document, ANATOMY_LOCAL_MARKER),
    hasPreviewMarker: hasMarker(globalThis.document, ANATOMY_CLOUD_PREVIEW_MARKER),
  });
}
