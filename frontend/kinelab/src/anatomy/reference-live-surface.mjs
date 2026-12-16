import { isCurrentObservation } from './observation.mjs';
import { createOptionalBudget } from './optional-budget.mjs';
import { REFERENCE_ORIENTATION } from './reference-retarget.mjs';

const EMPTY = Object.freeze([]);
const MAX_AGE_MS = 250;
const positive = value => Number.isFinite(value) && value > 0;
const hasMethods = (value, names) => value && names.every(name => typeof value[name] === 'function');

function quiet(callback) {
  try {
    const result = callback();
    if (result != null && typeof result.then === 'function') void Promise.resolve(result).catch(() => {});
  } catch { /* An optional presentation owner cannot interrupt Motion. */ }
}

function currentBody(packet, sessionToken) {
  const { observations, nowMs } = packet ?? {};
  if (!Array.isArray(observations) || observations.length > 3) return null;
  const bodies = observations.filter(row => row?.source === 'body');
  return bodies.length === 1 && bodies[0].quality !== 'lost' &&
    isCurrentObservation(bodies[0], { sessionToken, nowMs, maxAgeMs: MAX_AGE_MS }) ? bodies[0] : null;
}

function viewport(canvas, video, observation, options, policy) {
  let { clientWidth: width, clientHeight: height } = video;
  if ((!positive(width) || !positive(height)) && video.parentElement) ({ clientWidth: width, clientHeight: height } = video.parentElement);
  if (!positive(width) || !positive(height) || width > 4096 || height > 4096 ||
      video.videoWidth !== observation.width || video.videoHeight !== observation.height) return null;
  const rawDpr = canvas.ownerDocument?.defaultView?.devicePixelRatio ?? 1;
  const dpr = Math.min(positive(rawDpr) ? rawDpr : 1, policy.maxDpr, 4096 / width, 4096 / height);
  if (Math.floor(width * dpr) < 1 || Math.floor(height * dpr) < 1) return null;
  return { width, height, sourceWidth: observation.width, sourceHeight: observation.height,
    dpr, fit: options.fit === 'cover' ? 'cover' : 'contain',
    mirrored: typeof options.mirrored === 'boolean' ? options.mirrored : video.style?.transform === 'scaleX(-1)' };
}

/**
 * Optional, opt-in bone illustration. No production binding inventory is
 * provided here: reviewed source frames and raw-observation evidence are both
 * required. The controller still owns camera/animation and the scene factory
 * still owns byte/licence admission. No session, angle or export writer exists.
 *
 * createScene receives { canvas, cancellation, assetIds }; its caller supplies
 * the verified manifest, reviewed pins, transport and Three binding by closure.
 */
