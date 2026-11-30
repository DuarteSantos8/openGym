import XCTest
@testable import WatchCore

/// The exercise done panel's numbers: the ladder's bars, the top set, the PR delta, what comes next.
final class DoneSummaryTests: XCTestCase {
    func row(_ w: Double?, _ r: Double?, done: Bool = true, warmup: Bool = false, sec: Double? = nil) -> SetRow {
        SetRow(w: w, r: r, sec: sec, done: done, warmup: warmup)
    }

    func entry(_ sets: [SetRow], best: BestSet? = nil, mode: String = "reps") -> Entry {
        var e = Entry(id: "x", name: "Calf Raise", mode: mode, restSec: nil, last: nil, sets: sets)
        e.best = best
        return e
    }

    func testLadderMarksWarmupWorkAndTopSet() {
        let s = DoneSummary.of(entry([row(40, 12, warmup: true), row(60, 10), row(60, 10), row(62.5, 10)]))
        XCTAssertEqual(s.bars.map { $0.kind }, [.warmup, .work, .work, .top])
        XCTAssertEqual(s.topIndex, 3)
        XCTAssertEqual(s.bars[3].height, 1, "the heaviest set is the full bar")
        XCTAssertTrue(s.bars.allSatisfy { $0.height >= 0.3 && $0.height <= 1 })
        XCTAssertEqual(s.done, 3, "warm-ups are not counted")
        XCTAssertEqual(s.total, 3)
    }

    func testTopSetTiesGoToTheMoreRepsThenTheLaterSet() {
        let s = DoneSummary.of(entry([row(60, 8), row(60, 10), row(60, 10)]))
        XCTAssertEqual(s.topIndex, 2)
    }

    func testPRDeltaIsTheWeightOverTheOldBest() {
        let e = entry([row(60, 8), row(62.5, 10)], best: BestSet(w: 60, r: 10, sec: nil))
        let s = DoneSummary.of(e)
        XCTAssertTrue(s.isPR)
        XCTAssertEqual(s.prDelta, 2.5)
    }

    func testRepsPRHasNoDelta() {
        let s = DoneSummary.of(entry([row(60, 12)], best: BestSet(w: 60, r: 10, sec: nil)))
        XCTAssertTrue(s.isPR)
        XCTAssertNil(s.prDelta)
    }

    func testNoHistoryNoPR() {
        XCTAssertFalse(DoneSummary.of(entry([row(60, 8)])).isPR)
        XCTAssertFalse(DoneSummary.of(entry([row(50, 8)], best: BestSet(w: 60, r: 10, sec: nil))).isPR)
    }

    func testAssistedPRDeltaIsHowMuchLighter() {
        var e = entry([row(30, 8)], best: BestSet(w: 35, r: 8, sec: nil))
        e.assisted = true
        XCTAssertEqual(DoneSummary.of(e).prDelta, 5)
    }

    func testHoldBarsFollowTheSecondsAndHaveNoDelta() {
        let e = entry([row(nil, nil, sec: 30), row(nil, nil, sec: 45)], best: BestSet(w: nil, r: nil, sec: 40), mode: "time")
        let s = DoneSummary.of(e)
        XCTAssertEqual(s.topIndex, 1)
        XCTAssertEqual(s.bars.map { $0.kind }, [.work, .top])
        XCTAssertTrue(s.isPR)
        XCTAssertNil(s.prDelta)
    }

    func testBodyweightBarsFollowTheReps() {
        let s = DoneSummary.of(entry([row(0, 8), row(0, 12)]))
        XCTAssertEqual(s.topIndex, 1)
        XCTAssertEqual(s.bars[1].height, 1)
        XCTAssertEqual(s.bars[0].height, 8.0 / 12.0, accuracy: 0.001)
    }

    func testAWaitingSetIsADashedBarAndNotTheTop() {
        let s = DoneSummary.of(entry([row(60, 10), row(60, 10), row(60, 10, done: false)]))
        XCTAssertEqual(s.bars.map { $0.kind }, [.work, .top, .waiting])
        XCTAssertEqual(s.waiting, 2)
        XCTAssertEqual(s.done, 2)
        XCTAssertEqual(s.total, 3)
    }

