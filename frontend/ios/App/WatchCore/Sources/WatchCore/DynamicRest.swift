import Foundation

/*
 * HR-based dynamic rest. Evidence defaults (Buskard 2017; Larson & Potteiger 1997) and
 * the ticket's rules:
 *
 *  1. Anchor: HR at +45 s after the first WORKING set of an exercise (never a warm-up). A fresh
 *     reading within ±5 s of +45 s, else no anchor (fallback; never backfill from a later sample).
 *  2. The anchor belongs to that exercise; a swapped-in exercise starts anchorless until its own
 *     first working set completes. Paired/superset entries keep the exercise whose set just ended.
 *  3. Anchor sanity: below the set's peak and above resting range, else fallback.
 *  4. Manual (adjust, add, skip) always wins and cancels the HR trigger for that rest. ±15 moves
 *     the countdown on the screen, which runs to the cap, and may pass it.
 *  5. Stale HR (>60 s): the rest finishes on the fixed timer from its original start, never
 *     instantly, never past the cap.
 *  6. Each rest ends once, whichever path ends it.
 *  7. Each rest records how it ended (anchor/fallback/cap/fixed/manual) and the anchor if any.
 *
 * Fallback threshold: 60% of (220 - age); no age means the fixed timer.
 * Bounds: floor 60 s (the fixed rest when longer), hard cap 300 s from the rest's original start.
 * Sustain: readings at or below the threshold 4 s apart. A sensor-noise safeguard, not a studied
 * parameter: wrist optical HR is unvalidated for this use.
 */
enum DynamicRest {
    static let anchorDelay: TimeInterval = 45
    static let anchorWindow: TimeInterval = 5
    /// When to evaluate the anchor: after the full +45 s ± 5 s window has elapsed (+1 s delivery slack).
    static let anchorCaptureDelay: TimeInterval = anchorDelay + anchorWindow + 1
    static let sustain: TimeInterval = 4
    static let staleAfter: TimeInterval = 60
    /// Minimum remaining countdown when HR goes stale past the fixed timer (Rule 5: never instantly).
    static let staleGrace: TimeInterval = 10
    static let floor: TimeInterval = 60
    static let cap: TimeInterval = 300
    static let restingFloorBpm: Double = 55
    static let maxBpm: Double = 200

    struct RestEnd: Codable, Equatable {
        enum How: String, Codable { case anchor, fallback, cap, fixed, manual }
        var how: How
        var anchor: Double?
        var at: Double
    }

    /// How a rest ended, as its record and the phone's set field carry it.
    static func record(_ how: RestEnd.How, anchor: Double?, at: Date) -> RestEnd {
        RestEnd(how: how, anchor: anchor, at: at.timeIntervalSince1970 * 1000)
    }

    /// Fallback threshold from age (220 - age) × 0.60, nil without a usable age.
    static func fallbackThreshold(age: Int?) -> Double? {
        guard let age, (10...100).contains(age) else { return nil }
        return (220 - Double(age)) * 0.60
    }

    /// An anchor below the set's measured peak and above resting range, else nil. Without a
    /// measured peak (the set had no readings) there is nothing to be below: no anchor.
    static func validAnchor(bpm: Double, setPeak: Double?) -> Double? {
        guard bpm.isFinite, bpm > restingFloorBpm, bpm <= maxBpm else { return nil }
        guard let peak = setPeak, peak.isFinite, bpm < peak else { return nil }
        return bpm
    }

    /// Whether a completed set's anchor capture is due: a working set (never a warm-up) of an
    /// exercise with no anchor yet and none already scheduled. Due whether or not the set
    /// starts a rest: the anchor belongs to the exercise from its first working set (rule 1).
    /// The set must be complete: one side of a per-side set is not the set, and the window
    /// after that side is not the set's window.
    static func anchorCaptureDue(warmup: Bool, complete: Bool, anchored: Bool, scheduled: Bool) -> Bool {
        !warmup && complete && !anchored && !scheduled
    }

    /// What is left of the capture delay since the set ended, for a capture picked up after a
    /// relaunch: the whole delay at most (a clock off between the two), and none once it has
    /// passed — the capture is then evaluated at once, and finds no reading in its window if
    /// the samples are gone, like a reading that failed the checks.
    static func anchorCaptureRemaining(setDone: Date, now: Date) -> TimeInterval {
        min(anchorCaptureDelay, max(0, anchorCaptureDelay - now.timeIntervalSince(setDone)))
    }

    /// The exercises whose capture counts as scheduled after a relaunch: as saved, plus every
    /// exercise with a capture still pending. A capture is remembered before its marker is set
    /// (scheduleAnchorCapture), so a state saved between the two writes still counts it.
    static func restoredScheduled(saved: [String], pending: [String: PendingAnchorCapture]) -> Set<String> {
        Set(saved).union(pending.keys)
    }

