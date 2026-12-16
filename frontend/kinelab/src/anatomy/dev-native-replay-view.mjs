import { TimelinePlayer } from '../sessions/timeline-player.mjs';
import { validBaseId } from './anatomy-session-store.mjs';
import { createReplayReferenceSurface } from './dev-replay-view.mjs';
import { createDevStockVisualReplay } from './dev-stock-visual-replay.mjs';
import { MAX_VISUAL_TIME_MS, ownValue } from './visual-frame.mjs';

const allowed = options => ownValue(options, 'localPreview') === true && ownValue(options, 'consent') === true;
const validTime = time => Number.isFinite(time) && time >= 0 && time <= MAX_VISUAL_TIME_MS;
const validAxis = size => Number.isSafeInteger(size) && size >= 1 && size <= 4096;
const result = status => ({ status });

/**
 * Dormant, display-only binding for the cooperating local preview realm. The
 * caller owns the real player: select(id, grant), then load selection.baseRecord
 * on that player and open(selection, { ...grant, telemetryOnly: true, player }).
 * Tick after stock clock/session/media updates; close on exit or consent loss.
 * Use the exact selection to scope asynchronous close/revoke handlers. An
 * argumentless close/revoke cancels even an in-flight selection. No tick before
 * a lease is ready is remembered. The exact selection is single-attempt, even
 * on admission failure; use close/revoke to withdraw a view or pending open.
 *
 * This owns a detached stock replay bridge, never the active recording bridge.
 * Pass its same-context stock read ports (especially the same VideoStore), not
 * a recorder, raw media, a substitute runtime, or a caller-created sidecar.
 * The canvas is dedicated to this view and must support transparent 2D readback.
 */
