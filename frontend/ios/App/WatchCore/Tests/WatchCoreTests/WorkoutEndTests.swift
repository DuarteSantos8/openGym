import XCTest
@testable import WatchCore

/// How a workout ends, from either side (1.4.8): each case converges whatever arrives late. The same
/// cases run against the real page in src/lib/watch-sync.sim3.test.js.
final class WorkoutEndTests: XCTestCase {
    func workout(_ id: String, kept: [String]? = nil) -> ActiveWorkout {
        var w = ActiveWorkout(id: id, name: "Legs", unit: "kg", cur: 0, restSec: 90, rest: nil,
                              entries: [Entry(id: "sq", name: "Squat", mode: "reps", restSec: nil, last: nil,
                                              sets: [SetRow(w: 100, r: 5, sec: nil, done: false, warmup: false)])])
        w.kept = kept
        return w
    }

    func snap(_ w: ActiveWorkout?, acked: [String]? = nil) -> Snapshot {
        Snapshot(v: 1, unit: "kg", restSec: 90, active: w, ready: nil, settings: nil, acked: acked)
    }

    func running(_ id: String) -> SessionState { SessionCore.applySnapshot(SessionState(), snap(workout(id))) }

    func testAFinishThePhoneDidNotFollowBringsTheWorkoutBack() {
        let (ended, event) = SessionCore.finish(running("w1"), at: 1000, id: "f1", idle: true)
        XCTAssertEqual(event?["id"] as? String, "f1")
        XCTAssertNil(ended.workout)
        // A snapshot from before the phone heard: still over here.
        XCTAssertNil(SessionCore.applySnapshot(ended, snap(workout("w1"))).workout)
        // The phone has that Finish and runs the workout on.
        let back = SessionCore.applySnapshot(ended, snap(workout("w1", kept: ["f1"]), acked: ["f1"]))
        XCTAssertEqual(back.workout?.id, "w1")
        XCTAssertFalse(back.finishedHere.contains("w1"))
    }

    func testASecondFinishAfterReopenIsNotUndoneByTheFirstOne() {
        var s = SessionCore.finish(running("w1"), at: 1000, id: "f1").0
        s = SessionCore.applySnapshot(s, snap(workout("w1", kept: ["f1"])))
        s = SessionCore.finish(s, at: 2000, id: "f2").0
        // The phone has not heard of f2 yet: its snapshot still names only f1.
        s = SessionCore.applySnapshot(s, snap(workout("w1", kept: ["f1"])))
        XCTAssertNil(s.workout)
        s = SessionCore.applySnapshot(s, snap(nil, acked: ["f1", "f2"]))
        XCTAssertNil(s.workout)
        XCTAssertEqual(s.finishedHere, ["w1"])
    }

    func testAnotherWatchsFinishSaysNothingAboutThisOnes() {
        let s = SessionCore.finish(running("w1"), at: 1000, id: "mine").0
        XCTAssertNil(SessionCore.applySnapshot(s, snap(workout("w1", kept: ["other"]))).workout)
    }

    func testOnlyTheEndsOfTheRememberedWorkoutsAreKept() {
        var s = SessionState()
        for i in 1...7 {
            s = SessionCore.applySnapshot(s, snap(workout("w\(i)")))
            s = SessionCore.finish(s, at: Double(i), id: "f\(i)").0
        }
        XCTAssertEqual(s.finishedHere, ["w3", "w4", "w5", "w6", "w7"])
        XCTAssertEqual(s.endIds, ["w3": "f3", "w4": "f4", "w5": "f5", "w6": "f6", "w7": "f7"])
    }

    func testTheNewFieldsAreOptionalBothWays() throws {
        let old = #"{"finishedHere":["w1"],"pending":{},"entryIndex":0,"unit":"kg","restSec":90,"settings":{}}"#
        let s = try JSONDecoder().decode(SessionState.self, from: Data(old.utf8))
        XCTAssertNil(s.endIds)
        XCTAssertNil(SessionCore.applySnapshot(s, snap(workout("w1", kept: ["f1"]))).workout, "a Finish from an older build stays one")
        let json = #"{"v":1,"active":{"id":"w","name":"A","unit":"kg","cur":0,"restSec":90,"kept":["f"],"entries":[]}}"#
        XCTAssertEqual(try JSONDecoder().decode(Snapshot.self, from: Data(json.utf8)).active?.kept, ["f"])
    }

    func testTheStartNamedAloneEndsAWorkoutThePhoneHasFinished() {
        let ready = ReadySession(routineIds: ["r"], name: "Legs", entries: workout("x").entries)
        let s = SessionCore.start(SessionState(), ready, wid: "watch-1", at: 1000, id: "s1").0
        XCTAssertEqual(SessionCore.applySnapshot(s, snap(nil, acked: ["e88", "e89"])).workout?.id, "watch-1", "the phone may not have it yet")
        XCTAssertNil(SessionCore.applySnapshot(s, snap(nil, acked: ["s1", "e88", "e89"])).workout)
    }

    func testAnOlderKeptContextIsSkippedAtLaunch() {
        XCTAssertFalse(SnapshotOrder.acceptStored(1000, saved: 1001), "the workout ended by message since")
        XCTAssertTrue(SnapshotOrder.acceptStored(1001, saved: 1001), "the same one again")
        XCTAssertTrue(SnapshotOrder.acceptStored(1002, saved: 1001), "came while the app was closed")
        XCTAssertTrue(SnapshotOrder.acceptStored(1000, saved: nil), "nothing remembered")
        XCTAssertTrue(SnapshotOrder.acceptStored(nil, saved: 1001), "an older phone app without stamps")
        XCTAssertTrue(SnapshotOrder.acceptStored(1000, saved: 1000 + SnapshotOrder.clockJump + 1), "a clock that went back")
    }

    func testTheLastEventsGoWithTheSystemInOrder() throws {
        var o = Outbox()
        for id in ["a", "b", "f"] { o = try XCTUnwrap(OutboxCore.add(o, ["id": id, "type": id == "f" ? "finish" : "setDone"])).0 }
        o = OutboxCore.sent(o, ["a", "b", "f"], now: 1000)
        XCTAssertEqual(OutboxCore.last(o).map { $0.id }, ["a", "b", "f"], "sent is not stored")
        o = OutboxCore.delivered(o, ["a"])
        XCTAssertEqual(OutboxCore.last(o).map { $0.id }, ["b", "f"])
    }
}
