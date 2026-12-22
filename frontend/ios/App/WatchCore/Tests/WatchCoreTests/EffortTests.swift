import XCTest
@testable import WatchCore

/// RPE / RIR on the watch: the crown's notches, the event, the phone's colour bands.
final class EffortTests: XCTestCase {
    func testTheCrownGoesFromNotRatedThroughTheScaleEasyToHard() {
        XCTAssertNil(Effort.value("rpe", at: 0), "position 0 is not rated")
        XCTAssertEqual(Effort.value("rpe", at: 1), 6)
        XCTAssertEqual(Effort.value("rpe", at: 2), 6.5)
        XCTAssertEqual(Effort.value("rpe", at: 9), 10)
        XCTAssertEqual(Effort.value("rpe", at: 40), 10, "past the end it stays at the top")
        XCTAssertEqual(Effort.value("rir", at: 1), 5, "RIR starts easy too")
        XCTAssertEqual(Effort.value("rir", at: 6), 0)
        XCTAssertNil(Effort.value("none", at: 3))
    }

    func testAValueFindsItsNotchBack() {
        XCTAssertEqual(Effort.position("rpe", of: nil), 0)
        XCTAssertEqual(Effort.position("rpe", of: 8), 5)
        XCTAssertEqual(Effort.position("rpe", of: 8.4), 6, "the nearest notch, 8.5")
        XCTAssertEqual(Effort.position("rir", of: 2), 4)
        XCTAssertEqual(Effort.position("rir", of: 9), 1, "a phone value above the watch's RIR 5 lands on 5")
        for k in ["rpe", "rir"] {
            XCTAssertEqual(Effort.value(k, at: Effort.position(k, of: Effort.start(k))), Effort.start(k))
        }
    }

    func testTheRatingGoesOutOnTheTickAndOnlyWhenThereIsOne() {
        let set = SetRow(w: 60, r: 8, sec: nil, done: false, warmup: false, at: nil)
        var s = SessionState()
        s.workout = ActiveWorkout(id: "w1", name: "Push", unit: "kg", cur: 0, restSec: 90, rest: nil,
                                  entries: [Entry(id: "0025", name: "Bench Press", mode: "reps", restSec: nil, last: nil, sets: [set, set])])
        let (_, rated) = SessionCore.tick(s, entry: 0, set: 0, w: 60, r: 8, at: 1, id: "e1", effort: Effort.Rating(kind: "rpe", value: 8.5))
        XCTAssertEqual(rated?["rpe"] as? Double, 8.5)
        XCTAssertNil(rated?["rir"])
        let (_, plain) = SessionCore.tick(s, entry: 0, set: 1, w: 60, r: 8, at: 2, id: "e2")
        XCTAssertNil(plain?["rpe"])
        XCTAssertNil(plain?["rir"])
        let (_, odd) = SessionCore.tick(s, entry: 0, set: 1, w: 60, r: 8, at: 2, id: "e3", effort: Effort.Rating(kind: "x", value: 3))
        XCTAssertNil(odd?["x"], "a scale the phone does not know is not sent")
    }

    // #1603: the phone sends what a logged set was rated; the watch keeps its own rating until it does.
    func testALoggedSetsRatingIsReadPerScaleAndSide() throws {
        let json = #"{"id":"a","name":"A","mode":"reps","sets":[{"done":true,"warmup":false,"w":60,"r":8,"rir":0},"# +
            #"{"done":true,"warmup":false,"sides":{"L":{"w":20,"r":8,"done":true,"rpe":9},"R":{"w":20,"r":8,"done":true}}},{"done":true,"warmup":false}]}"#
        let sets = try JSONDecoder().decode(Entry.self, from: Data(json.utf8)).sets
        XCTAssertEqual(sets[0].rating("rir"), 0)
        XCTAssertNil(sets[0].rating("rpe"), "never turned into the other scale")
        XCTAssertEqual(sets[1].rating("rpe", side: "L"), 9)
        XCTAssertNil(sets[1].rating("rpe", side: "R"))
        XCTAssertNil(sets[2].rating("rir"), "an older phone says nothing")
    }

