// KINE-QODER-DESKTOP-T18-IMPLEMENTATION
function isPlainRecord(value) {
  if (value === null || typeof value !== 'object') return false;
  try {
    if (Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch {
    return false;
  }
}

function ownDataNumber(record, key) {
  const desc = Object.getOwnPropertyDescriptor(record, key);
  if (!desc || !Object.hasOwn(desc, 'value')) return undefined;
  const value = desc.value;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function clamp(value, lo, hi) {
  return value < lo ? lo : value > hi ? hi : value;
}

function freezeFit(scale, offsetXCssPx, offsetYCssPx) {
  return Object.freeze({ scale, offsetXCssPx, offsetYCssPx });
}

export function validateFit(raw) {
  let scale = 1;
  let offsetX = 0;
  let offsetY = 0;
  if (isPlainRecord(raw)) {
    let s; let x; let y;
    try { s = ownDataNumber(raw, 'scale'); } catch { s = undefined; }
    try { x = ownDataNumber(raw, 'offsetXCssPx'); } catch { x = undefined; }
    try { y = ownDataNumber(raw, 'offsetYCssPx'); } catch { y = undefined; }
    if (s !== undefined && s > 0) scale = clamp(s, 0.5, 2);
    if (x !== undefined) offsetX = clamp(x, -32, 32);
    if (y !== undefined) offsetY = clamp(y, -32, 32);
  }
  return freezeFit(scale, offsetX, offsetY);
}

export function resetFit() {
  return freezeFit(1, 0, 0);
}

function neutralSnapshot() {
  return Object.freeze({ head: resetFit(), hand: resetFit(), body: resetFit() });
}

export function createFitCalibration() {
  let sourceKey = null;
  let sourceGeneration = 0;
  let active = false;
  let currentTicket = null;
  let snap = neutralSnapshot();

  function clearToNeutral() {
    active = false;
    sourceKey = null;
    sourceGeneration = 0;
    currentTicket = null;
    snap = neutralSnapshot();
  }

  function setSource(cameraKey, generation) {
    const valid = typeof cameraKey === 'string' && cameraKey.length > 0 &&
      Number.isSafeInteger(generation) && generation >= 0;
    if (!valid) {
      clearToNeutral();
      return false;
    }
    if (active && cameraKey === sourceKey && generation === sourceGeneration) {
      return true;
    }
    sourceKey = cameraKey;
    sourceGeneration = generation;
    active = true;
    snap = neutralSnapshot();
    currentTicket = Object.freeze({});
    return true;
  }

  function snapshot() {
    return snap;
  }

  function ticket() {
    return currentTicket;
  }

  function apply(region, raw, presentedTicket) {
    if (currentTicket === null || presentedTicket !== currentTicket) return false;
    if (region !== 'head' && region !== 'hand' && region !== 'body') return false;
    const fit = validateFit(raw);
    if (currentTicket === null || presentedTicket !== currentTicket) return false;
    const next = { head: snap.head, hand: snap.hand, body: snap.body };
    next[region] = fit;
    snap = Object.freeze(next);
    return true;
  }

  function reset() {
    snap = neutralSnapshot();
    if (active) currentTicket = Object.freeze({});
    return snap;
  }

  return Object.freeze({ setSource, snapshot, ticket, apply, reset });
}

export function applyVisualFit(point, pivot, rawFit) {
  let px; let py; let vx; let vy;
  try {
    if (!isPlainRecord(point) || !isPlainRecord(pivot)) return null;
    px = ownDataNumber(point, 'x');
    py = ownDataNumber(point, 'y');
    vx = ownDataNumber(pivot, 'x');
    vy = ownDataNumber(pivot, 'y');
  } catch {
    return null;
  }
  if (px === undefined || py === undefined || vx === undefined || vy === undefined) return null;
  const fit = validateFit(rawFit);
  if (fit.scale === 1 && fit.offsetXCssPx === 0 && fit.offsetYCssPx === 0) {
    return Object.freeze({ x: px, y: py });
  }
  const x = fit.scale === 1
    ? px + fit.offsetXCssPx
    : vx + (px - vx) * fit.scale + fit.offsetXCssPx;
  const y = fit.scale === 1
    ? py + fit.offsetYCssPx
    : vy + (py - vy) * fit.scale + fit.offsetYCssPx;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return Object.freeze({ x, y });
}
