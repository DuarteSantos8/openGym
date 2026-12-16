/**
 * Adaptive controller for automatic model selection and frame throttling
 * based on device capabilities and measured latency.
 */

const LADDER = ['heavy', 'full', 'lite'];

export class AdaptiveController {
  /**
   * @param {Object} options
   * @param {boolean} [options.autoFallbackEnabled=true] Whether to auto-switch models on sustained high latency
   * @param {number} [options.highLatencyThresholdMs=110] Latency threshold to trigger fallback
   * @param {number} [options.lowFpsThreshold=8] Minimum acceptable inference FPS
   * @param {number} [options.consecutiveViolationsNeeded=4] Number of sample windows before acting
   */
  constructor({
    autoFallbackEnabled = true,
    highLatencyThresholdMs = 110,
    lowFpsThreshold = 8,
    consecutiveViolationsNeeded = 4,
    allowUpgrade = false,
    upgradeLatencyRatio = 0.45,
    upgradeEvaluationsNeeded = 300,
    upgradeCooldownMs = 20000,
  } = {}) {
    this.autoFallbackEnabled = autoFallbackEnabled;
    this.highLatencyThresholdMs = highLatencyThresholdMs;
    this.lowFpsThreshold = lowFpsThreshold;
    this.consecutiveViolationsNeeded = consecutiveViolationsNeeded;

    // Stepping back up to a more accurate model is opt-in and deliberately slow: it needs a
    // long unbroken run of headroom after a cooldown, happens at most once per camera session,
    // and a fallback after it pins the faster model so the tracker cannot flap.
    this.allowUpgrade = allowUpgrade;
    this.upgradeLatencyRatio = upgradeLatencyRatio;
    this.upgradeEvaluationsNeeded = upgradeEvaluationsNeeded;
    this.upgradeCooldownMs = upgradeCooldownMs;

    this.violationCount = 0;
    this.hasFallenBack = false;
    this.currentModel = 'heavy';
    this.#clearUpgradeState();
  }