    /// Which pending captures a relaunch arms again: those whose exercise has no anchor yet.
    /// One whose exercise has its anchor is stale — the capture landed before the app went
    /// away — and is dropped, not armed. In the order their sets ended.
    static func capturesToRearm(pending: [String: PendingAnchorCapture], anchors: [String: Double]) -> [PendingAnchorCapture] {
        pending.values.filter { anchors[$0.exId] == nil }.sorted { $0.setDone < $1.setDone }
    }

    /// Whether a rest picked up after a relaunch, ending at `until`, has already run out by
    /// `now`: its context closes at `until` whether or not there is a timer event to send for
    /// it. With dynamic rest off there is none (the phone ends a plain rest by itself), and a
    /// context left open would hand this rest to the next set's close, which would measure
    /// it from the old set's end to then and pin the readings on that set.
    static func restoredRestRanOut(until: Date, now: Date) -> Bool {
        until <= now
    }

    /// The ending a lifter's own change to a rest records (rule 4): manual, whatever path the
    /// rest was on — the fixed timer it fell back to, or the cap. A rest with no ending given
    /// yet (nil) stays without one.
    static func manualEnding(_ how: RestEnd.How?) -> RestEnd.How? {
        how == nil ? nil : .manual
    }

    /// The newest reading within ±5 s of setDone + 45 s, else nil. No backfill from later samples.
    static func anchor(from samples: [(Date, Double)], setDone: Date) -> Double? {
        let target = setDone.addingTimeInterval(anchorDelay)
        let near = samples.filter { $0.0 <= target.addingTimeInterval(anchorWindow) && $0.0 >= target.addingTimeInterval(-anchorWindow) }
        return near.max(by: { $0.0 < $1.0 })?.1
    }

    /// Bounds of a rest, all in seconds from its original start: the floor (60 s or the fixed rest,
    /// whichever is longer) and the hard cap (300 s).
    static func floorSeconds(fixedRest: TimeInterval) -> TimeInterval {
        max(floor, fixedRest)
    }

    /// Whether a rest starting now can follow the heart rate: the switch is on, there is a threshold
    /// and a reading at most `staleAfter` old. Otherwise it is the plain fixed rest.
    static func applies(on: Bool, threshold: Double?, lastSampleAt: Date?, now: Date) -> Bool {
        guard on, threshold != nil, let last = lastSampleAt else { return false }
        return now.timeIntervalSince(last) <= staleAfter
    }

    static func restWindow(applies: Bool, fixedRest: TimeInterval) -> TimeInterval {
        applies ? cap : fixedRest
    }

    /// True once no HR reading has arrived for more than `staleAfter` (60 s).
    /// Before any reading exists (`lastSampleAt == nil`), waits up to `staleAfter` from `startedAt`.
    static func isStale(lastSampleAt: Date?, startedAt: Date, now: Date) -> Bool {
        let reference = lastSampleAt ?? startedAt
        return now.timeIntervalSince(reference) > staleAfter
    }

    /// End time when HR goes stale: finishes on the fixed timer from `startedAt`, never before
    /// the floor (the fixed rest or 60 s, whichever is longer), never instantly (at least
    /// `staleGrace` from `now`), and never past `capEnd`.
    static func staleFallbackEnd(startedAt: Date, fixedRest: TimeInterval, capEnd: Date, now: Date) -> Date {
        let fixedEnd = startedAt.addingTimeInterval(floorSeconds(fixedRest: fixedRest))
        let graceEnd = now.addingTimeInterval(staleGrace)
        return min(max(fixedEnd, graceEnd), capEnd)
    }

    /// The run of consecutive at-or-below-threshold reading times; a reading above clears it.
    static func run(_ run: [Date], bpm: Double, at: Date, threshold: Double) -> [Date] {
        bpm <= threshold ? run + [at] : []
    }

    /// Advances the below-threshold run across every new sample at or after `startedAt` (and strictly
    /// after `after` when set), so intermediate above-threshold spikes between ticks reset the run.
    static func advance(run: [Date], samples: [(Date, Double)], after: Date?, startedAt: Date,
                        threshold: Double) -> (run: [Date], lastProcessedAt: Date?) {
        var current = run
        var last = after
        for (at, bpm) in samples {
            guard at >= startedAt else { continue }
            if let prev = last, at <= prev { continue }
            current = self.run(current, bpm: bpm, at: at, threshold: threshold)
            last = at
        }
        return (current, last)
    }

    /// Sustained once two readings at or below the threshold are at least 4 s apart.
    static func sustained(_ run: [Date]) -> Bool {
        guard let first = run.first, let last = run.last, run.count >= 2 else { return false }
        return last.timeIntervalSince(first) >= sustain
    }

    /// Whether the rest ends on this reading: past the floor and HR sustained at/below threshold.
    static func endsNow(run: [Date], startedAt: Date, floorSeconds: TimeInterval, now: Date) -> Bool {
        now.timeIntervalSince(startedAt) >= floorSeconds && sustained(run)
    }
}
