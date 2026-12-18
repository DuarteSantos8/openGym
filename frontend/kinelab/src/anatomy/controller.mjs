import { SETTINGS_VERSION, validateSettings } from '../settings/settings-schema.mjs';
import { isCurrentObservation } from './observation.mjs';

const validToken = token => Number.isSafeInteger(token) && token >= 0;
const isObject = value => value !== null && typeof value === 'object';
const isThenable = value => value != null && typeof value.then === 'function';

function readConfig(raw) {
  const { enabled, mode, layers, style, opacity } = validateSettings({ version: SETTINGS_VERSION, anatomy: raw }).anatomy;
  return Object.freeze({ enabled, mode, layers: Object.freeze(layers), style, opacity });
}

// The factory is not given a native EventTarget: native abort listeners can
// report an uncaught error outside the call to abort(). This token owns dispatch.
function createCancellation(report) {
  let finished = false;
  let aborted = false;
  const callbacks = new Map();
  const cancellation = Object.freeze({
    get aborted() { return aborted; },
    onAbort(callback) {
      if (finished || typeof callback !== 'function') return () => false;
      const registration = {};
      callbacks.set(registration, callback);
      return () => callbacks.delete(registration);
    },
  });
  return {
    cancellation,
    finish() {
      finished = true;
      callbacks.clear();
    },
    cancel() {
      if (finished) return;
      finished = true;
      aborted = true;
      // Registration is closed; iteration skips entries removed by earlier callbacks.
      for (const [registration, cleanup] of callbacks) {
        callbacks.delete(registration);
        try {
          const result = cleanup();
          if (isThenable(result)) void Promise.resolve(result).catch(report);
        } catch (error) {
          report(error);
        }
      }
    },
  };
}

/** Own an optional renderer, never its video stream, SDK cache, or frame loop. */
export class AnatomyController {
  #createRenderer;
  #clock;
  #onError;
  #config = readConfig(null);
  #sessionToken = null;
  #entry = null;
  #loading = null;
  #observations = new Map();
  #lastOrder = new Map();
  #released = new WeakSet();
  #disposed = false;

  constructor({ createRenderer, clock = () => performance.now(), onError = () => {} } = {}) {
    if ([createRenderer, clock, onError].some(fn => typeof fn !== 'function')) {
      throw new TypeError('AnatomyController requires a renderer factory and callable clock and error hooks');
    }
    this.#createRenderer = createRenderer;
    this.#clock = clock;
    this.#onError = onError;
  }

  setConfig(config) {
    if (this.#disposed) return;
    this.#config = readConfig(config);
    if (!this.#enabled()) this.#detach();
  }

  attach(request) {
    if (this.#disposed || !this.#enabled() || !isObject(request)) return Promise.resolve(false);
    const { canvas, video, sessionToken } = request;
    if (!isObject(canvas) || !isObject(video) || !validToken(sessionToken) ||
        (this.#sessionToken !== null && this.#sessionToken !== sessionToken)) return Promise.resolve(false);
    this.#sessionToken = sessionToken;
    const previous = this.#entry;
    if (previous?.input.canvas === canvas && previous.input.video === video) return previous.promise;

    let settle;
    const promise = new Promise(resolve => { settle = resolve; });
    const cancellationOwner = createCancellation(error => this.#report(error));
    const input = Object.freeze({ canvas, video, sessionToken, cancellation: cancellationOwner.cancellation });
    this.#entry = { input, promise, settle, cancellationOwner, renderer: null };
    this.#observations.clear();
    this.#retire(previous);
    this.#pump();
    return promise;
  }

  offerFrame(observation) {
    const entry = this.#entry;
    if (!entry?.renderer) return;
    try {
      const options = { sessionToken: this.#sessionToken, nowMs: this.#clock() };
      if (this.#entry !== entry || !isCurrentObservation(observation, options)) return;
      const { source, frameId, timeMs } = observation;
      const previous = this.#lastOrder.get(source);
      if (previous && (frameId <= previous.frameId || timeMs <= previous.timeMs)) return;
      // Retain only scalar ordering across detach, not image/world observations.
      this.#lastOrder.set(source, { frameId, timeMs });
      this.#observations.set(source, observation);
    } catch (error) {
      this.#fail(entry, error);
    }
  }

  render(nowMs) {
    const entry = this.#entry;
    if (!entry?.renderer) return;
    try {
      const options = { sessionToken: this.#sessionToken, nowMs };
      const observations = [...this.#observations.values()].filter(observation =>
        observation.quality !== 'lost' && isCurrentObservation(observation, options));
      const result = observations.length
        ? entry.renderer.draw(Object.freeze({ nowMs, observations: Object.freeze(observations), config: this.#config }))
        : entry.renderer.clear();
      if (isThenable(result)) {
        // An async surface is outside the contract. Stop scheduling it without leaking a rejection.
        void Promise.resolve(result).catch(() => {});
        this.#fail(entry, new TypeError('Anatomy drawing methods must be synchronous'));
      }
    } catch (error) {
      this.#fail(entry, error);
    }
  }

  reset(sessionToken) {
    if (this.#disposed || !validToken(sessionToken) ||
        (this.#sessionToken !== null && sessionToken < this.#sessionToken)) return;
    this.#sessionToken = sessionToken;
    this.#lastOrder.clear();
    this.#detach();
  }

  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#lastOrder.clear();
    this.#detach();
  }

  #enabled() {
    return this.#config.enabled && this.#config.mode === 'anatomy';
  }

  #pump() {
    const entry = this.#entry;
    if (this.#loading || !entry || entry.renderer) return;
    this.#loading = entry;
    // Publish before invoking injected code, including synchronous reentry.
    queueMicrotask(() => { void this.#prepare(entry); });
  }

  async #prepare(entry) {
    try {
      if (this.#entry !== entry) return;
      // A factory disarms cleanup for the surface before returning it. It must
      // never return a surface its own cancellation callback already released.
      const renderer = await this.#createRenderer(entry.input);
      if (this.#entry !== entry) {
        this.#disposeRenderer(renderer);
        return;
      }
      entry.renderer = renderer;
      if (!isObject(renderer) || this.#released.has(renderer) ||
          ['draw', 'clear', 'dispose'].some(method => typeof renderer[method] !== 'function')) {
        throw new TypeError('Anatomy factory did not return an owned renderer surface');
      }
      // Only a valid handoff transfers cleanup to the surface.
      entry.cancellationOwner.finish();
      entry.settle(true);
    } catch (error) {
      this.#fail(entry, error);
    } finally {
      this.#loading = null;
      this.#pump();
    }
  }

  #detach() {
    const entry = this.#entry;
    this.#entry = null;
    this.#observations.clear();
    this.#retire(entry);
  }

  #retire(entry) {
    if (!entry) return;
    entry.settle(false);
    entry.cancellationOwner.cancel();
    this.#disposeRenderer(entry.renderer);
  }

  #disposeRenderer(renderer) {
    if (!isObject(renderer) || this.#released.has(renderer) || this.#entry?.renderer === renderer) return;
    this.#released.add(renderer);
    try {
      const result = renderer.dispose?.();
      if (isThenable(result)) void Promise.resolve(result).catch(error => this.#report(error));
    } catch (error) {
      this.#report(error);
    }
  }

  #fail(entry, error) {
    if (this.#entry !== entry) return;
    this.#detach();
    this.#report(error);
  }

  #report(error) {
    try {
      const result = this.#onError(error);
      if (isThenable(result)) void Promise.resolve(result).catch(() => {});
    } catch {
      // Diagnostics cannot interrupt the core Motion loop either.
    }
  }
}
