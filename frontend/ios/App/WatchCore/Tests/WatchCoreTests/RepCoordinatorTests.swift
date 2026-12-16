import XCTest
@testable import WatchCore

final class RepCoordinatorTests: XCTestCase {
    func context(entry: Int = 0, set: Int = 0, exercise: ExerciseKind? = .barbellCurl,
                 eligible: Bool = true, enabled: Bool = true, sid: String = "s1",
                 resting: Bool = false, paused: Bool = false, stopped: Bool = false) -> RepContext {
        RepContext(wid: "w1", entry: entry, set: set, sid: sid, exercise: exercise,
                   entryName: "Barbell curl", enabled: enabled, eligible: eligible,
                   resting: resting, paused: paused, stopped: stopped)
    }

    func samples(seconds: Double, frequency: Double = 1, amplitude: Double = 0.5,
                 rotation: Double = 0.9, gravityY: Double = -1, startAt: Double = 0) -> [RepSample] {
        (0..<Int(seconds * 50)).map { i in
            let cycle = 2 * Double.pi * frequency * Double(i) / 50
            let along = amplitude * sin(cycle)
            return RepSample(t: startAt + Double(i) / 50, ax: 0.03 * cos(cycle), ay: -along, az: 0,
                             gx: 0, gy: gravityY, gz: 0, rx: rotation, ry: 0, rz: 0)
        }
    }

    func testTwoRepsOpenCountingAndFourQuietSecondsAskForReview() {
        var c = RepCoordinator()
        XCTAssertEqual(c.configure(context()), [])
        var effects: [RepEffect] = []
        for s in samples(seconds: 3) { effects += c.add(s) }
        XCTAssertEqual(c.phase, .counting)
        XCTAssertEqual(c.count, 2)
        XCTAssertTrue(effects.contains(.haptic), "the second rep is the one that confirms a set")

        // Four seconds after the last rep, with no new one.
        effects = c.tick(now: 7.1)
        XCTAssertEqual(c.phase, .reviewing)
        XCTAssertEqual(c.review?.count, 2)
        XCTAssertEqual(c.review?.wid, "w1")
        XCTAssertTrue(effects.contains { if case .show = $0 { return true }; return false })
    }

    func testOneStrayRepFallsBackToIdleAndDoneOnACandidateReviewsOne() {
        var c = RepCoordinator()
        _ = c.configure(context())
        // One full rep only: a candidate, not a set.
        for s in samples(seconds: 1.5) { _ = c.add(s) }
        XCTAssertEqual(c.phase, .candidate)
        XCTAssertEqual(c.count, 1)
        _ = c.tick(now: 5.5)
        XCTAssertEqual(c.phase, .idle)
        XCTAssertEqual(c.count, 0)

        for s in samples(seconds: 1.5, startAt: 10) { _ = c.add(s) }
        let effects = c.done()
        XCTAssertEqual(c.phase, .reviewing)
        XCTAssertEqual(c.review?.count, 1)
        XCTAssertTrue(effects.contains { if case .show = $0 { return true }; return false })
    }

    func testLogSendsOneDraftAndDiscardSendsNothing() {
        var c = RepCoordinator()
        _ = c.configure(context())
        for s in samples(seconds: 3) { _ = c.add(s) }
        _ = c.tick(now: 7.1)
        let effects = c.log()
        XCTAssertEqual(c.phase, .idle)
        XCTAssertEqual(effects.count, 1)
        guard case .log(let draft) = effects[0] else { return XCTFail("expected a log effect") }
        XCTAssertEqual(draft.reps, 2)
        XCTAssertEqual(draft.wid, "w1")
        XCTAssertEqual(draft.entry, 0)
        XCTAssertEqual(draft.set, 0)
        XCTAssertEqual(draft.sid, "s1")

        var d = RepCoordinator()
        _ = d.configure(context())
        for s in samples(seconds: 3) { _ = d.add(s) }
        _ = d.tick(now: 7.1)
        XCTAssertTrue(d.discard().contains(.dismissReview))
        XCTAssertNil(d.review)
        XCTAssertEqual(d.count, 0)
    }

    func testAdjustChangesTheDraftCount() {
        var c = RepCoordinator()
        _ = c.configure(context())
        for s in samples(seconds: 3) { _ = c.add(s) }
        XCTAssertEqual(c.phase, .counting)
        XCTAssertEqual(c.count, 2)
        _ = c.tick(now: 7.1)
        XCTAssertEqual(c.phase, .reviewing)
        c.adjust(to: 5)
        let effects = c.log()
        guard case .log(let draft) = effects.first else { return XCTFail("expected a log effect") }
        XCTAssertEqual(draft.reps, 5)
    }

    func testTheSamePositionWithANewRowIdDiscardsTheReview() {
        var c = RepCoordinator()
        _ = c.configure(context())
        for s in samples(seconds: 3) { _ = c.add(s) }
        _ = c.tick(now: 7.1)
        XCTAssertEqual(c.phase, .reviewing)
        XCTAssertTrue(c.configure(context(sid: "s2")).contains(.dismissReview))
        XCTAssertNil(c.review)
    }

