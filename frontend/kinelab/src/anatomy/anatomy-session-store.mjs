import { decodeVisualFrame, hasRecordingGrant, ownValue } from './visual-frame.mjs';

export const VISUAL_REPLAY_NAMESPACE = 'visual-replay/v1';
export const MAX_VISUAL_FRAMES = 8;
export const MAX_VISUAL_PAYLOAD_BYTES = 4096;

export function validBaseId(id) {
  if (typeof id !== 'string' || !id.startsWith('session_')) return false;
  const stamp = id.slice('session_'.length);
  return stamp.length >= 1 && stamp.length <= 16 && !/[^0-9]/u.test(stamp) &&
    (stamp === '0' || stamp[0] !== '0') && Number.isSafeInteger(Number(stamp));
}

function strictId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 64 &&
    !/[^a-z0-9-]/u.test(id) && !id.startsWith('-') && !id.endsWith('-');
}

export function readCaptureIdentity(input) {
  const baseId = ownValue(input, 'baseId');
  const captureId = ownValue(input, 'captureId');
  return validBaseId(baseId) && strictId(captureId) ? { baseId, captureId } : null;
}

export function readReplayBinding(input) {
  const capture = readCaptureIdentity(input);
  const baseVersion = ownValue(input, 'baseVersion');
  return capture && strictId(baseVersion) ? { ...capture, baseVersion } : null;
}

export function sameCapture(a, b) {
  return !!a && !!b && a.baseId === b.baseId && a.captureId === b.captureId;
}

export function sameReplayBinding(a, b) {
  return sameCapture(a, b) && a.baseVersion === b.baseVersion;
}

export function checkedVisualFrames(source) {
  try {
    if (!Array.isArray(source) || Object.getPrototypeOf(source) !== Array.prototype) return null;
    const length = ownValue(source, 'length');
    if (!Number.isInteger(length) || length < 1 || length > MAX_VISUAL_FRAMES ||
        Reflect.ownKeys(source).length !== length + 1) return null;
    const frames = [];
    for (let i = 0; i < length; i++) {
      const slot = Object.getOwnPropertyDescriptor(source, i);
      if (!slot?.enumerable || !Object.hasOwn(slot, 'value')) return null;
      const frame = decodeVisualFrame(slot.value);
      if (!frame || (i > 0 && frame.timeMs <= frames[i - 1].timeMs)) return null;
      frames.push(frame);
    }
    return JSON.stringify(frames).length <= MAX_VISUAL_PAYLOAD_BYTES ? Object.freeze(frames) : null;
  } catch {
    return null;
  }
}

// Bound the string before parsing. Accept only the exact ASCII output of the codec.
export function decodeVisualPayload(text) {
  if (typeof text !== 'string' || text.length > MAX_VISUAL_PAYLOAD_BYTES || /[^\x20-\x7e]/u.test(text)) return null;
  try {
    const frames = checkedVisualFrames(JSON.parse(text));
    return frames && JSON.stringify(frames) === text ? frames : null;
  } catch {
    return null;
  }
}

// Callers pass a capture/selection-specific guard; both flags alone are insufficient.
export function accessAllowed(access) {
  try {
    return hasRecordingGrant(access) && !access.signal?.aborted &&
      access.allow() === true && !access.signal?.aborted;
  } catch {
    return false;
  }
}

/** Policy/codec boundary above an atomic, visual-only storage adapter. */
export function createAnatomySessionStore({ db }) {
  async function save(binding, source, access) {
    if (!accessAllowed(access)) return 'stale';
    const frames = checkedVisualFrames(source);
    return frames ? db.claim(binding, JSON.stringify(frames), access) : 'invalid';
  }

  async function load(binding, access) {
    const { status, framesJson } = await db.read(binding, access);
    if (status !== 'loaded') return { status, frames: null };
    const frames = decodeVisualPayload(framesJson);
    return { status: frames ? 'loaded' : 'invalid', frames };
  }

  return Object.freeze({
    save,
    load,
    remove: (binding, access) => db.remove(binding, access),
  });
}
