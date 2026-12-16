import { BODY_SEGMENTS, CENTRAL_MUSCLE_REGIONS, TORSO_REFERENCE, hasBodyWorldSegment, readBodyImageSegment, solveBodyRig } from './body-rig.mjs';
import { buildEducationalOverlay, EDUCATIONAL_GUIDE_LABEL, measuredJointGuide } from './educational-overlays.mjs';
import { isCurrentObservation } from './observation.mjs';
import { createOptionalBudget } from './optional-budget.mjs';
import { createProjection } from './projection.mjs';

const MAX_AGE_MS = 250; // Match the controller's observation freshness window.
const MAX_BUFFER_AXIS = 4096;
const MAX_VISUAL_TIME_MS = 86_400_000;
const MAX_VISUAL_TRANSLATION = 10;
const MIN_SPAN_PX = 1;
// LOD keeps both upper arms and both thighs before distal limbs, without swapping sides.
const LOW_PRIORITY = [0, 1, 4, 5, 2, 3, 6, 7].map(index => BODY_SEGMENTS[index]);
const positive = value => Number.isFinite(value) && value > 0;
const round = (n, scale) => Math.round(n * scale) / scale || 0;

function readView(canvas, video) {
  let { clientWidth: width, clientHeight: height } = video;
  if ((!positive(width) || !positive(height)) && video.parentElement) {
    ({ clientWidth: width, clientHeight: height } = video.parentElement);
  }
  const hasLayout = positive(width) && positive(height);
  // The video and overlay share their untransformed follow box. Never measure
  // the bridge canvas's CSS box: it starts display:none. A non-DOM canvas uses
  // its own pixels with no extra device-pixel scaling.
  if (!hasLayout && ('clientWidth' in video || video.parentElement)) return null;
  if (!hasLayout) ({ width, height } = canvas);
  if (!positive(width) || !positive(height)) return null;
  const requested = hasLayout ? canvas.ownerDocument?.defaultView?.devicePixelRatio : 1;
  return { width, height, dpr: positive(requested) ? requested : 1 };
}

function newestBody(observations, sessionToken, nowMs) {
  // The controller supplies at most one owned observation per source.
  if (!Array.isArray(observations) || observations.length > 3) return null;
  let newest = null;
  for (const observation of observations) {
    if (isCurrentObservation(observation, { sessionToken, nowMs, maxAgeMs: MAX_AGE_MS }) &&
        observation.source === 'body' && (!newest || observation.frameId > newest.frameId)) newest = observation;
  }
  return newest;
}

function onCanvas(segment, observation, projection) {
  const endpoints = readBodyImageSegment(observation, segment);
  if (!endpoints) return null;
  const [from, to] = endpoints.map(projection.imageToDisplay);
  return from && to && Math.hypot(from.x - to.x, from.y - to.y) >= MIN_SPAN_PX ? { from, to } : null;
}

function bodyScene(observation, nowMs, sessionToken, projection, policy, options) {
  const { body, muscles, emit, measuredLabels } = options;
  const rig = muscles || (body && emit) ? solveBodyRig(observation, { nowMs, sessionToken }) : [];
  const transforms = new Map(rig.map(transform => [transform.id, transform]));
  const items = [];
  for (const segment of policy.tier === 'low' ? LOW_PRIORITY : BODY_SEGMENTS) {
    const geometry = onCanvas(segment, observation, projection);
    if (!geometry) continue;
    const transform = transforms.get(segment.id);
    const guide = muscles ? buildEducationalOverlay({ id: segment.id, ...geometry }, transform) : null;
    if (!body && !guide) continue;
    const reading = measuredLabels ? measuredJointGuide(segment.id, measuredLabels) : null;
    items.push({ segment, ...geometry, guide, transform, reading });
    if (items.length >= policy.maxSceneItems) break;
  }
  return items;
}

function circle(context, { x, y }, radius) {
  context.moveTo(x + radius, y);
  context.arc(x, y, radius, 0, 2 * Math.PI);
}

function clipScene(context, bounds, xScale, yScale, opacity) {
  context.setTransform(xScale, 0, 0, yScale, 0, 0);
  context.globalCompositeOperation = 'source-over';
  context.globalAlpha = opacity;
  context.beginPath();
  context.rect(bounds.x, bounds.y, bounds.width, bounds.height);
  context.clip();
}

const labelX = (bounds, x) => Math.max(bounds.x + 5, Math.min(x, bounds.x + bounds.width - 92));

