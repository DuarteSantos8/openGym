import { applyFixtureHeadPlacement } from './dev-fixture-head-placement.mjs';
import { createHeadLayers } from './head-layers.mjs';

const inputConvention = 'authored-row-major-x-right-y-up-z-toward-viewer';
const placement = { inputConvention };
const fit = {
  inputConvention, anchorIndex: 0, spanIndices: [1, 2],
  model: { unit: 'm', axes: 'x-right-y-up-z-toward-viewer', pivot: [0, 0, 0], spanM: 0.25 },
};

// Original pictograms in one fictional Head frame. These are strokes, not anatomical meshes.
// Construct only the mark requested by the controller, once per selected interval.
const marks = {
  brain: () => ({ id: 'brain', z: 0.02, color: '#1688aa', paths: [
    [[-0.074, 0.039], [-0.09, 0.056], [-0.086, 0.082], [-0.069, 0.106],
      [-0.036, 0.111], [-0.013, 0.124], [0.015, 0.119], [0.037, 0.126],
      [0.069, 0.112], [0.088, 0.089], [0.09, 0.062], [0.073, 0.045],
      [0.043, 0.039], [0.017, 0.044], [-0.018, 0.032], [-0.053, 0.033], [-0.074, 0.039]],
    [[-0.071, 0.079], [-0.052, 0.092], [-0.034, 0.083], [-0.044, 0.063],
      [-0.016, 0.057], [-0.014, 0.086], [0.009, 0.104], [0.031, 0.09],
      [0.019, 0.068], [0.04, 0.056], [0.067, 0.07], [0.056, 0.092]],
  ] }),
  facial_muscles: () => ({ id: 'facial_muscles', z: 0.065, color: '#ca5331', paths: [
    [[-0.085, 0.02], [-0.059, 0.009], [-0.027, -0.022]],
    [[-0.088, -0.004], [-0.062, -0.025], [-0.033, -0.047]],
    [[-0.072, -0.032], [-0.058, -0.061], [-0.028, -0.073]],
    [[0.085, 0.02], [0.059, 0.009], [0.027, -0.022]],
    [[0.088, -0.004], [0.062, -0.025], [0.033, -0.047]],
    [[0.072, -0.032], [0.058, -0.061], [0.028, -0.073]],
  ] }),
};

// Private Canvas cleanup protocol, also preserved by sinks that forward clear unchanged.
const canvasClears = new WeakMap();
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function ownData(record, key) {
  if (!isRecord(record)) return undefined;
  const field = Object.getOwnPropertyDescriptor(record, key);
  return field && Object.hasOwn(field, 'value') ? field.value : undefined;
}

function readSelection(anatomy) {
  if (!isRecord(anatomy)) return null;
  const prototype = Object.getPrototypeOf(anatomy);
  if (prototype !== Object.prototype && prototype !== null) return null;
  if (ownData(anatomy, 'enabled') !== true || ownData(anatomy, 'mode') !== 'motion') return null;
  const layers = ownData(anatomy, 'layers');
  const brain = ownData(layers, 'brain') === true;
  const facialMuscles = ownData(layers, 'facialMuscles') === true;
  return brain || facialMuscles ? { enabled: true, mode: 'motion', layers: { brain, facialMuscles } } : null;
}

function locate(input) {
  const face = ownData(input, 'face');
  const nowMs = ownData(face, 'nowMs');
  const poseFor = ownData(face, 'poseFor');
  // Use the caller's current monotonic clock, not the bare observation's own timestamp.
  if (!Number.isFinite(nowMs) || typeof poseFor !== 'function') return null;
  const currentFace = {
    nowMs, sessionToken: ownData(face, 'sessionToken'), observation: ownData(face, 'observation'),
    poseFor: observation => poseFor.call(face, observation),
  };
  const projection = ownData(input, 'projection');
  const project = projection?.imageToDisplay;
  if (typeof project !== 'function') return null;
  const { x, y } = project.call(projection, { x: 0.5, y: 0.5 }) ?? {};
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const center = Object.freeze({ x, y });
  const head = applyFixtureHeadPlacement({
    observation: currentFace, fit, placement, calibration: ownData(input, 'calibration'),
    projection: { imageToDisplay: point => point.x === 0.5 && point.y === 0.5
      ? center : project.call(projection, point) },
  });
  return head.visible ? { head, center } : null;
}

