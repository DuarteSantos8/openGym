const MAX_BYTES = 32 * 1024 * 1024;
const SEGMENT = '[a-z0-9][a-z0-9_-]{0,63}';
const LOCAL_PATH = new RegExp(`^assets/anatomy/(?:${SEGMENT}/)*${SEGMENT}\\.(?:mjs|js|wasm|task|glb)$`);
const VISION_FILES = Object.freeze({ sdk: '.mjs', wasmLoader: '.js', wasmBinary: '.wasm',
  faceModel: '.task', handModel: '.task' });
const PIN_FIELDS = ['path', 'bytes', 'sha256'];
const MANIFEST_FIELDS = ['version', 'sdkVersion', 'resources'];
const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
const byteViewKind = Object.getOwnPropertyDescriptor(typedArrayPrototype, Symbol.toStringTag).get;
const byteViewSize = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteLength').get;

export function ownData(value, key) {
  const field = Object.getOwnPropertyDescriptor(value, key);
  return field?.enumerable && Object.hasOwn(field, 'value') ? field.value : undefined;
}

export function dataRecord(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if ((prototype !== Object.prototype && prototype !== null) || Reflect.ownKeys(value).length !== keys.length) return null;
  const entries = keys.map(key => [key, ownData(value, key)]);
  return entries.some(([, data]) => data === undefined) ? null : Object.fromEntries(entries);
}

export function dataList(value, max, allowNullPrototype = false) {
  if (!Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Array.prototype && !(allowNullPrototype && prototype === null)) return null;
  const length = Object.getOwnPropertyDescriptor(value, 'length')?.value;
  if (!Number.isSafeInteger(length) || length < 0 || length > max || Reflect.ownKeys(value).length !== length + 1) return null;
  const entries = Array.from({ length }, (_, index) => ownData(value, index));
  return entries.includes(undefined) ? null : entries;
}

function isLocalPath(path) {
  return typeof path === 'string' && path.length <= 240 && path.trim() === path && LOCAL_PATH.test(path);
}

function readVisionManifest(input) {
  const top = dataRecord(input, MANIFEST_FIELDS);
  if (top?.version !== 1 || top.sdkVersion !== '1.2.3') return null;
  const resources = dataRecord(top.resources, Object.keys(VISION_FILES));
  if (!resources) return null;
  const inputs = new Set([input, top.resources]);
  const paths = new Set();
  const pins = {};
  for (const [id, suffix] of Object.entries(VISION_FILES)) {
    const entry = dataRecord(resources[id], PIN_FIELDS);
    if (!entry || !isLocalPath(entry.path) || !entry.path.endsWith(suffix) || paths.has(entry.path) ||
        !Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > MAX_BYTES ||
        typeof entry.sha256 !== 'string' || entry.sha256.length !== 64 || /[^a-f0-9]/.test(entry.sha256)) return null;
    inputs.add(resources[id]);
    paths.add(entry.path);
    pins[id] = Object.freeze(entry);
  }
  return { pins: Object.freeze(pins), inputs };
}

/** A candidate cannot grant itself authority. Neither inventory is fetched by this module. */
export function admitVisionResources(manifest, reviewedManifest) {
  try {
    const candidate = readVisionManifest(manifest);
    const review = readVisionManifest(reviewedManifest);
    if (!candidate || !review || [...candidate.inputs].some(row => review.inputs.has(row))) return null;
    for (const id of Object.keys(VISION_FILES)) {
      if (PIN_FIELDS.some(field => candidate.pins[id][field] !== review.pins[id][field])) return null;
    }
    return candidate.pins;
  } catch { return null; }
}

export async function ignoreFailure(cleanup) {
  try { await cleanup(); } catch { /* Best-effort, never a Motion error. */ }
}

async function readBody(body, limit, signal, startCancel) {
  const reader = body.getReader();
  let data = new Uint8Array(0);
  let size = 0;
  let ended = false;
  let cancelled = false;
  function cancel() {
    if (cancelled) return;
    cancelled = true;
    // End pending reads and unlock independently of the source's cleanup promise.
    startCancel(() => reader.cancel());
  }
  try {
    signal.addEventListener('abort', cancel, { once: true });
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) { ended = true; break; }
      if (byteViewKind.call(value) !== 'Uint8Array') throw new Error('Invalid qualified response chunk');
      const length = byteViewSize.call(value);
      if (length > limit - size) throw new Error('Invalid qualified response size');
      const next = size + length;
      if (next > data.byteLength) {
        const larger = new Uint8Array(Math.min(limit, Math.max(next, 4096, data.byteLength * 2)));
        larger.set(data);
        data = larger;
      }
      data.set(value, size);
      size = next;
    }
    return data.byteLength === size ? data : data.slice(0, size);
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!ended) cancel();
    reader.releaseLock();
  }
}

/**
 * Only hop to the app's static asset directory. The injected Fetch-compatible
 * provider must honor the request signal and supply a ReadableStream of bytes.
 * No ambient fetch or import fallback.
 */
export function createQualifiedTransport(origin, fetch) {
  try {
    if (typeof origin !== 'string' || typeof fetch !== 'function' || typeof AbortController !== 'function') return null;
    const target = new URL(origin);
    const loopback = target.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname);
    const here = globalThis.location?.origin;
    const subtle = globalThis.crypto?.subtle;
    const digest = subtle?.digest;
    if (origin !== target.origin || (!loopback && target.protocol !== 'https:') || (here != null && here !== origin) ||
        typeof digest !== 'function') return null;

    async function read(path, signal, limit = MAX_BYTES, startCancel = ignoreFailure) {
      if (!isLocalPath(path) || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_BYTES) {
        throw new Error('Unqualified resource path or size limit');
      }
      signal.throwIfAborted();
      const url = `${origin}/${path}`;
      const response = await fetch(url, { method: 'GET', mode: 'same-origin', credentials: 'omit', redirect: 'error',
        referrerPolicy: 'no-referrer', cache: 'no-store', signal });
      if (signal.aborted || response?.ok !== true || response.status !== 200 || response.redirected !== false || response.url !== url) {
        void startCancel(() => response?.body?.cancel());
        throw new Error('Unqualified resource response');
      }
      return readBody(response.body, limit, signal, startCancel);
    }

    function readPinned(pin, signal) {
      let sourceCancel;
      const result = verify();
      // A read can start at most one cancel (response body or acquired reader),
      // possibly after abort if the response arrives late. Join it after the read settles.
      const joinCancel = () => sourceCancel;
      return { result, drained: result.then(joinCancel, joinCancel) };

      async function verify() {
        const bytes = await read(pin.path, signal, pin.bytes, cleanup => { sourceCancel = ignoreFailure(cleanup); });
        signal.throwIfAborted();
        if (bytes.byteLength !== pin.bytes) throw new Error('Qualified byte count mismatch');
        const hash = await Reflect.apply(digest, subtle, ['SHA-256', bytes]);
        signal.throwIfAborted();
        const hex = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
        if (hex !== pin.sha256) throw new Error('Qualified SHA-256 mismatch');
        return bytes;
      }
    }

    return Object.freeze({ read, readPinned });
  } catch { return null; }
}
