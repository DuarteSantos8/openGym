import Foundation

public enum RepPhase: String, Equatable, Sendable {
    case manual
    case idle
    case candidate
    case counting
    case reviewing
    case prompt
    case resting
    case paused
}

/// What the current set looks like to the coordinator. The phone's snapshot supplies all of it;
/// no CoreMotion and no view is involved here.
public struct RepContext: Equatable, Sendable {
    public var wid: String?
    public var entry: Int
    public var set: Int
    public var sid: String?
    public var exercise: ExerciseKind?
    public var entryName: String
    public var enabled: Bool
    /// A straight work set: reps mode, not warm-up, drop set, rest-pause, cluster, per-side or superset.
    public var eligible: Bool
    public var resting: Bool
    public var paused: Bool
    /// The workout's saved Stop auto latch. It belongs to the workout, not to one call, so a
    /// restored session cannot arm the sensor again when its workout id arrives late.
    public var stopped: Bool

    /// A real context. `stopped` has no default: every call must decide whether the workout's
    /// saved Stop auto flag applies, so a new call site cannot forget it.
    public init(wid: String? = nil, entry: Int = -1, set: Int = -1, sid: String? = nil,
                exercise: ExerciseKind? = nil, entryName: String = "", enabled: Bool = false,
                eligible: Bool = false, resting: Bool = false, paused: Bool = false,
                stopped: Bool) {
        self.wid = wid
        self.entry = entry
        self.set = set
        self.sid = sid
        self.exercise = exercise
        self.entryName = entryName
        self.enabled = enabled
        self.eligible = eligible
        self.resting = resting
        self.paused = paused
        self.stopped = stopped
    }

    /// Whether the sensor must start a new run rather than carry its buffer into this context.
    public func changesRun(from old: RepContext) -> Bool {
        wid != old.wid || entry != old.entry || set != old.set || sid != old.sid
            || exercise != old.exercise
    }
}

public struct RepReview: Equatable, Identifiable, Sendable {
    public var id: String
    public var wid: String?
    public var entry: Int
    public var set: Int
    public var sid: String?
    public var exercise: ExerciseKind
    public var entryName: String
    public var count: Int
    public var confidence: RepConfidence
    public var lastRepAt: Double
}

/// What the coordinator asks the store to do. The store owns sending, rest, haptics and the sheet.
public enum RepEffect: Equatable, Sendable {
    case show(RepReview)
    case dismissReview
    case log(RepDraft)
    case askMismatch
    case haptic
    case stopSensor
}

public struct RepDraft: Equatable, Sendable {
    public var wid: String?
    public var entry: Int
    public var set: Int
    public var sid: String?
    public var reps: Int
    public var lastRepAt: Double
}

/// The state table from the design note, as a pure value. It does not know a workout, a view or a
/// sensor: `SessionStore` feeds it the current set and samples, and acts on the effects.
public struct RepCoordinator {
    public private(set) var phase: RepPhase = .manual
    public private(set) var count = 0
    public private(set) var review: RepReview?
    public private(set) var stopped = false
    public private(set) var context = RepContext(stopped: false)

    private var counter = RepCounter()
    private var lastRepAt = 0.0
    private var lastRepTime = 0.0
    private var confidence: RepConfidence = .unsure
    private var mismatchStreak = 0
    /// Set by Keep going when no sensor clock is supplied: the next sample starts the quiet window,
    /// so time spent reading the prompt does not count as stillness.
    private var restartWindowOnNextSample = false

    public init() {}

    /// Whether the Auto badge belongs on the set page. A review is a state of its own.
    public var isActive: Bool {
        phase == .idle || phase == .candidate || phase == .counting || phase == .prompt
    }

    public var isCounting: Bool { phase == .candidate || phase == .counting }

    /// The current set and its eligibility. Changing the set, pausing, resting or leaving a
    /// supported exercise discards an unconfirmed candidate; a review never lands on the wrong row.
    public mutating func configure(_ next: RepContext) -> [RepEffect] {
        let old = context
        context = next
        if next.wid != old.wid {
            stopped = false
            reset()
        }
        // Apply the saved latch after the workout change above: on relaunch the coordinator is new,
        // and the restored workout id must not clear a stop the lifter already tapped.
        if next.stopped { stopped = true }
        let hadUnconfirmed = review != nil || phase == .candidate || phase == .counting || phase == .prompt
        guard next.enabled, next.eligible, let exercise = next.exercise, !stopped else {
            restartWindowOnNextSample = false
            phase = .manual
            reset()
            return hadUnconfirmed ? [.dismissReview, .stopSensor] : [.stopSensor]
        }
        if next.paused {
            phase = .paused
            reset()
            return hadUnconfirmed ? [.dismissReview, .stopSensor] : [.stopSensor]
        }
        if next.resting {
            phase = .resting
            reset()
            return hadUnconfirmed ? [.dismissReview, .stopSensor] : [.stopSensor]
        }
        if phase == .manual || phase == .paused || phase == .resting {
            phase = .idle
        }
        if next.changesRun(from: old) {
            reset()
            phase = .idle
            return hadUnconfirmed ? [.dismissReview] : []
        }
        // A prompt belongs to this set; a new exercise or set already reset it above.
        if phase == .prompt, exercise != old.exercise { phase = .idle }
        return []
    }

