const MAX_ENTRIES = 256;
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_JSON_BYTES = 1024 * 1024;
const ID_SEGMENT = '[a-z0-9][a-z0-9-]{0,63}';
const SLUG = new RegExp(`^${ID_SEGMENT}$`);
const LOCAL_PATH = new RegExp(`^assets/anatomy/(?:${ID_SEGMENT}/)*${ID_SEGMENT}\\.glb$`);
const LICENSE_IDS = new Set(['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'CC-BY-SA-2.1-JP']);
const SIDES = new Set(['left', 'right', 'midline', 'none']);
const SCALARS = ['id', 'path', 'sha256', 'bytes', 'metersPerUnit', 'side', 'parent', 'lod'];
const ENTRY = [...SCALARS, 'source', 'license'];
const SOURCE = ['url', 'version', 'assetId', 'path'];
const LICENSE = ['id', 'attribution', 'changes'];
const MANIFEST = ['version', 'assets'];

const isObject = value => value !== null && typeof value === 'object';
const shortText = (value, limit = 512) => typeof value === 'string' && value.length > 0 &&
  value.length <= limit && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
const isSlug = value => shortText(value, 64) && SLUG.test(value);

function ownData(input, key) {
  const field = Object.getOwnPropertyDescriptor(input, key);
  return field?.enumerable && Object.hasOwn(field, 'value') ? field.value : undefined;
}

function readRecord(input, fields) {
  if (!isObject(input) || Array.isArray(input)) return null;
  const prototype = Object.getPrototypeOf(input);
  if ((prototype !== Object.prototype && prototype !== null) || Reflect.ownKeys(input).length !== fields.length) return null;
  const pairs = [];
  for (const key of fields) {
    const value = ownData(input, key);
    // The version-1 shape permits null in specific fields, but never undefined.
    if (value === undefined) return null;
    pairs.push([key, value]);
  }
  return Object.fromEntries(pairs);
}

function provenanceUrl(value) {
  if (!shortText(value)) return false;
  // URL is used as a parser only. This value never reaches the byte provider.
  const parsed = new URL(value);
  return parsed.protocol === 'https:' && !parsed.username && !parsed.password && parsed.href === value;
}

function snapshotEntry(input, identities) {
  const entry = readRecord(input, ENTRY);
  if (!entry) return null;
  const { id, path, sha256, bytes, metersPerUnit, side, parent, lod } = entry;
  if (!isSlug(id) || !shortText(path, 240) || !LOCAL_PATH.test(path) ||
      typeof sha256 !== 'string' || sha256.length !== 64 || /[^0-9a-f]/.test(sha256) ||
      !Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_BYTES ||
      !Number.isFinite(metersPerUnit) || metersPerUnit <= 0 || !SIDES.has(side) ||
      (parent !== null && !isSlug(parent)) || !Number.isInteger(lod) || lod < 0 || lod > 3) return null;

  const source = readRecord(entry.source, SOURCE);
  const license = readRecord(entry.license, LICENSE);
  if (!source || !license || !provenanceUrl(source.url) || !shortText(source.version, 128) ||
      !shortText(source.assetId, 128) || !shortText(source.path) || !LICENSE_IDS.has(license.id) ||
      !shortText(license.attribution) || !shortText(license.changes)) return null;

  identities.add(input).add(entry.source).add(entry.license);
  entry.source = Object.freeze(source);
  entry.license = Object.freeze(license);
  return Object.freeze(entry);
}

function indexInventory(input) {
  if (!Array.isArray(input)) return null;
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Array.prototype && prototype !== null) return null;
  const size = Object.getOwnPropertyDescriptor(input, 'length')?.value;
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_ENTRIES || Reflect.ownKeys(input).length !== size + 1) return null;
  const entries = new Map();
  const paths = new Set();
  const identities = new Set([input]);
  for (let index = 0; index < size; index++) {
    const entry = snapshotEntry(ownData(input, index), identities);
    if (!entry || entries.has(entry.id) || paths.has(entry.path)) return null;
    entries.set(entry.id, entry);
    paths.add(entry.path);
  }
  return { entries, identities };
}

const sameValues = (left, right, fields) => fields.every(key => Object.is(left[key], right[key]));

function admit(manifest, reviewedAssets) {
  try {
    const shape = readRecord(manifest, MANIFEST);
    if (shape?.version !== 1) return null;
    const candidate = indexInventory(shape.assets);
    const reviewed = indexInventory(reviewedAssets);
    if (!candidate || !reviewed) return null;
    // Reject shared input records; the caller must source the pins independently.
    for (const object of candidate.identities) if (reviewed.identities.has(object)) return null;
    for (const entry of candidate.entries.values()) {
      const pin = reviewed.entries.get(entry.id);
      if (!pin || !sameValues(entry, pin, SCALARS) || !sameValues(entry.source, pin.source, SOURCE) ||
          !sameValues(entry.license, pin.license, LICENSE)) return null;
    }
    return candidate.entries;
  } catch {
    // A malformed catalog, including a throwing descriptor trap, admits nothing.
    return null;
  }
}