export function createDevNativeReplayView({ canvas, stock } = {}) {
  let current, surface, context, painting = false, disposed = false;
  let needsScrub = true; // A handed-in canvas may already contain pixels.
  if (canvas) canvas.hidden = true;

  function hide() {
    if (canvas && !canvas.hidden) canvas.hidden = true;
  }

  function clear() {
    hide();
    // A synchronous callback inside stroke may retire the view before the
    // actual stroke executes. Do not consume the renderer's occupied flag
    // mid-draw; the paint transaction will scrub on unwind, still hidden.
    if (painting || !surface) return;
    const prior = surface, ctx = context;
    if (disposed) { surface = null; context = null; }
    try {
      if (ctx.isContextLost?.()) needsScrub = true;
      if (disposed) prior.dispose();
      else prior.clear();
      if (ctx.isContextLost?.()) needsScrub = true;
    } catch { needsScrub = true; }
  }

  function blankBitmap() {
    const ctx = context, { width, height } = canvas;
    const mayReset = !needsScrub;
    needsScrub = true; // Stay fenced if preparation fails or this paint loses ownership.
    if (!validAxis(width) || !validAxis(height) || ctx.isContextLost?.()) return false;
    const reset = mayReset && ctx.reset;
    if (typeof reset === 'function') {
      // Canvas2D reset clears the backing bitmap regardless of transform or
      // clipping. A healthy replacement needs no pixel readback.
      reset.call(ctx);
    } else {
      // For first use, uncertain cleanup or contexts without reset, clear
      // independently of the renderer's occupied bit and verify all alpha.
      ctx.clearRect(0, 0, width, height);
      const { data } = ctx.getImageData(0, 0, width, height);
      if (data.length !== width * height * 4) return false;
      for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return false;
    }
    return canvas.width === width && canvas.height === height && !ctx.isContextLost?.();
  }

  function release(runtime) {
    try { runtime?.dispose(); } catch { /* The private bridge is already detached. */ }
  }

  function detach(owner) {
    const runtime = owner.runtime;
    owner.runtime = null;
    release(runtime);
  }

  function replace(next) {
    const prior = current;
    current = next;
    if (!prior) return;
    // A different receipt must never reuse an unverified backing bitmap.
    needsScrub = true;
    try { clear(); }
    finally { detach(prior); }
  }

  function retire(owner) {
    if (owner && current === owner) replace(null);
  }

  function close(...args) {
    if (!args.length || (current?.selection && current.selection === args[0])) retire(current);
  }

  async function select(id, options) {
    if (disposed) return result('stale');
    const owner = { selection: null, attempted: false, player: null, lease: null,
      runtime: null, wanted: null, work: null, time: undefined };
    try {
      // Claim the replacement before clear/dispose callbacks can run, so a
      // nested select or terminal close can supersede it before construction.
      replace(owner);
      if (current !== owner) return result('stale');
      const admission = !allowed(options) ? 'skipped' : !validBaseId(id) ? 'unbound' : null;
      if (current !== owner) return result('stale');
      if (admission) { retire(owner); return result(admission); }
      const { cooperatingRealm, coordinatingMedia, storage, indexedDB, locks, crypto, videoStore, eventTarget } = stock;
      if (current !== owner) return result('stale');
      const runtime = createDevStockVisualReplay({ localPreview: true, cooperatingRealm, coordinatingMedia,
        storage, indexedDB, locks, crypto, videoStore, eventTarget,
        onInvalidate: () => { if (owner.runtime) retire(owner); } });
      // Registration can synchronously close this owner before it receives
      // the handle. The constructor's caller owns disposal in that window.
      if (current !== owner) { release(runtime); return result('stale'); }
      owner.runtime = runtime;
      const selection = await runtime.select(id);
      if (current !== owner) return result('stale');
      if (selection.status === 'selected') owner.selection = Object.freeze(selection);
      else retire(owner);
      return selection;
    } catch {
      if (current !== owner) return result('stale');
      retire(owner);
      return result('unavailable');
    }
  }

  const paired = owner => owner.player instanceof TimelinePlayer &&
    owner.player.session === owner.selection.baseRecord && owner.player.videoEl === null;

  async function open(selection, options) {
    if (disposed) return 'stale';
    const owner = current;
    if (!owner?.selection || owner.selection !== selection) return 'unbound';
    if (owner.attempted) return 'busy';
    owner.attempted = true; // Failed admission also spends the selection.
    try {
      const permitted = allowed(options) && ownValue(options, 'telemetryOnly') === true;
      if (current !== owner) return 'stale';
      if (!permitted) { detach(owner); return 'skipped'; }
      owner.player = ownValue(options, 'player');
      if (current !== owner) return 'stale';
      const outcome = await owner.runtime.open({ consent: true, telemetryOnly: true, baseRecord: selection.baseRecord,
        player: owner.player });
      if (current !== owner) return 'stale';
      const matched = outcome.status === 'loaded' && paired(owner);
      if (current !== owner) return 'stale';
      if (!matched) {
        detach(owner);
        return outcome.status === 'loaded' ? 'stale' : outcome.status;
      }
      owner.lease = outcome.lease;
      return 'loaded';
    } catch {
      if (current !== owner) return 'stale';
      detach(owner);
      return 'unavailable';
    }
  }

  function paint(owner, request, frame) {
    const lease = owner.lease;
    const ownsPaint = () => current === owner && owner.wanted === request && owner.lease === lease;
    const fresh = () => ownsPaint() && paired(owner) && owner.player.playbackTimeMs === request.time && ownsPaint();
    let published = false, drew = false;
    painting = true;
    try {
      // Keep the shared renderer's visibility flag local. The real canvas is
      // hidden for the entire synchronous draw and revealed only on commit.
      hide();
      if (!fresh()) return;
      if (!surface) {
        const ctx = canvas.getContext('2d');
        if (!ctx || !fresh()) return;
        surface = createReplayReferenceSurface({
          getContext: () => ctx,
          get width() { return canvas.width; },
          get height() { return canvas.height; },
        });
        context = ctx;
      }
      // Even a successful ordinary clear may have left pixels behind. Each
      // candidate paint must start on a blank backing, including same-clock ticks.
      if (!blankBitmap() || !fresh()) return;
      needsScrub = false;
      drew = true;
      if (!surface.draw(frame) || context.isContextLost?.() || !fresh()) return;
      canvas.hidden = false;
      published = fresh();
    } finally {
      painting = false;
      // A replacement drain cannot draw until this synchronous paint and
      // rollback unwind. Keep the scrub fence even if best-effort clear fails.
      if (!published && (drew || disposed)) {
        needsScrub = true;
        clear();
      }
    }
  }

  async function drain(owner) {
    try {
      while (current === owner && owner.wanted) {
        const request = owner.wanted;
        try {
          const frame = await owner.runtime.seek(owner.lease, request.time);
          if (current !== owner) return;
          if (!paired(owner)) { retire(owner); return; }
          if (current !== owner || owner.wanted !== request) continue;
          if (frame && canvas) paint(owner, request, frame);
          else clear();
        } catch {
          if (current === owner && owner.wanted === request) clear();
        } finally {
          if (owner.wanted === request) owner.wanted = null;
        }
      }
    } finally { owner.work = null; }
  }

  function tick() {
    const owner = current;
    if (!owner?.lease) return;
    if (!paired(owner)) { retire(owner); return; }
    const time = owner.player.playbackTimeMs;
    if (current !== owner) return;
    if (!validTime(time)) {
      owner.wanted = null;
      owner.time = undefined;
      clear();
      return owner.work;
    }
    const changed = owner.time !== time;
    owner.time = time;
    if (owner.wanted?.time !== time) owner.wanted = { time };
    // Claim the latest intent and its drain before clearRect can notify a
    // nested stock seek. Nothing on this stack may overwrite that newer slot.
    const work = owner.work ??= Promise.resolve().then(() => drain(owner));
    if (changed) clear();
    return work;
  }

  return Object.freeze({
    select, open, tick, close, revoke: close,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (current) retire(current);
      else clear();
    },
  });
}