    func testARatingGivenHereStaysOnTheSetUntilThePhoneSendsIt() {
        let phoneRow = SetRow(w: 60, r: 8, sec: nil, done: false, warmup: false, at: nil)
        func snap(_ row: SetRow) -> Snapshot {
            Snapshot(v: 1, active: ActiveWorkout(id: "w1", name: "Push", unit: "kg", cur: 0, restSec: 90, rest: nil,
                                                 entries: [Entry(id: "b", name: "Bench", mode: "reps", restSec: nil, last: nil, sets: [row])]))
        }
        var s = SessionCore.applySnapshot(SessionState(), snap(phoneRow))
        s = SessionCore.tick(s, entry: 0, set: 0, w: 60, r: 8, at: 1000, id: "e1").0
        s = SessionCore.tick(s, entry: 0, set: 0, w: 60, r: 8, at: 2000, id: "e2", effort: Effort.Rating(kind: "rir", value: 2)).0
        XCTAssertEqual(s.workout?.entries[0].sets[0].rir, 2)
        // the weight put right after it: the rating is not lost, and not sent again
        let (fixed, ev) = SessionCore.tick(s, entry: 0, set: 0, w: 62.5, r: 8, at: 3000, id: "e3")
        XCTAssertNil(ev?["rir"])
        s = SessionCore.applySnapshot(fixed, snap(phoneRow))
        XCTAssertEqual(s.workout?.entries[0].sets[0].rir, 2, "a snapshot from before the phone had it")
        // the phone has it all, and its own rating counts from then on
        s = SessionCore.applySnapshot(s, snap(SetRow(w: 62.5, r: 8, sec: nil, done: true, warmup: false, at: 4000, rir: 1)))
        XCTAssertTrue(s.pending.isEmpty)
        XCTAssertEqual(s.workout?.entries[0].sets[0].rir, 1)
    }

    func testATapOnTheEffortOfASetBeingFixedGoesRoundFromTheOneLogged() {
        func walk(_ kind: String, _ logged: Double?) -> [Double?] {
            var out: [Double?] = [], v: Double? = nil
            repeat { v = Effort.next(kind, picked: v, logged: logged); out.append(v) } while v != nil && out.count < 9
            return out
        }
        XCTAssertEqual(walk("rir", nil), [0, 1, 2, 3, 4, nil])
        XCTAssertEqual(walk("rir", 2), [3, 4, 0, 1, nil], "back at the one logged: nothing changed")
        XCTAssertEqual(walk("rpe", 8.5), [10, 9, 8, 7, 6, nil], "a half point the chips do not have")
    }

    // #1582: "how many reps were left" makes no sense after a hold; RPE does.
    func testAHoldIsNotAskedForRepsInReserve() {
        let row = SetRow(w: 60, r: 8, sec: 45, done: true, warmup: false, at: 1)
        var warm = row
        warm.warmup = true
        func entry(_ mode: String) -> Entry { Entry(id: mode, name: mode, mode: mode, restSec: nil, last: nil, sets: [row, warm]) }
        var s = SessionState()
        s.workout = ActiveWorkout(id: "w1", name: "Core", unit: "kg", cur: 0, restSec: 90, rest: nil,
                                  entries: [entry("reps"), entry("time"), entry("cardio")])
        s.settings.effort = "rir"
        XCTAssertEqual((0...2).map { Effort.canRate(s, SetRef(entry: $0, set: 0)) }, [true, false, false])
        s.settings.effort = "rpe"
        XCTAssertEqual((0...2).map { Effort.canRate(s, SetRef(entry: $0, set: 0)) }, [true, true, false])
        XCTAssertFalse(Effort.canRate(s, SetRef(entry: 0, set: 1)), "a warm-up is not rated")
        XCTAssertFalse(Effort.canRate(s, SetRef(entry: 0, set: 9)), "a set that is gone")
        XCTAssertFalse(Effort.canRate(s, nil))
        s.settings.effort = nil
        XCTAssertFalse(Effort.canRate(s, SetRef(entry: 0, set: 0)))
    }

    func testColoursFollowThePhonesBandsInEitherScale() {
        XCTAssertEqual(Effort.band("rir", 0), 0)
        XCTAssertEqual(Effort.band("rpe", 10), 0, "RPE 10 is RIR 0")
        XCTAssertEqual(Effort.band("rpe", 8), Effort.band("rir", 2))
        XCTAssertEqual(Effort.band("rir", 5), 5)
    }

    func testTheProfilesScaleArrivesInTheSettings() throws {
        let snap = try JSONDecoder().decode(Snapshot.self, from: Data(#"{"v":1,"settings":{"effort":"rir"}}"#.utf8))
        XCTAssertEqual(snap.settings?.effort, "rir")
        let old = try JSONDecoder().decode(Snapshot.self, from: Data(#"{"v":1,"settings":{}}"#.utf8))
        XCTAssertNil(old.settings?.effort)
    }
}
