import { hasUnsafeThen } from './qualified-binding.mjs';

const MAX_EDGE = 2048;
const MAX_PIXELS = 1_048_576; // At most 4 MiB of owned RGBA8 pixels per invocation.
const requests = new WeakMap();
const owned = new WeakMap();
const integer = value => Number.isSafeInteger(value) && value >= 0;
const dimension = value => integer(value) && value > 0;
const extractedArray = value => value == null || Array.isArray(value);

function uniqueLiveCapture(video) {
  try {
    if (!(video instanceof HTMLVideoElement)) return null;
    const stream = video.srcObject;
    if (stream == null) return { stream: null, track: null };
    if (typeof stream.getVideoTracks !== 'function') return null;
    const tracks = stream.getVideoTracks();
    if (!Array.isArray(tracks) || tracks.length !== 1) return null;
    const track = tracks[0];
    if (track == null || typeof track !== 'object') return null;
    const kind = Object.getOwnPropertyDescriptor(track, 'kind')?.value ?? track.kind;
    const readyState = Object.getOwnPropertyDescriptor(track, 'readyState')?.value ?? track.readyState;
    return kind === 'video' && readyState === 'live' ? { stream, track } : null;
  } catch { return null; }
}

function freezeCaptureOwner(owner) {
  if (owner == null) return null;
  try {
    const video = Object.getOwnPropertyDescriptor(owner, 'video')?.value;
    const stream = Object.getOwnPropertyDescriptor(owner, 'stream')?.value;
    const track = Object.getOwnPropertyDescriptor(owner, 'track')?.value;
    const epoch = Object.getOwnPropertyDescriptor(owner, 'epoch')?.value;
    if (!(video instanceof HTMLVideoElement) || stream == null || track == null || !integer(epoch)) return null;
    return Object.freeze({ video, stream, track, epoch });
  } catch { return null; }
}

function captureAdmitted(video, owner) {
  const snap = uniqueLiveCapture(video);
  if (!snap) return false;
  if (owner) return owner.video === video && owner.stream === snap.stream && owner.track === snap.track;
  return snap.stream == null && snap.track == null;
}

/** T08's disposeFrame hook. Ignores stock and foreign canvases, even on repeat. */
export function disposePoseInputFrame(frame) {
  if (owned.get(frame) !== true) return;
  owned.set(frame, false);
  // These are native canvas setters. Contain an unusable/masked handle too.
  try { frame.width = 0; } catch { /* Best-effort on a corrupt handle. */ }
  try { frame.height = 0; } catch { /* Do not let optional cleanup reach Pose. */ }
}

// Runner-only handshake: an opaque request can be consumed by one invocation.
export function takePoseInputRequest(ticket, runner, timeMs, video) {
  const claim = requests.get(ticket);
  if (!claim) return null;
  requests.delete(ticket);
  return claim.runner === runner && claim.timeMs === timeMs && claim.video === video && claim.live() ? claim : null;
}

export function canReadPoseVideo(video, width, height) {
  try {
    if (!dimension(width) || !dimension(height) || !(video instanceof HTMLVideoElement)) return false;
    const state = video.readyState;
    return Number.isInteger(state) && state >= 2 && state <= 4; // HAVE_CURRENT_DATA or better.
  } catch { return false; }
}

function exactContext(canvas, context, width, height) {
  if (canvas.width !== width || canvas.height !== height || !(context instanceof CanvasRenderingContext2D) ||
      context.canvas !== canvas || context.isContextLost() !== false) return false;
  const attributes = context.getContextAttributes();
  return attributes?.colorSpace === 'srgb' && (attributes.colorType === undefined || attributes.colorType === 'unorm8');
}

function readPixels(context, width, height) {
  const image = context.getImageData(0, 0, width, height);
  return image.width === width && image.height === height && image.colorSpace === 'srgb' &&
    image.data instanceof Uint8ClampedArray && image.data.length === width * height * 4 ? image : null;
}

function samePixels(expected, image) {
  if (!image) return false;
  const { data } = image;
  for (let i = 0; i < expected.length; i++) if (expected[i] !== data[i]) return false;
  return true;
}

