import XCTest
@testable import WatchCore

/// The set page: its place line, the arrows, a logged set fixed, and the keypad.
final class SetNavTests: XCTestCase {
    func row(_ w: Double, _ r: Double, done: Bool = false, warmup: Bool = false, at: Double? = nil) -> SetRow {
        SetRow(w: w, r: r, sec: nil, done: done, warmup: warmup, at: at)
    }

    func state(_ e: Entry) -> SessionState {
        var s = SessionState()
        s.workout = ActiveWorkout(id: "w1", name: "Push", unit: "kg", cur: 0, restSec: 90, rest: nil, entries: [e])
        return s
    }

    func testPlaceCountsWorkSetsAndWarmupsApart() {
        let e = Entry(id: "b", name: "Bench", mode: "reps", restSec: nil, last: nil,
                      sets: [row(40, 10, warmup: true), row(60, 8), row(62.5, 8), row(62.5, 8)])
        XCTAssertEqual(SetNav.place(e, 0).n, 1)
        XCTAssertEqual(SetNav.place(e, 0).of, 1)
        XCTAssertEqual(SetNav.place(e, 1).n, 1)
        XCTAssertEqual(SetNav.place(e, 1).of, 3)
        XCTAssertEqual(SetNav.place(e, 2).n, 2)
        XCTAssertEqual(SetNav.place(e, 2).of, 3)
        XCTAssertEqual(SetNav.step(e, from: 0, by: -1), nil)
        XCTAssertEqual(SetNav.step(e, from: 0, by: 1), 1)
        XCTAssertEqual(SetNav.step(e, from: 3, by: 1), nil)
    }

    func testInASupersetTheArrowsCrossToThePartner() {
        func ex(_ id: String, _ done: Bool, group: String?) -> Entry {
            var e = Entry(id: id, name: id, mode: "reps", restSec: nil, last: nil, sets: (0..<3).map { _ in row(20, 10, done: done, at: 1) })
            e.group = group
            return e
        }
        let a = ex("a", true, group: "g"), b = ex("b", false, group: "g"), solo = ex("s", false, group: nil)
        XCTAssertEqual(SetNav.cross([a, b], from: SetRef(entry: 1, set: 0), by: -1), SetRef(entry: 0, set: 2))
        XCTAssertEqual(SetNav.cross([a, b], from: SetRef(entry: 0, set: 2), by: 1), SetRef(entry: 1, set: 0))
        XCTAssertEqual(SetNav.cross([a, b], from: SetRef(entry: 0, set: 0), by: -1), nil, "the group's first set")
        XCTAssertEqual(SetNav.cross([a, b], from: SetRef(entry: 1, set: 2), by: 1), nil, "the group's last set")
        XCTAssertEqual(SetNav.cross([a, solo], from: SetRef(entry: 1, set: 0), by: -1), nil, "no superset, no crossing")
        XCTAssertEqual(SetNav.cross([a, b], from: SetRef(entry: 0, set: 0), by: 1), SetRef(entry: 0, set: 1), "inside the exercise nothing changes")
    }

    func testAFixIsTheSameSetDoneAgainLaterWithoutHeartRate() throws {
        let e = Entry(id: "b", name: "Bench", mode: "reps", restSec: nil, last: nil, sets: [row(60, 8, done: true, at: 5000), row(60, 8)])
        let (s, ev) = SetFix.correct(state(e), entry: 0, set: 0, side: nil, to: .init(w: 62.5, r: 7, sec: nil), now: 1000, id: "fix1")
        let event = try XCTUnwrap(ev)
        XCTAssertEqual(event["type"] as? String, "setDone")
        XCTAssertEqual(event["w"] as? Double, 62.5)
        XCTAssertEqual(event["r"] as? Double, 7)
        XCTAssertEqual(event["at"] as? Double, 5001, "later than the set's own tick, also with a clock behind")
        XCTAssertNil(event["hr"], "the phone keeps the set's heart rate")
        XCTAssertNil(event["sec"])
        // only the keys a setDone already has
        let known: Set<String> = ["id", "type", "wid", "exId", "entryIdx", "setIdx", "at", "w", "r", "sec", "side", "hr", "rpe", "rir", "off", "sid"]
        XCTAssertTrue(Set(event.keys).isSubset(of: known))
        XCTAssertEqual(s.workout?.entries[0].sets[0].w, 62.5)
        XCTAssertEqual(s.workout?.entries[0].sets[0].done, true)
        XCTAssertEqual(s.pending[SessionCore.rowKey(sid: nil, entry: 0, exId: "b", set: 0)]?.id, "fix1", "kept until the phone has it")
        XCTAssertNil(event["restEnd"], "a fix starts no rest and moves none")
    }

