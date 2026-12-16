import { mountAnatomyControls } from './anatomy-ui.mjs';
import { createDevelopmentFixtureSurface } from './dev-fixture-scene.mjs';
import { applyFixtureReveal } from './dev-fixture-reveal.mjs';

const owned = new WeakSet();
const DEFAULT_APPEARANCE = Object.freeze({ opacity: .5, revealMode: 'xray', split: .5, lensMode: 'off', manualCenter: null });
const REVEAL = Object.freeze({ xray: 'X-ray', solid: 'Solid', split: 'Split', lens: 'Manual lens' });
const MANUAL_RADIUS = .2; // Fraction of the shorter projected source axis, not a fit adjustment.

// Cancellation has a canvas lifetime, not a writer lifetime. Keep the
// original registration if retirement races a native dispatch or loss cycle.
const lossObservers = new WeakMap();

function observeCanvasLoss(canvas) {
  const previous = lossObservers.get(canvas);
  if (previous) {
    previous.resume();
    return previous;
  }
  let context, canceledLoss;
  let retired = false;
  const observer = {
    observe(acquired) { context = acquired; },
    resume() { retired = false; },
    retire() { retired = true; },
    finishRetirement() {
      // A prior canceled loss alone does not prove that this is the same
      // cycle: an earlier restore listener may already have triggered loss.
      // The in-flight canceled event, a live context, or subsequent native
      // notification can settle the obligation without a timing guess.
      if (canceledLoss?.currentTarget === canvas || !context?.isContextLost()) disconnect();
    },
  };
  lossObservers.set(canvas, observer);
  canvas.addEventListener('webglcontextlost', cancelLoss);
  canvas.addEventListener('webglcontextrestored', restored);
  return observer;

  function cancelLoss(event) {
    if (!event.isTrusted || event.target !== canvas) return;
    event.preventDefault();
    canceledLoss = event;
    if (retired) disconnect();
  }

  function restored(event) {
    if (!event.isTrusted || event.target !== canvas) return;
    canceledLoss = undefined;
    if (retired && !context?.isContextLost()) disconnect();
  }

  function disconnect() {
    if (lossObservers.get(canvas) !== observer) return;
    lossObservers.delete(canvas);
    canvas.removeEventListener('webglcontextlost', cancelLoss);
    canvas.removeEventListener('webglcontextrestored', restored);
    context = canceledLoss = undefined;
  }
}

/**
 * Dormant, camera-free binding for a dedicated canvas inside a marked fixture host.
 * The caller may prove each requested masked shader on this canvas's current
 * context via shaderSupported({ mode, canvas }); absent proof uses T19 fallback.
 * This mount owns the single T19 writer and does not expose its surface or actions.
 */
