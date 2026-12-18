import { createQualifiedLiveScene } from './qualified-live-scene.mjs';
import { createReferenceThreeBinding } from './reference-three-binding.mjs';

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const finite3 = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrap = value => ((value + 180) % 360 + 360) % 360 - 180;
const DEFAULT_VIEW = Object.freeze({ yaw: 0, pitch: 0, zoom: 1 });

/** Metadata is a local release record, never fetched from a remote catalogue. */
export function readReferenceRegion(input) {
  try {
    if (!input || typeof input.id !== 'string' || !SLUG.test(input.id) || typeof input.label !== 'string' || !input.label.trim() ||
        !['left', 'right'].includes(input.side) || !Array.isArray(input.assetIds) ||
        !input.assetIds.length || input.assetIds.length > 32 || new Set(input.assetIds).size !== input.assetIds.length ||
        input.assetIds.some(id => typeof id !== 'string' || !SLUG.test(id)) ||
        !finite3(input.bounds?.min) || !finite3(input.bounds?.max) ||
        input.bounds.min.some((value, i) => value >= input.bounds.max[i]) ||
        !Array.isArray(input.structures) || input.structures.length !== input.assetIds.length) return null;
    const seen = new Set();
    const structures = input.structures.map(row => {
      const assetId = row.assetId ?? row.id;
      if (typeof row.id !== 'string' || !SLUG.test(row.id) || seen.has(row.id) || !input.assetIds.includes(assetId) ||
          !['bone', 'muscle'].includes(row.kind) || typeof row.label !== 'string' || !row.label.trim()) throw new Error('Invalid structure');
      seen.add(row.id);
      return Object.freeze({ id: row.id, assetId, kind: row.kind, label: row.label,
        description: typeof row.description === 'string' ? row.description : '',
        sourceUrl: typeof row.sourceUrl === 'string' ? row.sourceUrl : '' });
    });
    if (new Set(structures.map(row => row.assetId)).size !== input.assetIds.length) return null;
    return Object.freeze({ id: input.id, label: input.label, side: input.side,
      jointId: ['elbow', 'knee'].includes(input.jointId) ? input.jointId : input.id.replace(/^(left|right)-/, ''),
      assetIds: Object.freeze([...input.assetIds]), structures: Object.freeze(structures),
      bounds: Object.freeze({ min: Object.freeze([...input.bounds.min]), max: Object.freeze([...input.bounds.max]) }) });
  } catch { return null; }
}

/** Row-major model-metres -> centered display-pixel matrix, with no camera or pose inputs. */
export function referenceAtlasMatrix(bounds, viewport, view = DEFAULT_VIEW) {
  if (!finite3(bounds?.min) || !finite3(bounds?.max) || bounds.min.some((v, i) => v >= bounds.max[i]) ||
      ![viewport?.width, viewport?.height].every(value => Number.isFinite(value) && value > 0) ||
      ![view.yaw, view.pitch, view.zoom].every(Number.isFinite)) return null;
  const yaw = wrap(view.yaw) * Math.PI / 180;
  const pitch = clamp(view.pitch, -80, 80) * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch);
  const r = [cy, sy * sx, sy * cx, 0, cx, -sx, -sy, cy * sx, cy * cx];
  const center = bounds.min.map((value, i) => (value + bounds.max[i]) / 2);
  const half = bounds.min.map((value, i) => (bounds.max[i] - value) / 2);
  const extent = [0, 1, 2].map(row => half.reduce((sum, value, column) => sum + value * Math.abs(r[row * 3 + column]), 0));
  const scale = Math.min(viewport.width * .4 / extent[0], viewport.height * .4 / extent[1], 400 / extent[2])
    * clamp(view.zoom, .5, 2.25);
  const m = [];
  for (let row = 0; row < 3; row++) {
    const coefficients = r.slice(row * 3, row * 3 + 3).map(value => value * scale);
    m.push(...coefficients, -coefficients.reduce((sum, value, col) => sum + value * center[col], 0));
  }
  m.push(0, 0, 0, 1);
  return m.every(Number.isFinite) ? m : null;
}