    func testTheLastSetOfAWorkoutTakesAnEffortWithNoRestAfterIt() throws {
        let e = Entry(id: "b", name: "Bench", mode: "reps", restSec: nil, last: nil, sets: [row(60, 8, done: true, at: 5000)])
        let (s, ev) = SetFix.correct(state(e), entry: 0, set: 0, side: nil, to: .init(w: 60, r: 8, sec: nil),
                                     effort: Effort.Rating(kind: "rir", value: 2), now: 6000, id: "last")
        let event = try XCTUnwrap(ev)
        XCTAssertEqual(event["rir"] as? Double, 2)
        XCTAssertNil(event["rpe"])
        XCTAssertNil(event["restEnd"], "rating the last set starts no rest")
        XCTAssertEqual(s.pending[SessionCore.rowKey(sid: nil, entry: 0, exId: "b", set: 0)]?.id, "last")
    }

    func testASetOpensOnTheEffortTheSnapshotLogged() throws {
        var r = row(60, 8, done: true, at: 5000)
        r.rir = 1.5
        XCTAssertEqual(SetFix.loggedEffort(r, side: nil, kind: "rir"), 1.5)
        XCTAssertNil(SetFix.loggedEffort(r, side: nil, kind: "rpe"), "the other scale is not the profile's")
        XCTAssertNil(SetFix.loggedEffort(r, side: nil, kind: nil))
        XCTAssertNil(SetFix.loggedEffort(row(60, 8, done: true), side: nil, kind: "rir"))
        // per side: that side's own
        var p = row(20, 16, done: true)
        p.rpe = 9
        p.sides = Sides(L: SideRow(w: 20, r: 8, done: true, rpe: 8.5, rir: nil), R: SideRow(w: 20, r: 8, done: true, rpe: 9, rir: nil))
        XCTAssertEqual(SetFix.loggedEffort(p, side: "L", kind: "rpe"), 8.5)
        XCTAssertEqual(SetFix.loggedEffort(p, side: "R", kind: "rpe"), 9)
    }

    func testOnlyAChangedEffortIsSent() {
        XCTAssertNil(SetFix.changedEffort(1.5, logged: 1.5), "opened and saved untouched")
        XCTAssertEqual(SetFix.changedEffort(2, logged: 1.5), 2)
        XCTAssertEqual(SetFix.changedEffort(2, logged: nil), 2)
        XCTAssertNil(SetFix.changedEffort(nil, logged: 1.5), "cleared to the dash: the phone keeps what it has")
        XCTAssertNil(SetFix.changedEffort(nil, logged: nil))
    }

