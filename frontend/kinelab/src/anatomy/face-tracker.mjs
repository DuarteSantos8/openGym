import { createObservation, isCurrentObservation } from './observation.mjs';

const FACE_POINTS = 478;
const MATRIX_SIZE = 4;
const MATRIX_VALUES = MATRIX_SIZE * MATRIX_SIZE;
// Use the intrinsic tag so real cross-realm Uint8Arrays work, not lookalike views.
const typedArrayTag = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get;

function single(items) {
  return Array.isArray(items) && items.length === 1 && Object.hasOwn(items, 0) ? items[0] : null;
}

function copyPose(transform, group) {
  if (transform?.rows !== MATRIX_SIZE || transform.columns !== MATRIX_SIZE) return null;
  const { data } = transform;
  if (!Array.isArray(data) || data.length !== MATRIX_VALUES) return null;
  const matrix = [];
  for (let i = 0; i < MATRIX_VALUES; i++) {
    if (!Object.hasOwn(data, i)) return null;
    const value = data[i];
    if (!Number.isFinite(value)) return null;
    matrix.push(value); // Preserve SDK order without assuming an orientation.
  }

  const categories = group?.categories;
  if (!Array.isArray(categories)) return null;
  let jawOpen;
  const { length } = categories;
  for (let i = 0; i < length; i++) {
    if (!Object.hasOwn(categories, i)) return null;
    const category = categories[i];
    const name = category?.categoryName;
    if (typeof name !== 'string') return null;
    if (name !== 'jawOpen') continue;
    if (jawOpen !== undefined) return null;
    const { score } = category;
    if (!Number.isFinite(score) || score < 0 || score > 1) return null;
    jawOpen = score;
  }
  return jawOpen === undefined ? null : Object.freeze({ matrix: Object.freeze(matrix), jawOpen });
}

