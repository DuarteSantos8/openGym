/**
 * Short, explicitly non-measurement continuity for the skeleton overlay.
 *
 * Observe only the measured pose and sample AFTER the display interpolator. No
 * synthetic observation feeds back into this cache. A held point deliberately has
 * zero measurement visibility/presence; its old confidence is displayConfidence.
 * This keeps ordinary angle validators from accepting a held point accidentally.
 */
const MAX_HOLD_MS = 250;
const VELOCITY_WINDOW_MS = 150;
const FRESH_FRAME_MS = 100;
const MAX_OFFSET = .025;
const MAX_SPEED_PER_MS = .001;
const PREDICTION_MS = 80;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

function confidence(point) {
  const visibility = point?.visibility ?? point?.presence ?? 0;
  const presence = point?.presence ?? visibility;
  return Number.isFinite(visibility) && Number.isFinite(presence)
    ? Math.min(visibility, presence) : 0;
}

function finitePoint(point) {
  return Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
    (point.z === undefined || Number.isFinite(point.z)));
}

function measured(point, threshold) {
  return finitePoint(point) && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1 &&
    (Number.isFinite(point.visibility) || Number.isFinite(point.presence)) &&
    point.isReliable !== false && !point.wasOutlier && !point.isInterpolated && !point.isStale && !point.displayOnly && confidence(point) >= threshold;
}

function emptySample() {
  return { landmarks: null, staleIndices: [], agesMs: [], hasStale: false };
}

export class PoseContinuity {
  constructor({ holdMs = MAX_HOLD_MS, minVisibility = .55 } = {}) {
    this.holdMs = Number.isFinite(holdMs) ? clamp(holdMs, 0, MAX_HOLD_MS) : MAX_HOLD_MS;
    this.minVisibility = Number.isFinite(minVisibility) ? clamp(minVisibility, 0, 1) : .55;
    this.reset();
  }

  setVisibilityThreshold(value) {
    if (Number.isFinite(value)) this.minVisibility = clamp(value, 0, 1);
  }

  /** Call once per source frame, including null poses, using the source clock. */
  observe(landmarks, timestampMs) {
    if (!Number.isFinite(timestampMs)) { this.reset(); return; }
    if (this.lastObservationAt !== null && timestampMs < this.lastObservationAt) this.reset();
    if (timestampMs === this.lastObservationAt) return;
    const previousObservationAt = this.lastObservationAt;
    this.lastObservationAt = timestampMs;
    const input = Array.isArray(landmarks) ? landmarks : null;
    // Require a coherent anchor in a single observation. A partially visible
    // torso can support the overlay even when the exercise cannot be scored.
    const seen = i => measured(input?.[i], this.minVisibility);
    if ((seen(11) && seen(12) && (seen(0) || seen(23) || seen(24))) ||
        (seen(23) && seen(24) && (seen(11) || seen(12))) ||
        (seen(11) && seen(23) && (seen(13) || seen(0))) ||
        (seen(12) && seen(24) && (seen(14) || seen(0)))) {
      this.anchorAt = timestampMs;
    }
    const count = Math.min(33, Math.max(this.records.length, input?.length ?? 0));
    this.records.length = count;
    for (let i = 0; i < count; i++) {
      const point = input?.[i];
      if (!measured(point, this.minVisibility)) continue;
      const previous = this.records[i];
      const dt = previous ? timestampMs - previous.seenAt : Infinity;
      let velocity = { x: 0, y: 0, z: 0 };
      if (previous && previous.seenAt === previousObservationAt && dt > 0 && dt <= VELOCITY_WINDOW_MS) {
        const delta = { x: point.x - previous.point.x, y: point.y - previous.point.y,
          z: (point.z ?? 0) - (previous.point.z ?? 0) };
        const distance = Math.hypot(delta.x, delta.y, delta.z);
        // Snap-sized reacquisition changes have no defensible predictive velocity.
        if (distance <= .15) {
          const divisor = Math.max(dt, distance / MAX_SPEED_PER_MS);
          velocity = { x: delta.x / divisor, y: delta.y / divisor, z: delta.z / divisor };
        }
      }
      this.records[i] = { point: { ...point }, seenAt: timestampMs, velocity };
    }
  }

  /** Return a disposable overlay pose; never use this result as measurement input. */
  sample(timestampMs, interpolatedLandmarks = null) {
    if (!Number.isFinite(timestampMs) || this.lastObservationAt === null) return emptySample();
    if (timestampMs < this.lastObservationAt) { this.reset(); return emptySample(); }
    const staleIndices = [], agesMs = [];
    let visible = 0;
    const landmarks = Array.from({ length: this.records.length }, (_, i) => {
      const record = this.records[i];
      if (!record) { agesMs[i] = null; return null; }
      const age = timestampMs - record.seenAt;
      agesMs[i] = age;
      if (age > this.holdMs || confidence(record.point) < this.minVisibility) return null;
      visible++;
      const stale = record.seenAt !== this.lastObservationAt || age > FRESH_FRAME_MS;
      if (!stale) {
        const displayed = interpolatedLandmarks?.[i];
        const source = measured(displayed, this.minVisibility) ? displayed : record.point;
        return { ...source, isStale: false, displayOnly: false, staleAgeMs: 0 };
      }
      staleIndices.push(i);
      const horizon = Math.min(age, PREDICTION_MS);
      const offset = { x: record.velocity.x * horizon, y: record.velocity.y * horizon,
        z: record.velocity.z * horizon };
      const length = Math.hypot(offset.x, offset.y, offset.z);
      const scale = length > MAX_OFFSET ? MAX_OFFSET / length : 1;
      return {
        ...record.point,
        x: clamp(record.point.x + offset.x * scale, 0, 1),
        y: clamp(record.point.y + offset.y * scale, 0, 1),
        z: (record.point.z ?? 0) + offset.z * scale,
        visibility: 0,
        presence: 0,
        displayConfidence: confidence(record.point),
        isReliable: false,
        isStale: true,
        displayOnly: true,
        staleAgeMs: age,
      };
    });
    return { landmarks: visible ? landmarks : null, staleIndices, agesMs, hasStale: staleIndices.length > 0 };
  }

  /** Display only. Never substitute this for exercise or measurement validity. */
  bodyLock(now) {
    if (this.anchorAt === null || !Number.isFinite(now) || now < this.anchorAt ||
        now - this.anchorAt > this.holdMs) return 'lost';
    return this.anchorAt === this.lastObservationAt && now - this.anchorAt <= FRESH_FRAME_MS
      ? 'visible' : 'recovering';
  }

  reset() {
    this.anchorAt = null;
    this.records = [];
    this.lastObservationAt = null;
  }
}
