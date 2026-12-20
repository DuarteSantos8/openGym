import XCTest
@testable import WatchCore

/// One set's numbers as a line: the rest screen's "Up next", the complication, a running hold's load.
final class SetLineTests: XCTestCase {
    func entry(_ mode: String, bodyweight: Bool = false, unit: String? = nil, _ sets: [SetRow]) -> Entry {
        var e = Entry(id: "x", name: "X", mode: mode, restSec: nil, last: nil, sets: sets)
        if bodyweight { e.bodyweight = true }
        e.unit = unit
        return e
    }

    func hold(_ sec: Double?, w: Double?) -> SetRow { SetRow(w: w, r: nil, sec: sec, done: false, warmup: false) }

    func testAWeightedHoldSaysItsLoadAfterTheTime() {
        // a farmer's walk held for time: dumbbells in both hands, 45 s
        let carry = entry("time", [hold(45, w: 24)])
        XCTAssertEqual(SetLine.next(carry, carry.sets[0], workoutUnit: "kg"), "45 s · 24 kg")
        // a weighted plank in pounds, and a bodyweight exercise held with a plate on it: no "+", as on the phone
        XCTAssertEqual(SetLine.next(entry("time", [hold(60, w: 22.5)]), hold(60, w: 22.5), workoutUnit: "lb"), "60 s · 22.5 lb")
        let plank = entry("time", bodyweight: true, [hold(60, w: 10)])
        XCTAssertEqual(SetLine.next(plank, plank.sets[0], workoutUnit: "kg"), "60 s · 10 kg")
    }

    func testAHoldWithoutWeightReadsAsBefore() {
        XCTAssertEqual(SetLine.next(entry("time", [hold(45, w: nil)]), hold(45, w: nil), workoutUnit: "kg"), "45 s")
        XCTAssertEqual(SetLine.next(entry("time", [hold(45, w: 0)]), hold(45, w: 0), workoutUnit: "kg"), "45 s")
        XCTAssertNil(SetLine.next(entry("time", [hold(nil, w: nil)]), hold(nil, w: nil), workoutUnit: "kg"))
    }

    func testTheExercisesOwnUnitWins() {
        let e = entry("time", unit: "lb", [hold(30, w: 50)])
        XCTAssertEqual(SetLine.next(e, e.sets[0], workoutUnit: "kg"), "30 s · 50 lb")
    }

    func testAPerSideHoldTakesTheSideUpNext() {
        var row = hold(30, w: 16)
        row.sides = Sides(L: SideRow(w: 16, r: nil, done: true), R: SideRow(w: 20, r: nil, done: false))
        let e = entry("time", [row])
        XCTAssertEqual(SetLine.next(e, row, workoutUnit: "kg"), "30 s · 20 kg")
    }

    func testRepSetsReadAsTheyDid() {
        let bench = entry("reps", [SetRow(w: 62.5, r: 8, sec: nil, done: false, warmup: false)])
        XCTAssertEqual(SetLine.next(bench, bench.sets[0], workoutUnit: "kg"), "62.5 kg × 8")
        let dip = entry("reps", bodyweight: true, [SetRow(w: 10, r: 8, sec: nil, done: false, warmup: false)])
        XCTAssertEqual(SetLine.next(dip, dip.sets[0], workoutUnit: "kg"), "+10 kg × 8")
        let pull = entry("reps", bodyweight: true, [SetRow(w: 0, r: 12, sec: nil, done: false, warmup: false)])
        XCTAssertEqual(SetLine.next(pull, pull.sets[0], workoutUnit: "kg"), "× 12")
        XCTAssertNil(SetLine.next(entry("cardio", [hold(600, w: 20)]), hold(600, w: 20), workoutUnit: "kg"))
    }

    func testTheLoadAloneForTheRunningHold() {
        XCTAssertEqual(SetLine.load(24, unit: "kg"), "24 kg")
        XCTAssertEqual(SetLine.load(62.25, unit: "kg"), "62.25 kg")
        XCTAssertNil(SetLine.load(0, unit: "kg"))
        XCTAssertNil(SetLine.load(nil, unit: "kg"))
        XCTAssertNil(SetLine.load(.infinity, unit: "kg"))
    }
}
