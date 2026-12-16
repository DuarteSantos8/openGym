import { createProjection } from './projection.mjs';

const MAX_DPR = 2;
const MAX_BUFFER_AXIS = 4096;
const positiveFinite = value => Number.isFinite(value) && value > 0;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNormalized = value => Number.isFinite(value) && value >= 0 && value <= 1;

function acquireContext(canvas) {
  for (const kind of ['webgl2', 'webgl', 'experimental-webgl']) {
    const context = canvas.getContext(kind, { alpha: true });
    if (!context) continue;
    // Canvas context attributes are fixed at creation. Don't accept an opaque or lost context.
    return !context.isContextLost() && context.getContextAttributes()?.alpha === true ? context : null;
  }
  return null;
}

function readViewport(input, create) {
  if (!isRecord(input)) return null;
  const { width, height, sourceWidth = width, sourceHeight = height,
    dpr = 1, fit = 'contain', mirrored = false } = input;
  if (![width, height, sourceWidth, sourceHeight, dpr].every(positiveFinite) ||
      (fit !== 'contain' && fit !== 'cover') || typeof mirrored !== 'boolean') return null;
  const ratio = Math.min(dpr, MAX_DPR);
  const validAxis = css => {
    const pixels = Math.floor(css * ratio); // Match r160's drawing-buffer rounding.
    return pixels >= 1 && pixels <= MAX_BUFFER_AXIS;
  };
  if (!validAxis(width) || !validAxis(height)) return null;
  // CSS already moves the follow layer. Don't pass a follow transform into T06 here.
  const projection = create({ sourceWidth, sourceHeight, viewportWidth: width, viewportHeight: height, fit, mirrored });
  if (typeof projection?.imageToDisplay !== 'function') return null;
  return { width, height, dpr: ratio, projection };
}

async function isolate(callback) {
  try {
    const result = callback();
    if (result != null) await result; // Observe completion without probing then or reading catch.
  } catch {
    // Cleanup and diagnostics must not interrupt the surface or each other.
  }
}

