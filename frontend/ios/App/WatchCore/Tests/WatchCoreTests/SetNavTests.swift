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

    func testRatingAPerSideSetRatesBothSidesDone() throws {
        // #1929: Left goes straight to Right with no rest, so the chips on the rest after Right rate both.
        var r0 = row(20, 16, at: 10)
        r0.sides = Sides(L: SideRow(w: 20, r: 8, done: true), R: SideRow(w: 22.5, r: 7, done: true))
        let e = Entry(id: "t", name: "Single-arm pushdown", mode: "reps", restSec: nil, last: nil, sets: [r0])
        var n = 0
        let (s, evs) = SetFix.rate(state(e), entry: 0, set: 0, side: "R", effort: Effort.Rating(kind: "rir", value: 2),
                                   now: 50, id: { n += 1; return "e\(n)" })
        XCTAssertEqual(evs.map { $0["side"] as? String }, ["L", "R"])
        XCTAssertEqual(evs.map { $0["rir"] as? Double }, [2, 2])
        XCTAssertEqual(evs.map { $0["id"] as? String }, ["e1", "e2"], "each fix its own event")
        XCTAssertEqual(evs[0]["w"] as? Double, 20, "each side keeps its own numbers")
        XCTAssertEqual(evs[1]["w"] as? Double, 22.5)
        XCTAssertEqual(s.workout?.entries[0].sets[0].sides?.R.r, 7)
    }

    func testRatingStopsAtSidesNotDoneAndPlainSets() throws {
        var r0 = row(20, 8, at: 10)
        r0.sides = Sides(L: SideRow(w: 20, r: 8, done: true), R: SideRow(w: 20, r: 8, done: false))
        let half = Entry(id: "t", name: "Split", mode: "reps", restSec: nil, last: nil, sets: [r0])
        let one = SetFix.rate(state(half), entry: 0, set: 0, side: "L", effort: Effort.Rating(kind: "rpe", value: 8), now: 50, id: { "x" }).1
        XCTAssertEqual(one.map { $0["side"] as? String }, ["L"], "the side not done yet is not rated")
        XCTAssertEqual(one.first?["rpe"] as? Double, 8)

        let plain = Entry(id: "b", name: "Bench", mode: "reps", restSec: nil, last: nil, sets: [row(80, 5, done: true, at: 10)])
        let evs = SetFix.rate(state(plain), entry: 0, set: 0, side: nil, effort: Effort.Rating(kind: "rir", value: 1), now: 50, id: { "p" }).1
        XCTAssertEqual(evs.count, 1)
        XCTAssertNil(evs[0]["side"])

        let open = Entry(id: "b", name: "Bench", mode: "reps", restSec: nil, last: nil, sets: [row(80, 5)])
        XCTAssertTrue(SetFix.rate(state(open), entry: 0, set: 0, side: nil, effort: Effort.Rating(kind: "rir", value: 1), now: 50, id: { "o" }).1.isEmpty)
        XCTAssertTrue(SetFix.rate(state(open), entry: 3, set: 0, side: nil, effort: Effort.Rating(kind: "rir", value: 1), now: 50, id: { "o" }).1.isEmpty)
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

    /// #2142: the page heights and bottom strips of the four cases CI takes pictures of.
    func testLastTimeHasAPlaceOnEveryCase() {
        for (height, strip) in [(124.5, 25.0), (135.5, 27.0), (149.0, 33.0), (150.5, 36.0)] {
            XCTAssertTrue(SetFit.lastUnderButton(height: height, strip: strip, crowded: false), "\(height)")
        }
        // A partner or a tag under the name on the small ones: beside it instead, never dropped.
        XCTAssertFalse(SetFit.lastUnderButton(height: 124.5, strip: 25, crowded: true))
        XCTAssertTrue(SetFit.lastUnderButton(height: 150.5, strip: 36, crowded: true))
        XCTAssertFalse(SetFit.lastUnderButton(height: 150, strip: 10, crowded: false), "no strip to stand in")
    }

    /// The boxes keep off the button on a 40 mm per-side set; every other page stays as it was.
    func testTheLowestPageKeepsAirOverTheButton() {
        XCTAssertEqual(SetFit.clearance(height: 124.5, crowded: true), 3)
        XCTAssertEqual(SetFit.clearance(height: 124.5, crowded: false), 0)
        for height in [135.5, 149, 150.5] { XCTAssertEqual(SetFit.clearance(height: height, crowded: true), 0, "\(height)") }
    }

    /// #1557: an optional field, missing from an older phone and from a phone with the switch off.
    func testCrownTapIsOptional() throws {
        let old = try JSONDecoder().decode(WatchSettings.self, from: Data(#"{"crown":"reps"}"#.utf8))
        XCTAssertNil(old.crownTap)
        let on = try JSONDecoder().decode(WatchSettings.self, from: Data(#"{"crown":"reps","crownTap":true}"#.utf8))
        XCTAssertEqual(on.crownTap, true)
    }
}