    func testTheSnapshotsEffortDecodesAndOldOnesStillDo() throws {
        let new = try JSONDecoder().decode(SetRow.self, from: Data(#"{"w":60,"r":8,"done":true,"warmup":false,"rir":1.5,"sides":{"L":{"w":1,"r":2,"done":true,"rir":1},"R":{"w":1,"r":2,"done":false}}}"#.utf8))
        XCTAssertEqual(new.rir, 1.5)
        XCTAssertEqual(new.sides?.L.rir, 1)
        XCTAssertNil(new.sides?.R.rir)
        let old = try JSONDecoder().decode(SetRow.self, from: Data(#"{"w":60,"r":8,"done":true,"warmup":false}"#.utf8))
        XCTAssertNil(old.rir)
        XCTAssertNil(old.rpe)
    }

    func testAFixWithAnEffortKeepsItOnTheRowUntilTheSnapshot() throws {
        let e = Entry(id: "b", name: "Bench", mode: "reps", restSec: nil, last: nil, sets: [row(60, 8, done: true, at: 5000)])
        let (s, ev) = SetFix.correct(state(e), entry: 0, set: 0, side: nil, to: .init(w: 60, r: 8, sec: nil),
                                     effort: .init(kind: "rir", value: 1.5), now: 1000, id: "f")
        XCTAssertEqual(try XCTUnwrap(ev)["rir"] as? Double, 1.5)
        XCTAssertEqual(s.workout?.entries[0].sets[0].rir, 1.5)
    }

    func testOnlyALoggedSetCanBeFixedAndNeverCardio() {
        let e = Entry(id: "b", name: "Bench", mode: "reps", restSec: nil, last: nil, sets: [row(60, 8)])
        XCTAssertNil(SetFix.correct(state(e), entry: 0, set: 0, side: nil, to: .init(w: 1, r: 1), now: 1, id: "x").1)
        let bike = Entry(id: "bike", name: "Bike", mode: "cardio", restSec: nil, last: nil, sets: [row(0, 0, done: true, at: 1)])
        XCTAssertNil(SetFix.correct(state(bike), entry: 0, set: 0, side: nil, to: .init(w: 1, r: 1), now: 9, id: "x").1)
    }

    func testAHoldKeepsItsSecondsAndGetsNoWeightItNeverHad() throws {
        let plank = Entry(id: "p", name: "Plank", mode: "time", restSec: nil, last: nil,
                          sets: [SetRow(w: nil, r: nil, sec: 45, done: true, warmup: false, at: 10)])
        let ev = try XCTUnwrap(SetFix.correct(state(plank), entry: 0, set: 0, side: nil, to: .init(w: 0, r: 0, sec: 60), now: 100, id: "h").1)
        XCTAssertEqual(ev["sec"] as? Double, 60)
        XCTAssertNil(ev["w"])
        XCTAssertNil(ev["r"])
    }

    func testOneSideOfAPerSideSet() throws {
        var r0 = row(20, 16, at: 10)
        r0.sides = Sides(L: SideRow(w: 20, r: 8, done: true), R: SideRow(w: 20, r: 8, done: false))
        let e = Entry(id: "s", name: "Split", mode: "reps", restSec: nil, last: nil, sets: [r0])
        let (s, ev) = SetFix.correct(state(e), entry: 0, set: 0, side: "L", to: .init(w: 22.5, r: 7), now: 50, id: "l")
        XCTAssertEqual(try XCTUnwrap(ev)["side"] as? String, "L")
        XCTAssertEqual(s.workout?.entries[0].sets[0].sides?.L.w, 22.5)
        XCTAssertEqual(s.workout?.entries[0].sets[0].r, 15, "the row's reps follow its sides")
        XCTAssertNil(SetFix.correct(state(e), entry: 0, set: 0, side: "R", to: .init(w: 1, r: 1), now: 50, id: "r").1, "the right side is not logged yet")
    }

    func testKeypadTypesNumbersAndKeepsThemSane() {
        var k = Keypad(decimals: 2)
        for key in ["0", "6", "2", ".", "2", "5", "9"] { k.press(key) }
        XCTAssertEqual(k.text, "62.25", "no leading zero, two decimals at most")
        XCTAssertEqual(k.value, 62.25)
        k.press(".")
        XCTAssertEqual(k.text, "62.25", "one point")
        k.back(); k.back(); k.back()
        XCTAssertEqual(k.text, "62")
        k.press(".")
        XCTAssertEqual(k.value, 62, "a trailing point is the whole number")
        XCTAssertTrue(k.fits(0...700))
        XCTAssertFalse(k.fits(0...50))

        var reps = Keypad(decimals: 0)
        reps.press(".")
        XCTAssertEqual(reps.text, "", "no point for reps")
        for key in ["1", "2", "3", "4", "5"] { reps.press(key) }
        XCTAssertEqual(reps.text, "1234", "four digits at most")
        reps.press("x")
        XCTAssertEqual(reps.text, "1234")
        XCTAssertNil(Keypad(decimals: 1).value)
        XCTAssertFalse(Keypad(decimals: 1).fits(0...10), "nothing typed is nothing to save")
        XCTAssertTrue(Keypad(decimals: 1).confirms(0...10), "✓ with nothing typed keeps the number shown")
        XCTAssertTrue(k.confirms(0...700))
        XCTAssertFalse(k.confirms(0...50), "out of range: ✓ waits for a number that fits")

        var lead = Keypad(decimals: 1)
        lead.press(".")
        lead.press("5")
        XCTAssertEqual(lead.text, "0.5")
    }

    func testCrownWheelIsTheWholeGridPlusAnOffGridValue() {
        let kg = CrownWheel.choices(step: 2.5, range: 0...700, current: 62.25)
        XCTAssertEqual(kg.first, 0); XCTAssertEqual(kg.last, 700)
        XCTAssertEqual(kg.count, 282, "281 grid steps and the keypad's 62.25")
        XCTAssertEqual(Array(kg[24...26]), [60, 62.25, 62.5])
        XCTAssertTrue(CrownWheel.choices(step: 0.1, range: 0...10, current: 7.3).contains(7.3), "no float drift off the grid")
        XCTAssertEqual(CrownWheel.choices(step: 1, range: 0...200, current: 8).count, 201)
        XCTAssertEqual(CrownWheel.choices(step: 0, range: 0...10, current: 3), [3])
        let hold = CrownWheel.choices(step: 5, range: 1...3600, current: 45)
        XCTAssertEqual(Array(hold.prefix(3)), [1, 5, 10]); XCTAssertTrue(hold.contains(45)); XCTAssertFalse(hold.contains(46))
        XCTAssertEqual(CrownWheel.choices(step: 1, range: 0...200, current: 201).last, 201, "a synced 201 opens on 201, not on 0")
        XCTAssertEqual(CrownWheel.choices(step: 1e-6, range: 0...700, current: 60), [60], "a bogus phone step builds no giant wheel")
    }

    func testActiveNumbersUsesTheSideUpOnPerSideSets() {
        let plain = row(60, 8)
        XCTAssertEqual(plain.activeNumbers.w, 60)
        XCTAssertEqual(plain.activeNumbers.r, 8)

        var split = row(20, 16)
        split.sides = Sides(L: SideRow(w: 20, r: 8, done: false), R: SideRow(w: 18, r: 7, done: false))
        XCTAssertEqual(split.activeNumbers.w, 20)
        XCTAssertEqual(split.activeNumbers.r, 8)

        split.sides?.L.done = true
        XCTAssertEqual(split.activeNumbers.w, 18)
        XCTAssertEqual(split.activeNumbers.r, 7)
    }

    func testLastTimeKeepsOneLoadAndTheReps() {
        XCTAssertEqual(LastTime.compact("60 kg × 8, 60 kg × 8, 60 kg × 7"), "60 kg × 8, 8, 7")
        XCTAssertEqual(LastTime.compact("135×5, 135×5"), "135×5, 5")
        XCTAssertEqual(LastTime.compact("60 kg × 8, 62.5 kg × 6"), "60 kg × 8, 62.5 kg × 6") // mixed loads as sent
        XCTAssertEqual(LastTime.compact("60 kg × 8"), "60 kg × 8")
        XCTAssertEqual(LastTime.compact("30 s, 30 s"), "30 s, 30 s") // no ×: as sent
        // review 2026-11-12: drops, failure, bursts stay as sent
        XCTAssertEqual(LastTime.compact("100×8 ↘ 80×6, 100×8 ↘ 80×5"), "100×8 ↘ 80×6, 100×8 ↘ 80×5")
        XCTAssertEqual(LastTime.compact("60×8 F, 60×8"), "60×8 F, 60×8")
        XCTAssertEqual(LastTime.compact("L 20×8 · R 20×8, L 20×8 · R 20×7"), "L 20×8 · R 20×8, L 20×8 · R 20×7")   // two sides as sent
        XCTAssertEqual(LastTime.compact("60×10+4+2, 60×10+4+2"), "60×10+4+2, 60×10+4+2")
    }
}