  #clearUpgradeState() {
    this.headroomCount = 0;
    this.upgradeTarget = null; // model this session fell back from
    this.upgraded = false;
    this.pinned = false;
    this.lastSwitchAt = -Infinity;
    this.slowLatencyMs = null; // latency of the slower model when it was abandoned
    this.fastBaselineMs = null; // first full window of the faster model right after
  }

  /** The step back up failed or landed on the same model: stop offering it this session. */
  pin() {
    this.pinned = true;
  }

  /** Thresholds for the active precision mode; counters restart. */
  configure({ highLatencyThresholdMs, lowFpsThreshold, allowUpgrade } = {}) {
    if (Number.isFinite(highLatencyThresholdMs)) this.highLatencyThresholdMs = highLatencyThresholdMs;
    if (Number.isFinite(lowFpsThreshold)) this.lowFpsThreshold = lowFpsThreshold;
    if (typeof allowUpgrade === 'boolean') this.allowUpgrade = allowUpgrade;
    this.violationCount = 0;
    this.headroomCount = 0;
  }

  /** Records a completed live model switch (either direction) during a camera session. */
  noteSwitch(model, nowMs = 0) {
    const from = LADDER.indexOf(this.currentModel);
    const to = LADDER.indexOf(model);
    if (to >= 0 && from >= 0 && to < from) {
      this.upgraded = true;
      this.upgradeTarget = null;
    } else if (to > from) {
      if (this.upgraded) this.pinned = true;
      else this.upgradeTarget = this.currentModel;
    }
    this.currentModel = model;
    this.violationCount = 0;
    this.hasFallenBack = false;
    this.headroomCount = 0;
    this.lastSwitchAt = nowMs;
  }

  setCurrentModel(model) {
    this.currentModel = model;
    this.violationCount = 0;
    this.hasFallenBack = false;
    this.#clearUpgradeState();
  }

  /** Next faster model, or null when already on the fastest. */
  nextModel() {
    const i = LADDER.indexOf(this.currentModel);
    return i >= 0 && i < LADDER.length - 1 ? LADDER[i + 1] : null;
  }

  /**
   * Evaluates current performance metrics.
   * @param {Object} metrics { inferenceFps, avgLatencyMs }
   * @param {number} [nowMs] clock for the upgrade cooldown
   * @returns {{ shouldFallback: boolean, reason: string|null, nextModel: string|null, shouldUpgrade?: true }}
   */
  evaluate(metrics, nowMs = 0) {
    const upgrade = this.#evaluateUpgrade(metrics, nowMs);
    if (upgrade) return upgrade;
    const nextModel = this.nextModel();
    if (!this.autoFallbackEnabled || !nextModel || this.hasFallenBack) {
      return { shouldFallback: false, reason: null, nextModel: null };
    }

    // Judge a model only on a full window of its own samples; a fresh model's first
    // frames would otherwise be averaged with the previous model's history.
    if (Number.isFinite(metrics.latencySamples) && metrics.latencySamples < (metrics.latencyWindow ?? 30)) {
      return { shouldFallback: false, reason: null, nextModel: null };
    }

    const isLatencyHigh = metrics.avgLatencyMs > this.highLatencyThresholdMs;
    const isFpsLow = metrics.inferenceFps > 0 && metrics.inferenceFps < this.lowFpsThreshold;

    if (isLatencyHigh || isFpsLow) {
      this.violationCount++;
      if (this.violationCount >= this.consecutiveViolationsNeeded) {
        this.hasFallenBack = true;
        this.slowLatencyMs = isLatencyHigh ? metrics.avgLatencyMs : null;
        this.fastBaselineMs = null;
        const reason = isLatencyHigh
          ? `Inference latency (${metrics.avgLatencyMs}ms) exceeded ${this.highLatencyThresholdMs}ms.`
          : `Inference frame rate (${metrics.inferenceFps} FPS) dropped below ${this.lowFpsThreshold} FPS.`;
        return { shouldFallback: true, reason, nextModel };
      }
    } else if (metrics.avgLatencyMs < this.highLatencyThresholdMs * 0.7) {
      this.violationCount = Math.max(0, this.violationCount - 1);
    }

    return { shouldFallback: false, reason: null, nextModel: null };
  }

  #evaluateUpgrade(metrics, nowMs) {
    if (!this.allowUpgrade || !this.autoFallbackEnabled || !this.upgradeTarget || this.pinned || this.hasFallenBack) return null;
    if (Number.isFinite(metrics.latencySamples) && metrics.latencySamples < (metrics.latencyWindow ?? 30)) return null;
    // Being fast on the faster model says nothing about the slower one. The slower model's
    // latency is estimated from how much quicker the device has become since the step-down;
    // without a measured latency for it (frame-rate fallback) there is no basis to return.
    if (!Number.isFinite(this.slowLatencyMs)) return null;
    if (this.fastBaselineMs === null) this.fastBaselineMs = metrics.avgLatencyMs;
    const estimatedSlowMs = this.slowLatencyMs * metrics.avgLatencyMs / Math.max(1, this.fastBaselineMs);
    const headroom = metrics.avgLatencyMs < this.highLatencyThresholdMs * this.upgradeLatencyRatio &&
      estimatedSlowMs < this.highLatencyThresholdMs * 0.8 &&
      !(metrics.inferenceFps > 0 && metrics.inferenceFps < this.lowFpsThreshold * 2);
    if (!headroom || nowMs - this.lastSwitchAt < this.upgradeCooldownMs) {
      this.headroomCount = 0;
      return null;
    }
    if (++this.headroomCount < this.upgradeEvaluationsNeeded) return null;
    this.headroomCount = 0;
    // One attempt per session: if the heavier model fails to load, no switch is recorded and
    // the same offer would otherwise come back every evaluation window.
    this.pinned = true;
    return {
      shouldFallback: false,
      shouldUpgrade: true,
      reason: `Inference has sustained headroom (${metrics.avgLatencyMs}ms).`,
      nextModel: this.upgradeTarget,
    };
  }

  reset() {
    this.violationCount = 0;
    this.hasFallenBack = false;
    this.#clearUpgradeState();
  }
}