// Runs before the synchronous SDK reads the selected source. No optional code
// gets that source, and no browser media/video is read a second time.
export function preparePoseInput(claim, source) {
  let frame;
  try {
    if (claim.scaled?.canvas !== source || !claim.live()) return;
    const { context, width, height, sourceWidth, sourceHeight } = claim.scaled;
    if (!dimension(width) || !dimension(height) || width > MAX_EDGE || height > MAX_EDGE || width * height > MAX_PIXELS ||
        !(source instanceof HTMLCanvasElement) || !exactContext(source, context, width, height)) return;
    const pixels = readPixels(context, width, height);
    if (!pixels || !claim.live()) return;
    // Premultiplied backing values cannot be proven from non-opaque readback.
    for (let i = 3; i < pixels.data.length; i += 4) if (pixels.data[i] !== 255) return;

    const copy = source.ownerDocument.createElement('canvas');
    if (copy === source || !(copy instanceof HTMLCanvasElement) || copy.isConnected !== false || owned.has(copy)) return;
    owned.set(frame = copy, true);
    frame.width = width;
    frame.height = height;
    const target = frame.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
    if (!exactContext(frame, target, width, height)) return;
    target.putImageData(pixels, 0, 0);
    // Never assume drawing or writing a canvas preserves normalized bytes.
    if (!samePixels(pixels.data, readPixels(target, width, height)) || !claim.live()) return;
    const { sessionToken, frameId, timeMs, poseGeneration } = claim;
    const stamp = Object.freeze({ sessionToken, frameId, timeMs, poseGeneration, sourceWidth, sourceHeight, width, height });
    claim.before = pixels.data;
    claim.lease = Object.freeze({ frame, stamp });
    frame = null;
  } catch { /* Unsupported or unprovable copies leave Pose alone. */ }
  finally { if (frame) disposePoseInputFrame(frame); }
}

export function confirmPoseInput(claim, raw, result) {
  try {
    if (!claim.live() || hasUnsafeThen(raw) ||
        !Array.isArray(Object.getOwnPropertyDescriptor(raw, 'landmarks')?.value) ||
        !Array.isArray(Object.getOwnPropertyDescriptor(raw, 'worldLandmarks')?.value) ||
        !extractedArray(Object.getOwnPropertyDescriptor(result, 'landmarks')?.value) ||
        !extractedArray(Object.getOwnPropertyDescriptor(result, 'worldLandmarks')?.value)) return;
    const { canvas, context, width, height } = claim.scaled;
    // Reentry is fenced by the runner; also deny an observable source change.
    if (claim.runner.offscreenCanvas === canvas && exactContext(canvas, context, width, height) &&
        samePixels(claim.before, readPixels(context, width, height)) && claim.live()) claim.result = result;
  } catch { /* No evidence escapes for a failed confirmation. */ }
}

/**
 * One capture session and one Pose runner generation. Starts unready; the
 * caller controls readiness and closes it at Stop/Flip. A successful return
 * transfers at most one lease to that caller in the same stack as Pose. Offer
 * its frame once to T08 with the body derived from this call's result, or call
 * disposePoseInputFrame. T08 remains responsible for pending/running disposal.
 * The stamp proves input provenance, not subject identity or detection quality.
 */
export function createPoseInputBroker({ runner, sessionToken, captureOwner = null }) {
  const poseGeneration = runner.generation;
  const owner = freezeCaptureOwner(captureOwner);
  let readyPhase = null, closed = false, active = null;
  let lastFrameId = -1, lastTimeMs = -1;

  function detectForVideo(video, timeMs, identity) {
    const stock = () => ({ result: runner.detectForVideo(video, timeMs), lease: null });
    const phase = readyPhase;
    if (active) {
      active.invalid = true;
      return stock();
    }
    if (!phase || !integer(sessionToken) || !integer(poseGeneration) || !Number.isFinite(timeMs) || timeMs < 0) return stock();

    const claim = active = { runner, sessionToken, poseGeneration, timeMs, video, invalid: false };
    let ticket;
    try {
      try {
        const token = Object.getOwnPropertyDescriptor(identity, 'sessionToken')?.value;
        const frameId = Object.getOwnPropertyDescriptor(identity, 'frameId')?.value;
        const task = runner.landmarker;
        claim.live = () => {
          try {
            return active === claim && !claim.invalid && readyPhase === phase && runner.generation === poseGeneration &&
              !runner.isInitializing && task != null && runner.landmarker === task &&
              claim.video === video && captureAdmitted(claim.video, owner);
          } catch { return false; }
        };
        if (token === sessionToken && integer(frameId) && frameId > lastFrameId && timeMs > lastTimeMs && claim.live()) {
          lastFrameId = claim.frameId = frameId;
          lastTimeMs = timeMs;
          requests.set(ticket = {}, claim);
        }
      } catch { /* Invalid identity/capability: perform only stock inference. */ }
      if (!ticket) return stock();
      const result = runner.detectForVideo(video, timeMs, ticket);
      if (claim.result !== result || !claim.lease || !claim.live()) return { result, lease: null };
      const lease = claim.lease;
      claim.lease = null;
      return { result, lease };
    } finally {
      active = null;
      if (ticket) requests.delete(ticket);
      if (claim.lease) disposePoseInputFrame(claim.lease.frame);
    }
  }

  return Object.freeze({
    detectForVideo,
    setReady(ready) {
      if (ready === true && !closed) readyPhase ??= {};
      else readyPhase = null;
    },
    close() { closed = true; readyPhase = null; },
  });
}