export function mountDevelopmentFixtureControls(host, options) {
  if (options?.localPreview !== true || host?.getAttribute?.('data-anatomy-controls-fixture') !== '') return null;
  const { canvas, three, viewport, shaderSupported, compact = true } = options;
  if (canvas?.localName !== 'canvas' || host === canvas || !host.contains(canvas)) return null;
  const { width, height, sourceWidth = width, sourceHeight = height, dpr = 1, fit = 'contain', mirrored = false } = viewport ?? {};
  const size = { width, height, sourceWidth, sourceHeight, dpr, fit, mirrored };
  const view = { sourceWidth, sourceHeight, viewportWidth: width, viewportHeight: height, fit, mirrored };
  let enabled = false;
  let mode = 'motion';
  let status = 'idle';
  let surface = null;
  let appearance = DEFAULT_APPEARANCE;
  let labels, revealFallback, panel;
  let destroyed = false;
  let working = false;
  let retiring = false;
  let interrupted = false;
  let lossObserver;
  const fixtureLifecycle = {
    observeContext(acquired) { lossObserver.observe(acquired); },
    withLossCleanup(cleanup) {
      if (working) cleanup();
      else withCanvas(cleanup);
    },
  };

  if (owned.has(host) || owned.has(canvas)) return null;
  owned.add(host);
  owned.add(canvas);
  try {
    panel = mountAnatomyControls(host, { onAction, compact });
    canvas.hidden = true;
    project();
  } catch (error) {
    try { panel?.destroy(); } finally { release(); }
    throw error;
  }
  return Object.freeze({ destroy });

  function project() {
    panel.update({ ...appearance, enabled, mode, status, labels, revealFallback,
      appearanceAvailable: status === 'ready', fitResetAvailable: false, fingertipAvailable: false });
  }

  function release() {
    owned.delete(canvas);
    owned.delete(host);
  }

  function withCanvas(work) {
    working = true;
    interrupted = false;
    try { work(); } finally {
      try {
        // Retirement revokes publication immediately, but a Three call may
        // still be using the surface (or have yet to return it to us).
        if (retiring) disposeSurface();
      } finally {
        retiring = working = false;
        if (destroyed) release();
      }
    }
  }

  function disposeSurface() {
    const previous = surface;
    surface = null;
    const observer = lossObserver;
    // Unsubscribe the UI now, but leave the independent canceller in place
    // through disposal: a disposer can itself trigger loss.
    lossObserver = undefined;
    observer?.retire();
    try {
      if (observer) canvas.removeEventListener('webglcontextlost', onContextLost);
      previous?.clear();
    } catch { /* Hide and dispose even if the canvas cannot clear. */ }
    finally { try { previous?.dispose(); } finally { observer?.finishRetirement(); } }
  }

  function hide(state) {
    canvas.hidden = true;
    labels = revealFallback = undefined;
    status = state;
    project();
  }

  function retire(state) {
    retiring = true;
    hide(state);
  }

  function onContextLost(event) {
    if (event.target !== canvas || retiring || destroyed) return;
    // Keep the surface and its native restore listener. Restore does not draw;
    // a subsequent Retry is the only path back to the last applied settings.
    if (working) {
      interrupted = true;
      hide('error');
    } else withCanvas(() => hide('error'));
  }

  function live() { return !destroyed && !retiring && !interrupted; }

  function paintReady(current) {
    if (!live()) return false;
    const ready = current.isPaintReady();
    if (!live()) return false;
    if (!ready) hide('error'); // The loss event may not have arrived yet.
    return ready;
  }

  function apply(next) {
    try {
      if (!lossObserver) {
        lossObserver = observeCanvasLoss(canvas);
        if (!live()) return;
        canvas.addEventListener('webglcontextlost', onContextLost);
        if (!live()) return;
      }
      const acquire = !surface;
      if (acquire) {
        surface = createDevelopmentFixtureSurface({ localPreview: true, canvas, three, fixtureLifecycle });
        if (!live()) return;
        if (!surface) return hide('unavailable');
      }
      const current = surface;
      if (!paintReady(current)) return;
      if (acquire) {
        const resized = current.resize(size);
        if (!paintReady(current)) return;
        if (!resized) return retire('error');
      }
      const manual = next.lensMode === 'manual';
      const point = manual ? next.manualCenter : null;
      const requested = point ? 'lens' : manual && next.revealMode === 'split' ? 'solid' : next.revealMode;
      let proof = false;
      if (requested === 'split' || requested === 'lens') {
        proof = shaderSupported?.({ mode: requested, canvas }) === true;
        if (!paintReady(current)) return;
      }
      const handle = applyFixtureReveal(current, { three, view, mode: requested, opacity: next.opacity,
        split: next.split, lens: point && { ...point, radius: MANUAL_RADIUS }, shaderSupported: proof });
      if (!live()) {
        // A late T19 application owns both its material and its mesh resources.
        handle?.dispose();
        return;
      }
      if (!paintReady(current)) return;
      if (!handle) return retire('error');
      const drawn = current.draw();
      if (!paintReady(current)) return;
      if (!drawn) return retire('error');
      appearance = { ...next, opacity: handle.opacity };
      const detail = handle.mask?.kind === 'split' ? ` at ${handle.mask.fraction}` :
        handle.mask?.kind === 'lens' ? ` at (${point.x}, ${point.y})` : '';
      const fallback = handle.fallback ? `; fallback (${handle.fallback.replaceAll('-', ' ')})` : '';
      labels = ['Local procedural fixture. No camera or tracking.', handle.metadata.label,
        `Applied ${REVEAL[handle.mode]}${detail}; alpha ${handle.alpha}${fallback}.`];
      if (manual && !point) labels.push('No point set; the manual lens is not applied.');
      if (handle.alpha === 0 || handle.mask?.fraction === 0) labels.push('No fixture pixels are visible at this setting.');
      revealFallback = handle.mode === 'solid' && handle.fallback ? requested : undefined;
      status = 'ready';
      canvas.hidden = false;
      project();
    } catch {
      if (live() && (!surface || paintReady(surface))) retire('error');
    }
  }

  function onAction(action) {
    if (destroyed || !panel) return;
    if (!working) withCanvas(() => accept(action));
    // Reentrant edits cannot start another writer. Intentional retirement
    // still revokes the in-flight operation even inside a dependency callback.
    else if (action.type === 'disable' || (action.type === 'mode' && action.value === 'motion')) accept(action);
  }

  function accept(action) {
    if (action.type === 'enable') {
      enabled = true;
      project();
    } else if (action.type === 'disable') {
      enabled = false;
      mode = 'motion';
      appearance = DEFAULT_APPEARANCE;
      retire('idle');
    } else if (action.type === 'mode') {
      mode = action.value;
      if (mode === 'anatomy') apply(appearance);
      else retire('idle');
    } else if (mode === 'anatomy') {
      if (action.type === 'retry') apply(appearance);
      else if (status === 'ready') {
        const field = { opacity: 'opacity', 'reveal-mode': 'revealMode', split: 'split',
          'lens-mode': 'lensMode', 'manual-center': 'manualCenter' }[action.type];
        // The existing native controls validate these deltas and their edit gates.
        if (field) apply({ ...appearance, [field]: action.value });
      }
    }
  }

  function destroy() {
    if (destroyed) return;
    function remove() {
      destroyed = retiring = true;
      canvas.hidden = true;
      panel.destroy();
    }
    if (working) remove();
    else withCanvas(remove);
  }
}
