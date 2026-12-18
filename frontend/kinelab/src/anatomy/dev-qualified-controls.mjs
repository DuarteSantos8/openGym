import { mountAnatomyControls } from './anatomy-ui.mjs';
import { createProjection } from './projection.mjs';

const hosts = new WeakSet();
const canvases = new WeakSet();
const layerIds = ['skull', 'jaw', 'brain', 'facialMuscles', 'eyes', 'hands'];
const appearance = { opacity: .5, split: .5, revealMode: 'xray', lensMode: 'off', manualCenter: null };
const radius = .125;
const own = (record, key) => record == null ? undefined : Object.getOwnPropertyDescriptor(record, key)?.value;
const waiting = 'Waiting for a qualified frame. Settings are not shown yet.';

/**
 * Detached local UI. No renderer or capture provider is constructed here.
 * `open(cancellation)` transfers one exclusive, already-qualified surface for
 * this dedicated canvas: { kind, surface, context?, availableLayers?, labels? }.
 * kind is placement (T18), reveal (T19), or fingertip (T20, separately opted).
 * The trusted caller provides only admitted layer mappings, the actual borrowed
 * context for mask proof, and current evidence on explicit tick/observe calls.
 * Capture the opaque attachment() ticket when issuing each tick/observe, never
 * when delivering a late callback. Retry after loss and transitions into or out
 * of Fingertip issue new tickets even when the renderer stays attached.
 * Honor cancellation and drain any unfinished factory work before settling open.
 * Await destroy() before lending the dedicated canvas to any other owner.
 */
