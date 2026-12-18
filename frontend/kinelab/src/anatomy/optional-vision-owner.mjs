import { createFaceTracker } from './face-tracker.mjs';
import { createHandTracker } from './hand-tracker.mjs';
import { bindingCompletion, hasUnsafeThen } from './qualified-binding.mjs';
import { admitVisionResources, createQualifiedTransport } from './qualified-resources.mjs';

const NOT_READY = Promise.resolve(false);

function configuration(options) {
  try {
    const { origin, fetch, manifest, reviewedManifest, createRuntime, preferredDelegate = 'GPU' } = options ?? {};
    if (typeof createRuntime !== 'function' || (preferredDelegate !== 'GPU' && preferredDelegate !== 'CPU')) return null;
    const pins = admitVisionResources(manifest, reviewedManifest);
    const transport = pins && createQualifiedTransport(origin, fetch);
    return transport ? { pins, transport, createRuntime, preferredDelegate } : null;
  } catch { return null; }
}

function bindTask(module, key) {
  const task = module?.[key];
  const create = task?.createFromOptions;
  if (typeof create !== 'function') throw new Error('Qualified task factory unavailable');
  return { createFromOptions: (fileset, options) => Reflect.apply(create, task, [fileset, options]) };
}

/**
 * No work before enable(sessionToken). The independently reviewed provider
 * consumes the verified bytes without refetching and can read cancellation.aborted.
 * Return { module, fileset, release } as a fresh exclusive lease, or explicitly
 * { module, fileset, stateless: true } when no activation resources are owned.
 * Return directly or via a same-realm native Promise, not a custom thenable.
 * Unhanded resources are the provider's responsibility. Promises must not settle
 * before their actual use/cleanup ends, including on rejection. Only the scheduler
 * owns frames. The optional readiness promise must not gate Motion.
 */