// Additional image-only links use the same confidence, clipping and retirement checks.
const FULL_BODY = [...TORSO_REFERENCE, ...[
  [7, 8], [7, 0], [8, 0], [0, TORSO_REFERENCE[2].from],
  [11, 23], [12, 24], [15, 17], [15, 19], [15, 21], [17, 19],
  [16, 18], [16, 20], [16, 22], [18, 20], [27, 29], [29, 31], [27, 31],
  [28, 30], [30, 32], [28, 32],
].map(([from, to]) => ({ from, to }))];

function paintLongBones(ctx, items, xray) {
  for (const { from, to, segment } of items) {
    const dx = to.x - from.x, dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (length < 8) continue;
    const r = Math.min(12, length * .095);
    const nx = -dy / length * r, ny = dx / length * r;
    const paired = /forearm|shank/.test(segment.id);
    const shade = ctx.createLinearGradient?.(from.x - nx, from.y - ny, from.x + nx, from.y + ny);
    const colors = xray ? ['#2689c4', '#f1ffff', '#54c7ff'] : ['#ad8463', '#fff8de', '#c89f73'];
    colors.forEach((color, i) => shade?.addColorStop(i / 2, color));
    ctx.fillStyle = shade ?? colors[1];
    ctx.strokeStyle = xray ? '#aff6ff' : '#fff1d8';
    ctx.lineWidth = .8;
    for (const offset of paired ? [-.44, .44] : [0]) {
      const at = (t, w) => [from.x + dx * t + nx * (offset + w), from.y + dy * t + ny * (offset + w)];
      const w = paired ? .42 : .94;
      ctx.beginPath();
      ctx.moveTo(...at(.06, -w));
      ctx.quadraticCurveTo(...at(.5, .28 * w), ...at(.94, -w));
      ctx.quadraticCurveTo(...at(1.03, 0), ...at(.94, w));
      ctx.quadraticCurveTo(...at(.5, -.28 * w), ...at(.06, w));
      ctx.quadraticCurveTo(...at(-.03, 0), ...at(.06, -w));
      ctx.fill();
      ctx.stroke();
    }
  }
}

// Schematic contours interpolate only between two complete, visible girdles.
function paintTrunk(ctx, torso, xray) {
  const shoulders = torso.find(item => item.segment.id === 'shoulder-line');
  const hips = torso.find(item => item.segment.id === 'pelvis-line');
  if (!shoulders || !hips) return;
  const point = (t, u) => ['x', 'y'].map(axis => {
    const across = row => row.from[axis] + u * (row.to[axis] - row.from[axis]);
    return (1 - t) * across(shoulders) + t * across(hips);
  });
  ctx.strokeStyle = xray ? '#c3f6ff' : '#fff1da';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let i = 0; i < 9; i++) {
    const t = .08 + i * .061;
    const spread = .28 + .17 * Math.sin(i * Math.PI / 9);
    for (const side of [-1, 1]) {
      ctx.moveTo(...point(t, .5));
      ctx.quadraticCurveTo(...point(t - .08, .5 + side * spread), ...point(t + .09, .5 + side * spread));
    }
  }
  for (let i = 0; i < 18; i++) {
    ctx.moveTo(...point(i / 18, .47));
    ctx.lineTo(...point(i / 18, .53));
  }
  ctx.stroke();
}

