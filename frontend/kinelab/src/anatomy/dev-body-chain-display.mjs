import { BODY_CHAIN, TORSO_REFERENCE, readBodyImageSegment, solveBodyChain } from './body-rig.mjs';
import { isCurrentObservation } from './observation.mjs';
import { createProjection } from './projection.mjs';

const MIN_SPAN_PX = 1;
const STROKES = Object.freeze({ core: '#b4e7de', left: '#8ee6ff', right: '#ffd1ab' });

function currentBody(observations, ownership) {
  if (!Array.isArray(observations) || observations.length > 3) return null;
  let body = null;
  for (const sample of observations) {
    if (sample?.source !== 'body') continue;
    if (body) return null; // Do not arbitrate between Body samples, even if one is stale.
    body = sample;
  }
  return isCurrentObservation(body, ownership) ? body : null;
}

function projectSegment(sample, segment, projection) {
  const image = readBodyImageSegment(sample, segment);
  if (!image) return null;
  const [from, to] = image.map(point => projection.imageToDisplay(point));
  return from && to && Math.hypot(to.x - from.x, to.y - from.y) >= MIN_SPAN_PX ? { from, to } : null;
}

function schematic(sample, ownership, projection) {
  const visible = new Set(solveBodyChain(sample, ownership).filter(node => node.visible).map(node => node.id));
  const drawn = new Set();
  const paths = { core: [], left: [], right: [] };
  for (const node of BODY_CHAIN) {
    if (!visible.has(node.id) || (node.parentId !== null && !drawn.has(node.parentId))) continue;
    // World eligibility alone is insufficient: a parent may collapse in image space.
    const segment = projectSegment(sample, node, projection);
    if (!segment) continue;
    const side = node.id.startsWith('left-') ? 'left' : node.id.startsWith('right-') ? 'right' : 'core';
    paths[side].push(segment);
    drawn.add(node.id);
  }
  // The midpoint connector is a schematic reference, not a measured spine.
  if (drawn.has('pelvis') && drawn.has('shoulder-girdle')) {
    const centerline = projectSegment(sample, TORSO_REFERENCE[2], projection);
    if (centerline) paths.core.push(centerline);
  }
  return paths;
}

/** Detached, synchronous fixture sink. The caller owns a dedicated transparent
 * canvas, its backing dimensions, visibility and ticks. Use one sink per source
 * session and dispose on retirement (or supply a native source AbortSignal).
 * Signal-based retirement requires AbortSignal.any; construction returns null
 * without it or for an already-aborted source. No app registration, budget
 * scheduling or replay output. */
