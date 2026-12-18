import { createScheduler } from './inference-scheduler.mjs';
import { isCurrentObservation } from './observation.mjs';
import { createOptionalVisionOwner } from './optional-vision-owner.mjs';
import { ignoreFailure, ownData } from './qualified-resources.mjs';

const FACE = 1, HAND = 2;
const DEMAND = [Object.freeze({}), Object.freeze({ face: true }), Object.freeze({ hand: true }),
  Object.freeze({ face: true, hand: true })];
const noop = () => {};
const OFF = Object.freeze({ status: 'off', reset: noop, tick: noop, offer: () => false, read: () => null, dispose: noop });
const byteLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), 'byteLength').get;
const nativeThen = Promise.prototype.then;
const functionSource = Function.call.bind(Function.prototype.toString);
const promiseSource = functionSource(Promise);
const objectSource = functionSource(Object);
const functionCtorSource = functionSource(Function);
const speciesSource = functionSource(Object.getOwnPropertyDescriptor(Promise, Symbol.species).get);
let claimedFrames; // Single-consumer transfers even across instances, with no strong retention.

// Brand-check a value as an intrinsic Promise by attaching two no-op
// reactions; any rejection is handled by the second reaction. It throws
// synchronously for every non-Promise receiver.
function attachInertReactions(value) {
  void Reflect.apply(nativeThen, value, [noop, noop]);
}

function safeSpecies(ctor, isPromise) {
  const species = Object.getOwnPropertyDescriptor(ctor, Symbol.species);
  if (species) return Object.hasOwn(species, 'value') ? species.value == null :
    isPromise && typeof species.get === 'function' && functionSource(species.get) === speciesSource;
  // Allow an absent species only along the native Function/Object prototypes.
  const functions = Object.getPrototypeOf(ctor);
  const functionCtor = functions && Object.getOwnPropertyDescriptor(functions, 'constructor')?.value;
  if (typeof functionCtor !== 'function' || functionSource(functionCtor) !== functionCtorSource ||
      Object.getOwnPropertyDescriptor(functionCtor, 'prototype')?.value !== functions) return false;
  const objects = Object.getPrototypeOf(functions);
  const objectCtor = objects && Object.getOwnPropertyDescriptor(objects, 'constructor')?.value;
  return typeof objectCtor === 'function' && functionSource(objectCtor) === objectSource &&
    Object.getOwnPropertyDescriptor(objectCtor, 'prototype')?.value === objects &&
    !Object.hasOwn(functions, Symbol.species) && !Object.hasOwn(objects, Symbol.species);
}