export async function createReferenceLiveSurface({
  enabled = false, canvas, video, sessionToken, cancellation, retarget, readEvidence,
  createScene, readOptions = () => ({}), clock = () => performance.now(), onError, onBudgetTier,
} = {}) {
  if (enabled !== true || !canvas || !video || !Number.isSafeInteger(sessionToken) || sessionToken < 0 ||
      cancellation?.aborted !== false || typeof cancellation.onAbort !== 'function' ||
      !hasMethods(retarget, ['place']) || retarget.orientation !== REFERENCE_ORIENTATION ||
      !Array.isArray(retarget.assetIds) || retarget.assetIds.length < 1 || retarget.assetIds.length > 32 ||
      typeof readEvidence !== 'function' || typeof createScene !== 'function' ||
      typeof readOptions !== 'function' || typeof clock !== 'function') return null;

  let scene = null, disposed = false, drawing = false, aborted;
  let removeAbort = null, lastView = null, painted = null, labels = EMPTY;
  let lastSeenId = -1, lastSeenTime = -1, retiredId = -1, lastAttempt = -Infinity;
  let budget = createOptionalBudget(), preference, reportedTier;
  const withdrawal = new Promise(resolve => { aborted = resolve; });
  const report = error => quiet(() => onError?.(error));
  const tier = policy => {
    if (reportedTier !== policy.tier) {
      reportedTier = policy.tier;
      quiet(() => onBudgetTier?.(policy.tier));
    }
    return policy;
  };
  const ready = () => !disposed && cancellation.aborted === false;

  function clear() {
    labels = EMPTY;
    painted = null;
    if (scene) quiet(() => scene.clear());
    return false;
  }

  function retireFormat() {
    retiredId = Math.max(retiredId, lastSeenId);
    lastView = null;
    clear();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    aborted(null);
    labels = EMPTY;
    painted = null;
    tier(budget.stop(sessionToken));
    quiet(() => removeAbort?.());
    removeAbort = null;
    quiet(() => video.removeEventListener?.('resize', retireFormat));
    const owned = scene;
    scene = null;
    if (owned) quiet(() => owned.dispose());
  }

  // Settle the factory promptly when the controller retires it. If asynchronous
  // loading completes later, its new scene is released without ever drawing.
  try {
    removeAbort = cancellation.onAbort(dispose);
    if (!ready()) { quiet(() => removeAbort?.()); removeAbort = null; dispose(); return null; }
    const loading = Promise.resolve(createScene({ canvas, cancellation, assetIds: retarget.assetIds }));
    const acquired = loading.then(value => {
      if (!ready()) { if (value) quiet(() => value.dispose?.()); return null; }
      scene = value; // Own it before a cancellation can win the settlement race.
      return value;
    }, error => { report(error); return null; });
    await Promise.race([acquired, withdrawal]);
    if (!ready() || !hasMethods(scene, ['resize', 'draw', 'clear', 'dispose'])) {
      if (scene && typeof scene.dispose !== 'function') scene = null;
      dispose();
      return null;
    }
    video.addEventListener?.('resize', retireFormat);
    if (!ready()) { dispose(); return null; }
  } catch (error) { report(error); dispose(); return null; }

  function elapsed(start) {
    try { return clock() - start; } catch { return NaN; }
  }

  function draw(packet) {
    if (drawing) return false;
    if (!ready()) { dispose(); return false; }
    drawing = true;
    try {
      if (scene.status === 'context-lost' || scene.status === 'disposed') return clear();
      const config = packet?.config;
      // This scene cannot promise another material style or opacity. Refuse an
      // unsupported request rather than silently painting a different mode.
      if (config?.enabled !== true || config.mode !== 'anatomy' || config.style !== 'solid' || config.opacity !== 1) return clear();
      const observation = currentBody(packet, sessionToken);
      if (!observation || observation.frameId < lastSeenId || observation.timeMs < lastSeenTime ||
          (observation.frameId === lastSeenId) !== (observation.timeMs === lastSeenTime)) return clear();
      lastSeenId = observation.frameId;
      lastSeenTime = observation.timeMs;
      if (observation.frameId <= retiredId) return clear();
      const options = readOptions() ?? {};
      if (options.referenceEnabled !== true || !ready()) return clear();
      const nextPreference = ['standard', 'low'].includes(options.quality) ? options.quality : 'auto';
      if (preference !== nextPreference) {
        budget.stop(sessionToken);
        budget = createOptionalBudget();
        preference = nextPreference;
        tier(budget.begin(sessionToken, preference));
      }
      const policy = budget.current();
      if (!policy.maxPending) return clear();
      const view = viewport(canvas, video, observation, options, policy);
      if (!view) { retireFormat(); return false; }
      const key = Object.values(view).join('|');
      const mapped = retarget.place(observation, { sessionToken, nowMs: packet.nowMs, view,
        evidence: readEvidence(observation), measuredLabels: packet.measuredLabels,
        maxPlacements: policy.maxSceneItems });
      if (!ready() || !mapped?.placements?.length) return clear();
      const eligible = new Set(mapped.placements.map(row => row.id));
      if (packet.nowMs - lastAttempt < policy.intervalMs || painted?.frameId === observation.frameId) {
        // Old pixels may survive a budget interval only while their original
        // source remains fresh and every previously drawn chain is observed.
        if (scene.status === 'context-lost' || !painted || key !== lastView || packet.nowMs < painted.timeMs ||
            packet.nowMs - painted.timeMs > MAX_AGE_MS || painted.ids.some(id => !eligible.has(id))) return clear();
        labels = mapped.labels; // Current guarded labels only, never a numeric hold.
        return true;
      }
      lastAttempt = packet.nowMs;
      labels = EMPTY;
      const start = clock();
      if (!Number.isFinite(start)) { tier(budget.stop(sessionToken)); return clear(); }
      if (!ready() || !scene.resize(view) || !ready()) return clear();
      const submitted = scene.draw(mapped.placements);
      if (submitted !== true) { quiet(() => submitted); return clear(); }
      const cost = elapsed(start);
      if (!Number.isFinite(cost) || cost < 0) { tier(budget.stop(sessionToken)); return clear(); }
      const after = tier(budget.observe(sessionToken, observation.frameId, cost));
      if (!ready() || !after.maxPending || video.videoWidth !== observation.width || video.videoHeight !== observation.height) return clear();
      lastView = key;
      painted = { frameId: observation.frameId, timeMs: observation.timeMs, ids: [...eligible] };
      labels = mapped.labels;
      return true;
    } catch (error) { report(error); return clear(); }
    finally { drawing = false; }
  }

  return Object.freeze({ draw, clear, dispose,
    retireJointLabels() { labels = EMPTY; },
    get labels() { return labels; },
    get status() { return disposed ? 'disposed' : scene?.status ?? 'ready'; },
    get budgetTier() { return budget.current().tier; },
  });
}
