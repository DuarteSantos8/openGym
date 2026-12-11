import XCTest
@testable import WatchCore

/// The phone's circuit clock (HIIT intervals) in the snapshot: `active.circuit`, the step the
/// interval screen shows (lib/watch-sync.js watchCircuit, docs/WATCH_SYNC.md).
final class CircuitStepTests: XCTestCase {
    private func snapshot(_ circuit: String?) throws -> Snapshot {
        let c = circuit.map { ",\"circuit\":\($0)" } ?? ""
        let json = """
        {"v":1,"unit":"kg","restSec":90,"ready":null,"now":1000,"active":{"id":"w1","name":"Day C","unit":"kg","cur":0,"restSec":90,"rest":{"endsAt":95000,"total":70},"restAt":25000\(c),"entries":[{"id":"3893","name":"Assault Bike Run","mode":"time","restSec":null,"sets":[{"sec":15,"done":true,"warmup":false},{"sec":15,"done":false,"warmup":false}]}]}}
        """
        return try JSONDecoder().decode(Snapshot.self, from: Data(json.utf8))
    }

    func testAWorkStepWithItsRoundAndTheRestAfterIt() throws {
        let snap = try snapshot("{\"s\":3,\"k\":\"work\",\"mode\":\"intervals\",\"i\":0,\"r\":2,\"n\":5,\"sec\":15,\"rest\":70,\"endsAt\":110000,\"total\":15}")
        let c = try XCTUnwrap(snap.active?.circuit)
        XCTAssertEqual(c.s, 3)
        XCTAssertEqual(c.k, "work")
        XCTAssertEqual(c.mode, "intervals")
        XCTAssertEqual(c.i, 0)
        XCTAssertEqual(c.r, 2)
        XCTAssertEqual(c.n, 5)
        XCTAssertEqual(c.sec, 15)
        XCTAssertEqual(c.rest, 70)
        XCTAssertNil(c.last)
        XCTAssertEqual(c.endsAt, 110000)
        XCTAssertEqual(c.total, 15)
        XCTAssertNil(c.paused)
    }

    func testAPausedRestAndAnOpenStationWithoutAClock() throws {
        let paused = try XCTUnwrap(snapshot("{\"s\":4,\"k\":\"rest\",\"i\":0,\"r\":3,\"n\":5,\"sec\":15,\"endsAt\":180000,\"total\":70,\"paused\":true,\"left\":42}").active?.circuit)
        XCTAssertEqual(paused.paused, true)
        XCTAssertEqual(paused.left, 42)
        let open = try XCTUnwrap(snapshot("{\"s\":1,\"k\":\"work\",\"mode\":\"circuit\",\"i\":0,\"r\":1,\"n\":3,\"sec\":0,\"last\":true}").active?.circuit)
        XCTAssertNil(open.endsAt)
        XCTAssertEqual(open.last, true)
    }

    func testAnOlderPhoneSendsNoneAndTheWorkoutStillReads() throws {
        let snap = try snapshot(nil)
        XCTAssertNotNil(snap.active)
        XCTAssertNil(snap.active?.circuit)
    }

    func testTheWorkoutTheWatchKeepsCarriesTheStepAndLosesItWhenTheClockStops() throws {
        var s = SessionState()
        s = SessionCore.applySnapshot(s, try snapshot("{\"s\":2,\"k\":\"rest\",\"i\":0,\"r\":2,\"n\":5,\"sec\":15,\"endsAt\":95000,\"total\":70}"))
        XCTAssertEqual(s.workout?.circuit?.k, "rest")
        s = SessionCore.applySnapshot(s, try snapshot(nil))
        XCTAssertNil(s.workout?.circuit, "the run ended on the phone: the set page is back")
    }