/**
 * Detached, synthetic fixture only. The caller owns a synchronous, non-reentrant
 * sink: acquire(mark) returns an exclusive {draw(matrix, center), release()};
 * clear() erases only this display's surface. draw(input) takes a new fixture
 * pose/projection and anatomy selection on each caller tick; no async drawing.
 */
export function createDevHeadLayerDisplay(options) {
  if (ownData(options, 'enabled') !== true) return null;
  const sink = ownData(options, 'sink');
  const clearSink = sink?.clear;
  if (typeof sink?.acquire !== 'function' || typeof clearSink !== 'function') return null;
  const canvas = canvasClears.get(clearSink);
  const leases = new Map();
  const layers = createHeadLayers({ loader: {
    loadPack(id) {
      const lease = sink.acquire(marks[id]());
      leases.set(id, lease);
      return typeof lease?.draw === 'function' && typeof lease.release === 'function' ? { lease } : null;
    },
    release(id) {
      const lease = leases.get(id);
      leases.delete(id);
      if (typeof lease?.release === 'function') lease.release();
    },
  } });
  let painted = false;
  let disposed = false;
  let revision = 0;

  function clear(tick) {
    if (!painted && !canvas?.needsCleanup()) return true;
    try {
      if (sink.clear() === false) return false;
    } catch { return false; }
    if (tick === revision) painted = false;
    return true;
  }

  function draw(input) {
    if (disposed) return false;
    const tick = ++revision;
    const current = () => !disposed && tick === revision;
    let selection, pose;
    try {
      selection = readSelection(ownData(input, 'anatomy'));
      if (selection) pose = locate(input);
    } catch { /* A malformed fixture may only hide the display. */ }
    if (!current()) return false;
    if (canvas?.blanking()) {
      // The final erase owns the bitmap. Honor loss, but drop a recursive valid presentation
      // without acquiring or retiring leases just because the surface reached its limit.
      if (!pose) layers.sync(null);
      return false;
    }
    const cleared = clear(tick);
    if (!current()) return false;
    layers.sync(cleared && pose ? selection : null);
    if (!cleared || !pose || !current()) return false;
    const frame = layers.frame(pose.head);
    if (!frame.visible) return false;
    // Set before drawing so a nested tick can erase even a partial frame.
    painted = true;
    let complete = true;
    try {
      for (const { asset } of frame.layers) {
        const drawn = asset.lease.draw(frame.matrix, pose.center);
        if (!current()) return false;
        if (drawn === false) { complete = false; break; }
      }
    } catch { complete = false; }
    if (complete) return true;
    // Do not retire or erase a newer tick even if a suspended callback threw.
    if (current()) clear(tick);
    if (current()) layers.sync(null);
    return false;
  }

  function dispose() {
    disposed = true;
    clear(++revision);
    layers.dispose();
  }

  return { draw, dispose };
}

const canvasSurfaces = new WeakMap();
const MAX_RECONCILIATION_PASSES = 3;