function paintScene(context, items, torso, central, bounds, xScale, yScale, { body, opacity, solid, style }) {
  context.save();
  try {
    clipScene(context, bounds, xScale, yScale, opacity);
    context.lineCap = context.lineJoin = 'round';
    if (body) {
      const xray = style === 'xray';
      if (xray) {
        context.fillStyle = '#001326';
        context.fillRect?.(bounds.x, bounds.y, bounds.width, bounds.height);
        context.globalAlpha = Math.min(1, opacity * 1.65);
      }
      if (style) {
        paintLongBones(context, items, xray);
        paintTrunk(context, torso, xray);
      }
      context.lineWidth = solid ? 4 : 2.5;
      context.strokeStyle = style ? 'rgba(255,255,255,.38)' : solid ? '#ecfdff' : '#a0f2ff';
      context.beginPath();
      for (const { from, to } of items) {
        context.moveTo(from.x, from.y);
        context.lineTo(to.x, to.y);
      }
      context.stroke();
      if (torso.length) {
        context.lineWidth = 1.75;
        context.strokeStyle = xray ? '#98ebff' : '#b4e7de';
        context.beginPath();
        for (const { from, to } of torso) {
          context.moveTo(from.x, from.y);
          context.lineTo(to.x, to.y);
        }
        context.stroke();
      }
      context.fillStyle = '#ecfdff';
      context.beginPath();
      for (const { from, to } of items) {
        circle(context, from, 2.5);
        circle(context, to, 2.5);
      }
      context.fill();
    }
    const guides = items.flatMap(({ guide }) => guide ? [guide] : []);
    for (const { guide } of central) guides.push(guide);
    if (guides.length) {
      context.fillStyle = '#ff9e79';
      context.beginPath();
      for (const { base, tip, sideA, sideB } of guides) {
        context.moveTo(base.x, base.y);
        context.quadraticCurveTo(sideA.x, sideA.y, tip.x, tip.y);
        context.quadraticCurveTo(sideB.x, sideB.y, base.x, base.y);
        context.closePath();
      }
      context.fill();
      context.lineWidth = 1.5;
      context.strokeStyle = '#ffd1ab';
      context.beginPath();
      for (const { joint } of guides) circle(context, joint, joint.radius);
      context.stroke();
      context.fillStyle = '#fff2e4';
      context.font = '12px system-ui, sans-serif';
      context.textBaseline = 'top';
      for (const { name, base: { x, y } } of guides) {
        const startX = labelX(bounds, x + 6);
        context.fillText(name, startX, y + 6, Math.max(1, Math.min(120, bounds.x + bounds.width - startX)));
      }
      context.fillText(EDUCATIONAL_GUIDE_LABEL, bounds.x + 6, bounds.y + 6, Math.max(1, bounds.width - 12));
    }
  } finally {
    context.restore();
    context.beginPath();
  }
}

function visualFrame(observation, items) {
  if (observation.timeMs > MAX_VISUAL_TIME_MS) return null;
  const rigTransforms = [];
  for (const { transform } of items) {
    if (transform?.visible !== true) continue;
    const { id, origin: { x, y, z }, rotation } = transform;
    const translation = [x, y, z];
    if (!translation.every(component => Number.isFinite(component) && Math.abs(component) <= MAX_VISUAL_TRANSLATION)) continue;
    // Fresh, finite v1-compatible rows. Millimetre / 1e-10 precision keeps
    // even all eight rows within the v1 byte cap and preserves unit rotation.
    const orientation = rotation.map(component => round(component, 1e10));
    if (!orientation.every(component => Math.abs(component) <= 1) ||
        Math.abs(Math.hypot(...orientation) - 1) > 1e-9) continue;
    rigTransforms.push(Object.freeze({ id,
      translation: Object.freeze(translation.map(component => round(component, 1e3))),
      rotation: Object.freeze(orientation),
    }));
  }
  if (!rigTransforms.length) return null;
  return Object.freeze({
    timeMs: observation.timeMs || 0, rigTransforms: Object.freeze(rigTransforms),
    quality: observation.quality === 'good' && rigTransforms.length === BODY_SEGMENTS.length ? 'good' : 'partial',
  });
}

async function ignoreRejection(result) {
  try { await result; } catch { /* A consumer cannot break this optional draw. */ }
}