export function createOptionalVisionOwner(options) {
  const config = configuration(options);
  const claimed = new WeakSet();
  let current = null;
  let busy = false; // One generation from its first optional read through final release.
  let latestSession = -1;
  let status = config ? 'disabled' : 'unavailable';
  const live = entry => current === entry && entry.live;

  async function readPins(entry, pins) {
    const reads = pins.map(pin => config.transport.readPinned(pin, entry.abort.signal));
    try {
      return await Promise.all(reads.map(({ result }) => result));
    } catch (error) {
      fail(entry); // Veto readiness now; only the Vision slot waits for physical retirement.
      await Promise.all(reads.map(({ drained }) => drained));
      throw error;
    }
  }

  async function loadRuntime(entry) {
    if (!live(entry)) return null;
    const { pins, createRuntime } = config;
    const [sdk, wasmLoader, wasmBinary] = await readPins(entry, [pins.sdk, pins.wasmLoader, pins.wasmBinary]);
    if (!live(entry)) return null;
    const cancellation = Object.freeze({ get aborted() { return !live(entry); } });
    let loaded = createRuntime(Object.freeze({ sdk, wasmLoader, wasmBinary }), cancellation);
    await bindingCompletion(loaded, value => { loaded = value; });

    // Claim cleanup before checking readiness or binding any SDK accessors, including for a late result.
    if (loaded == null || claimed.has(loaded)) throw new Error('Qualified runtime binding unavailable');
    const release = loaded.release;
    if (typeof release === 'function') {
      claimed.add(loaded);
      entry.releaseRuntime = () => Reflect.apply(release, loaded, []);
    } else if (release !== undefined || Object.getOwnPropertyDescriptor(loaded, 'stateless')?.value !== true) {
      throw new Error('Qualified runtime must be stateless or provide an exclusive lease');
    }
    if (!live(entry)) return null;
    if (hasUnsafeThen(loaded)) throw new Error('Qualified runtime binding cannot have an accessor or callable then');
    const { module, fileset } = loaded;
    if (!fileset || typeof fileset !== 'object' || Array.isArray(fileset)) throw new Error('Qualified fileset unavailable');
    return {
      module: { FaceLandmarker: bindTask(module, 'FaceLandmarker'), HandLandmarker: bindTask(module, 'HandLandmarker') },
      fileset,
    };
  }

  async function initialize(entry) {
    if (!live(entry)) return;
    try {
      const { pins, preferredDelegate } = config;
      const [faceModel, handModel] = await readPins(entry, [pins.faceModel, pins.handModel]);
      if (!live(entry)) return;
      // Both tracker drains include this shared load, which may outlive public init().
      let loading;
      const runtime = { load: () => loading ??= Promise.resolve().then(() => loadRuntime(entry)) };
      const face = entry.face = createFaceTracker(runtime, { modelAssetBuffer: faceModel, preferredDelegate });
      const hand = entry.hand = createHandTracker(runtime, { modelAssetBuffer: handModel, preferredDelegate });
      const init = async tracker => {
        if (!await tracker.init()) fail(entry); // Retire the sibling even if its constructor is still pending.
      };
      await Promise.all([init(face), init(hand)]);
      if (!live(entry)) return;
      status = 'ready';
      entry.settle(true);
    } catch { fail(entry); }
  }

  async function own(entry) {
    await initialize(entry);
    await entry.retired;
    await Promise.all([entry.face?.close(), entry.hand?.close()]);
    entry.face = entry.hand = null;
    const release = entry.releaseRuntime;
    entry.releaseRuntime = null;
    try { await release?.(); } catch { /* Settled release errors do not reach Motion. */ }
    busy = false;
    pump();
  }

  function pump() {
    const entry = current;
    if (busy || !entry?.live) return;
    busy = true;
    queueMicrotask(() => { void own(entry); });
  }

  function retire(entry) {
    if (!entry?.live) return;
    entry.live = false;
    entry.settle(false);
    entry.finishRetirement();
    // Fence the tasks now; own() retains the generation until both physical drains finish.
    entry.face?.close();
    entry.hand?.close();
    entry.abort.abort();
  }

  function fail(entry) {
    if (!live(entry)) return;
    status = 'unavailable';
    retire(entry); // Latch failure until withdrawal or a new session.
  }

  function enable(sessionToken) {
    if (!config || !Number.isSafeInteger(sessionToken) || sessionToken < 0 || sessionToken < latestSession) return NOT_READY;
    if (current?.token === sessionToken) return current.promise;
    const previous = current;
    let settle, finishRetirement;
    const promise = new Promise(resolve => { settle = resolve; });
    const retired = new Promise(resolve => { finishRetirement = resolve; });
    const entry = { token: sessionToken, live: true, promise, settle, retired, finishRetirement,
      abort: new AbortController(), face: null, hand: null, releaseRuntime: null };
    current = entry;
    latestSession = sessionToken;
    status = 'loading';
    retire(previous);
    pump(); // While busy, only the latest enabled intent is kept; OFF removes it.
    return promise;
  }

  function disable() {
    const previous = current;
    current = null;
    status = config ? 'disabled' : 'unavailable';
    retire(previous);
  }

  async function run(source, input) {
    const entry = current;
    if (status !== 'ready') return null;
    const tracker = source === 'face' ? entry.face : source === 'hand' ? entry.hand : null;
    if (!tracker) return null;
    try {
      const { body, frame } = input ?? {};
      if (body?.sessionToken !== entry.token || !live(entry)) return null;
      const output = await tracker.detect({ body, frame }, body.timeMs);
      return live(entry) ? output : null;
    } catch { return null; }
  }

  return Object.freeze({
    get status() { return status; },
    enable, disable, stop: disable, run,
    // Raw candidates, not identification or placement for the body supplying the stamp.
    poseFor: observation => status === 'ready' ? current.face.poseFor(observation) : null,
    handsFor: observation => status === 'ready' ? current.hand.handsFor(observation) : null,
  });
}