    func testPauseRestAndAnotherSetDiscardTheCandidate() {
        var c = RepCoordinator()
        _ = c.configure(context())
        for s in samples(seconds: 2) { _ = c.add(s) }
        XCTAssertEqual(c.phase, .candidate)
        XCTAssertTrue(c.configure(context(resting: true)).contains(.dismissReview))
        XCTAssertEqual(c.phase, .resting)

        _ = c.configure(context())
        for s in samples(seconds: 2) { _ = c.add(s) }
        XCTAssertTrue(c.configure(context(entry: 1, set: 0)).contains(.dismissReview))
        XCTAssertEqual(c.phase, .idle)
        XCTAssertEqual(c.count, 0)

        _ = c.configure(context(paused: true))
        XCTAssertEqual(c.phase, .paused)
    }

    func testStopCountingSurvivesAConfigurationAndClearsForANewWorkout() {
        var c = RepCoordinator()
        _ = c.configure(context())
        _ = c.stop()
        XCTAssertEqual(c.phase, .manual)
        XCTAssertTrue(c.stopped)
        _ = c.configure(context())
        XCTAssertEqual(c.phase, .manual)

        var new = RepContext(wid: "w2", entry: 0, set: 0, sid: "s2", exercise: .barbellCurl,
                             entryName: "Barbell curl", enabled: true, eligible: true, stopped: false)
        _ = c.configure(new)
        XCTAssertFalse(c.stopped, "a new workout starts with the setting, not the old stop")
        XCTAssertEqual(c.phase, .idle)
    }

    func testTheSavedStopFlagSurvivesARelaunchAndALateWorkoutId() {
        // A relaunch: the coordinator is new, and the restored workout id reaches configure() after
        // the first refresh. A saved Stop auto must still hold, or an eligible set starts sensing.
        var c = RepCoordinator()
        _ = c.configure(RepContext(stopped: false))
        XCTAssertFalse(c.stopped)

        let effects = c.configure(context(stopped: true))
        XCTAssertTrue(c.stopped)
        XCTAssertEqual(c.phase, .manual)
        XCTAssertTrue(effects.contains(.stopSensor))

        // Nothing counts behind it, and Done is the everyday manual tick.
        for s in samples(seconds: 3) { XCTAssertEqual(c.add(s), []) }
        XCTAssertEqual(c.count, 0)
        XCTAssertEqual(c.done(), [])
        XCTAssertEqual(c.phase, .manual)

        // A later refresh that leaves the flag out must not clear the latch either.
        _ = c.configure(context())
        XCTAssertTrue(c.stopped)
        XCTAssertEqual(c.phase, .manual)
    }

    func testASetRowOrExerciseChangeNeedsAFreshSensorRun() {
        let base = context()
        XCTAssertFalse(base.changesRun(from: base))
        var otherSet = base
        otherSet.set += 1
        XCTAssertTrue(otherSet.changesRun(from: base))
        var otherSid = base
        otherSid.sid = "other"
        XCTAssertTrue(otherSid.changesRun(from: base))
        var otherExercise = base
        otherExercise.exercise = .lateralRaise
        XCTAssertTrue(otherExercise.changesRun(from: base))
    }

    func testUnsupportedOrDisabledMotionStaysManual() {
        var c = RepCoordinator()
        _ = c.configure(context(exercise: nil))
        XCTAssertEqual(c.phase, .manual)
        _ = c.configure(context(eligible: false))
        XCTAssertEqual(c.phase, .manual)
        _ = c.configure(context(enabled: false))
        XCTAssertEqual(c.phase, .manual)
    }

    func testThreePressLikeRepsOnAPlannedCurlAskAndKeepCountingReturns() {
        var c = RepCoordinator()
        _ = c.configure(context())
        var effects: [RepEffect] = []
        // Gravity overhead and little rotation: the classifier scores this as a press, not a curl.
        for s in samples(seconds: 4.5, amplitude: 0.8, rotation: 0.2, gravityY: -1) { effects += c.add(s) }
        XCTAssertEqual(c.phase, .prompt)
        XCTAssertTrue(effects.contains(.askMismatch))
        c.keepCounting()
        XCTAssertEqual(c.phase, .counting)
    }

    func testKeepCountingAfterASlowPromptRestartsTheStillnessWindow() {
        var c = RepCoordinator()
        _ = c.configure(context())
        for s in samples(seconds: 4.5, amplitude: 0.8, rotation: 0.2, gravityY: -1) { _ = c.add(s) }
        XCTAssertEqual(c.phase, .prompt)
        // The lifter answers ten seconds after the last batch. The clock starts again on the first
        // sample after Keep going, not on the stale batch before the prompt.
        c.keepCounting()
        XCTAssertEqual(c.phase, .counting)
        let delayed = RepSample(t: 10.02, ax: 0, ay: 0, az: 0, gx: 0, gy: -1, gz: 0, rx: 0, ry: 0, rz: 0)
        XCTAssertEqual(c.add(delayed), [])
        XCTAssertEqual(c.phase, .counting)
        XCTAssertEqual(c.tick(now: 11), [])
        XCTAssertEqual(c.phase, .counting)
    }
}