    /// The groups the phone's clock runs (`active.clocks`): the ready page for their exercises
    /// while no clock runs, and never a hold of the watch's own for them.
    func testTheGroupsTheClockRunsGiveTheReadyPage() throws {
        let json = """
        {"v":1,"unit":"kg","active":{"id":"w1","name":"Day C","unit":"kg","cur":1,"restSec":90,"clocks":[{"at":[1],"mode":"intervals","title":"Intervals","plan":"0:15 on, 1:10 off × 5","time":"6:05 on the clock"}],"entries":[{"id":"0042","name":"Squat","mode":"reps","restSec":300,"sets":[{"w":50,"r":6,"done":false,"warmup":false}]},{"id":"3893","name":"Assault Bike Run","mode":"time","restSec":null,"sets":[{"sec":15,"done":false,"warmup":false}]}]}}
        """
        let w = try XCTUnwrap(JSONDecoder().decode(Snapshot.self, from: Data(json.utf8)).active)
        XCTAssertEqual(w.clocks?.first?.plan, "0:15 on, 1:10 off × 5")
        XCTAssertEqual(w.clockPlan(for: 1)?.title, "Intervals")
        XCTAssertEqual(w.clockPlan(for: 1)?.time, "6:05 on the clock")
        XCTAssertNil(w.clockPlan(for: 0), "the squat is a set as ever")
        XCTAssertTrue(w.onClock(1))
        XCTAssertFalse(w.onClock(0))
        var running = w
        running.circuit = CircuitStep(s: 0, k: "prep", i: 1, r: 1)
        XCTAssertNil(running.clockPlan(for: 1), "the clock runs: the interval screen, not the ready page")
        XCTAssertTrue(running.onClock(1))
        // An older phone: none, and the exercise is a hold as before.
        let old = try XCTUnwrap(JSONDecoder().decode(Snapshot.self, from: Data(json.replacingOccurrences(of: #""clocks":[{"at":[1],"mode":"intervals","title":"Intervals","plan":"0:15 on, 1:10 off × 5","time":"6:05 on the clock"}],"#, with: "").utf8)).active)
        XCTAssertNil(old.clocks)
        XCTAssertNil(old.clockPlan(for: 1))
        XCTAssertFalse(old.onClock(1))
    }

    /// Done where the phone ends the work with Done (an open station, an AMRAP's or EMOM's work
    /// under its clock); a fixed interval and a rest have Skip alone. The run comes with the step.
    func testDoneWhereThePhoneEndsTheWorkWithIt() throws {
        let json = #"{"s":3,"run":123456,"k":"work","mode":"amrap","i":1,"r":1,"sec":0,"endsAt":1000,"total":600}"#
        let amrap = try JSONDecoder().decode(CircuitStep.self, from: Data(json.utf8))
        XCTAssertEqual(amrap.run, 123456)
        XCTAssertTrue(amrap.offersDone)
        XCTAssertTrue(CircuitStep(s: 1, k: "work", mode: "emom", i: 0, r: 1, endsAt: 1000).offersDone)
        XCTAssertTrue(CircuitStep(s: 1, k: "work", mode: "circuit", i: 0, r: 1).offersDone, "a station without a clock")
        XCTAssertFalse(CircuitStep(s: 1, k: "work", mode: "intervals", i: 0, r: 1, endsAt: 1000).offersDone)
        XCTAssertFalse(CircuitStep(s: 2, k: "rest", mode: "amrap", i: 0, r: 1, endsAt: 1000).offersDone)
    }

    /// The wrist hears a work end: on to its rest or the next work, an EMOM minute finished early,
    /// the last interval as its time ran out; never a stop part-way or the same step again.
    func testAWorkEndIsHeardHoweverTheClockMovesOn() throws {
        let work = CircuitStep(s: 3, run: 7, k: "work", mode: "intervals", i: 1, r: 2, endsAt: 100_000)
        XCTAssertTrue(CircuitStep.workEnded(was: work, now: CircuitStep(s: 4, run: 7, k: "rest", i: 1, r: 3), nowMs: 0, off: 0))
        XCTAssertTrue(CircuitStep.workEnded(was: work, now: CircuitStep(s: 4, run: 7, k: "work", i: 0, r: 2), nowMs: 0, off: 0), "straight on to the next work")
        var split = work; split.k = "rest"
        XCTAssertTrue(CircuitStep.workEnded(was: work, now: split, nowMs: 0, off: 0), "an EMOM minute finished early")
        XCTAssertFalse(CircuitStep.workEnded(was: work, now: work, nowMs: 0, off: 0), "the same step again")
        XCTAssertTrue(CircuitStep.workEnded(was: work, now: nil, nowMs: 100_200, off: 0), "the last interval, its time up")
        XCTAssertFalse(CircuitStep.workEnded(was: work, now: nil, nowMs: 60_000, off: 0), "stopped part-way")
        XCTAssertFalse(CircuitStep.workEnded(was: work, now: nil, nowMs: 100_200, off: 0, phoneNow: 60_000), "stopped part-way, said late")
        XCTAssertTrue(CircuitStep.workEnded(was: work, now: nil, nowMs: 130_000, off: 0, phoneNow: 100_100), "its time up, said late")
        XCTAssertFalse(CircuitStep.workEnded(was: CircuitStep(s: 2, k: "rest", i: 1, r: 2), now: work, nowMs: 0, off: 0))
        let json = #"{"s":1,"k":"work","mode":"amrap","i":0,"r":1,"reps":12}"#
        XCTAssertEqual(try JSONDecoder().decode(CircuitStep.self, from: Data(json.utf8)).reps, 12)
    }
}