export function createDevelopmentBodyChainDisplay({ canvas, sessionToken, developmentFixture, signal } = {}) {
  if (developmentFixture !== true || !Number.isSafeInteger(sessionToken) || sessionToken < 0) return null;
  // A shared source's abort event can be stopped or dispatched synthetically.
  // Native dependency tracks abort state; only this sink listens on its signal.
  let retirement = signal == null ? null : globalThis.AbortSignal?.any?.([signal]);
  if ((signal != null && (!retirement || retirement.aborted)) || typeof canvas?.getContext !== 'function') return null;
  const context = canvas.getContext('2d', { alpha: true });
  if (!context || context.getContextAttributes?.()?.alpha === false || retirement?.aborted) return null;

  let lastFrameId = -1, lastTimeMs = -1, lastTickMs = -1;
  let lastSample = new WeakSet(); // Bind an equal stamp without retaining landmarks.
  let painted = false, disposed = false, epoch = 0;

  function owns(turn) {
    if (!disposed && retirement?.aborted) dispose();
    return !disposed && turn === epoch;
  }

  function clearPixels(turn, viewport) {
    if (turn !== epoch || !painted) return false;
    const { width, height } = viewport ?? canvas;
    const contextLost = context.isContextLost?.();
    // A width/height accessor can submit a newer frame before we touch pixels.
    if (turn !== epoch) return false;
    if (contextLost) {
      painted = false;
      return false;
    }
    context.save();
    try {
      context.setTransform(1, 0, 0, 1, 0, 0);
      if (turn === epoch) {
        context.clearRect(0, 0, width, height);
        if (turn === epoch) painted = false;
      }
    } finally {
      context.restore();
    }
    return false;
  }

  function clear() {
    return disposed ? false : clearPixels(++epoch);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    const turn = ++epoch;
    retirement?.removeEventListener('abort', dispose);
    retirement = null;
    clearPixels(turn);
  }

  function draw(packet) {
    let turn = epoch;
    if (!owns(turn)) return false;
    const input = packet ?? {};
    const { observations, nowMs } = input;
    if (!owns(turn)) return false;
    if (!Number.isFinite(nowMs) || nowMs < 0 || nowMs < lastTickMs) return clear();
    lastTickMs = nowMs;
    const ownership = { sessionToken, nowMs };
    const sample = currentBody(observations, ownership);
    if (!owns(turn)) return false;
    if (!sample || sample.frameId < lastFrameId || sample.timeMs < lastTimeMs ||
        (sample.frameId === lastFrameId) !== (sample.timeMs === lastTimeMs)) return clear();
    if (sample.frameId === lastFrameId) {
      if (!lastSample.has(sample)) return clear();
    } else {
      lastFrameId = sample.frameId;
      lastTimeMs = sample.timeMs;
      lastSample = new WeakSet([sample]);
    }
    // Claim the accepted tick before reading options. A nested loss must advance
    // the watermark, not merely veto the outer paint. Explicit clears also fence it.
    turn = ++epoch;
    if (sample.quality === 'lost') return clearPixels(turn);
    const config = input.config;
    if (!owns(turn)) return false;
    const enabled = config?.enabled === true;
    if (!owns(turn)) return false;
    const mode = enabled ? config.mode : undefined;
    if (!owns(turn)) return false;
    if (mode !== 'anatomy') return clearPixels(turn);
    const requestedOpacity = config.opacity;
    if (!owns(turn)) return false;
    const opacity = Number.isFinite(requestedOpacity) && requestedOpacity >= 0 && requestedOpacity <= 1
      ? requestedOpacity : 0.5;
    if (opacity === 0) return clearPixels(turn);

    const { mirrored = false } = input;
    const { width, height } = canvas;
    const contextLost = context.isContextLost?.();
    if (!owns(turn)) return false;
    const viewport = { width, height };
    if (contextLost) return clearPixels(turn, viewport);
    const projection = createProjection({ sourceWidth: sample.width, sourceHeight: sample.height,
      viewportWidth: width, viewportHeight: height, mirrored });
    if (!projection) return clearPixels(turn, viewport);
    const paths = schematic(sample, ownership, projection);
    if (!Object.values(paths).some(lines => lines.length)) return clearPixels(turn, viewport);

    const a = projection.imageToDisplay({ x: mirrored ? 1 : 0, y: 0 });
    const b = projection.imageToDisplay({ x: mirrored ? 0 : 1, y: 1 });
    clearPixels(turn, viewport);
    if (!owns(turn)) return false;
    // The commit below uses only captured values and synchronous native Canvas2D
    // commands. Never clear a superseding turn in a late error handler.
    try {
      context.save();
      try {
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.globalCompositeOperation = 'source-over';
        context.globalAlpha = opacity;
        context.lineCap = 'round';
        context.beginPath();
        context.rect(a.x, a.y, b.x - a.x, b.y - a.y);
        context.clip();
        for (const [side, lines] of Object.entries(paths)) {
          if (!lines.length) continue;
          context.beginPath();
          context.strokeStyle = STROKES[side];
          context.lineWidth = side === 'core' ? 1.75 : 2.5;
          for (const { from, to } of lines) {
            context.moveTo(from.x, from.y);
            context.lineTo(to.x, to.y);
          }
          if (turn !== epoch) return false;
          painted = true;
          context.stroke();
        }
      } finally {
        context.restore();
        if (turn === epoch) context.beginPath();
      }
    } catch (error) {
      clearPixels(turn, viewport);
      throw error;
    }
    return owns(turn);
  }

  retirement?.addEventListener('abort', dispose, { once: true });
  return Object.freeze({ draw, clear, dispose });
}