/** Create a caller-ticked transparent surface; no video, styling, or animation ownership. */
export function createAnatomyRenderer(options = {}) {
  const { canvas, three, projection = createProjection, onStatus } = options ?? {};
  if (three?.REVISION !== '160' ||
      ['WebGLRenderer', 'Scene', 'Group', 'OrthographicCamera', 'Object3D'].some(key => typeof three[key] !== 'function') ||
      ['getContext', 'addEventListener', 'removeEventListener'].some(key => typeof canvas?.[key] !== 'function') ||
      typeof projection !== 'function') return null;
  const beforeQualifiedSubmit = ownSubmitHook(options);
  let context, renderer, scene, camera, placement;
  let status;
  let viewport = null;
  let lease = null;
  let leaseRevision = Symbol();
  const released = new WeakSet();
  let drawing = false;
  let bufferWidth, bufferHeight;
  let bufferDpr = 1;
  let deferSize = false;
  let needsClearColor = false;
  const listeners = [['webglcontextlost', onContextLost], ['webglcontextrestored', onContextRestored]];
  let listenerCount = 0;

  try {
    // r160 registers its own canvas listeners before its internal null-context check.
    context = acquireContext(canvas);
    if (!context) return null;
    renderer = new three.WebGLRenderer({ canvas, context, alpha: true });
    renderer.setClearColor(0x000000, 0);
    scene = new three.Scene();
    placement = new three.Group();
    placement.visible = false;
    scene.add(placement);
    camera = new three.OrthographicCamera(0, 1, 0, -1);
    camera.position.z = 1000;
    for (const [type, callback] of listeners) {
      listenerCount++; // Also remove this identity if registration throws after installing it.
      canvas.addEventListener(type, callback);
    }
    if (context.isContextLost()) {
      retire();
      return null;
    }
  } catch {
    retire();
    return null;
  }

  status = 'ready';
  const surface = Object.freeze({ get status() { return status; }, isPaintReady, resize, setScene, draw, clear, dispose });
  notify();
  return surface;

  function notify() {
    if (typeof onStatus === 'function') void isolate(() => onStatus(status));
  }

  function onContextLost(event) {
    if (status !== 'ready' && status !== 'context-lost') return;
    event.preventDefault();
    if (status === 'context-lost') return;
    status = 'context-lost';
    deferSize = true;
    needsClearColor = true;
    placement.visible = false;
    notify();
  }

  function onContextRestored() {
    if (status !== 'context-lost' || context.isContextLost()) return;
    // Three reinitializes its GL state first. The surface still waits for caller work.
    status = 'ready';
    notify();
  }

  function canPaint() {
    return status === 'ready' && !context.isContextLost();
  }

  // Read only the acquired context; event handlers still own the loss lifecycle.
  function isPaintReady() {
    try { return canPaint() && status === 'ready'; } catch { return false; }
  }

  function applySize({ width, height, dpr }) {
    if (width === bufferWidth && height === bufferHeight && dpr === bufferDpr) return;
    if (dpr === bufferDpr) renderer.setSize(width, height, false);
    // setPixelRatio would resize the *old* CSS dimensions at the new ratio first.
    // Use r160's atomic no-style resize when both dimensions and ratio may change.
    else renderer.setDrawingBufferSize(width, height, dpr);
    if (width !== bufferWidth || height !== bufferHeight) {
      camera.right = width;
      camera.bottom = -height;
      camera.updateProjectionMatrix();
    }
    bufferWidth = width;
    bufferHeight = height;
    bufferDpr = dpr;
  }

  function resize(input) {
    if (drawing || status === 'disposed') return false;
    const previous = viewport;
    let next;
    try { next = readViewport(input, projection); } catch { return false; }
    if (!next || status === 'disposed' || viewport !== previous) return false;
    if (!deferSize && canPaint()) applySize(next);
    viewport = next;
    placement.visible = false;
    return true;
  }

  function setScene(input) {
    if (drawing || status === 'disposed') return false;
    if (input === null) {
      replaceLease(null);
      return true;
    }
    if (!isRecord(input)) return false;
    const previous = lease;
    const revision = leaseRevision;
    let next;
    try {
      const { root, anchor = { x: 0.5, y: 0.5 }, ownedResources = [] } = input;
      if (!(root instanceof three.Object3D) || root === scene || root === placement ||
          !isRecord(anchor) || !Array.isArray(ownedResources)) return false;
      const { x, y } = anchor;
      if (!isNormalized(x) || !isNormalized(y)) return false;
      const resources = new Set();
      for (const resource of ownedResources) {
        if (resource == null || released.has(resource) || typeof resource.dispose !== 'function') return false;
        resources.add(resource);
      }
      if (root.parent !== null && !(root === previous?.root && root.parent === placement)) return false;
      next = { root, anchor: { x, y }, resources };
    } catch { return false; }
    if (status === 'disposed' || leaseRevision !== revision) return false;
    replaceLease(next);
    return true;
  }

  function replaceLease(next) {
    const previous = lease;
    // Reentrant validation can commit a lease and return to null before the outer call resumes.
    leaseRevision = Symbol();
    lease = next;
    placement.visible = false;
    const retired = [];
    for (const resource of previous?.resources ?? []) {
      if (next?.resources.has(resource)) continue;
      released.add(resource);
      retired.push(resource);
    }
    // Publish the lease and invalidate every retired identity before Object3D events or disposers run.
    const oldRoot = previous?.root;
    if (oldRoot && oldRoot !== next?.root && oldRoot.parent === placement) {
      void isolate(() => placement.remove(oldRoot));
    }
    if (next && lease === next && next.root.parent === null) void isolate(() => placement.add(next.root));
    for (const resource of retired) void isolate(() => resource.dispose());
  }

  function prepareClearColor() {
    if (!needsClearColor) return;
    // The r160 restore handler resets GL state, including the actual clear alpha.
    renderer.setClearColor(0x000000, 0);
    needsClearColor = false;
  }

  function draw() { // Caller packets are deliberately not read or retained.
    if (drawing || status !== 'ready') return false;
    drawing = true;
    try {
      if (!canPaint() || !viewport || !lease || lease.root.parent !== placement) return false;
      const view = viewport;
      const current = lease;
      let x, y;
      try { ({ x, y } = view.projection.imageToDisplay(current.anchor) ?? {}); } catch { return false; }
      if (view !== viewport || current !== lease || current.root.parent !== placement || !canPaint()) return false;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        placement.visible = false;
        return false;
      }
      applySize(view);
      deferSize = false;
      prepareClearColor();
      placement.position.set(x, -y, 0);
      placement.visible = true;
      if (beforeQualifiedSubmit === undefined) renderer.render(scene, camera);
      else {
        // The qualified owner can only veto. Check after every preparation
        // operation and perform no further caller reads before the real render.
        let render, allowed = false;
        try {
          render = renderer.render;
          allowed = typeof render === 'function' && current.root.parent === placement &&
            context.isContextLost() === false && status === 'ready' && view === viewport && current === lease &&
            beforeQualifiedSubmit() === true;
        } catch { /* An unprovable attachment must not submit. */ }
        if (!allowed || status !== 'ready' || view !== viewport || current !== lease) {
          placement.visible = false;
          return false;
        }
        Reflect.apply(render, renderer, [scene, camera]);
      }
      return status === 'ready';
    } finally {
      drawing = false;
      // Three may still submit the current object after its hook returns or the draw may throw.
      if (status === 'disposed') finishDisposal();
    }
  }

  function clear() {
    if (drawing || !canPaint()) return false;
    prepareClearColor();
    renderer.clear();
    return true;
  }

  function dispose() {
    if (status === 'disposed') return;
    status = 'disposed';
    viewport = null;
    if (!drawing) finishDisposal();
  }

  function finishDisposal() {
    retire();
    notify();
  }

  function retire() {
    while (listenerCount > 0) {
      const [type, callback] = listeners[--listenerCount];
      void isolate(() => canvas.removeEventListener(type, callback));
    }
    if (lease) replaceLease(null);
    if (renderer) {
      const acquired = renderer;
      renderer = null;
      void isolate(() => acquired.dispose());
    }
  }
}

function ownSubmitHook(options) {
  try {
    const field = Object.getOwnPropertyDescriptor(options, 'beforeQualifiedSubmit');
    if (field && Object.hasOwn(field, 'value') && typeof field.value === 'function') return field.value;
  } catch { /* An unreadable optional descriptor is not an opt-in. */ }
  return undefined;
}