/** Caller-ticked Canvas2D layer. The caller owns the video, loop and DOM visibility. */
export function createDevelopmentBodySurface({
  canvas, video, sessionToken, cancellation, readOptions, onVisualFrame, allowVisualFrame,
  onBudgetTier, onWork, clock = () => performance.now(),
} = {}) {
  if (!video || typeof canvas?.getContext !== 'function' || !Number.isSafeInteger(sessionToken) ||
      sessionToken < 0 || cancellation?.aborted) return null;
  const context = canvas.getContext('2d', { alpha: true });
  if (context) onWork?.('anatomy-allocation');
  if (!context || context.getContextAttributes?.()?.alpha === false) return null;
  const emitterConfigured = typeof onVisualFrame === 'function' && typeof allowVisualFrame === 'function';
  let budget = createOptionalBudget();
  let preference;
  let reportedTier;
  let unregister;
  let disposed = false;
  let drawing = false;
  let appearanceKey = null, viewKey = null;
  let lastAttemptMs = -Infinity;
  let lastSeenId = -1, lastSeenTime = -1, lastPublishedId = -1;
  let sourceWidth = 0, sourceHeight = 0;
  let retiredFrameId = -1, resizedAtMs = -Infinity;
  // Retain only presentation metadata, never image/world data or visual events.
  let painted = null;
  let annotations;

  function retireJointLabels(current) {
    if (!annotations?.readings || (current && annotations.readings.every(({ segment, reading }) =>
      measuredJointGuide(segment.id, current) === reading))) return;
    annotations.canvas.hidden = true;
    annotations.readings = null;
  }

  function paintJointLabels(items, bounds, xScale, yScale, opacity) {
    const rows = items.filter(({ reading }) => reading);
    if (!rows.length) return;
    // Allocate only for an actual label at an admitted Body paint slot. This
    // plane can then be hidden without any drawing between budget slots.
    if (annotations === undefined) {
      annotations = null;
      if (typeof canvas.after !== 'function') return;
      const layer = canvas.ownerDocument?.createElement?.('canvas');
      const ctx = layer?.getContext?.('2d', { alpha: true });
      if (!ctx || ctx.getContextAttributes?.()?.alpha === false) return;
      layer.className = 'anatomy-development__joint-labels';
      layer.setAttribute('aria-hidden', 'true');
      layer.hidden = true;
      canvas.after(layer);
      annotations = { canvas: layer, context: ctx, readings: null };
      onWork?.('anatomy-allocation');
    }
    if (!annotations || !ready() || !painted) return;
    const { canvas: layer, context: ctx } = annotations;
    if (ctx.isContextLost?.()) return;
    if (layer.width !== canvas.width || layer.height !== canvas.height) {
      if (layer.width !== canvas.width) layer.width = canvas.width;
      if (layer.height !== canvas.height) layer.height = canvas.height;
      onWork?.('anatomy-allocation');
    } else ctx.clearRect(0, 0, layer.width, layer.height);
    ctx.save();
    try {
      clipScene(ctx, bounds, xScale, yScale, opacity);
      ctx.fillStyle = '#f6fbff';
      ctx.font = '12px system-ui, sans-serif';
      ctx.textBaseline = 'bottom';
      for (const { from, reading } of rows) {
        const x = labelX(bounds, from.x + 6);
        ctx.fillText(reading, x, from.y - 3, Math.max(1, Math.min(132, bounds.x + bounds.width - x)));
      }
    } finally {
      ctx.restore();
      ctx.beginPath();
    }
    if (annotations && ready() && painted) {
      annotations.readings = rows.map(({ segment, reading }) => ({ segment, reading }));
    }
  }

  function clear() {
    retireJointLabels();
    if (!painted) return false;
    painted = null;
    if (context.isContextLost?.()) return false;
    context.save();
    try {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
    } finally {
      context.restore();
    }
    return false;
  }

  function retireFormat() {
    retiredFrameId = lastSeenId;
    appearanceKey = null;
    return clear();
  }

  function readIntrinsicSize() {
    const { videoWidth, videoHeight } = video;
    const valid = Number.isSafeInteger(videoWidth) && videoWidth > 0 &&
      Number.isSafeInteger(videoHeight) && videoHeight > 0;
    const width = valid ? videoWidth : 0, height = valid ? videoHeight : 0;
    if (width !== sourceWidth || height !== sourceHeight) {
      sourceWidth = width;
      sourceHeight = height;
      retireFormat();
    }
  }

  function onIntrinsicResize(event) {
    if (disposed) return;
    // The video's resize event is for its natural dimensions, not CSS. A
    // queued event can arrive after the old size has already returned. Its
    // document clock also fences observations admitted but not yet drawn.
    const timeStamp = event?.timeStamp;
    resizedAtMs = Math.max(resizedAtMs, Number.isFinite(timeStamp) && timeStamp >= 0 ? timeStamp : Infinity);
    retireFormat();
  }

  // Callbacks during a draw can invalidate its source before the next event/tick.
  function sourceStillMatches(observation) {
    if (observation.width !== video.videoWidth || observation.height !== video.videoHeight) return retireFormat();
    return observation.frameId > retiredFrameId;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    budget.stop(sessionToken);
    try {
      video.removeEventListener?.('resize', onIntrinsicResize);
      unregister?.();
    } finally {
      annotations?.canvas.remove();
      annotations = null;
      clear();
    }
  }

  function ready() {
    if (cancellation?.aborted) dispose();
    return !disposed && !context.isContextLost?.();
  }

  function costNow() {
    try {
      const current = clock();
      return Number.isFinite(current) ? current : NaN;
    } catch { return NaN; }
  }

  function canEmit() {
    if (!emitterConfigured || disposed) return false;
    try {
      const grant = allowVisualFrame();
      if (grant instanceof Promise) void ignoreRejection(grant);
      return grant === true && ready();
    } catch { return false; }
  }

  function reportBudget(policy) {
    if (policy.tier !== reportedTier) {
      reportedTier = policy.tier;
      try {
        const result = onBudgetTier?.(policy.tier);
        if (result != null) void ignoreRejection(result);
      } catch { /* UI diagnostics cannot affect Motion or the draw. */ }
    }
    return policy;
  }

  function draw(packet) {
    if (drawing) return false;
    if (!ready()) return clear();
    drawing = true;
    try {
      const { observations, nowMs, config, measuredLabels } = packet ?? {};
      readIntrinsicSize();
      if (config?.enabled !== true || config.mode !== 'anatomy') {
        appearanceKey = null;
        return clear();
      }
      const observation = newestBody(observations, sessionToken, nowMs);
      if (!observation || observation.frameId < lastSeenId || observation.timeMs < lastSeenTime ||
          (observation.frameId === lastSeenId) !== (observation.timeMs === lastSeenTime)) return clear();
      lastSeenId = observation.frameId;
      lastSeenTime = observation.timeMs;
      if (observation.width !== sourceWidth || observation.height !== sourceHeight) return retireFormat();
      if (observation.frameId <= retiredFrameId || observation.timeMs <= resizedAtMs || observation.quality === 'lost') return clear();

      const raw = readOptions?.();
      if (!ready() || !sourceStillMatches(observation)) return clear();
      const requested = raw?.quality === 'low' || raw?.quality === 'standard' ? raw.quality : 'auto';
      if (requested !== preference) {
        // An explicit preference change is a new optional activation, not a camera reset.
        budget.stop(sessionToken);
        budget = createOptionalBudget();
        preference = requested;
        reportBudget(budget.begin(sessionToken, requested));
      }
      const policy = budget.current();
      if (!policy.maxSceneItems || !ready()) return clear();
      const body = raw?.body !== false, muscles = raw?.muscles === true;
      const showTorso = body && raw?.torso === true;
      const labels = body && raw?.joints === true ? measuredLabels : null;
      const opacity = Number.isFinite(config.opacity) && config.opacity >= 0 && config.opacity <= 1 ? config.opacity : 0.5;
      const solid = config.style === 'solid';
      if (!(body || muscles) || opacity === 0) {
        appearanceKey = null;
        return clear();
      }
      const view = readView(canvas, video);
      if (!view) return clear();
      const mirrored = typeof raw?.mirrored === 'boolean' ? raw.mirrored : video.style?.transform === 'scaleX(-1)';
      const { width, height, dpr } = view;
      const style = policy.tier !== 'low' && ['detail', 'xray'].includes(raw?.style) ? raw.style : null;
      const appearance = [style, body, muscles, showTorso, opacity, solid, preference].join('|');
      const key = [width, height, dpr, mirrored].join('|');
      const layoutChanged = key !== viewKey || Boolean(painted &&
        (canvas.width !== painted.bufferWidth || canvas.height !== painted.bufferHeight));
      const waiting = appearance === appearanceKey && (nowMs - lastAttemptMs < policy.intervalMs ||
        (!layoutChanged && painted?.frameId === observation.frameId));
      // Only activation and explicit Anatomy controls bypass cadence. Retire
      // misaligned pixels now; the next slot uses that tick's view and pose.
      if (waiting && layoutChanged) return clear();
      const projection = createProjection({ sourceWidth, sourceHeight, viewportWidth: width, viewportHeight: height, mirrored });
      if (!projection) return clear();
      if (waiting) {
        // Do not hide between budget slots, but the new sample cannot extend old
        // pixels' lifetime or keep displaying a limb that is no longer eligible.
        if (!painted || nowMs < painted.timeMs || nowMs - painted.timeMs > MAX_AGE_MS) return clear();
        retireJointLabels(labels);
        if (painted.frameId === observation.frameId) return true;
        return (painted.parts.every(({ segment, needsWorld }) => onCanvas(segment, observation, projection) &&
          (!needsWorld || hasBodyWorldSegment(observation, segment))) &&
          painted.torso.every(segment => onCanvas(segment, observation, projection))) || clear();
      }

      appearanceKey = appearance;
      viewKey = key;
      lastAttemptMs = nowMs;
      const start = costNow();
      if (!ready()) return clear();
      const emit = body && canEmit();
      if (!ready() || !sourceStillMatches(observation)) return clear();
      const options = { style, body, muscles, emit, opacity, solid, measuredLabels: labels };
      const items = bodyScene(observation, nowMs, sessionToken, projection, policy, options);
      const central = [];
      const availableGuides = muscles ? policy.maxSceneItems - items.filter(item => item.guide).length : 0;
      if (muscles) for (const segment of CENTRAL_MUSCLE_REGIONS) {
        if (central.length >= availableGuides) break;
        if (policy.tier === 'low' && segment.id !== 'trunk-centerline') break;
        if (!hasBodyWorldSegment(observation, segment)) continue;
        const geometry = onCanvas(segment, observation, projection);
        const guide = geometry && buildEducationalOverlay({ id: segment.id, ...geometry }, { id: segment.id, visible: true });
        if (guide) central.push({ segment, guide });
      }
      // Full detail adds extremities only in Standard. Low retains the centerline.
      // They share this paint's budget and are never included in the v1 sidecar.
      const torso = [];
      if (showTorso) for (const segment of (style ? FULL_BODY : TORSO_REFERENCE)) {
        if (policy.tier === 'low' && segment.id !== 'trunk-centerline') continue;
        const geometry = onCanvas(segment, observation, projection);
        if (geometry) torso.push({ segment, ...geometry });
      }
      const topLeft = projection.imageToDisplay({ x: mirrored ? 1 : 0, y: 0 });
      const bottomRight = projection.imageToDisplay({ x: mirrored ? 0 : 1, y: 1 });
      const dprCap = Math.min(dpr, policy.maxDpr, MAX_BUFFER_AXIS / width, MAX_BUFFER_AXIS / height);
      const bufferWidth = Math.floor(width * dprCap), bufferHeight = Math.floor(height * dprCap);
      clear();
      if ((!items.length && !torso.length && !central.length) || !topLeft || !bottomRight || bufferWidth < 1 || bufferHeight < 1 || !ready()) {
        reportBudget(budget.observe(sessionToken, observation.frameId, costNow() - start));
        return false;
      }
      if (canvas.width !== bufferWidth || canvas.height !== bufferHeight) {
        if (canvas.width !== bufferWidth) canvas.width = bufferWidth;
        if (canvas.height !== bufferHeight) canvas.height = bufferHeight;
        onWork?.('anatomy-allocation');
      }
      const bounds = { ...topLeft, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y };
      const picture = { frameId: observation.frameId, timeMs: observation.timeMs, bufferWidth, bufferHeight,
        parts: [...items.map(({ segment, guide }) => ({ segment, needsWorld: guide !== null })),
          ...central.map(({ segment }) => ({ segment, needsWorld: true }))],
        torso: torso.map(({ segment }) => segment) };
      painted = picture;
      paintScene(context, items, torso, central, bounds, bufferWidth / width, bufferHeight / height, options);
      if (labels) paintJointLabels(items, bounds, bufferWidth / width, bufferHeight / height, opacity);
      onWork?.('anatomy-draw');
      const after = reportBudget(budget.observe(sessionToken, observation.frameId, costNow() - start));
      if (!ready() || painted !== picture || !after.maxSceneItems) return clear();

      if (emit && observation.frameId > lastPublishedId && canEmit() && painted === picture && sourceStillMatches(observation)) {
        const event = visualFrame(observation, items);
        if (event) {
          lastPublishedId = observation.frameId;
          try {
            const result = onVisualFrame(event);
            if (result != null) void ignoreRejection(result);
          } catch { /* Keep the draw independent of observers. */ }
        }
      }
      if (!ready() || painted !== picture || !sourceStillMatches(observation)) return false;
      if (annotations?.readings) annotations.canvas.hidden = false;
      return true;
    } catch (error) {
      clear();
      throw error;
    } finally {
      drawing = false;
    }
  }

  unregister = cancellation?.onAbort?.(dispose);
  if (disposed || cancellation?.aborted) {
    if (disposed) unregister?.();
    else dispose();
    return null;
  }
  video.addEventListener?.('resize', onIntrinsicResize);
  return Object.freeze({ draw, clear, dispose, retireJointLabels });
}
