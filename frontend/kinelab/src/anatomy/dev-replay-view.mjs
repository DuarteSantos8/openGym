import { BODY_SEGMENTS } from './body-rig.mjs';
import { decodeVisualFrame, hasRecordingGrant, MAX_VISUAL_GAP_MS, MAX_VISUAL_TIME_MS, ownValue } from './visual-frame.mjs';

const BIND_LENGTHS = new Map(BODY_SEGMENTS.map(({ id, bindLength }) => [id, bindLength]));
const validTime = time => Number.isFinite(time) && time >= 0 && time <= MAX_VISUAL_TIME_MS;
const validAxis = n => Number.isSafeInteger(n) && n >= 1 && n <= 4096;

/** A detached frontal schematic. The detector-relative pose is not video registration. */
export function createReplayReferenceSurface(canvas) {
  const context = canvas.getContext('2d');
  let disposed = false;
  let occupied = false;
  canvas.hidden = true;

  function clear() {
    canvas.hidden = true;
    if (!occupied) return;
    occupied = false;
    context.clearRect(0, 0, canvas.width, canvas.height);
  }

  function draw(packet) {
    clear();
    if (disposed || !context || context.isContextLost?.()) return false;
    const frame = decodeVisualFrame(packet);
    const { width, height } = canvas;
    if (frame?.quality !== 'good' || !validAxis(width) || !validAxis(height)) return false;
    const scale = Math.min(width, height) / 3.2;
    const lines = [];
    for (const { id, translation: [tx, ty], rotation: [qx, qy, qz, qw] } of frame.rigTransforms) {
      const length = BIND_LENGTHS.get(id);
      if (length === undefined) continue;
      // Orthographically project the quaternion's rotated +X bind axis.
      const dx = length * scale * (1 - 2 * (qy * qy + qz * qz));
      const dy = length * scale * (2 * (qx * qy + qw * qz));
      const x = width / 2 + tx * scale, y = height / 2 + ty * scale;
      if (Math.hypot(dx, dy) < 1 || Math.max(x, x + dx) < 0 || Math.min(x, x + dx) > width ||
          Math.max(y, y + dy) < 0 || Math.min(y, y + dy) > height) continue;
      lines.push([x, y, x + dx, y + dy]);
    }
    if (!lines.length) return false;
    context.save();
    try {
      occupied = true; // A failed partial draw must also be clearable.
      context.strokeStyle = '#a0f2ff';
      context.lineWidth = 3;
      context.lineCap = 'round';
      context.beginPath();
      for (const [x, y, endX, endY] of lines) {
        context.moveTo(x, y);
        context.lineTo(endX, endY);
      }
      context.stroke();
    } finally { context.restore(); }
    canvas.hidden = false;
    return true;
  }

  return Object.freeze({ draw, clear, dispose() { if (!disposed) { disposed = true; clear(); } } });
}

/** Use a playback-only runtime instance. Never own a timeline, camera, or storage key here. */
export function createReplayView({ runtime, surface }) {
  let current = null;
  let disposed = false;
  function clear() { try { surface.clear(); } catch { /* Optional display only. */ } }
  function revoke(...args) { try { runtime.revoke(...args); } catch { /* Clear regardless. */ } }

  function close() {
    const prior = current;
    current = null;
    clear();
    if (prior?.lease) revoke(prior.lease);
    else if (prior) revoke(); // Fence an in-flight open that has not delivered a lease yet.
  }

  async function pump(owner) {
    if (current !== owner || owner.pending || !owner.lease || owner.wanted === null) return;
    const request = owner.wanted;
    owner.pending = true;
    try {
      const selected = await runtime.seek(owner.lease, request.time);
      if (current !== owner || owner.wanted !== request) return;
      const time = ownValue(selected, 'timeMs');
      if (validTime(time) && time <= request.time && request.time - time <= MAX_VISUAL_GAP_MS) surface.draw(selected);
      else clear();
    } catch { if (current === owner && owner.wanted === request) clear(); }
    finally {
      owner.pending = false;
      if (current === owner && owner.wanted !== request) void pump(owner);
    }
  }

  async function open(options) {
    if (disposed) return 'stale';
    close();
    if (!hasRecordingGrant(options)) return 'skipped';
    const baseRecord = ownValue(options, 'baseRecord');
    if (!baseRecord || typeof baseRecord !== 'object') return 'unbound';
    const owner = { lease: null, wanted: null, pending: false };
    current = owner;
    try {
      const result = await runtime.open({ consent: true, manualRecording: true, baseRecord });
      const lease = result?.status === 'loaded' ? result.lease : null;
      if (current !== owner) {
        if (lease) revoke(lease);
        return 'stale';
      }
      if (!lease) { current = null; return result?.status === 'loaded' ? 'unavailable' : result?.status ?? 'unavailable'; }
      owner.lease = lease;
      void pump(owner);
      return 'loaded';
    } catch {
      if (current !== owner) return 'stale';
      close();
      return 'unavailable';
    }
  }

  return Object.freeze({
    open, close,
    showSample(sample) {
      const owner = current;
      if (!owner) return;
      const time = ownValue(sample, 'timeMs');
      if (!validTime(time)) { owner.wanted = null; clear(); return; }
      if (owner.wanted?.time === time) return;
      owner.wanted = { time };
      clear();
      void pump(owner);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      close();
      surface.dispose();
    },
  });
}