function canvasSurface(canvas) {
  let surface = canvasSurfaces.get(canvas);
  if (surface) return surface;
  let latest = { owner: null, strokes: [] };
  let nesting = 0;
  let unknown = false;
  let blanking = false;

  function reconcile() {
    // Retry a whole latest frame, never just its unfinished suffix. Hooks may supersede
    // it again or a native operation may throw after already touching pixels.
    nesting++;
    try {
      for (let attempt = 0; attempt < MAX_RECONCILIATION_PASSES; attempt++) {
        unknown = true;
        const frame = latest;
        const current = () => latest === frame;
        try {
          frame.erase(current);
          for (const stroke of frame.strokes) {
            if (!current()) break;
            stroke(current);
          }
          if (current()) { unknown = false; return; }
        } catch { /* The bitmap is still unknown. Reconcile the latest intent again. */ }
      }

      // Fail closed: drop the commands, not the selection/leases. This clear cannot
      // accept another recursive presentation. A failed erase leaves cleanup owed
      // to the current owner; the next explicit caller may retry, never a timer.
      const { owner, erase } = latest;
      latest = { owner, erase, strokes: [] };
      unknown = true;
      blanking = true;
      try { erase(() => true); unknown = false; }
      catch { /* A broken context cannot guarantee a blank bitmap. */ }
      finally { blanking = false; }
    } finally { nesting--; }
  }

  function write(frame, apply) {
    latest = frame;
    const current = () => latest === frame;
    nesting++;
    let complete = false;
    try {
      apply(current);
      complete = true;
    } finally {
      const superseded = !current();
      unknown = superseded || !complete;
      if (--nesting === 0 && superseded) reconcile();
    }
    return current();
  }

  surface = {
    isBlanking: () => blanking,
    needsCleanup: owner => unknown && latest.owner === owner,
    clear(owner, erase) {
      if (blanking) return false;
      if (latest.owner !== null && latest.owner !== owner) return true; // Do not erase a replacement.
      return write({ owner, erase, strokes: [] }, erase);
    },
    draw(owner, erase, stroke) {
      if (blanking) return false;
      const reset = unknown || latest.owner !== null && latest.owner !== owner;
      const strokes = reset ? [stroke] : [...latest.strokes, stroke];
      return write({ owner, erase, strokes }, current => {
        if (reset) erase(current);
        if (current()) stroke(current);
      });
    },
  };
  canvasSurfaces.set(canvas, surface);
  return surface;
}

/** Bind a dedicated, unclipped Canvas2D overlay (one backing pixel per display pixel). */
export function createDevHeadLayerCanvasSink(context) {
  const owner = Symbol('Head layer overlay');
  const surface = canvasSurface(context.canvas);

  function erase(current) {
    context.save();
    try {
      context.setTransform(1, 0, 0, 1, 0, 0);
      if (current()) context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    } finally { context.restore(); }
  }

  const clear = () => surface.clear(owner, erase);
  canvasClears.set(clear, { blanking: surface.isBlanking, needsCleanup: () => surface.needsCleanup(owner) });

  return {
    acquire(mark) {
      let paths = mark.paths;
      const { z, color } = mark;
      return {
        draw(m, center) {
          if (!paths) return false;
          // Row-major Head space (y up) to display pixels (y down), at the mark's authored depth.
          const affine = [m[0], -m[4], m[1], -m[5], center.x + (m[2] * z + m[3]), center.y - (m[6] * z + m[7])];
          if (!affine.every(Number.isFinite)) return false;
          return surface.draw(owner, erase, current => {
            const geometry = paths;
            if (!geometry) return; // The journal never revives a retired lease.
            context.save();
            try {
              context.setTransform(...affine);
              context.globalAlpha = 1;
              context.globalCompositeOperation = 'source-over';
              context.filter = 'none';
              context.shadowColor = 'transparent';
              context.strokeStyle = color;
              context.lineWidth = 0.007;
              context.lineCap = 'round';
              context.lineJoin = 'round';
              context.setLineDash([]);
              context.beginPath();
              for (const path of geometry) {
                context.moveTo(...path[0]);
                for (let i = 1; i < path.length; i++) context.lineTo(...path[i]);
              }
              if (current() && paths) context.stroke();
            } finally {
              try { context.beginPath(); } // The dedicated overlay does not share its current path.
              finally { context.restore(); }
            }
          });
        },
        release() { paths = null; },
      };
    },
    clear,
  };
}