// Intrinsic brand/length checks handle views from other realms and ignore shadowed properties.
const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
const typedArrayKind = Object.getOwnPropertyDescriptor(typedArrayPrototype, Symbol.toStringTag).get;
const typedArraySize = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteLength').get;
const arrayBufferSize = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;

function ownBytes(input, expected) {
  const isByteView = typedArrayKind.call(input) === 'Uint8Array';
  const size = (isByteView ? typedArraySize : arrayBufferSize).call(input);
  if (size !== expected) throw new Error('Asset byte length differs from the reviewed length');
  const copy = new Uint8Array(expected);
  copy.set(isByteView ? input : new Uint8Array(input));
  return copy;
}

const toHex = buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const HEADER_SIZE = 12;
const CHUNK_HEADER_SIZE = 8;
const FORBIDDEN_GLTF_FIELDS = new Set(['uri', 'extensions', 'extensionsUsed', 'extensionsRequired']);

function endOfChunk(view, offset, kind, limit) {
  const start = offset + CHUNK_HEADER_SIZE;
  if (start > view.byteLength) throw new Error('Incomplete GLB chunk header');
  const length = view.getUint32(offset, true);
  const end = start + length;
  if (length % 4 !== 0 || length > limit || end > view.byteLength || view.getUint32(offset + 4, true) !== kind) {
    throw new Error('Invalid GLB chunk');
  }
  return end;
}

function checkGlb(bytes) {
  const view = new DataView(bytes.buffer);
  if (view.byteLength < HEADER_SIZE || view.getUint32(0, true) !== GLB_MAGIC ||
      view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== view.byteLength) {
    throw new Error('Invalid GLB 2 header');
  }
  const jsonEnd = endOfChunk(view, HEADER_SIZE, JSON_CHUNK, MAX_JSON_BYTES);
  if (jsonEnd !== view.byteLength && endOfChunk(view, jsonEnd, BIN_CHUNK, MAX_BYTES) !== view.byteLength) {
    throw new Error('Unexpected trailing GLB data');
  }
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const json = JSON.parse(decoder.decode(bytes.subarray(HEADER_SIZE + CHUNK_HEADER_SIZE, jsonEnd)));
  if (!isObject(json) || !Object.hasOwn(json, 'asset') || !isObject(json.asset) ||
      !Object.hasOwn(json.asset, 'version') || json.asset.version !== '2.0') throw new Error('Expected glTF 2.0 JSON');

  // Walk parsed JSON iteratively, including extras and arrays. No decoder plugins or external resources.
  const pending = [json];
  while (pending.length) {
    const node = pending.pop();
    for (const key of Object.keys(node)) {
      if (FORBIDDEN_GLTF_FIELDS.has(key)) throw new Error('GLB URI and extension fields are not supported');
      if (isObject(node[key])) pending.push(node[key]);
    }
  }
}

async function observeHook(result, onRejection) {
  try {
    await result; // Do not access the returned promise's public .catch.
  } catch (error) {
    onRejection?.(error);
  }
}

function notify(hook, value, onFailure) {
  if (!hook) return;
  try {
    const result = hook(value);
    if (result != null) void observeHook(result, onFailure);
  } catch (error) {
    onFailure?.(error);
  }
}

const NativePromise = Promise;
const nativeThen = NativePromise.prototype.then;
const nativeSpecies = Object.getOwnPropertyDescriptor(NativePromise, Symbol.species)?.get;

function effectiveDescriptor(input, key) {
  for (let object = input; object !== null; object = Object.getPrototypeOf(object)) {
    const field = Object.getOwnPropertyDescriptor(object, key);
    if (field) return field;
  }
  return undefined;
}

function decoderCompletion(result, takeAsset) {
  if (!isObject(result)) return null;
  // The intrinsic checks the Promise brand, then consults its constructor for species.
  const constructor = effectiveDescriptor(result, 'constructor');
  if (!constructor || !Object.hasOwn(constructor, 'value') || constructor.value !== NativePromise) return null;
  if (!nativeSpecies || Object.getOwnPropertyDescriptor(NativePromise, Symbol.species)?.get !== nativeSpecies) return null;
  try {
    return Reflect.apply(nativeThen, result, [takeAsset]);
  } catch {
    // A matching constructor doesn't confer the native Promise brand.
    return null;
  }
}

