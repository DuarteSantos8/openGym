import { createObservation, isCurrentObservation } from './observation.mjs';

const HAND_POINTS = 21;
const EMPTY_HANDS = Object.freeze([]);
const typedArrayTag = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get;

function readHands(result, stamp) {
  const landmarks = result?.landmarks;
  const handedness = result?.handedness;
  if (!Array.isArray(landmarks) || !Array.isArray(handedness)) return null;
  const count = landmarks.length;
  if ((count !== 1 && count !== 2) || handedness.length !== count) return null;

  const hands = [];
  for (let i = 0; i < count; i++) {
    if (!Object.hasOwn(landmarks, i) || !Object.hasOwn(handedness, i)) return null;
    const image = landmarks[i];
    const categories = handedness[i];
    if (!Array.isArray(image) || image.length !== HAND_POINTS || !Array.isArray(categories) ||
        categories.length !== 1 || !Object.hasOwn(categories, 0)) return null;
    const category = categories[0];
    if (!category || typeof category !== 'object' || Array.isArray(category)) return null;
    const { categoryName, score } = category;
    if ((categoryName !== 'Left' && categoryName !== 'Right') ||
        !Number.isFinite(score) || score < 0 || score > 1) return null;

    const observation = createObservation({ ...stamp, landmarks: { image, world: null } });
    const copied = observation?.landmarks.image;
    // T05 checks finite coordinates and dense rows, but allows null placeholders.
    if (copied?.length !== HAND_POINTS || copied.includes(null)) return null;
    hands.push(Object.freeze({ observation, handedness: categoryName === 'Left' ? 'left' : 'right', score }));
  }
  return Object.freeze(hands);
}

/** Adapt an injected HandLandmarker to one source-frame session; T08 owns frames. */
export function createHandTracker(runtime, options = {}) {
  let bound = null;
  try {
    const { modelAssetBuffer, preferredDelegate = 'GPU' } = options ?? {};
    bound = { modelAssetBuffer, preferredDelegate };
  } catch {
    // Throwing option accessors leave initialization unavailable.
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
  let batches = new WeakMap();

  function finishInit(ready) {
    const resolve = resolveInit;
    resolveInit = null;
    resolve?.(ready);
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
    let task;
    let closeTask;
    try {
      if (!config) return;
      const { modelAssetBuffer, preferredDelegate } = config;
      if (preferredDelegate !== 'GPU' && preferredDelegate !== 'CPU') return;
      if (Reflect.apply(typedArrayTag, modelAssetBuffer, []) !== 'Uint8Array') return;
      // Take one snapshot before any provider access. Each attempt gets its own copy.
      const bytes = new Uint8Array(modelAssetBuffer);
      if (bytes.length === 0 || closed) return;
      const load = runtime?.load;
      if (closed || typeof load !== 'function') return;
      const loaded = await Reflect.apply(load, runtime, []);
      if (closed) return;
      const fileset = loaded?.fileset;
      if (closed || fileset == null) return;
      const module = loaded?.module;
      if (closed) return;
      const factory = module?.HandLandmarker;
      if (closed) return;
      const create = factory?.createFromOptions;
      if (closed || typeof create !== 'function') return;
      const construct = delegate => Reflect.apply(create, factory, [fileset, {
        baseOptions: { modelAssetBuffer: new Uint8Array(bytes), delegate }, runningMode: 'VIDEO', numHands: 2,
      }]);
      try {
        task = await construct(preferredDelegate);
      } catch {
        if (closed || preferredDelegate !== 'GPU') return;
        task = await construct('CPU');
      }
      closeTask = task?.close;
      if (closed || !task || typeof task !== 'object' || typeof closeTask !== 'function') return;
      const detectForVideo = task.detectForVideo;
      if (closed || typeof detectForVideo !== 'function') return;
      active = { task, closeTask, detectForVideo };
      task = null; // Ownership transferred to the live detector.
    } catch {
      // Runtime, task access, and terminal construction failures latch unavailable.
    } finally {
      finishInit(active !== null);
      if (task != null && typeof closeTask === 'function') void retireTask(task, closeTask);
      initializing = false;
      finishClose();
    }
  }

  function init() {
    if (closed) return Promise.resolve(false);
    if (initPromise) return initPromise;
    // Install the latch before even a runtime getter can reenter.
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

  async function detect(input, timestampMs) {
    if (closed || !active || detecting) return null;
    detecting = true;
    try {
      const { frame, body } = input ?? {};
      if (!frame || typeof frame !== 'object' || closed) return null;
      const sessionToken = body?.sessionToken;
      if (closed || !isCurrentObservation(body, { sessionToken, nowMs: timestampMs })) return null;
      const { source, frameId, timeMs, quality, width, height } = body;
      if (source !== 'body' || quality === 'lost' || timeMs !== timestampMs ||
          (boundToken !== null && sessionToken !== boundToken) || frameId <= lastFrameId || timeMs <= lastTimeMs) return null;
      boundToken = sessionToken;
      lastFrameId = frameId;
      lastTimeMs = timeMs;

      const stamp = { source: 'hand', sessionToken, frameId, timeMs, quality, width, height };
      let hands = EMPTY_HANDS;
      try {
        const result = await Reflect.apply(active.detectForVideo, active.task, [frame, timeMs]);
        if (!closed) hands = readHands(result, stamp) ?? EMPTY_HANDS;
      } catch {
        // An accepted current frame with unusable evidence publishes a fresh loss.
      }
      if (closed) return null;
      let carrier;
      if (hands.length === 0) {
        carrier = createObservation({ ...stamp, quality: 'lost' });
      } else if (hands.length === 1) {
        carrier = hands[0].observation;
      } else {
        const image = hands.flatMap(({ observation }) => observation.landmarks.image);
        carrier = createObservation({ ...stamp, landmarks: { image, world: null } });
      }
      // The carrier is a notification, not a choice of hand or subject.
      batches.set(carrier, hands);
      return carrier;
    } catch {
      // Invalid input access does not consume a frame or call the detector.
      return null;
    } finally {
      detecting = false;
      // Do not settle the borrow or retire the provider while it is still using the frame.
      if (closed) releaseTask();
      finishClose();
    }
  }

  function handsFor(carrier) {
    return batches?.get(carrier) ?? null;
  }

  // Fence immediately; the returned promise covers construction, use and task close.
  function close() {
    if (closed) return closePromise;
    closed = true;
    closePromise = new Promise(resolve => { resolveClose = resolve; });
    batches = null;
    bound = null;
    finishInit(false);
    if (!detecting) releaseTask();
    finishClose();
    return closePromise;
  }

  return { init, detect, handsFor, close };
}