/** A camera-free region view. Drawing happens only on explicit UI/resize events. */
export async function createReferenceAtlasScene({ canvas, region: input, manifest, reviewedAssets,
  origin, fetch, signal, createThree = createReferenceThreeBinding,
  createScene = createQualifiedLiveScene, onStatus } = {}) {
  const region = readReferenceRegion(input);
  if (!region || !canvas || signal?.aborted || typeof createScene !== 'function') return null;
  const abort = new AbortController();
  const outerAbort = () => abort.abort();
  signal?.addEventListener('abort', outerAbort, { once: true });
  let surface, stopped = false, viewport = null, view = { ...DEFAULT_VIEW };
  let bones = true, muscles = false, selectedId = region.structures[0].id, isolated = false;
  const notify = status => { try { onStatus?.(status); } catch { /* Optional UI cannot break cleanup. */ } };
  const cancellation = { get aborted() { return abort.signal.aborted; }, onAbort(callback) {
    abort.signal.addEventListener('abort', callback, { once: true });
    if (abort.signal.aborted) callback();
    return () => abort.signal.removeEventListener('abort', callback);
  } };
  const close = () => dispose();
  abort.signal.addEventListener('abort', close, { once: true });

  try {
    surface = await createScene({ enabled: true, canvas, manifest, reviewedAssets,
      assetIds: [...region.assetIds], origin, fetch, createThree, cancellation });
    if (!surface || stopped || abort.signal.aborted) { surface?.dispose(); dispose(); return null; }
    canvas.addEventListener('webglcontextlost', contextLost);
    canvas.addEventListener('webglcontextrestored', contextRestored);
    notify('ready');
    return Object.freeze({
      region,
      get status() { return stopped ? 'disposed' : surface.status; },
      get state() { return Object.freeze({ ...view, bones, muscles, selectedId, isolated }); },
      resize, draw, navigate, orbit, setLayers, selectStructure, isolateSelected, dispose,
    });
  } catch { dispose(); return null; }

  function draw() {
    if (stopped || !surface || !viewport) return false;
    const matrix = referenceAtlasMatrix(region.bounds, viewport, view);
    const visible = region.structures.filter(row => isolated ? row.id === selectedId : row.kind === 'bone' ? bones : muscles);
    if (!matrix || !visible.length) { surface.clear(); return false; }
    const painted = surface.draw(visible.map(({ assetId }) => ({ id: assetId, matrix: [...matrix] })));
    if (!painted && surface.status === 'disposed') notify('failed');
    return painted;
  }

  function resize(input) {
    if (stopped || !surface) return false;
    const width = Number(input?.width), height = Number(input?.height), dpr = Number(input?.dpr ?? 1);
    if (![width, height, dpr].every(value => Number.isFinite(value) && value > 0) || width > 2048 || height > 2048) return false;
    const next = { width, height, sourceWidth: width, sourceHeight: height, dpr: clamp(dpr, .5, 1.5), fit: 'contain', mirrored: false };
    if (!surface.resize(next)) return false;
    viewport = next;
    draw();
    return true;
  }

  function orbit(yawDelta, pitchDelta) {
    if (stopped || ![yawDelta, pitchDelta].every(Number.isFinite)) return false;
    view = { ...view, yaw: wrap(view.yaw + yawDelta), pitch: clamp(view.pitch + pitchDelta, -80, 80) };
    draw(); return true;
  }

  function navigate(action) {
    if (stopped) return false;
    if (action === 'left') return orbit(-15, 0);
    if (action === 'right') return orbit(15, 0);
    if (action === 'up') return orbit(0, 15);
    if (action === 'down') return orbit(0, -15);
    if (action === 'reset') view = { ...DEFAULT_VIEW };
    else if (action === 'zoom-in' || action === 'zoom-out') view = { ...view, zoom: clamp(view.zoom + (action === 'zoom-in' ? .25 : -.25), .5, 2.25) };
    else return false;
    draw(); return true;
  }

  function setLayers(next) {
    if (stopped || !next || typeof next.bones !== 'boolean' || typeof next.muscles !== 'boolean') return false;
    bones = next.bones; muscles = next.muscles; isolated = false;
    draw(); return true;
  }

  function selectStructure(id) {
    if (stopped || !region.structures.some(row => row.id === id)) return false;
    selectedId = id; draw(); return true;
  }

  function isolateSelected(value) {
    if (stopped || typeof value !== 'boolean') return false;
    isolated = value; draw(); return true;
  }

  function contextLost(event) {
    if (stopped) return;
    event.preventDefault(); notify('context-lost');
  }

  function contextRestored() {
    queueMicrotask(() => {
      if (stopped || !surface) return;
      if (viewport) surface.resize(viewport);
      draw();
      if (surface.status === 'ready') notify('ready');
    });
  }

  function dispose() {
    if (stopped) return;
    stopped = true;
    signal?.removeEventListener('abort', outerAbort);
    abort.signal.removeEventListener('abort', close);
    abort.abort();
    canvas.removeEventListener('webglcontextlost', contextLost);
    canvas.removeEventListener('webglcontextrestored', contextRestored);
    surface?.dispose();
    viewport = null; notify('disposed');
  }
}