export function mountDevelopmentQualifiedControls(host, options) {
  if (own(options, 'localPreview') !== true) return null;
  const canvas = own(options, 'canvas'), open = own(options, 'open'), signal = own(options, 'signal');
  if (host?.getAttribute?.('data-anatomy-qualified-controls') !== '' || !host.isConnected ||
      canvas?.localName !== 'canvas' || !host.contains(canvas) || typeof open !== 'function' ||
      signal?.aborted !== false || hosts.has(host) || canvases.has(canvas)) return null;

  const win = host.ownerDocument.defaultView;
  let panel, enabled = false, mode = 'motion', destroyed = false, usedCanvas = false;
  let current, opening = false, borrowing = false, closing = false, retired, finish;
  const drained = new Promise(resolve => { finish = resolve; });
  let status = 'idle', detail = '', selection = { ...appearance }, painted = false, fallback;
  hosts.add(host);
  canvases.add(canvas);
  try {
    panel = mountAnatomyControls(host, { onAction, localOnly: true,
      compact: own(options, 'compact') ?? win.matchMedia('(max-width: 700px)').matches });
    signal.addEventListener('abort', destroy, { once: true });
  } catch (error) {
    void destroy();
    throw error;
  }
  return Object.freeze({ attachment, tick, observe, destroy });

  function inHost() { return host.isConnected && host.contains(canvas); }
  function wanted() { return !destroyed && !signal.aborted && inHost() && enabled && mode === 'anatomy'; }
  function owns(turn) { return wanted() && current === turn && !turn.cancelled; }
  function active(turn) { return owns(turn) && !!turn.surface && !turn.lost; }
  function attachment() { return current && active(current) ? current.ticket : null; }

  function project() {
    const turn = current;
    const ready = !!turn && active(turn) && status !== 'error' && status !== 'unavailable';
    const kind = ready ? turn.kind : null;
    panel.update({ ...selection, enabled, mode, status, statusDetail: detail, revealFallback: fallback,
      availableLayers: kind === 'placement' ? turn.layers : undefined,
      appearanceAvailable: kind === 'reveal' || kind === 'fingertip',
      opacityAvailable: kind === 'reveal' || (kind === 'fingertip' && selection.lensMode !== 'off'),
      revealAvailable: kind === 'reveal' && selection.lensMode === 'off', splitAvailable: kind === 'reveal' && !!turn.splitProof,
      manualAvailable: !!kind && !!turn.lensProof,
      fingertipAvailable: kind === 'fingertip' && !!turn.lensProof,
      fitResetAvailable: kind === 'placement' && turn.canReset,
      labels: painted ? turn?.labels : undefined });
  }

  function hide(next, message = '') {
    status = next;
    detail = message;
    painted = false;
    fallback = undefined;
    if (usedCanvas && inHost()) canvas.hidden = true;
    project();
  }

  function dispose(surface) {
    try { surface?.dispose(); } catch { /* A retired qualified owner cannot republish here. */ }
  }

  function drain() {
    if (borrowing || opening || closing) return;
    if (retired) {
      const { surface } = retired;
      retired = undefined;
      closing = true;
      try { dispose(surface); } finally { closing = false; }
    }
    if (destroyed) {
      hosts.delete(host);
      canvases.delete(canvas);
      finish();
    } else if (wanted() && !current && status === 'loading') void start();
  }

  function withdraw() {
    const turn = current;
    if (!turn) return;
    current = undefined;
    turn.cancelled = true;
    if (turn.unlisten) turn.unlisten();
    retired = turn;
    // Prevent reentry from the owner's abort listeners until cancellation returns.
    closing = true;
    try { turn.abort.abort(); } finally { closing = false; }
  }

  function destroy() {
    if (destroyed) return drained;
    destroyed = true;
    signal.removeEventListener('abort', destroy);
    if (usedCanvas && inHost()) canvas.hidden = true;
    panel?.destroy();
    withdraw();
    drain();
    return drained;
  }

  async function start() {
    if (opening || borrowing || closing || current || !wanted()) return;
    const abort = new AbortController();
    const cancellation = Object.freeze({ get aborted() { return abort.signal.aborted; }, onAbort(fn) {
      if (abort.signal.aborted) fn();
      else abort.signal.addEventListener('abort', fn, { once: true });
      return () => abort.signal.removeEventListener('abort', fn);
    } });
    const turn = current = { abort };
    opening = true;
    let surface;
    try {
      const supplied = await open(cancellation);
      surface = own(supplied, 'surface');
      if (!owns(turn)) return;
      const kind = own(supplied, 'kind');
      const fit = own(surface, 'fit'), reveal = own(surface, 'reveal'), tip = own(surface, 'fingertipLens');
      const placement = kind === 'placement' && !reveal && !tip;
      const ordinary = kind === 'reveal' && typeof reveal?.proveShader === 'function' && typeof reveal.update === 'function' && !tip;
      const fingertip = kind === 'fingertip' && typeof tip?.observe === 'function' && typeof reveal?.proveShader === 'function' &&
        typeof reveal.update !== 'function'; // The T20 scene remains the sole material writer.
      if (!(placement || ordinary || fingertip) || typeof surface?.draw !== 'function' ||
          typeof surface.clear !== 'function' || typeof surface.dispose !== 'function' ||
          (!placement && typeof surface.resize !== 'function')) {
        return hide('unavailable', 'No qualified local surface is available. Retry to try again.');
      }
      turn.kind = kind;
      turn.context = own(supplied, 'context');
      turn.fit = placement && typeof fit?.ticket === 'function' && typeof fit.reset === 'function' ? fit : null;
      const layers = own(supplied, 'availableLayers');
      turn.layers = Object.fromEntries(layerIds.map(id => [id, placement && own(layers, id) === true]));
      const labels = own(supplied, 'labels');
      turn.labels = Array.isArray(labels) ? Array.from({ length: Math.min(labels.length, 16) }, (_, i) => own(labels, i)) : [];
      if (!owns(turn)) return;
      turn.surface = surface;
      turn.ticket = Symbol();
      surface = null; // The active turn now owns cleanup.
      selection = { ...appearance, layers: { ...turn.layers } };
      const lost = event => {
        if (!event.isTrusted || event.target !== canvas || !owns(turn)) return;
        contextLost(turn);
      };
      const restored = event => {
        if (!event.isTrusted || event.target !== canvas || !owns(turn) || !turn.lost) return;
        hide('error', 'Graphics context restored. Retry to resume the qualified reference.');
      };
      canvas.addEventListener('webglcontextlost', lost);
      canvas.addEventListener('webglcontextrestored', restored);
      turn.unlisten = () => {
        canvas.removeEventListener('webglcontextlost', lost);
        canvas.removeEventListener('webglcontextrestored', restored);
      };
      if (graphicsLost(turn)) contextLost(turn);
      else if (owns(turn)) hide('ready', waiting);
    } catch {
      if (owns(turn)) hide('error', 'Could not open the qualified reference. Retry to try again.');
    } finally {
      try { dispose(surface); } finally { opening = false; drain(); }
    }
  }

  function graphicsLost(turn) {
    return turn.surface?.status === 'context-lost' || turn.context?.isContextLost() === true;
  }

  function contextLost(turn) {
    if (!owns(turn)) return;
    turn.lost = true;
    turn.ticket = null;
    turn.lensProof = turn.splitProof = null;
    turn.proved = false;
    turn.canReset = false;
    selection = { ...appearance, layers: { ...turn.layers } };
    hide('error', 'Graphics context lost. Retry after it is restored.');
  }

  function withBorrow(turn, operation) {
    if (borrowing || !active(turn)) return false;
    borrowing = true;
    try { return operation(); }
    catch {
      if (active(turn)) hide('error', 'Could not apply the qualified reference. Retry to try again.');
      return false;
    } finally { borrowing = false; drain(); }
  }

  function pending() { hide('ready', waiting); }

  function onAction(action) {
    if (destroyed || !inHost()) return;
    const turn = current;
    if (action.type === 'enable' && !enabled) {
      enabled = true;
      project();
    } else if (action.type === 'disable' || (action.type === 'mode' && action.value === 'motion')) {
      enabled = action.type !== 'disable';
      mode = 'motion';
      hide('idle');
      withdraw();
      drain();
    } else if (action.type === 'mode' && action.value === 'anatomy' && enabled && mode === 'motion') {
      mode = 'anatomy';
      usedCanvas = true;
      hide('loading');
      drain();
    } else if (action.type === 'retry' && wanted() && !borrowing && !opening && !closing) {
      if (turn?.lost) {
        if (graphicsLost(turn) || !owns(turn)) return;
        turn.lost = false;
        turn.ticket = Symbol();
        pending(); // Only an explicit caller tick may now paint.
      } else {
        withdraw();
        hide('loading');
        drain();
      }
    } else if (turn && active(turn) && !borrowing && status !== 'error' && status !== 'unavailable') {
      if (graphicsLost(turn)) return contextLost(turn);
      if (!active(turn)) return;
      if (action.type === 'layer' && turn.layers[action.layer]) selection.layers[action.layer] = action.enabled;
      else if (action.type === 'reset-fit' && turn.canReset) return withBorrow(turn, () => {
        const ticket = turn.fit.ticket();
        if (ticket != null && active(turn) && turn.fit.reset(ticket) && active(turn)) pending();
      });
      else if (action.type === 'reveal-mode' && turn.kind === 'reveal' && selection.lensMode === 'off' &&
          (action.value !== 'split' || turn.splitProof)) selection.revealMode = action.value;
      else if (action.type === 'split' && turn.splitProof && selection.revealMode === 'split' && selection.lensMode === 'off') selection.split = action.value;
      else if (action.type === 'opacity' && (turn.kind === 'reveal' || (turn.kind === 'fingertip' && selection.lensMode !== 'off'))) selection.opacity = action.value;
      else if (action.type === 'manual-center' && turn.lensProof && selection.lensMode !== 'off') selection.manualCenter = action.value;
      else if (action.type === 'lens-mode' && turn.lensProof && (action.value !== 'fingertip' || turn.kind === 'fingertip')) {
        const leavingTip = selection.lensMode === 'fingertip' && action.value !== 'fingertip';
        const enteringTip = selection.lensMode !== 'fingertip' && action.value === 'fingertip';
        if (leavingTip) {
          // Revoke queued caller evidence before invoking the owner. T20 still
          // clears its own evidence, including work already in flight.
          turn.ticket = null;
          withBorrow(turn, () => { turn.surface.clear(); });
          if (!active(turn) || status === 'error') return;
        }
        selection.lensMode = action.value;
        if (leavingTip || enteringTip) turn.ticket = Symbol();
      } else return;
      pending();
    }
  }

  function observe(ticket, frame) {
    const turn = current;
    const qualified = () => !!ticket && !!turn && active(turn) && ticket === turn.ticket &&
      turn.kind === 'fingertip' && !!turn.lensProof && selection.lensMode === 'fingertip' && status !== 'error';
    if (!qualified()) return false;
    const request = withBorrow(turn, () => {
      if (!qualified()) return false;
      if (graphicsLost(turn)) { contextLost(turn); return false; }
      const port = turn.surface.fingertipLens;
      const dispatch = port.observe;
      // Context/port reads can reenter. Recheck the issued ticket at dispatch.
      return qualified() && Reflect.apply(dispatch, port, [frame]);
    });
    return Promise.resolve(request).then(ok => ok === true && qualified(), () => false);
  }

  function tick(ticket, input) {
    if (!destroyed && !inHost()) { void destroy(); return false; }
    const turn = current;
    if (!ticket || ticket !== attachment() || status === 'error') return false;
    return withBorrow(turn, () => {
      if (graphicsLost(turn)) { contextLost(turn); return false; }
      if (!active(turn)) return false;
      const { surface, kind } = turn;
      let shown, presentation;
      if (kind === 'placement') {
        turn.canReset = turn.fit?.ticket() != null;
        const nowMs = own(input, 'nowMs'), observations = own(input, 'observations');
        if (!active(turn)) return false;
        shown = surface.draw({ config: { enabled: true, mode: 'anatomy', style: 'solid', opacity: 1,
          layers: { ...selection.layers } }, nowMs, observations });
      } else {
        const v = own(input, 'viewport');
        const viewport = Object.fromEntries(['width', 'height', 'sourceWidth', 'sourceHeight', 'dpr', 'fit', 'mirrored']
          .map(key => [key, own(v, key)]));
        const placements = own(input, 'placements');
        const frame = own(input, 'frame'), nowMs = own(input, 'nowMs'), side = own(input, 'side');
        if (!active(turn)) return false;
        if (surface.resize(viewport) && active(turn)) {
          if (!turn.proved) {
            turn.proved = true;
            if (turn.context) {
              if (kind === 'reveal') turn.splitProof = surface.reveal.proveShader('split', turn.context);
              if (active(turn)) turn.lensProof = surface.reveal.proveShader('lens', turn.context);
            }
          }
          if (!active(turn)) return false;
          const { opacity, split, lensMode, manualCenter, revealMode } = selection;
          if (kind === 'fingertip') {
            if (lensMode === 'off' || (!manualCenter && lensMode === 'manual')) {
              surface.clear();
              if (active(turn)) hide('ready', turn.lensProof
                ? 'Choose a qualified lens and set a manual point or supply current fingertip evidence.'
                : 'No qualified lens is available on this surface.');
              return false;
            }
            shown = surface.draw(placements, { mode: lensMode, opacity, manualCenter, radius,
              shaderProof: turn.lensProof, frame, nowMs, side });
          } else {
            const projection = lensMode === 'manual' && manualCenter && createProjection({
              ...viewport, sourceWidth: viewport.sourceWidth ?? viewport.width, sourceHeight: viewport.sourceHeight ?? viewport.height,
              viewportWidth: viewport.width, viewportHeight: viewport.height });
            const image = projection && projection.displayToImage({ x: manualCenter.x * viewport.width, y: manualCenter.y * viewport.height });
            const request = image ? { mode: 'lens', opacity, lens: { ...image, radius }, shaderProof: turn.lensProof } :
              lensMode === 'manual' ? { mode: 'solid', opacity } : { mode: revealMode, opacity, split, shaderProof: turn.splitProof };
            if (!surface.reveal.update(request)) {
              if (active(turn)) hide('error', 'Reveal could not be applied. Retry to try again.');
              return false;
            }
            if (!active(turn)) return false;
            shown = surface.draw(placements);
          }
          if (shown && active(turn)) presentation = surface.reveal.presentation;
        }
      }
      if (!active(turn)) return false;
      if (graphicsLost(turn)) { contextLost(turn); return false; }
      if (!active(turn)) return false;
      if (!shown || (kind !== 'placement' && !presentation)) {
        if (kind === 'placement' && !Object.values(selection.layers).some(Boolean)) {
          hide('ready', 'No anatomy layers selected.');
        } else hide('tracking-lost', 'No qualified reference is visible. Waiting for current evidence.');
        return false;
      }
      if (presentation?.alpha === 0) {
        hide('ready', 'Opacity is zero; the qualified reference is hidden.');
        return true;
      }
      const expectedMask = selection.lensMode !== 'off' ? 'lens' : selection.revealMode === 'split' ? 'split' : null;
      fallback = presentation && expectedMask && (presentation.fallback ||
        (expectedMask === 'lens' && selection.manualCenter && presentation.mode !== 'lens')) ? expectedMask : undefined;
      status = 'ready';
      detail = presentation?.mode === 'lens' && selection.lensMode === 'fingertip'
        ? 'Qualified local lens shown. It may be using the manual fallback.'
        : selection.lensMode === 'manual' && !selection.manualCenter
          ? 'Solid reference shown. Set a point to apply the manual lens.' : 'Qualified local reference shown.';
      painted = true;
      canvas.hidden = false;
      project();
      return active(turn) && painted;
    });
  }
}
