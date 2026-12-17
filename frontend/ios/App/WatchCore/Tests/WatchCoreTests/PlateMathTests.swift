import XCTest
@testable import WatchCore

final class PlateMathTests: XCTestCase {
    func testStandardKgBarbell() {
        XCTAssertEqual(PlateMath.breakdown(total: 100, bar: 20, single: false, unit: "kg", inventory: nil), [25, 15])
        XCTAssertEqual(PlateMath.label(total: 100, bar: 20, single: false, unit: "kg", inventory: nil), "25 + 15 / side")
    }

    func testStandardLbBarbell() {
        XCTAssertEqual(PlateMath.breakdown(total: 225, bar: 45, single: false, unit: "lb", inventory: nil), [45, 45])
        XCTAssertEqual(PlateMath.label(total: 225, bar: 45, single: false, unit: "lb", inventory: nil), "45 + 45 / side")
    }

    func testCustomHomeGymInventoryRespectsPairCount() {
        let home = [PlateCount(w: 20, n: 1), PlateCount(w: 15, n: 1), PlateCount(w: 5, n: 2)]
        XCTAssertEqual(PlateMath.breakdown(total: 100, bar: 20, single: false, unit: "kg", inventory: home), [20, 15, 5])
    }

    func testSingleStackUsesBothPlatesOfPair() {
        let home = [PlateCount(w: 20, n: 1)]
        XCTAssertEqual(PlateMath.breakdown(total: 40, bar: 0, single: true, unit: "kg", inventory: home), [20, 20])
        XCTAssertEqual(PlateMath.label(total: 40, bar: 0, single: true, unit: "kg", inventory: home), "20 + 20")
    }

    func testWeightAtOrBelowBarReturnsEmpty() {
        XCTAssertEqual(PlateMath.breakdown(total: 20, bar: 20, single: false, unit: "kg", inventory: nil), [])
        XCTAssertNil(PlateMath.label(total: 15, bar: 20, single: false, unit: "kg", inventory: nil))
    }

    func testEmptyInventoryReturnsEmptyInsteadOfDefaultRack() {
        XCTAssertEqual(PlateMath.breakdown(total: 100, bar: 20, single: false, unit: "kg", inventory: []), [])
        XCTAssertNil(PlateMath.label(total: 100, bar: 20, single: false, unit: "kg", inventory: []))
    }

    func testDPFallbackSolvesNonGreedyRack() {
        // Greedy would pick 35 leaving 15 (unreachable); DP picks 25 + 25 = 50/side.
        let rack = [PlateCount(w: 35, n: 1), PlateCount(w: 25, n: 2)]
        XCTAssertEqual(PlateMath.breakdown(total: 145, bar: 45, single: false, unit: "lb", inventory: rack), [25, 25])
    }

    func testFractionalKgAndNoOverloadRounding() {
        XCTAssertEqual(PlateMath.breakdown(total: 62.5, bar: 20, single: false, unit: "kg", inventory: nil), [20, 1.25])
        XCTAssertEqual(PlateMath.label(total: 62.5, bar: 20, single: false, unit: "kg", inventory: nil), "20 + 1.25 / side")
        // 2.499 per side must NOT overload to 2.5
        let only25 = [PlateCount(w: 2.5, n: 2)]
        XCTAssertEqual(PlateMath.breakdown(total: 24.998, bar: 20, single: false, unit: "kg", inventory: only25), [])
    }

    func testShortfallAppendedWhenRackCannotReachTarget() {
        let small = [PlateCount(w: 20, n: 1), PlateCount(w: 10, n: 1)]
        XCTAssertEqual(PlateMath.label(total: 100, bar: 20, single: false, unit: "kg", inventory: small), "20 + 10 (−10) / side")
        XCTAssertEqual(PlateMath.label(total: 100, bar: 20, single: true, unit: "kg", inventory: small), "20 + 20 + 10 + 10 (−20)")
    }

    func testHugeTargetHitsMaxLoadFastWithoutCrash() {
        let small = [PlateCount(w: 20, n: 1)]
        XCTAssertEqual(PlateMath.breakdown(total: 1e18, bar: 20, single: false, unit: "kg", inventory: small), [20])
    }

    func testBeatsBestAndRecordEdgeCases() {
        // Weighted hold tie-break at equal seconds beats on weight and produces a .weight record line.
        let plank = Entry(id: "plank", name: "Weighted Plank", mode: "time", restSec: nil, last: nil, sets: [])
        let plankSet = SetRow(w: 15, r: nil, sec: 60, done: true, warmup: false)
        let plankBest = BestSet(w: 10, r: nil, sec: 60)
        XCTAssertTrue(SessionCore.beatsBest(plank, [plankSet], plankBest))
        let plankRec = SessionCore.record(plank, [plankSet], plankBest, unit: "kg")
        XCTAssertEqual(plankRec, RecordLine(name: "Weighted Plank", kind: .weight, old: 10, new: 15, unit: "kg"))

        // 0-rep failed heavier set does not become the weight PR; reps PR wins honestly.
        let bench = Entry(id: "bench", name: "Bench Press", mode: "reps", restSec: nil, last: nil, sets: [])
        let failedHeavy = SetRow(w: 110, r: 0, sec: nil, done: true, warmup: false)
        let repPR = SetRow(w: 100, r: 9, sec: nil, done: true, warmup: false)
        let benchBest = BestSet(w: 100, r: 8, sec: nil)
        XCTAssertFalse(SessionCore.beatsBest(bench, [failedHeavy], benchBest))
        let benchRec = SessionCore.record(bench, [failedHeavy, repPR], benchBest, unit: "kg")
        XCTAssertEqual(benchRec, RecordLine(name: "Bench Press", kind: .reps, old: 8, new: 9, unit: "kg"))

        // Bodyweight PR when prior best.w is nil still triggers on more reps.
        let pullup = Entry(id: "pullup", name: "Pull-up", mode: "reps", restSec: nil, last: nil, sets: [], bodyweight: true)
        let bwSet = SetRow(w: 0, r: 12, sec: nil, done: true, warmup: false)
        let bwBest = BestSet(w: nil, r: 10, sec: nil)
        XCTAssertTrue(SessionCore.beatsBest(pullup, [bwSet], bwBest))
        XCTAssertEqual(SessionCore.record(pullup, [bwSet], bwBest, unit: "kg"),
                       RecordLine(name: "Pull-up", kind: .reps, old: 10, new: 12, unit: "kg"))
    }
}