function hasUnsafeThen(asset) {
  const field = effectiveDescriptor(asset, 'then');
  return field !== undefined && (!Object.hasOwn(field, 'value') || typeof field.value === 'function');
}

function settle(request, value) {
  const resolve = request.resolve;
  request.resolve = null;
  resolve?.(value);
}

/**
 * Load explicitly against independently sourced review pins. Clients borrow assets until release.
 * A future transport adapter must resolve paths on the app origin and reject redirects;
 * the decoder must use only the verified self-contained bytes. It returns an ordinary resource
 * directly or via a same-realm native Promise, not a custom thenable.
 */
export function createAssetLoader({ manifest, reviewedAssets = [], fetchAsset, decode, dispose: disposeAsset, onError } = {}) {
  if ([fetchAsset, decode, disposeAsset].some(fn => typeof fn !== 'function') ||
      (onError != null && typeof onError !== 'function')) throw new TypeError('Expected callable fetchAsset, decode and dispose');

  const packs = new Map();
  const admitted = admit(manifest, reviewedAssets);
  if (admitted) for (const [id, entry] of admitted) packs.set(id, { entry, active: null, busy: false });
  const seen = new WeakSet();
  let stopped = false;
  const isCurrent = (pack, request) => !stopped && request !== null && pack.active === request;
  const report = error => notify(onError, error);
  const close = asset => notify(disposeAsset, asset, report);

  function schedule(pack) {
    if (stopped || pack.busy || !pack.active || pack.active.asset) return;
    // Reserve one dispatch/pipeline; the active slot can hold one replacement while it runs.
    pack.busy = true;
    queueMicrotask(() => { void run(pack); });
  }

  async function run(pack) {
    const request = pack.active;
    const { entry } = pack;
    let unpublished = null;
    try {
      if (!isCurrent(pack, request)) return;
      let bytes;
      {
        const input = await fetchAsset(entry.path);
        if (!isCurrent(pack, request)) return;
        bytes = ownBytes(input, entry.bytes);
      }
      const subtle = globalThis.crypto?.subtle;
      const digest = subtle?.digest;
      if (typeof digest !== 'function') throw new Error('Native SHA-256 is unavailable');
      if (!isCurrent(pack, request)) return;
      const hash = await Reflect.apply(digest, subtle, ['SHA-256', bytes]);
      if (!isCurrent(pack, request)) return;
      if (toHex(hash) !== entry.sha256) throw new Error('Asset SHA-256 differs from the reviewed digest');
      checkGlb(bytes);
      if (!isCurrent(pack, request)) return;
      let asset = decode(bytes, entry);
      // Await native completion or null, never the resource. Even synchronous decode must
      // yield before publication so a release queued by the decoder takes effect first.
      const completion = decoderCompletion(asset, value => { asset = value; });
      await completion;
      if (!isObject(asset) || seen.has(asset)) throw new TypeError('Decoder must return a fresh exclusive asset object');
      // Claim the original object before rejecting it or calling any cleanup hook.
      seen.add(asset);
      unpublished = asset;
      if (!isCurrent(pack, request)) return;
      if (hasUnsafeThen(asset)) throw new TypeError('Decoder asset cannot have an accessor or callable then');
      request.asset = asset;
      unpublished = null;
      settle(request, asset);
    } catch (error) {
      if (isCurrent(pack, request)) {
        pack.active = null;
        settle(request, null);
        // Detach the failed generation first so a reentrant caller can deliberately retry.
        report(error);
      }
    } finally {
      // Active failures have already detached and settled. Keep the slot reserved through cleanup.
      if (unpublished) close(unpublished);
      pack.busy = false;
      schedule(pack);
    }
  }

  function loadPack(id) {
    const pack = !stopped && packs.get(id);
    if (!pack) return Promise.resolve(null);
    if (pack.active) return pack.active.promise;
    let resolve;
    const promise = new Promise(complete => { resolve = complete; });
    pack.active = { promise, resolve, asset: null };
    schedule(pack);
    return promise;
  }

  function deactivate(pack) {
    const request = pack.active;
    pack.active = null;
    if (!request) return null;
    settle(request, null);
    return request.asset;
  }

  function release(id) {
    const pack = packs.get(id);
    const asset = pack && deactivate(pack);
    if (asset) close(asset);
  }

  function dispose() {
    if (stopped) return;
    stopped = true;
    const assets = [];
    for (const pack of packs.values()) {
      const asset = deactivate(pack);
      if (asset) assets.push(asset);
    }
    packs.clear();
    for (const asset of assets) close(asset);
  }

  return { loadPack, release, dispose };
}