    /// One sample from the sensor. A review left open stops detection until it is resolved.
    public mutating func add(_ sample: RepSample) -> [RepEffect] {
        guard !stopped, phase == .idle || phase == .candidate || phase == .counting,
              let planned = context.exercise else { return [] }
        if restartWindowOnNextSample {
            lastRepTime = sample.t
            restartWindowOnNextSample = false
        }
        var effects: [RepEffect] = []
        if let rep = counter.add(sample) {
            lastRepAt = rep.peak
            lastRepTime = sample.t
            let result = RepClassifier.classify(rep, planned: planned)
            confidence = result.confidence
            if result.isMismatch {
                mismatchStreak += 1
            } else {
                mismatchStreak = 0
            }
            switch phase {
            case .idle:
                phase = .candidate
                count = 1
            case .candidate:
                phase = .counting
                count = 2
                effects.append(.haptic)
            case .counting:
                count += 1
            default:
                break
            }
            if mismatchStreak >= 3, count >= 2, phase == .counting {
                phase = .prompt
                effects.append(.askMismatch)
            }
        }
        effects.append(contentsOf: tick(now: sample.t))
        return effects
    }

    /// Time passing: a single stray rep is forgotten, and a counting set asks for review after the
    /// stillness window. The sensor keeps sampling, so this runs even when the lifter is still.
    public mutating func tick(now: Double) -> [RepEffect] {
        guard !stopped else { return [] }
        if restartWindowOnNextSample {
            lastRepTime = now
            restartWindowOnNextSample = false
        }
        if phase == .candidate, now - lastRepTime >= 4 {
            phase = .idle
            count = 0
            counter.reset()
            return []
        }
        if phase == .counting, now - lastRepTime >= 4 {
            return showReview()
        }
        return []
    }

    /// Done on the set page. With a candidate or a count it opens the review instead of logging
    /// the planned reps; otherwise the page handles Done as today.
    public mutating func done() -> [RepEffect] {
        guard !stopped else { return [] }
        if phase == .candidate {
            count = 1
            return showReview()
        }
        if phase == .counting {
            return showReview()
        }
        return []
    }

    /// The lifter confirmed the count. The store builds the one `setDone`; the coordinator only
    /// hands over the numbers and the last rep time.
    public mutating func log() -> [RepEffect] {
        guard phase == .reviewing, let review = review else { return [] }
        let draft = RepDraft(wid: review.wid, entry: review.entry, set: review.set, sid: review.sid,
                             reps: review.count, lastRepAt: review.lastRepAt)
        phase = .idle
        self.review = nil
        count = 0
        counter.reset()
        return [.log(draft)]
    }

    /// The review's count was corrected in the sheet.
    public mutating func adjust(to n: Int) {
        guard phase == .reviewing, var review = review else { return }
        review.count = min(200, max(0, n))
        count = review.count
        self.review = review
    }

    public mutating func discard() -> [RepEffect] {
        guard phase == .reviewing || phase == .candidate || phase == .counting || phase == .prompt else { return [] }
        phase = .idle
        review = nil
        count = 0
        mismatchStreak = 0
        counter.reset()
        return [.dismissReview]
    }

    /// Stop counting for the rest of this workout. The store keeps the same flag in its saved
    /// session, so a relaunch does not start it again.
    public mutating func stop() -> [RepEffect] {
        stopped = true
        phase = .manual
        review = nil
        count = 0
        mismatchStreak = 0
        counter.reset()
        return [.dismissReview, .stopSensor]
    }

    /// "Keep counting" on the mismatch prompt. `now` is the sensor clock; the inactivity window
    /// restarts here, or a prompt left open for four seconds would review the next still sample.
    public mutating func keepCounting(now: Double? = nil) {
        guard phase == .prompt else { return }
        phase = count >= 2 ? .counting : .candidate
        mismatchStreak = 0
        if let now = now {
            lastRepTime = now
            restartWindowOnNextSample = false
        } else {
            restartWindowOnNextSample = true
        }
    }

    private mutating func showReview() -> [RepEffect] {
        guard let exercise = context.exercise, context.set >= 0 else { return [] }
        phase = .reviewing
        let r = RepReview(id: "\(context.wid ?? "")-\(context.entry)-\(context.set)-\(context.sid ?? "")-\(Int(lastRepAt))",
                          wid: context.wid, entry: context.entry, set: context.set, sid: context.sid,
                          exercise: exercise, entryName: context.entryName, count: count,
                          confidence: confidence, lastRepAt: lastRepAt)
        review = r
        return [.show(r)]
    }

    private mutating func reset() {
        review = nil
        count = 0
        mismatchStreak = 0
        restartWindowOnNextSample = false
        counter.reset()
    }
}
