/** Best-effort camera exposure compensation. No manual exposure-time/ISO changes.
 * Capability checked, bounded, throttled and independently cancellable per camera.
 * Unsupported or rejected controls leave inference-only lighting assistance available.
 */
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export class ExposureAdapter {
  constructor({ intervalMs = 1200, maxOffset = 1.25 } = {}) {
    this.intervalMs = intervalMs;
    this.maxOffset = maxOffset;
    this.reset();
  }

  reset() {
    this.generation = (this.generation ?? 0) + 1;
    this.revision = this.revision ?? 0; // increments only after an applied change to the current track
    this.track = null;
    this.range = null;
    this.busy = false;
    this.failed = false;
    this.lastAt = -Infinity;
    this.status = 'unavailable';
  }

  attach(track) {
    this.reset();
    let caps, settings;
    try { caps = track?.getCapabilities?.(); settings = track?.getSettings?.() ?? {}; } catch { return; }
    const range = caps?.exposureCompensation;
    if (!Array.isArray(caps?.exposureMode) || !caps.exposureMode.includes('continuous') ||
        !Number.isFinite(range?.min) || !Number.isFinite(range?.max) || range.min > range.max ||
        typeof track?.applyConstraints !== 'function') return;
    this.track = track;
    this.range = range;
    this.baseline = clamp(Number.isFinite(settings.exposureCompensation) ? settings.exposureCompensation : 0, range.min, range.max);
    this.current = this.baseline;
    this.status = 'ready';
  }

  async update(quality, timeMs) {
    const track = this.track;
    const meter = Number.isFinite(quality?.subjectLuma) ? quality.subjectLuma : quality?.meanLuma;
    if (!track || this.busy || this.failed || track.readyState === 'ended' ||
        !Number.isFinite(timeMs) || !Number.isFinite(meter) || timeMs - this.lastAt < this.intervalMs) return this.status;
    this.lastAt = timeMs;
    const step = Number.isFinite(this.range.step) && this.range.step > 0 ? this.range.step : 0.01;
    const direction = meter < 80 ? 1 : meter > 190 ? -1
      : this.current > this.baseline + 0.1 ? -1 : this.current < this.baseline - 0.1 ? 1 : 0;
    // Move by at least one supported step. Rounding a fixed quarter-stop could
    // get stuck forever above baseline on cameras with half/one-stop controls.
    const delta = direction * Math.max(0.25, step);
    const lo = Math.max(this.range.min, this.baseline - this.maxOffset);
    const hi = Math.min(this.range.max, this.baseline + this.maxOffset);
    let next = clamp(this.current + delta, lo, hi);
    const firstStep = Math.ceil((lo - this.range.min) / step);
    const lastStep = Math.floor((hi - this.range.min) / step);
    if (firstStep > lastStep) return this.status;
    next = this.range.min + clamp(Math.round((next - this.range.min) / step), firstStep, lastStep) * step;
    if (Math.abs(next - this.current) < step * 0.5) return this.status;
    let constraints;
    try { constraints = track.getConstraints?.() ?? {}; } catch { constraints = {}; }
    const { advanced = [], exposureCompensation: ignored, ...basic } = constraints;
    const kept = (Array.isArray(advanced) ? advanced : []).map(c => {
      const { exposureCompensation: previous, ...rest } = c;
      return rest;
    }).filter(c => Object.keys(c).length);
    const generation = this.generation;
    this.busy = true;
    try {
      await track.applyConstraints({ ...basic, advanced: [...kept, { exposureMode: 'continuous', exposureCompensation: next }] });
      if (generation !== this.generation) return this.status;
      this.current = next;
      this.revision++;
      const actual = track.getSettings?.()?.exposureCompensation;
      this.status = Number.isFinite(actual) && Math.abs(actual - next) <= step ? 'adjusted' : 'requested';
    } catch {
      if (generation === this.generation) { this.failed = true; this.status = 'unsupported'; }
    } finally {
      if (generation === this.generation) this.busy = false;
    }
    return this.status;
  }
}
