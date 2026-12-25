import XCTest
@testable import WatchCore

/// The watch's session against the sync cases (SessionCore's header lists them).
final class SessionCoreTests: XCTestCase {
    func row(_ w: Double, _ r: Double, done: Bool = false, at: Double? = nil) -> SetRow {
        SetRow(w: w, r: r, sec: nil, done: done, warmup: false, at: at)
    }

    func workout(_ id: String, sets: [SetRow], cur: Int = 0) -> ActiveWorkout {
        ActiveWorkout(id: id, name: "Push", unit: "kg", cur: cur, restSec: 90, rest: nil,
                      entries: [Entry(id: "0025", name: "Bench Press", mode: "reps", restSec: nil, last: nil, sets: sets),
                                Entry(id: "0426", name: "Overhead Press", mode: "reps", restSec: nil, last: nil, sets: [row(40, 8)])])
    }

    func snap(_ w: ActiveWorkout?) -> Snapshot { Snapshot(v: 1, unit: "kg", restSec: 90, active: w, ready: nil, settings: nil) }

    func testPicksUpAWorkoutRunningOnThePhoneWhenFirstOpened() {
        let s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [row(60, 8, done: true, at: 1), row(60, 8)], cur: 1)))
        XCTAssertEqual(s.workout?.id, "p1")
        XCTAssertEqual(s.entryIndex, 1)
        XCTAssertEqual(SessionCore.setIndex(s, entry: 0), 1)
    }

    // Discord, Vam4L: sets logged on the phone only, the watch stayed on the first exercise.
    func testFollowsThePhoneToTheNextExerciseOfTheSameWorkout() {
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [row(60, 8), row(60, 8)])))
        XCTAssertEqual(s.entryIndex, 0)
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [row(60, 8, done: true, at: 1), row(60, 8, done: true, at: 2)], cur: 1)))
        XCTAssertEqual(s.entryIndex, 1)
    }

    func testAPageOpenedOnTheWatchStaysWhileThePhoneStaysPut() {
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [row(60, 8), row(60, 8)])))
        s.entryIndex = 1                                    // swiped on the wrist; the phone still says 0
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [row(60, 8, done: true, at: 1), row(60, 8)])))
        XCTAssertEqual(s.entryIndex, 1)
    }

    func testAMoveMissedWhileATickWasPendingIsMadeOnceItIsThrough() {
        let rows = [row(60, 8), row(60, 8)]
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: rows)))
        s = SessionCore.tick(s, entry: 0, set: 0, w: 60, r: 8, at: 5, id: "e1").0
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: rows, cur: 1)))
        XCTAssertEqual(s.entryIndex, 0)
        var acked = snap(workout("p1", sets: rows, cur: 1))
        acked.acked = ["e1"]
        XCTAssertEqual(SessionCore.applySnapshot(s, acked).entryIndex, 1)
        // another page opened on the wrist meanwhile (here the end page) stays
        s.entryIndex = 2
        XCTAssertEqual(SessionCore.applySnapshot(s, acked).entryIndex, 2)
    }

    func testATickStaysUntilTheSnapshotShowsItAndTheLaterTickWins() {
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [row(60, 8), row(60, 8)])))
        let (t, event) = SessionCore.tick(s, entry: 0, set: 0, w: 62.5, r: 7, at: 1000, id: "e1")
        s = t
        XCTAssertEqual(event?["type"] as? String, "setDone")
        XCTAssertEqual(event?["wid"] as? String, "p1")
        // an older snapshot, sent before the phone applied the tick: the tick stays
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [row(60, 8), row(60, 8)])))
        XCTAssertEqual(s.workout?.entries[0].sets[0], row(62.5, 7, done: true, at: 1000))
        XCTAssertNotNil(s.pending["e0:0025#0"])
        // the phone changed that set itself earlier: the watch's later tick still wins
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [row(55, 5, done: true, at: 500), row(60, 8)])))
        XCTAssertEqual(s.workout?.entries[0].sets[0].w, 62.5)
        // the phone has applied it: confirmed, no longer pending
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [row(62.5, 7, done: true, at: 1000), row(60, 8)])))
        XCTAssertNil(s.pending["e0:0025#0"])
        // a later change on the phone wins over the watch's tick
        s = SessionCore.tick(s, entry: 0, set: 1, w: 60, r: 8, at: 2000, id: "e2").0
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [row(62.5, 7, done: true, at: 1000), row(65, 6, done: true, at: 3000)])))
        XCTAssertEqual(s.workout?.entries[0].sets[1].w, 65)
        XCTAssertNil(s.pending["e0:0025#1"])
    }

    func testRelaunchRestoresTheSessionWithItsUnconfirmedTicks() throws {
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [row(60, 8), row(60, 8)])))
        s = SessionCore.tick(s, entry: 0, set: 0, w: 60, r: 8, at: 1000, id: "e1").0
        let saved = try JSONEncoder().encode(s)
        var back = try JSONDecoder().decode(SessionState.self, from: saved)
        XCTAssertEqual(back, s)
        // the latest context is the old snapshot: the tick survives
        back = SessionCore.applySnapshot(back, snap(workout("p1", sets: [row(60, 8), row(60, 8)])))
        XCTAssertTrue(back.workout?.entries[0].sets[0].done ?? false)
    }

    func testFinishedOnTheWatchStaysFinishedThoughThePhoneHasNotHeard() {
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [row(60, 8)])))
        let (f, event) = SessionCore.finish(s, at: 5000, id: "f1")
        s = f
        XCTAssertEqual(event?["type"] as? String, "finish")
        XCTAssertNil(s.workout)
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [row(60, 8)])))
        XCTAssertNil(s.workout, "a snapshot from before the phone applied the finish does not bring it back")
        s = SessionCore.applySnapshot(s, snap(workout("p2", sets: [row(60, 8)])))
        XCTAssertEqual(s.workout?.id, "p2", "the next workout does show")
    }

    func testDiscardedOnTheWatchTellsThePhoneAndStaysGone() {
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [row(60, 8)])))
        let (d, event) = SessionCore.finish(s, at: 5000, id: "d1", discard: true)
        s = d
        XCTAssertEqual(event?["type"] as? String, "discard")
        XCTAssertEqual(event?["wid"] as? String, "p1")
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [row(60, 8)])))
        XCTAssertNil(s.workout, "a snapshot from before the phone dropped it does not bring it back")
    }

    func testFinishedOnThePhoneEndsItHere() {
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [row(60, 8)])))
        s = SessionCore.applySnapshot(s, snap(nil))
        XCTAssertNil(s.workout)
        XCTAssertTrue(s.pending.isEmpty)
    }

    func testStartedOnTheWatchStaysUntilThePhoneHasIt() {
        let ready = ReadySession(routineIds: ["r1"], name: "Push", entries: workout("x", sets: [row(60, 8)]).entries)
        var (s, event) = SessionCore.start(SessionState(), ready, wid: "watch-1", at: 100, id: "s1")
        XCTAssertEqual(event["type"] as? String, "start")
        XCTAssertEqual(event["wid"] as? String, "watch-1")
        s = SessionCore.tick(s, entry: 0, set: 0, w: 60, r: 8, at: 200, id: "e1").0
        s = SessionCore.applySnapshot(s, snap(nil))
        XCTAssertEqual(s.workout?.id, "watch-1", "the phone has not heard of it yet")
        s = SessionCore.applySnapshot(s, snap(workout("phone-other", sets: [row(1, 1)])))
        XCTAssertEqual(s.workout?.id, "watch-1", "another workout on the phone does not replace it")
        s = SessionCore.applySnapshot(s, snap(workout("watch-1", sets: [row(60, 8), row(40, 8)])))
        XCTAssertNil(s.startedHere, "the phone runs it now")
        XCTAssertTrue(s.workout?.entries[0].sets[0].done ?? false, "with the tick made before it heard")
    }

    /// #799: a run planned on the phone is a run in Apple Health, also when the watch starts it.
    func testTheWorkoutTypeComesWithTheSessionAndAnOlderPhoneSendsNone() throws {
        var ready = ReadySession(routineIds: ["r1"], name: "Run", entries: [])
        ready.healthType = "running"
        XCTAssertEqual(SessionCore.start(SessionState(), ready, wid: "watch-1", at: 100, id: "s1").0.workout?.healthType, "running")
        let old = try JSONDecoder().decode(Snapshot.self, from: Data(#"{"v":1,"active":{"id":"p1","name":"Push","unit":"kg","cur":0,"restSec":90,"entries":[]}}"#.utf8))
        XCTAssertNil(old.active?.healthType)
        let run = try JSONDecoder().decode(Snapshot.self, from: Data(#"{"v":1,"active":{"id":"p1","name":"Run","unit":"kg","cur":0,"restSec":90,"entries":[],"healthType":"running"}}"#.utf8))
        XCTAssertEqual(SessionCore.applySnapshot(SessionState(), run).workout?.healthType, "running")
    }

    func testAnotherWorkoutOnThePhoneStartsClean() {
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [row(60, 8)])))
        s = SessionCore.tick(s, entry: 0, set: 0, w: 60, r: 8, at: 1, id: "e1").0
        s = SessionCore.applySnapshot(s, snap(workout("p2", sets: [row(70, 5)], cur: 1)))
        XCTAssertEqual(s.workout?.id, "p2")
        XCTAssertFalse(s.workout?.entries[0].sets[0].done ?? true, "an old tick never lands on another workout")
        XCTAssertEqual(s.entryIndex, 1)
    }

    func testProgressCountsWorkSetsOnly() {
        var w = workout("p1", sets: [row(60, 8, done: true, at: 1), row(60, 8)])
        w.entries[0].sets.insert(SetRow(w: 20, r: 10, sec: nil, done: true, warmup: true, at: 1), at: 0)
        let s = SessionCore.applySnapshot(SessionState(), snap(w))
        XCTAssertEqual(SessionCore.progress(s).done, 1)
        XCTAssertEqual(SessionCore.progress(s).total, 3)
    }

    func testReadsASnapshotWithFieldsItDoesNotKnowAndWithoutOptionalOnes() throws {
        let json = #"{"v":1,"future":true,"active":{"id":"p1","name":"Push","unit":"kg","cur":0,"restSec":90,"entries":[{"id":"0025","name":"Bench","mode":"reps","sets":[{"w":60,"r":8,"done":false,"warmup":false,"hr":{"avg":1}}]}]}}"#
        let snap = try JSONDecoder().decode(Snapshot.self, from: Data(json.utf8))
        XCTAssertEqual(SessionCore.applySnapshot(SessionState(), snap).workout?.entries.first?.sets.count, 1)
    }

    // #776: a workout discarded on the phone is not saved to Apple Health; finished, or from an
    // older phone that does not say, it is.
    func testADiscardedWorkoutIsToldApartFromAFinishedOne() throws {
        var gone = snap(nil)
        XCTAssertFalse(SessionCore.discarded("p1", in: gone))
        gone.discarded = ["p0", "p1"]
        XCTAssertTrue(SessionCore.discarded("p1", in: gone))
        XCTAssertFalse(SessionCore.discarded("p2", in: gone))
        XCTAssertFalse(SessionCore.discarded(nil, in: gone))
        let json = #"{"v":1,"active":null,"discarded":["p1"]}"#
        XCTAssertTrue(SessionCore.discarded("p1", in: try JSONDecoder().decode(Snapshot.self, from: Data(json.utf8))))
    }

    // TestFlight 1.4.4: started here, discarded on the phone before any snapshot said the phone had
    // it. Kept as unconfirmed, the watch ran on and later saved it to Apple Health.
    func testStartedHereAndDiscardedOnThePhoneBeforeItConfirmedEndsItHere() {
        let ready = ReadySession(routineIds: ["r1"], name: "Push", entries: workout("x", sets: [row(60, 8)]).entries)
        var s = SessionCore.start(SessionState(), ready, wid: "watch-1", at: 100, id: "s1").0
        var gone = snap(nil)
        gone.discarded = ["watch-1"]
        let before = s
        s = SessionCore.applySnapshot(s, gone)
        XCTAssertNil(s.workout)
        XCTAssertNil(s.startedHere)
        XCTAssertTrue(SessionCore.discarded(before.workout?.id, in: gone), "so SessionStore ends its Apple Health workout unsaved")
        // Another workout running there, ours discarded: ours goes, theirs is picked up.
        s = SessionCore.start(SessionState(), ready, wid: "watch-2", at: 100, id: "s2").0
        var other = snap(workout("phone-1", sets: [row(1, 1)]))
        other.discarded = ["watch-2"]
        s = SessionCore.applySnapshot(s, other)
        XCTAssertEqual(s.workout?.id, "phone-1")
        // Not named: still kept, as before.
        s = SessionCore.start(SessionState(), ready, wid: "watch-3", at: 100, id: "s3").0
        XCTAssertEqual(SessionCore.applySnapshot(s, gone).workout?.id, "watch-3")
    }

    // Discord fuckdv: a set ticked on the phone while the watch runs the session got no heart rate.
    func testFindsTheSetsThePhoneTickedButNotTheWatchsOwn() {
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [row(60, 8), row(60, 8), row(60, 8)])))
        s = SessionCore.tick(s, entry: 0, set: 0, w: 60, r: 8, at: 1000, id: "e1").0
        let before = s.workout
        let phone = workout("p1", sets: [row(60, 8, done: true, at: 1000), row(60, 8, done: true, at: 3000), row(60, 8, done: true)])
        s = SessionCore.applySnapshot(s, snap(phone))
        let ticks = SessionCore.phoneTicks(before, s.workout)
        XCTAssertEqual(ticks, [SessionCore.PhoneTick(exId: "0025", entryIdx: 0, setIdx: 1, at: 3000)],
                       "the watch's own tick and a set without a time are left out")
        XCTAssertEqual(SessionCore.phoneTicks(s.workout, s.workout), [])
        XCTAssertEqual(SessionCore.phoneTicks(before, workout("p2", sets: [row(60, 8, done: true, at: 5)])), [], "another workout")
    }

    func testOneSideTickedOnThePhoneCounts() {
        var w = workout("p1", sets: [row(20, 0)])
        w.entries[0].sets[0].sides = Sides(L: SideRow(w: 20, r: 10, done: false), R: SideRow(w: 20, r: 10, done: false))
        let before = SessionCore.applySnapshot(SessionState(), snap(w)).workout
        var after = w
        after.entries[0].sets[0] = SessionCore.markSide(w.entries[0].sets[0], "L", w: 20, r: 10, at: 2000)
        let left = SessionCore.phoneTicks(before, after)
        XCTAssertEqual(left.map(\.at), [2000])
        XCTAssertEqual(left.map(\.side), ["L"], "the side the rest's effort chips rate (#2090)")
        var both = after
        both.entries[0].sets[0] = SessionCore.markSide(after.entries[0].sets[0], "R", w: 20, r: 10, at: 3000)
        XCTAssertEqual(SessionCore.phoneTicks(after, both).map(\.side), ["R"])
        XCTAssertEqual(SessionCore.phoneTicks(before, both).map(\.side), ["R"], "both at once: the later one")
    }
    // Discord Mircuz (Garmin #1403): with "Timed holds start by themselves" the phone and the watch each run
    // the hold. The phone's ends first and logs set 0; the watch's hold must then end unlogged, not log set 1.
    func testAHoldTheSnapshotShowsDoneOnThePhoneIsOver() {
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [row(60, 8), row(60, 8)])))
        let ref = (entry: 0, set: SessionCore.setIndex(s, entry: 0)!)
        XCTAssertTrue(SessionCore.holdOpen(s, entry: ref.entry, set: ref.set, side: nil))
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [row(60, 8, done: true, at: 1), row(60, 8)])))
        XCTAssertEqual(SessionCore.setIndex(s, entry: 0), 1, "the set a hold ending now would log")
        XCTAssertFalse(SessionCore.holdOpen(s, entry: ref.entry, set: ref.set, side: nil))
    }

    func testAHoldOnOneSideEndsWhenThePhoneLoggedThatSide() {
        var w = workout("p1", sets: [row(20, 0)])
        w.entries[0].sets[0].sides = Sides(L: SideRow(w: 20, r: 10, done: false), R: SideRow(w: 20, r: 10, done: false))
        var s = SessionCore.applySnapshot(SessionState(), snap(w))
        XCTAssertTrue(SessionCore.holdOpen(s, entry: 0, set: 0, side: "L"))
        w.entries[0].sets[0] = SessionCore.markSide(w.entries[0].sets[0], "L", w: 20, r: 10, at: 2000)
        s = SessionCore.applySnapshot(s, snap(w))
        XCTAssertFalse(SessionCore.holdOpen(s, entry: 0, set: 0, side: "L"))
        XCTAssertTrue(SessionCore.holdOpen(s, entry: 0, set: 0, side: "R"), "the other side's hold is a new one")
    }

    // A set removed on the phone during the hold moves the places: the hold's own set is found by its id.
    func testAHoldFindsItsSetByIdAfterTheOnesBeforeItMove() {
        var a = row(60, 8); a.sid = "a"
        var b = row(60, 8); b.sid = "b"
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [a, b])))
        XCTAssertTrue(SessionCore.holdOpen(s, entry: 0, set: 1, side: nil, sid: "b"))
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [b])))
        XCTAssertTrue(SessionCore.holdOpen(s, entry: 0, set: 1, side: nil, sid: "b"), "still open, now at place 0")
        var bDone = b; bDone.done = true; bDone.at = 3000
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [bDone])))
        XCTAssertFalse(SessionCore.holdOpen(s, entry: 0, set: 1, side: nil, sid: "b"))
    }

    // The 3-2-1 before a hold remembers its set as the hold does: if the phone logs it meanwhile, the set up
    // next is another one, and a count-in running out must not start a hold for that one.
    func testACountInForASetThePhoneLoggedMeanwhileIsOver() {
        var a = row(60, 8); a.sid = "a"
        var b = row(60, 8); b.sid = "b"
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [a, b])))
        let counted = (set: SessionCore.setIndex(s, entry: 0)!, sid: a.sid)
        XCTAssertTrue(SessionCore.holdOpen(s, entry: 0, set: counted.set, side: nil, sid: counted.sid))
        var aDone = a; aDone.done = true; aDone.at = 1000
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [aDone, b])))
        XCTAssertEqual(SessionCore.setIndex(s, entry: 0), 1, "what a count-in ending now would hold for")
        XCTAssertFalse(SessionCore.holdOpen(s, entry: 0, set: counted.set, side: nil, sid: counted.sid))
    }

    // A set the phone adds before the hold's own set: the hold still ends on its own set, not on the one
    // that is now first open (the watch completes holdPlace, not setIndex).
    func testAHoldPlaceStaysOnItsSetWhenThePhoneAddsOneBeforeIt() {
        var a = row(60, 8); a.sid = "a"; a.done = true; a.at = 1000
        var b = row(60, 8); b.sid = "b"
        var x = row(60, 8); x.sid = "x"
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [a, b])))
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [a, x, b])))
        XCTAssertEqual(SessionCore.setIndex(s, entry: 0), 1, "the set a plain Done would log")
        let place = SessionCore.holdPlace(s, entry: 0, set: 1, sid: "b")
        XCTAssertEqual(place?.entry, 0)
        XCTAssertEqual(place?.set, 2)
        XCTAssertNil(SessionCore.holdPlace(s, entry: 0, set: 1, sid: "gone"))
    }

    // The phone's Next during a hold: the watch's page follows it, but the hold's set is still on the
    // exercise before (endHold goes back to holdPlace's entry, not the page the phone moved to).
    func testAHoldPlaceStaysOnItsExerciseWhenThePhoneMovesOn() {
        var a = row(60, 8); a.sid = "a"
        var s = SessionCore.applySnapshot(SessionState(), snap(workout("p1", sets: [a])))
        s = SessionCore.applySnapshot(s, snap(workout("p1", sets: [a], cur: 1)))
        XCTAssertEqual(s.entryIndex, 1, "the page the phone moved to")
        let place = SessionCore.holdPlace(s, entry: 0, set: 0, sid: "a")
        XCTAssertEqual(place?.entry, 0)
        XCTAssertEqual(place?.set, 0)
    }

    func testHealthRolloverSavesPriorWorkoutWhenPhoneMovesStraightToNext() {
        let a = workout("p1", sets: [row(60, 8)])
        let b = workout("p2", sets: [row(70, 5)])
        XCTAssertEqual(SessionCore.healthRollover(from: nil, to: nil, in: snap(nil)),
                       SessionCore.HealthRollover(end: nil, start: false))
        XCTAssertEqual(SessionCore.healthRollover(from: nil, to: b, in: snap(b)),
                       SessionCore.HealthRollover(end: nil, start: true))
        XCTAssertEqual(SessionCore.healthRollover(from: a, to: a, in: snap(a)),
                       SessionCore.HealthRollover(end: nil, start: false))
        XCTAssertEqual(SessionCore.healthRollover(from: a, to: nil, in: snap(nil)),
                       SessionCore.HealthRollover(end: .save, start: false))
        var dropped = snap(nil)
        dropped.discarded = ["p1"]
        XCTAssertEqual(SessionCore.healthRollover(from: a, to: nil, in: dropped),
                       SessionCore.HealthRollover(end: .discard, start: false))
        // Finished A and started B on the phone while the watch was away: A saves and ends before B starts.
        XCTAssertEqual(SessionCore.healthRollover(from: a, to: b, in: snap(b)),
                       SessionCore.HealthRollover(end: .save, start: true))
        var droppedThenNext = snap(b)
        droppedThenNext.discarded = ["p1"]
        XCTAssertEqual(SessionCore.healthRollover(from: a, to: b, in: droppedThenNext),
                       SessionCore.HealthRollover(end: .discard, start: true))
        // An older phone omitting workout id still opens and closes its Health session.
        let nameless = workout("p1", sets: [row(60, 8)])
        var noId = nameless; noId.id = nil
        XCTAssertEqual(SessionCore.healthRollover(from: nil, to: noId, in: snap(noId)),
                       SessionCore.HealthRollover(end: nil, start: true))
        XCTAssertEqual(SessionCore.healthRollover(from: noId, to: nil, in: snap(nil)),
                       SessionCore.HealthRollover(end: .save, start: false))
    }

    func testSupersetDelayedSnapshotDoesNotJumpBackToPartnerWhileTickIsPending() {
        let warmA = SetRow(w: 20, r: 10, sec: nil, done: false, warmup: true, at: nil, sid: "a0")
        let workA1 = SetRow(w: 60, r: 8, sec: nil, done: false, warmup: false, at: nil, sid: "a1")
        let workA2 = SetRow(w: 60, r: 8, sec: nil, done: false, warmup: false, at: nil, sid: "a2")
        let warmB = SetRow(w: 10, r: 10, sec: nil, done: false, warmup: true, at: nil, sid: "b0")
        let workB1 = SetRow(w: 40, r: 8, sec: nil, done: false, warmup: false, at: nil, sid: "b1")
        let workB2 = SetRow(w: 40, r: 8, sec: nil, done: false, warmup: false, at: nil, sid: "b2")
        func ssWorkout(aSets: [SetRow], bSets: [SetRow], cur: Int) -> ActiveWorkout {
            ActiveWorkout(id: "ss1", name: "Superset", unit: "kg", cur: cur, restSec: 90, rest: nil, entries: [
                Entry(id: "exA", name: "Exercise A", mode: "reps", restSec: nil, last: nil, sets: aSets, group: "a"),
                Entry(id: "exB", name: "Exercise B", mode: "reps", restSec: nil, last: nil, sets: bSets, group: "a"),
            ])
        }

        // Initial snapshot on Exercise A (0)
        var s = SessionCore.applySnapshot(SessionState(), snap(ssWorkout(aSets: [warmA, workA1, workA2], bSets: [warmB, workB1, workB2], cur: 0)))
        XCTAssertEqual(s.entryIndex, 0)

        // Watch ticks A's warm-up -> moves to B (1)
        let (sA0, evA0) = SessionCore.tick(s, entry: 0, set: 0, w: 20, r: 10, at: 1000, id: "evA0")
        s = sA0
        s.entryIndex = SessionCore.next(after: s, entry: 0, set: 0).entry
        XCTAssertEqual(s.entryIndex, 1)

        // Watch ticks B's warm-up -> moves back to A (0)
        let (sB0, evB0) = SessionCore.tick(s, entry: 1, set: 0, w: 10, r: 10, at: 2000, id: "evB0")
        s = sB0
        s.entryIndex = SessionCore.next(after: s, entry: 1, set: 0).entry
        XCTAssertEqual(s.entryIndex, 0)

        // Phone's delayed snapshot after applying evA0 arrives with cur = 1 (B), while evB0 is still pending
        var warmADone = warmA; warmADone.done = true; warmADone.at = 1000
        var snapAfterA0 = snap(ssWorkout(aSets: [warmADone, workA1, workA2], bSets: [warmB, workB1, workB2], cur: 1))
        snapAfterA0.acked = [evA0!["id"] as! String]
        s = SessionCore.applySnapshot(s, snapAfterA0)
        XCTAssertEqual(s.entryIndex, 0, "delayed snapshot for A must not jump back to B while B's tick is pending")
        XCTAssertFalse(s.pending.isEmpty)

        // Phone catches up with evB0 -> cur = 0 (A)
        var warmBDone = warmB; warmBDone.done = true; warmBDone.at = 2000
        var snapAfterB0 = snap(ssWorkout(aSets: [warmADone, workA1, workA2], bSets: [warmBDone, workB1, workB2], cur: 0))
        snapAfterB0.acked = [evA0!["id"] as! String, evB0!["id"] as! String]
        s = SessionCore.applySnapshot(s, snapAfterB0)
        XCTAssertTrue(s.pending.isEmpty)
        XCTAssertEqual(s.entryIndex, 0)
    }
}
