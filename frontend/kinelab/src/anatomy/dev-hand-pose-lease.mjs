import { createObservation } from './observation.mjs';
import { disposePoseInputFrame } from './pose-input-broker.mjs';
import { associateHand } from './subject-association.mjs';

const NONE = Object.freeze({ result: undefined, observation: null, association: null });
const issuedOutcomes = new WeakMap();
// A B1 broker represents one capture session/runner generation. Adapters on
// that same broker supersede each other, even on a request that ends in loss.
const currentRequests = new WeakMap();

/** Check a current T16 outcome against a requested side's exact winner. */
export function isHandPoseLeaseWinner(outcome, side, observation) {
  if (side !== 'left' && side !== 'right') return false;
  const proof = issuedOutcomes.get(outcome);
  const winner = proof?.request.active ? proof.associated[side] : null;
  return winner != null && winner.observation === observation;
}

function own(object, key) {
  try {
    return Object.getOwnPropertyDescriptor(object, key)?.value;
  } catch {
    return undefined;
  }
}

function closed(result) {
  return Object.freeze({ result, observation: null, association: null });
}

/**
 * Publish a Hand observation and associate it only when the Pose B1 lease
 * matches the request identity. Mismatch leaves stock inference unchanged
 * and does not throw. Does not start a camera.
 */
export function createHandPoseLease({ broker, tracker, associate = associateHand } = {}) {
  async function detectForVideo(video, timeMs, identity) {
    if ((broker == null || typeof broker !== 'object') && typeof broker !== 'function') return NONE;
    const previous = currentRequests.get(broker);
    if (previous) previous.active = false;
    const request = { active: true };
    currentRequests.set(broker, request);
    if (typeof broker.detectForVideo !== 'function') return NONE;
    const outcome = broker.detectForVideo(video, timeMs, identity);
    const result = own(outcome, 'result');
    let frame;
    try {
      const lease = own(outcome, 'lease');
      if (!lease || typeof tracker?.detect !== 'function') return closed(result);
      const stamp = own(lease, 'stamp');
      frame = own(lease, 'frame');
      if (!stamp || frame == null || typeof frame !== 'object') return closed(result);
      if (own(stamp, 'sessionToken') !== own(identity, 'sessionToken') ||
          own(stamp, 'frameId') !== own(identity, 'frameId') ||
          own(stamp, 'timeMs') !== timeMs) return closed(result);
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
      if (!body) return closed(result);
      const observation = await tracker.detect({ frame, body }, timeMs);
      if (!observation) return closed(result);
      if (observation.quality === 'lost' || typeof tracker.handsFor !== 'function' ||
          typeof associate !== 'function') {
        return Object.freeze({ result, observation, association: null });
      }
      const candidates = tracker.handsFor(observation);
      if (!Array.isArray(candidates) || candidates.length === 0) {
        return Object.freeze({ result, observation, association: null });
      }
      const nowMs = own(stamp, 'timeMs');
      const bodyRequest = { observation: body, subjectCount: 1 };
      const left = associate({ side: 'left', candidates, nowMs }, bodyRequest);
      const right = associate({ side: 'right', candidates, nowMs }, bodyRequest);
      const associated = Object.freeze({ left, right });
      const published = Object.freeze({ result, observation, association: associated });
      // An injected association is useful to the adapter's callers, but cannot issue proof.
      if (associate === associateHand && request.active && (left || right)) {
        issuedOutcomes.set(published, { request, associated });
      }
      return published;
    } catch {
      return closed(result);
    } finally {
      if (frame) disposePoseInputFrame(frame);
    }
  }

  return Object.freeze({ detectForVideo });
}
