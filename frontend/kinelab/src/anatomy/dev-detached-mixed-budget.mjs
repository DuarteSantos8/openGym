import { createDevelopmentBodySurface } from './dev-body-surface.mjs';
import { buildDevelopmentMuscleScene } from './dev-educational-muscle-overlays.mjs';
import { createDevOptionalVisionScheduler } from './dev-optional-vision-scheduler.mjs';
import { createOptionalBudget } from './optional-budget.mjs';

const FACE = Object.freeze({ face: true });
const HIDDEN = Object.freeze({ bodyVisible: false, guides: null });
const BODY = Object.freeze({ enabled: true, mode: 'anatomy' });
const GUIDES = Object.freeze({ ...BODY, muscles: true });
const noop = () => {};

/**
 * One synthetic source session. The caller supplies a fixture clock, canvas,
 * video dimensions, and T08's in-memory Vision binding. No loop is started.
 * On a completed Body, pass the exact observation and T08's owned-frame
 * handoff. Layout ticks may repeat that Body without another handoff. The
 * viewport and mirror describe the same layout supplied to the Body canvas.
 * `guides` is a replacement T24 scene from this tick's actual Body paint,
 * never retained by this fixture; null means there is no scene to present.
 * Only the injected Face detector calls beginInference(frameId), at the
 * actual borrow start, then calls its returned function at settlement,
 * including on rejection. Hide retires publication, not source accounting.
 */
export function createDevelopmentMixedBudget(options) {
  if (options?.developmentFixture !== true) return null;
  const { sessionToken, clock, canvas, video, vision } = options;
  if (!Number.isSafeInteger(sessionToken) || sessionToken < 0 || typeof clock !== 'function') return null;

  const scheduler = createDevOptionalVisionScheduler({ developmentFixture: true, clock, vision });
  const budget = createOptionalBudget();
  scheduler.reset(sessionToken);
  budget.begin(sessionToken, 'auto');
  let surface, mirrored, painted;
  let visible = false, armed = false, disposed = false, ticking = false, withdrawing = false;
  let epoch = 0, lastStartMs = -Infinity;

  function drainWithdrawal() {
    if (!withdrawing) return;
    try {
      if (!disposed) {
        try { if (scheduler.status !== 'off') scheduler.tick(); }
        finally { if (!disposed) surface?.clear(); }
      }
    } finally {
      try {
        // A lease or canvas callback during withdrawal can escalate to stop.
        if (disposed) {
          try { scheduler.dispose(); }
          finally { surface?.dispose(); }
        }
      } finally { withdrawing = false; }
    }
  }

  function withdraw() {
    if (withdrawing) return;
    visible = armed = false;
    epoch++;
    withdrawing = true;
    // T08 ignores nested ticks during its transition, and clearing mid-stroke
    // can leave pixels. Drain after the current operation returns, but before
    // the outer tick returns or a queued dispatch microtask runs.
    if (!ticking) drainWithdrawal();
  }

  function beginInference(frameId) {
    if (!visible || !Number.isSafeInteger(frameId) || frameId < 0) return noop;
    const started = clock();
    if (disposed || !Number.isFinite(started) || started < 0 || started < lastStartMs) return noop;
    lastStartMs = started;
    let reported = false;
    return () => {
      if (reported || disposed) return;
      reported = true;
      const finished = clock();
      if (disposed) return;
      // One immutable source token per fixture. Count a hidden borrow here;
      // the adapter separately fences retired results and owns lease disposal.
      if (!budget.observe(sessionToken, frameId, finished - started).maxPending && (visible || ticking)) withdraw();
    };
  }

  function tick(packet) {
    if (disposed || withdrawing) return HIDDEN;
    if (ticking) {
      if (packet?.visible !== true) withdraw();
      return HIDDEN;
    }
    ticking = true;
    const activation = epoch;
    try {
      const show = packet?.visible === true;
      if (activation !== epoch) return HIDDEN;
      if (!show || !budget.current().maxPending) {
        if (visible) withdraw();
        return HIDDEN;
      }
      const nowMs = clock();
      if (activation !== epoch || !Number.isFinite(nowMs) || nowMs < 0) return HIDDEN;
      const { body, takeOwnedFrame, viewportWidth, viewportHeight } = packet;
      mirrored = packet.mirrored === true;
      if (activation !== epoch) return HIDDEN;
      if (!surface) {
        const layer = createDevelopmentBodySurface({ canvas, video, sessionToken, clock,
          readOptions: () => ({ mirrored }),
          onWork(kind) { if (kind === 'anatomy-draw') painted = true; },
        });
        if (epoch !== activation) {
          layer?.dispose();
          return HIDDEN;
        }
        surface = layer;
      }
      if (!surface) return HIDDEN;
      visible = true;
      // Always report the completed Body, including loss, while cooling down.
      // T08 owns the latest slot and releases displaced frames. Withholding
      // dispatch ticks must not toggle demand or reset its actual-start clock.
      if (body) scheduler.offer(body, takeOwnedFrame);
      if (activation !== epoch) return HIDDEN;
      // A fresh visibility activation must complete T08's readiness handshake
      // even when the previous activation's start still limits dispatch.
      const policy = budget.current();
      if (!armed || policy.tier !== 'low' || nowMs - lastStartMs >= policy.intervalMs) {
        armed = scheduler.status === 'ready';
        scheduler.tick(FACE);
      }
      if (activation !== epoch) return HIDDEN;

      // Do not change the stock renderer's quality preference: it is an
      // appearance change that can bypass the approved layout cadence. Apply
      // the inference budget only to the separate T24 presentation detail.
      painted = false;
      const bodyVisible = surface.draw({ observations: body ? [body] : [], nowMs, config: BODY });
      if (activation !== epoch) return HIDDEN;
      if (!bodyVisible || !painted) return { bodyVisible, guides: null };
      const scene = buildDevelopmentMuscleScene({ developmentFixture: true, config: GUIDES,
        observation: body, sessionToken, frameId: body.frameId, nowMs, viewportWidth, viewportHeight, mirrored });
      const guides = scene && { ...scene, groups: scene.groups.slice(0, budget.current().maxSceneItems) };
      return { bodyVisible, guides };
    } finally {
      try { drainWithdrawal(); } finally { ticking = false; }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    budget.stop(sessionToken);
    withdraw();
  }

  return Object.freeze({ tick, beginInference, dispose,
    get visionStatus() { return visible ? scheduler.status : 'off'; },
    read(body) {
      if (!visible) return null;
      const activation = epoch;
      const result = scheduler.read('face', body);
      return activation === epoch ? result : null;
    },
  });
}
