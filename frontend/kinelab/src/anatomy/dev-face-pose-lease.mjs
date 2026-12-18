import { createObservation } from './observation.mjs';
import { disposePoseInputFrame } from './pose-input-broker.mjs';

const NONE = Object.freeze({ result: undefined, observation: null });

function own(object, key) {
  try {
    return Object.getOwnPropertyDescriptor(object, key)?.value;
  } catch {
    return undefined;
  }
}

/**
 * Publish a Face observation only when the Pose B1 lease matches the request
 * identity. Mismatch leaves stock inference unchanged and does not throw.
 * Does not start a camera.
 */
export function createFacePoseLease({ broker, tracker } = {}) {
  async function detectForVideo(video, timeMs, identity) {
    if (typeof broker?.detectForVideo !== 'function') return NONE;
    const outcome = broker.detectForVideo(video, timeMs, identity);
    const result = own(outcome, 'result');
    const closed = Object.freeze({ result, observation: null });
    let frame;
    try {
      const lease = own(outcome, 'lease');
      if (!lease || typeof tracker?.detect !== 'function') return closed;
      const stamp = own(lease, 'stamp');
      frame = own(lease, 'frame');
      if (!stamp || frame == null || typeof frame !== 'object') return closed;
      if (own(stamp, 'sessionToken') !== own(identity, 'sessionToken') ||
          own(stamp, 'frameId') !== own(identity, 'frameId') ||
          own(stamp, 'timeMs') !== timeMs) return closed;
      const body = createObservation({
        source: 'body',
        sessionToken: own(stamp, 'sessionToken'),
        frameId: own(stamp, 'frameId'),
        timeMs: own(stamp, 'timeMs'),
        quality: 'good',
        width: own(stamp, 'sourceWidth'),
        height: own(stamp, 'sourceHeight'),
        landmarks: { image: own(result, 'landmarks'), world: own(result, 'worldLandmarks') },
      });
      if (!body) return closed;
      const observation = await tracker.detect({ frame, body }, timeMs);
      return Object.freeze({ result, observation: observation ?? null });
    } catch {
      return closed;
    } finally {
      if (frame) disposePoseInputFrame(frame);
    }
  }

  return Object.freeze({ detectForVideo });
}
