import { createAnatomyAppBridge } from './app-bridge.mjs';

/** Adapt the development surface without changing Motion's observation or controller contracts. */
export function createDevelopmentLiveBridge({
  canvas, video, clock = () => performance.now(), onError, readOptions, onVisualFrame, allowVisualFrame, onBudgetTier, onWork,
  loadSurface = async () => (await import('./dev-body-surface.mjs')).createDevelopmentBodySurface,
} = {}) {
  let rendering = false;
  let ownsVisiblePixels = false;
  let requestedHidden = false;
  let measurement = null;
  let currentSurface = null;
  const hideCanvas = hidden => { if (canvas?.hidden !== hidden) canvas.hidden = hidden; };
  // The shared bridge sees fresh evidence, not whether optional work painted.
  // Hide immediately on retirement; publish visible only when both agree.
  const visibility = canvas && typeof canvas === 'object' ? {
    get hidden() { return requestedHidden; },
    set hidden(hidden) {
      requestedHidden = hidden;
      if (hidden) hideCanvas(true);
    },
  } : canvas;
  const bridge = createAnatomyAppBridge({
    canvas: visibility, video, clock, onError,
    async createRenderer(input) {
      onWork?.('anatomy-request'); // A module request, not evidence of an outbound fetch.
      const makeSurface = await loadSurface();
      if (input.cancellation.aborted) return null;
      const surface = await makeSurface({ ...input, canvas, clock, readOptions, onVisualFrame, allowVisualFrame, onBudgetTier, onWork });
      if (!surface || ['draw', 'clear', 'dispose'].some(name => typeof surface[name] !== 'function')) {
        throw new TypeError('Development body surface is unavailable');
      }
      if (!input.cancellation.aborted) currentSurface = surface;
      return {
        draw(packet) {
          const current = measurement;
          const eligible = current && packet.observations.some(observation => observation === current.observation);
          const result = surface.draw(eligible ? { ...packet, measuredLabels: current.labels } : packet);
          ownsVisiblePixels = result === true;
          return result;
        },
        clear: () => surface.clear(),
        dispose() {
          if (currentSurface === surface) currentSurface = null;
          surface.dispose();
        },
      };
    },
  });
  return Object.freeze({
    get ready() { return bridge.ready; },
    sync(state) {
      if (state?.active !== true || state.config?.enabled !== true || state.sessionToken !== measurement?.observation.sessionToken) {
        measurement = null;
      }
      return bridge.sync(state);
    },
    offerBody(sample) {
      const observation = bridge.offerBody(sample);
      if (!observation) return;
      const labels = observation.quality !== 'lost' ? sample.measuredLabels : null;
      measurement = labels ? { observation, labels } : null;
      currentSurface?.retireJointLabels?.(labels);
    },
    retireJointLabels() {
      measurement = null; // A same-frame render must not revive the old packet.
      currentSurface?.retireJointLabels?.();
    },
    render(nowMs) {
      if (rendering || !bridge.ready) return;
      rendering = true;
      ownsVisiblePixels = false;
      try {
        bridge.render(nowMs);
      } finally {
        rendering = false;
        const hidden = requestedHidden || !ownsVisiblePixels || !bridge.ready;
        if (hidden) currentSurface?.retireJointLabels?.();
        hideCanvas(hidden);
      }
    },
    dispose() { measurement = null; bridge.dispose(); },
  });
}