function synchronousLease(value) {
  if (value == null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  const ownCtor = Object.getOwnPropertyDescriptor(value, 'constructor');
  const protoCtor = proto && Object.getOwnPropertyDescriptor(proto, 'constructor');
  const constructor = ownCtor ?? protoCtor;
  // Bound inspection to the direct prototype and realm intrinsics. Promise
  // .then does an internal brand check, but would consult constructor/species
  // on a true Promise. Do not invoke arbitrary properties to attach a handler.
  if (constructor && !Object.hasOwn(constructor, 'value')) return false;
  const ctor = constructor?.value;
  const source = typeof ctor === 'function' && functionSource(ctor);
  const isPromise = source === promiseSource;
  const isObject = source === objectSource;
  if (ctor !== undefined && !(isPromise || isObject)) return false;
  if (proto !== null && !ownCtor && (ctor === undefined || Object.getOwnPropertyDescriptor(ctor, 'prototype')?.value !== proto)) return false;
  if (ctor !== undefined && !safeSpecies(ctor, isPromise)) return false;
  try {
    // Two no-op reactions: never propagate or assimilate the fulfillment, and
    // never look up the producer's .then. Success means no lease, in any realm.
    attachInertReactions(value);
    return false;
  } catch {
    // Only a plain record may reach the own-data lease fields. Thenables are
    // not eligible even when they also carry otherwise valid fields.
    const objectCtor = protoCtor && Object.hasOwn(protoCtor, 'value') ? protoCtor.value : undefined;
    return (proto === null || (typeof objectCtor === 'function' && functionSource(objectCtor) === objectSource &&
      Object.getOwnPropertyDescriptor(objectCtor, 'prototype')?.value === proto)) &&
      !Object.hasOwn(value, 'then') && !(proto && Object.hasOwn(proto, 'then'));
  }
}

function data(record, key) {
  if (record == null || typeof record !== 'object') return undefined;
  try { return ownData(record, key); } catch { return undefined; }
}

function plainFrame(frame) {
  if (frame == null || typeof frame !== 'object') return false;
  const prototype = Object.getPrototypeOf(frame);
  return prototype === Object.prototype || prototype === null;
}

function matchesFixture(frame, body) {
  const bytes = data(frame, 'rgba');
  return data(frame, 'width') === body.width && data(frame, 'height') === body.height &&
    ArrayBuffer.isView(bytes) && Object.getPrototypeOf(bytes) === Uint8Array.prototype &&
    Reflect.apply(byteLength, bytes, []) === body.width * body.height * 4;
}

/**
 * Detached development fixture only. Supply an in-memory pinned transport and
 * fake runtime to the existing owner. There is no ambient transport, camera,
 * Body producer or app wiring here. The caller's clock is the fixture clock.
 *
 * After reset(token) and a ready visibility tick, call offer(completedBody,
 * takeOwnedFrame). The synchronous handoff returns a plain data record
 * { body, frame, dispose }, pairing the exact Body with its exclusively owned
 * plain fixture RGBA frame. A Promise is not a handoff; rejection observation
 * is limited to native Promise shapes that do not require custom hooks.
 * Even refused samples consume a valid transfer (plain frame plus disposer).
 * Off or not-ready offers never call the handoff; anything not handed off
 * remains the producer's responsibility. Report every completed Body while
 * active (omit the handoff on loss) to retract superseded results. A later
 * tick dispatches optional work. read(source, exactBody) pulls a current
 * observation, not a subject or placement claim.
 */
export function createDevOptionalVisionScheduler(options) {
  if (data(options, 'developmentFixture') !== true) return OFF;
  const clock = data(options, 'clock');
  if (typeof clock !== 'function') return OFF;
  let token = null, phase = 0, visibility = 0, active = 0;
  let disposed = false, transitioning = false, transferring = false;
  let owner, scheduler, releases;
  let latest = null, face = null, hand = null;
  let scheduled = null, enabled = false;

  function clearResults() { face = hand = null; }

  function release(frame) {
    if (scheduled?.frame === frame) scheduled = null;
    const dispose = releases.get(frame);
    releases.delete(frame); // Fence ownership before invoking producer cleanup.
    return dispose?.();
  }

  function disableVision() {
    if (!enabled) return;
    enabled = false; // A producer callback can request terminal stop during cleanup.
    owner.disable();
  }

  function cancelSuperseded() {
    if (!scheduled || scheduled.body === latest) return;
    scheduled = null;
    // One Body owns both sources' work. A same-token scheduler reset retires
    // that exact pending Body and fences unstarted siblings of the borrowed
    // Body before cadence is charged. It preserves both last-start clocks,
    // the admitted Body watermark and the borrow until settlement.
    scheduler.reset(token);
    // Reset emptied the slot. Restore demand only; dispatch still needs an
    // external tick after an owned frame is admitted.
    if (active) scheduler.tick(DEMAND[active]);
  }

  function createLane() {
    owner = createOptionalVisionOwner(data(options, 'vision'));
    releases = new WeakMap();
    scheduler = createScheduler({ clock, disposeFrame: release, run: owner.run,
      onObservation(observation) {
        // The scheduler checks freshness and its phase. A caller clock can
        // report a newer Body inside that check; never publish against it.
        if (!latest || observation.frameId !== latest.frameId || observation.timeMs !== latest.timeMs) return;
        if (observation.source === 'face') face = observation;
        else hand = observation;
      },
    });
    scheduler.reset(token);
  }

  function tick(flags) {
    if (disposed || transitioning || token === null) return;
    transitioning = true;
    try {
      const entered = phase;
      const demand = (data(flags, 'face') === true ? FACE : 0) | (data(flags, 'hand') === true ? HAND : 0);
      if (phase !== entered) return;
      const before = visibility;
      if (demand !== before) phase++;
      visibility = demand;
      if (!demand) {
        active = 0;
        clearResults();
        if (before) {
          scheduler?.tick(DEMAND[0]);
          disableVision();
        }
        return;
      }
      if (!(demand & FACE)) face = null;
      if (!(demand & HAND)) hand = null;
      const starting = phase;
      if (!scheduler) createLane();
      if (phase !== starting) return;
      // The owner deliberately initializes BOTH pinned models on enable. The
      // scheduler gates inference by active source, not per-model downloads.
      if (!enabled) {
        enabled = true;
        void owner.enable(token);
        if (phase !== starting) return;
      }
      active = owner.status === 'ready' ? demand : 0;
      if (active) scheduler.tick(DEMAND[active]);
    } finally {
      cancelSuperseded();
      transitioning = false;
    }
  }

  function offer(body, takeOwnedFrame) {
    if (!active) return false;
    const canTransfer = !transitioning && !transferring;
    const started = phase;
    if (canTransfer) transferring = true;
    try {
      const context = { sessionToken: token, nowMs: clock() };
      if (phase !== started || !isCurrentObservation(body, context) || body.source !== 'body') return false;
      if (body !== latest) {
        // Record a reentrant Body/loss even when nested acquisition is barred.
        if (latest && !isCurrentObservation(body, { ...context, previous: latest })) return false;
        latest = body;
        clearResults();
      }
      if (!canTransfer || body.quality === 'lost' || typeof takeOwnedFrame !== 'function') return false;
      const lease = takeOwnedFrame(body);
      if (!synchronousLease(lease)) return false;
      const frame = data(lease, 'frame');
      const close = data(lease, 'dispose');
      if (typeof close !== 'function' || !plainFrame(frame) || (claimedFrames ??= new WeakSet()).has(frame)) return false;
      claimedFrames.add(frame);
      releases.set(frame, () => Reflect.apply(close, lease, []));
      let handedToScheduler = false;
      try {
        if (data(lease, 'body') !== body || !matchesFixture(frame, body)) return false;
        cancelSuperseded();
        // Disposing the displaced frame can synchronously publish a newer
        // Body, hide a source or stop the lane. Recheck before admission.
        if (phase !== started || latest !== body) return false;
        const packet = { body, frame };
        // Preserve the exact existing slot if the scheduler rejects a retry
        // of the same Body. The scheduler owns retirement of the retry.
        if (!scheduled) scheduled = packet;
        handedToScheduler = true;
        return scheduler.offer(packet) && phase === started && latest === body;
      } finally {
        if (!handedToScheduler) void ignoreFailure(() => release(frame));
      }
    } catch { return false; }
    finally {
      if (canTransfer) {
        cancelSuperseded();
        transferring = false;
      }
    }
  }

  function read(source, body) {
    const bit = source === 'face' ? FACE : source === 'hand' ? HAND : 0;
    if (!(active & bit) || body !== latest || transitioning || transferring) return null;
    const value = bit === FACE ? face : hand;
    if (!value) return null;
    const started = phase;
    try {
      return isCurrentObservation(value, { sessionToken: token, nowMs: clock() }) &&
        phase === started && latest === body ? value : null;
    } catch { return null; }
  }

  function retire(nextToken, stop) {
    const wasTransitioning = transitioning;
    transitioning = true;
    try {
      disposed = stop;
      if (token !== nextToken) latest = null;
      token = nextToken;
      phase++;
      active = visibility = 0;
      scheduled = null;
      clearResults();
      if (stop) scheduler?.dispose();
      else scheduler?.reset(token);
      disableVision();
    } finally { transitioning = wasTransitioning; }
  }

  return Object.freeze({
    get status() { return visibility ? owner?.status ?? 'loading' : 'off'; },
    reset(nextToken) {
      if (!disposed && Number.isSafeInteger(nextToken) && nextToken >= 0 && nextToken >= token) retire(nextToken, false);
    },
    tick, offer, read,
    dispose() { if (!disposed) retire(null, true); },
  });
}