/** Adapt an injected FaceLandmarker to a single T05 observation generation. */
export function createFaceTracker(runtime, options = {}) {
  // Bind the option values now, but leave the supplied array's bytes live until init.
  let bound = null;
  try {
    const { modelAssetBuffer, preferredDelegate = 'GPU' } = options ?? {};
    bound = { modelAssetBuffer, preferredDelegate };
  } catch {
    // Throwing option accessors leave init unavailable.
  }
  let closed = false;
  let initPromise = null;
  let resolveInit = null;
  let initializing = false;
  let closePromise = null;
  let resolveClose = null;
  let closingTask = false;
  let active = null;
  let detecting = false;
  let boundToken = null;
  let lastFrameId = -1;
  let lastTimeMs = -1;
  let poses = new WeakMap();

  function finishInit(ready) {
    const resolve = resolveInit;
    resolveInit = null;
    if (resolve) resolve(ready);
  }

  function finishClose() {
    if (initializing || detecting || closingTask) return;
    const resolve = resolveClose;
    resolveClose = null;
    resolve?.();
  }

  async function retireTask(task, closeTask) {
    closingTask = true;
    try {
      await Reflect.apply(closeTask, task, []);
    } catch {
      // The SDK close has settled; its errors do not escape retirement.
    } finally {
      closingTask = false;
      finishClose();
    }
  }

  async function initialize(config) {
    let candidate;
    let closeTask;
    try {
      if (config === null) return;
      const { modelAssetBuffer, preferredDelegate } = config;
      if (preferredDelegate !== 'GPU' && preferredDelegate !== 'CPU') return;
      if (Reflect.apply(typedArrayTag, modelAssetBuffer, []) !== 'Uint8Array') return;
      const bytes = new Uint8Array(modelAssetBuffer);
      if (bytes.length === 0 || closed) return;
      const load = runtime?.load;
      if (typeof load !== 'function' || closed) return;
      const loaded = await Reflect.apply(load, runtime, []);
      if (closed) return;

      const { module, fileset } = loaded ?? {};
      const factory = module?.FaceLandmarker;
      const create = factory?.createFromOptions;
      if (closed || fileset == null || typeof create !== 'function') return;
      const construct = delegate => Reflect.apply(create, factory, [fileset, {
        baseOptions: { modelAssetBuffer: new Uint8Array(bytes), delegate },
        runningMode: 'VIDEO', numFaces: 2,
        outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
      }]);
      try {
        candidate = await construct(preferredDelegate);
      } catch {
        if (closed || preferredDelegate !== 'GPU') return;
        candidate = await construct('CPU');
      }
      closeTask = candidate?.close;
      if (closed || typeof candidate !== 'object' || typeof closeTask !== 'function') return;
      const detectForVideo = candidate.detectForVideo;
      if (closed || typeof detectForVideo !== 'function') return;
      active = { task: candidate, closeTask, detectForVideo };
      candidate = null; // Only the adopted task moves to the detect/close lifecycle.
    } catch {
      // Latch unavailable; no SDK errors escape or survive initialization.
    } finally {
      finishInit(active !== null);
      if (candidate != null && typeof closeTask === 'function') void retireTask(candidate, closeTask);
      initializing = false;
      finishClose();
    }
  }

  function init() {
    if (closed) return Promise.resolve(false);
    if (initPromise) return initPromise;
    // Install the latch before any runtime accessor can reenter.
    initPromise = new Promise(resolve => { resolveInit = resolve; });
    const config = bound;
    bound = null;
    initializing = true;
    void initialize(config);
    return initPromise;
  }

  function releaseTask() {
    const owned = active;
    active = null;
    if (owned) void retireTask(owned.task, owned.closeTask);
  }

  function lostFace(stamp) {
    return !closed && stamp ? createObservation({ ...stamp, quality: 'lost' }) : null;
  }

  async function detect(input, timestampMs) {
    if (closed || !active || detecting) return null;
    detecting = true;
    let stamp;
    try {
      const { frame, body } = input ?? {};
      if (!frame || typeof frame !== 'object') return null;
      const { sessionToken, frameId, timeMs, source, quality, width, height } = body ?? {};
      // Check T05's brand at the supplied frame time, not against a second clock.
      if (source !== 'body' || quality === 'lost' || timestampMs !== timeMs ||
          !isCurrentObservation(body, { sessionToken, nowMs: timeMs }) || closed ||
          (boundToken !== null && sessionToken !== boundToken) || frameId <= lastFrameId || timeMs <= lastTimeMs) return null;
      boundToken = sessionToken;
      lastFrameId = frameId;
      lastTimeMs = timeMs;

      // The body lends a capture stamp only; one face is not a subject match.
      stamp = { source: 'face', sessionToken, frameId, timeMs, quality, width, height };
      const result = await Reflect.apply(active.detectForVideo, active.task, [frame, timeMs]);
      if (closed) return null;
      const image = single(result?.faceLandmarks);
      if (closed || !Array.isArray(image) || image.length !== FACE_POINTS) return lostFace(stamp);
      const pose = copyPose(single(result.facialTransformationMatrixes), single(result.faceBlendshapes));
      if (!pose || closed) return lostFace(stamp);
      const observation = createObservation({ ...stamp, landmarks: { image, world: null } });
      // T05 allows null placeholders, but usable face evidence requires every point.
      const points = observation?.landmarks.image;
      if (closed || points?.length !== FACE_POINTS || points.includes(null)) return lostFace(stamp);
      poses.set(observation, pose);
      return observation;
    } catch {
      // The stamp is only assigned after the submission was admitted.
      return lostFace(stamp);
    } finally {
      detecting = false;
      // T08 must not see this promise settle until the provider releases its borrow.
      if (closed) releaseTask();
      finishClose();
    }
  }

  function poseFor(observation) {
    return poses?.get(observation) ?? null;
  }

  // Fence immediately; the returned promise covers construction, use and task close.
  function close() {
    if (closed) return closePromise;
    closed = true;
    closePromise = new Promise(resolve => { resolveClose = resolve; });
    poses = null;
    bound = null;
    finishInit(false);
    if (!detecting) releaseTask();
    finishClose();
    return closePromise;
  }

  return { init, detect, poseFor, close };
}