    func testPerSideSetUsesItsLeftSideNumbers() {
        var r = row(20, 16)
        r.sides = Sides(L: SideRow(w: 20, r: 8, done: true), R: SideRow(w: 20, r: 8, done: true))
        let s = DoneSummary.of(entry([r]))
        XCTAssertEqual(s.top.map { DoneSummary.numbers($0).r }, 8)
    }

    func testNothingDoneHasNoTop() {
        let s = DoneSummary.of(entry([row(60, 8, done: false)]))
        XCTAssertNil(s.top)
        XCTAssertEqual(s.waiting, 0)
    }

    func state(_ entries: [Entry]) -> SessionState {
        var s = SessionState()
        s.workout = ActiveWorkout(id: "w", name: "Push", unit: "kg", cur: 0, restSec: 90, rest: nil, entries: entries)
        return s
    }

    func open() -> Entry { entry([row(60, 8, done: false)]) }
    func finished() -> Entry { entry([row(60, 8)]) }

    // What comes next is the app's rule (SessionCore.next): later exercises, then back to earlier ones; none: the end.
    func testNextIsTheNextExerciseWithWorkLeft() {
        let s = state([finished(), finished(), open(), open()])
        XCTAssertEqual(DoneSummary.next(s, after: 0), 2, "a finished exercise is passed over")
        XCTAssertEqual(DoneSummary.next(state([finished(), open()]), after: 0), 1)
    }

    func testNextGoesBackToAnEarlierExerciseStillOpen() {
        let s = state([open(), finished(), finished(), finished()])
        XCTAssertEqual(DoneSummary.next(s, after: 1), 0, "this is not the last exercise while an earlier one has work")
    }

    func testNothingLeftIsTheEnd() {
        XCTAssertNil(DoneSummary.next(state([finished(), finished()]), after: 1))
        var s = state([finished(), open()])
        s = SessionCore.skip(s, entry: 1, set: 0)
        XCTAssertNil(DoneSummary.next(s, after: 0), "a skipped set is no work left")
    }

    func testSupersetGoesToItsPartnerFirst() {
        var a1 = open(), a2 = finished(), b = open()
        a1.group = "g"; a2.group = "g"
        b.group = nil
        XCTAssertEqual(DoneSummary.next(state([a1, a2, b]), after: 1), 0)
    }

    func testAssistedZeroKiloSetIsNotTheTopSet() {
        var e = entry([row(30, 8), row(0, 5)], best: BestSet(w: 35, r: 8, sec: nil))
        e.assisted = true
        let s = DoneSummary.of(e)
        XCTAssertEqual(s.topIndex, 0)
        XCTAssertEqual(s.prDelta, 5)
        var only = entry([row(0, 5)], best: BestSet(w: 35, r: 8, sec: nil))
        only.assisted = true
        XCTAssertNil(DoneSummary.of(only).prDelta, "no gain is claimed for 0 kg")
    }

    func testASkippedWarmupIsARingNotAWaitingWorkBar() {
        let s = DoneSummary.of(entry([row(40, 10, done: false, warmup: true), row(60, 8)]))
        XCTAssertEqual(s.bars.map { $0.kind }, [.warmup, .top])
        XCTAssertEqual(s.waiting, 0)
    }

    func testWorkoutCountsFinishedExercisesAndWorkSets() {
        var s = SessionState()
        s.workout = ActiveWorkout(id: "w", name: "Push", unit: "kg", cur: 0, restSec: 90, rest: nil, entries: [
            entry([row(40, 8, warmup: true), row(60, 8), row(60, 8)]), entry([row(60, 8), row(60, 8, done: false)]),
        ])
        let c = DoneSummary.counts(s)
        XCTAssertEqual(c.exercises, 1)
        XCTAssertEqual(c.of, 2)
        XCTAssertEqual(c.sets, 3)
    }
}
