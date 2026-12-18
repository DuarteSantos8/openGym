import { isCurrentObservation } from './observation.mjs';

const SOURCES = ['face', 'hand'];
const MIN_INTERVAL_MS = 100;
const inactive = () => ({ face: null, hand: null });
const isObject = value => value !== null && typeof value === 'object';
const validToken = value => Number.isSafeInteger(value) && value >= 0;
const ignore = () => {};

async function observeHookResult(result, onFailure) {
  try {
    // Await does not depend on the returned promise's public .catch method.
    await result;
  } catch (error) {
    onFailure(error);
  }
}

// Hooks, including disposal, are not part of the inference wait chain.
function notify(hook, value, onFailure) {
  if (!hook) return;
  try {
    const result = hook(value);
    if (result != null) void observeHookResult(result, onFailure);
  } catch (error) {
    onFailure(error);
  }
}

const current = (observation, phase, nowMs) =>
  isCurrentObservation(observation, { sessionToken: phase.token, nowMs });
const due = (phase, source, nowMs) => nowMs - phase.lastStart[source] >= MIN_INTERVAL_MS;

/** Schedule optional work only after core body inference, on exclusively owned frames (never shared video). */
export function createScheduler({ clock, run, disposeFrame, onObservation, onError } = {}) {
  if ([clock, run, disposeFrame].some(fn => typeof fn !== 'function') ||
      [onObservation, onError].some(fn => fn != null && typeof fn !== 'function')) {
    throw new TypeError('createScheduler requires callable clock, run and disposeFrame and optional hooks');
  }

  const seen = new WeakSet();
  let session = null;
  let stopped = false;
  let pending = null;
  let requested = null; // Only activation identities, never an input pinned by tick.
  let running = false;

  const report = error => notify(onError, error, ignore);
  const release = frame => notify(disposeFrame, frame, report);
  function readClock() {
    try {
      return clock();
    } catch (error) {
      report(error);
      return NaN;
    }
  }

  function needed(phase, activations, source) {
    return session === phase && activations[source] !== null && phase.active[source] === activations[source];
  }

  function activationReporter(phase, activations, source) {
    // Publication hooks can outlive their frame; capture only lifecycle metadata.
    return error => {
      if (needed(phase, activations, source)) report(error);
    };
  }

  function replacePending(next) {
    const previous = pending;
    pending = next;
    if (previous) release(previous.input.frame);
  }

  function reset(token) {
    if (stopped || !validToken(token) || (session && token < session.token)) return;
    const same = session?.token === token;
    // Even a same-token reset starts a new phase, but not a new clock watermark.
    session = {
      token,
      active: inactive(),
      lastFrameId: same ? session.lastFrameId : -1,
      lastFrameTime: same ? session.lastFrameTime : -1,
      lastStart: same ? session.lastStart : { face: -Infinity, hand: -Infinity },
    };
    replacePending(null);
  }

  function dispose() {
    if (stopped) return;
    stopped = true;
    session = null;
    replacePending(null);
  }

  function offer(packet) {
    if (!isObject(packet)) return false;
    const phase = session;
    const activations = phase && { ...phase.active };
    let frame;
    try {
      frame = packet.frame;
    } catch (error) {
      report(error);
      return false;
    }
    if (!isObject(frame) || seen.has(frame)) return false;
    // Record ownership before any callback can synchronously re-offer the object.
    seen.add(frame);

    if (phase && SOURCES.some(source => needed(phase, activations, source))) {
      try {
        const body = packet.body;
        const nowMs = readClock();
        if (SOURCES.some(source => needed(phase, activations, source)) && current(body, phase, nowMs) &&
            body.source === 'body' && body.frameId > phase.lastFrameId && body.timeMs > phase.lastFrameTime) {
          phase.lastFrameId = body.frameId;
          phase.lastFrameTime = body.timeMs;
          replacePending({ input: Object.freeze({ body, frame }), activations });
          return true;
        }
      } catch (error) {
        report(error);
      }
    }
    release(frame);
    return false;
  }

  function tick(flags = {}) {
    const phase = session;
    if (!phase) return;
    let demand;
    try {
      demand = SOURCES.map(source => isObject(flags) && Object.hasOwn(flags, source) && flags[source] === true);
    } catch (error) {
      report(error);
      demand = [false, false];
    }
    if (session !== phase) return;
    for (const [i, source] of SOURCES.entries()) {
      phase.active[source] = demand[i] ? (phase.active[source] ?? Symbol(source)) : null;
    }

    const entry = pending;
    if (!entry) return;
    if (!SOURCES.some(source => needed(phase, entry.activations, source))) {
      replacePending(null);
      return;
    }

    const nowMs = readClock();
    if (session !== phase || pending !== entry) return;
    if (!current(entry.input.body, phase, nowMs)) {
      replacePending(null);
      return;
    }
    if (running) return;

    const next = inactive();
    for (const source of SOURCES) {
      if (needed(phase, entry.activations, source) && due(phase, source, nowMs)) next[source] = phase.active[source];
    }
    if (!next.face && !next.hand) return;
    if (!requested) queueMicrotask(() => { void dispatch().catch(report); });
    requested = next;
  }

  async function dispatch() {
    const allowed = requested;
    requested = null;
    const phase = session;
    const entry = pending;
    if (!phase || !entry) return;
    const { input, activations } = entry;
    const { body, frame } = input;
    let taken = false;
    running = true;
    try {
      for (const source of SOURCES) {
        if (allowed[source] !== activations[source] || !needed(phase, activations, source)) continue;
        const nowMs = readClock();
        if (session !== phase || (!taken && pending !== entry)) break;
        if (!current(body, phase, nowMs)) {
          if (!taken) replacePending(null);
          break;
        }
        if (!needed(phase, activations, source) || !due(phase, source, nowMs)) continue;
        if (!taken) {
          pending = null;
          taken = true;
        }
        phase.lastStart[source] = nowMs;
        const reportIfCurrent = activationReporter(phase, activations, source);
        try {
          const result = await run(source, input);
          if (!onObservation || result == null || !needed(phase, activations, source)) continue;
          const finishedMs = readClock();
          if (needed(phase, activations, source) && current(result, phase, finishedMs) &&
              result.source === source && result.frameId === body.frameId && result.timeMs === body.timeMs) {
            notify(onObservation, result, reportIfCurrent);
          }
        } catch (error) {
          reportIfCurrent(error);
        }
      }
    } finally {
      if (taken) release(frame);
      running = false;
      // Only a later external tick can request the next input.
    }
  }

  return { offer, tick, reset, dispose };
}
