import { checkedVisualFrames } from './anatomy-session-store.mjs';
import { MAX_VISUAL_GAP_MS } from './visual-frame.mjs';

/** Select the latest actual sample at/before the recorder-relative playback sample time.
 * A partial or lost marker suppresses the overlay until a newer good frame arrives.
 * No interpolation, held state, future lookahead for rendering, or live inference.
 */
export function selectVisualFrame(source, timeMs, maxGapMs = MAX_VISUAL_GAP_MS) {
  if (!Number.isFinite(timeMs) || timeMs < 0 || !Number.isFinite(maxGapMs) ||
      maxGapMs < 0 || maxGapMs > MAX_VISUAL_GAP_MS) return null;
  const frames = checkedVisualFrames(source);
  if (!frames) return null;
  let latest = null;
  for (const frame of frames) {
    if (frame.timeMs > timeMs) break;
    latest = frame;
  }
  return latest?.quality === 'good' && timeMs - latest.timeMs <= maxGapMs ? latest : null;
}
