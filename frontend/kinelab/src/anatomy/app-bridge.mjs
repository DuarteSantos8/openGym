import { AnatomyController } from './controller.mjs';
import { createObservation, isCurrentObservation } from './observation.mjs';

const NOT_ATTACHED = Promise.resolve(false);
const isHandle = value => value !== null && typeof value === 'object';

/** Borrow the live video and canvas; Motion still owns the stream and both loops. */
export function createAnatomyAppBridge({
  canvas, video, createRenderer = null, clock = () => performance.now(), onError,
} = {}) {
  const hasCanvas = isHandle(canvas);
  const configured = hasCanvas && isHandle(video) && typeof createRenderer === 'function';
  let controller = null;
  let disposed = false;
  let generation = -1;
  let syncVersion = 0;
  let attempt = null;
  let rendering = null;
  let lastFrameId = 0;
  let lastTimeMs = -Infinity;
  let latest = null;
  let offeredAtMs;

  function setHidden(hidden) {
    if (hasCanvas && canvas.hidden !== hidden) canvas.hidden = hidden;
  }

  function report(error) {
    try {
      const result = onError?.(error);
      if (result != null && typeof result.then === 'function') {
        void Promise.prototype.then.call(Promise.resolve(result), undefined, () => {});
      }
    } catch {
      // Diagnostics cannot affect Motion, even when a consumer's hook throws.
    }
  }

  function controllerError(error) {
    // The controller detaches on a failed draw/clear and reports synchronously.
    // A late cleanup error is diagnostic only; it must not hide a newer scene.
    if (rendering && attempt === rendering) {
      attempt.ready = false;
      attempt.promise = NOT_ATTACHED;
      latest = null;
      setHidden(true);
    }
    report(error);
  }

  function retireView() {
    attempt = null;
    latest = null;
    setHidden(true);
  }

  setHidden(true);
  return {
    get ready() { return attempt?.ready === true; },

    // Return a fulfilled boolean on settlement; repeated syncs share the current attempt.
    sync({ active, sessionToken, config } = {}) {
      if (!configured || disposed || !Number.isSafeInteger(sessionToken) || sessionToken < 0 ||
          sessionToken < generation) return NOT_ATTACHED;
      const version = ++syncVersion;
      if (sessionToken !== generation) {
        generation = sessionToken;
        lastFrameId = 0;
        lastTimeMs = -Infinity;
        retireView();
        controller?.reset(sessionToken);
        // A cancellation callback may synchronously change the requested lifecycle.
        if (disposed || version !== syncVersion) return NOT_ATTACHED;
      }
      if (active !== true || config?.enabled !== true || config.mode !== 'anatomy') {
        if (attempt) {
          retireView();
          controller.setConfig(null); // Detach without resetting this generation's order.
        }
        return NOT_ATTACHED;
      }

      // Keep one controller across generations and mode changes so its factory lane stays bounded.
      controller ??= new AnatomyController({ createRenderer, clock: () => offeredAtMs, onError: controllerError });
      controller.setConfig(config);
      if (attempt) return attempt.promise;
      const current = { ready: false };
      attempt = current;
      current.promise = controller.attach({ canvas, video, sessionToken }).then(attached => {
        if (attempt !== current || !attached) return false;
        current.ready = true;
        return true;
      });
      return current.promise;
    },

    offerBody(sample) {
      const current = attempt;
      if (!current?.ready) return;
      try {
        const { sessionToken, timeMs, width, height, quality } = sample ?? {};
        if (sessionToken !== generation || !Number.isFinite(timeMs) || timeMs <= lastTimeMs) return;
        const previousId = lastFrameId;
        const observation = createObservation({
          source: 'body', sessionToken, frameId: previousId + 1, timeMs, width, height, quality,
          landmarks: quality === 'lost' ? null : { image: sample.image, world: sample.world },
        });
        if (!observation) return;
        const nowMs = clock();
        if (attempt !== current || !current.ready || previousId !== lastFrameId ||
            !isCurrentObservation(observation, { sessionToken, nowMs })) return;

        // One clock reading for admission here and in the controller; never retimestamp the frame.
        offeredAtMs = nowMs;
        lastFrameId = observation.frameId;
        lastTimeMs = timeMs;
        latest = observation;
        if (quality === 'lost') setHidden(true);
        controller.offerFrame(observation);
        return observation; // Immutable admission stamp for optional presentation-only metadata.
      } catch (error) {
        if (attempt === current) report(error);
      }
    },

    render(nowMs) {
      const current = attempt;
      if (!current?.ready || rendering) return;
      const observation = latest;
      const visible = observation?.quality !== 'lost' &&
        isCurrentObservation(observation, { sessionToken: generation, nowMs });
      if (!visible) setHidden(true);
      rendering = current;
      try {
        controller.render(nowMs);
      } finally {
        rendering = null;
      }
      // Publish visibility only after a successful draw for the still-current view.
      if (visible && attempt === current && current.ready && observation === latest) setHidden(false);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      retireView();
      controller?.dispose();
    },
  };
}
