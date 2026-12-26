import XCTest
@testable import WatchCore

final class DynamicRestTests: XCTestCase {
    private let t0 = Date(timeIntervalSince1970: 1_000_000)

    func testFallbackThreshold() {
        XCTAssertEqual(DynamicRest.fallbackThreshold(age: 40) ?? 0, 108, accuracy: 0.001)
        XCTAssertEqual(DynamicRest.fallbackThreshold(age: 10) ?? 0, 126, accuracy: 0.001)
        XCTAssertEqual(DynamicRest.fallbackThreshold(age: 100) ?? 0, 72, accuracy: 0.001)
        XCTAssertNotNil(DynamicRest.fallbackThreshold(age: 10))
        XCTAssertNotNil(DynamicRest.fallbackThreshold(age: 100))
        XCTAssertNil(DynamicRest.fallbackThreshold(age: nil))
        XCTAssertNil(DynamicRest.fallbackThreshold(age: 9))
        XCTAssertNil(DynamicRest.fallbackThreshold(age: 5))
        XCTAssertNil(DynamicRest.fallbackThreshold(age: 101))
        XCTAssertNil(DynamicRest.fallbackThreshold(age: 120))
    }

    func testAnchorWindow() {
        let done = t0
        // Distinct BPMs across the window: must pick the newest sample (+50 s -> 118), not oldest (+40 s -> 135).
        let mixed: [(Date, Double)] = [
            (t0.addingTimeInterval(35), 145),
            (t0.addingTimeInterval(40), 135),
            (t0.addingTimeInterval(45), 128),
            (t0.addingTimeInterval(50), 118),
            (t0.addingTimeInterval(55), 105),
        ]
        XCTAssertEqual(DynamicRest.anchor(from: mixed, setDone: done), 118)
        // Newest sample inside the window (+50 s -> 132) wins.
        let newest: [(Date, Double)] = [
            (t0.addingTimeInterval(40), 131),
            (t0.addingTimeInterval(44), 142),
            (t0.addingTimeInterval(50), 132),
        ]
        XCTAssertEqual(DynamicRest.anchor(from: newest, setDone: done), 132)
        XCTAssertGreaterThan(DynamicRest.anchorCaptureDelay, DynamicRest.anchorDelay + DynamicRest.anchorWindow)
        // Only a sample at +60 s: outside ±5 s of +45, no backfill.
        XCTAssertNil(DynamicRest.anchor(from: [(t0.addingTimeInterval(60), 120)], setDone: done))
        // ±5 s edges are inside.
        XCTAssertEqual(DynamicRest.anchor(from: [(t0.addingTimeInterval(40), 131)], setDone: done), 131)
        XCTAssertEqual(DynamicRest.anchor(from: [(t0.addingTimeInterval(50), 132)], setDone: done), 132)
        // Just past the edge is outside.
        XCTAssertNil(DynamicRest.anchor(from: [(t0.addingTimeInterval(50.5), 133)], setDone: done))
        XCTAssertNil(DynamicRest.anchor(from: [(t0.addingTimeInterval(39.5), 134)], setDone: done))
        XCTAssertNil(DynamicRest.anchor(from: [], setDone: done))
    }

    func testAnchorSanity() {
        XCTAssertEqual(DynamicRest.validAnchor(bpm: 120, setPeak: 170), 120)
        XCTAssertNil(DynamicRest.validAnchor(bpm: 200, setPeak: nil), "no measured peak: nothing to be below")
        XCTAssertNil(DynamicRest.validAnchor(bpm: 51, setPeak: 170))
        XCTAssertNotNil(DynamicRest.validAnchor(bpm: 55.1, setPeak: 170))
        XCTAssertNil(DynamicRest.validAnchor(bpm: 50.9, setPeak: 170))
        XCTAssertNil(DynamicRest.validAnchor(bpm: 120, setPeak: .nan), "a peak that is not a number")
        XCTAssertNil(DynamicRest.validAnchor(bpm: 200.1, setPeak: nil))
        XCTAssertNil(DynamicRest.validAnchor(bpm: 170, setPeak: 170), "at the set's peak")
        XCTAssertNil(DynamicRest.validAnchor(bpm: 180, setPeak: 170), "above the set's peak")
        XCTAssertNil(DynamicRest.validAnchor(bpm: 55, setPeak: 170), "at resting floor")
        XCTAssertNil(DynamicRest.validAnchor(bpm: 200.5, setPeak: 170), "out of plausible range")
        XCTAssertNil(DynamicRest.validAnchor(bpm: .nan, setPeak: 170), "NaN")
        XCTAssertNil(DynamicRest.validAnchor(bpm: .infinity, setPeak: 170), "Infinity")
        XCTAssertNil(DynamicRest.validAnchor(bpm: -.infinity, setPeak: 170), "-Infinity")
        XCTAssertNil(DynamicRest.validAnchor(bpm: 56, setPeak: nil), "no measured peak")
    }

    func testAnchorCaptureDue() {
        XCTAssertTrue(DynamicRest.anchorCaptureDue(warmup: false, complete: true, anchored: false, scheduled: false),
                      "the first working set, nothing captured or on its way")
        XCTAssertFalse(DynamicRest.anchorCaptureDue(warmup: true, complete: true, anchored: false, scheduled: false),
                       "a warm-up never anchors")
        XCTAssertFalse(DynamicRest.anchorCaptureDue(warmup: false, complete: true, anchored: true, scheduled: false),
                       "an exercise with its anchor keeps it")
        XCTAssertFalse(DynamicRest.anchorCaptureDue(warmup: false, complete: true, anchored: false, scheduled: true),
                       "a capture already scheduled is not scheduled twice")
        XCTAssertFalse(DynamicRest.anchorCaptureDue(warmup: false, complete: false, anchored: false, scheduled: false),
                       "one side of a per-side set is not the set: its window is not the set's window")
    }

    func testAnchorCaptureRemaining() {
        XCTAssertEqual(DynamicRest.anchorCaptureRemaining(setDone: t0, now: t0), DynamicRest.anchorCaptureDelay,
                       "just ended: the whole delay is left")
        XCTAssertEqual(DynamicRest.anchorCaptureRemaining(setDone: t0, now: t0.addingTimeInterval(20)), 31,
                       "20 s gone: what is left of the 51")
        XCTAssertEqual(DynamicRest.anchorCaptureRemaining(setDone: t0, now: t0.addingTimeInterval(51)), 0,
                       "the delay has passed: evaluated at once")
        XCTAssertEqual(DynamicRest.anchorCaptureRemaining(setDone: t0, now: t0.addingTimeInterval(3600)), 0,
                       "long past: still at once, never negative")
        XCTAssertEqual(DynamicRest.anchorCaptureRemaining(setDone: t0, now: t0.addingTimeInterval(-30)), DynamicRest.anchorCaptureDelay,
                       "a clock off between the two: never more than the whole delay")
    }

    func testRestoredScheduled() {
        let pending = ["0137": PendingAnchorCapture(exId: "0137", setDone: 5, peak: nil)]
        XCTAssertEqual(DynamicRest.restoredScheduled(saved: [], pending: pending), ["0137"],
                       "a capture remembered without its marker still counts as scheduled")
        XCTAssertEqual(DynamicRest.restoredScheduled(saved: ["0025"], pending: pending), ["0025", "0137"])
        XCTAssertEqual(DynamicRest.restoredScheduled(saved: ["0137"], pending: [:]), ["0137"])
        XCTAssertEqual(DynamicRest.restoredScheduled(saved: [], pending: [:]), [])
    }

    func testCapturesToRearm() {
        let a = PendingAnchorCapture(exId: "0025", setDone: 200, peak: 150)
        let b = PendingAnchorCapture(exId: "0137", setDone: 100, peak: nil)
        let c = PendingAnchorCapture(exId: "0426", setDone: 300, peak: 140)
        XCTAssertEqual(DynamicRest.capturesToRearm(pending: ["0025": a, "0137": b, "0426": c], anchors: ["0426": 138]),
                       [b, a], "the anchored exercise's capture is dropped; the rest in set order")
        XCTAssertEqual(DynamicRest.capturesToRearm(pending: ["0025": a], anchors: ["0025": 148]), [],
                       "an anchor that landed before the app went away ends the capture")
        XCTAssertEqual(DynamicRest.capturesToRearm(pending: [:], anchors: [:]), [])
    }

    func testARestoredRestRanOut() {
        XCTAssertTrue(DynamicRest.restoredRestRanOut(until: t0, now: t0.addingTimeInterval(1)), "its end has passed")
        XCTAssertTrue(DynamicRest.restoredRestRanOut(until: t0, now: t0), "its end is now")
        XCTAssertFalse(DynamicRest.restoredRestRanOut(until: t0.addingTimeInterval(30), now: t0), "still counting down")
    }

    func testManualEnding() {
        XCTAssertNil(DynamicRest.manualEnding(nil), "no ending given yet stays without one")
        XCTAssertEqual(DynamicRest.manualEnding(.fixed), .manual, "a fixed rest the lifter changed")
        XCTAssertEqual(DynamicRest.manualEnding(.cap), .manual, "a capped rest the lifter changed")
        XCTAssertEqual(DynamicRest.manualEnding(.manual), .manual)
    }

    func testFloorBounds() {
        XCTAssertEqual(DynamicRest.floorSeconds(fixedRest: 30), 60)
        XCTAssertEqual(DynamicRest.floorSeconds(fixedRest: 60), 60)
        XCTAssertEqual(DynamicRest.floorSeconds(fixedRest: 90), 90)
        XCTAssertEqual(DynamicRest.floorSeconds(fixedRest: 600), 600, "fixed rest above the floor stays the floor; cap bounds it")
    }

    func testSustain() {
        // Above-threshold reading clears the run.
        var run = DynamicRest.run([t0], bpm: 121, at: t0.addingTimeInterval(1), threshold: 120)
        XCTAssertTrue(run.isEmpty)

        // Exact threshold reading counts as at-or-below.
        run = DynamicRest.run([], bpm: 120, at: t0, threshold: 120)
        XCTAssertFalse(DynamicRest.run([], bpm: 120, at: t0, threshold: 120).isEmpty, "at threshold keeps the run")
        XCTAssertEqual(run.count, 1)
        XCTAssertEqual(DynamicRest.run([t0], bpm: 120, at: t0.addingTimeInterval(4), threshold: 120).count, 2)
        XCTAssertFalse(DynamicRest.sustained(run), "one reading")

        // 4 s apart is sustained, 3.9 s is not.
        run = DynamicRest.run(run, bpm: 120, at: t0.addingTimeInterval(4), threshold: 120)
        XCTAssertTrue(DynamicRest.sustained(run), "4 s apart at exact threshold")
        run = DynamicRest.run([], bpm: 110, at: t0, threshold: 120)
        run = DynamicRest.run(run, bpm: 110, at: t0.addingTimeInterval(3.9), threshold: 120)
        XCTAssertFalse(DynamicRest.sustained(run), "under 4 s")
    }

    func testAdvanceProcessesIntermediateSpikes() {
        let start = t0
        let samples: [(Date, Double)] = [
            (start.addingTimeInterval(-2), 100), // before rest started -> ignored
            (start, 111), // exactly at start counts
            (start.addingTimeInterval(10), 110),
            (start.addingTimeInterval(12), 135), // intermediate spike between ticks -> resets run
            (start.addingTimeInterval(15), 110),
        ]
        let step1 = DynamicRest.advance(run: [], samples: samples, after: nil, startedAt: start, threshold: 120)
        XCTAssertEqual(step1.run, [start.addingTimeInterval(15)])
        XCTAssertEqual(step1.lastProcessedAt, start.addingTimeInterval(15))
        XCTAssertFalse(DynamicRest.sustained(step1.run))

        let atStart = DynamicRest.advance(run: [], samples: [(start, 100)], after: nil, startedAt: start, threshold: 120)
        XCTAssertEqual(atStart.run, [start])

        let more = samples + [(start.addingTimeInterval(19), 115)]
        let step2 = DynamicRest.advance(run: step1.run, samples: more, after: step1.lastProcessedAt, startedAt: start, threshold: 120)
        XCTAssertEqual(step2.run, [start.addingTimeInterval(15), start.addingTimeInterval(19)])
        XCTAssertTrue(DynamicRest.sustained(step2.run))
    }

    func testIsStale() {
        // No sample yet: waits up to 60 s from rest start instead of reverting on tick 1.
        XCTAssertFalse(DynamicRest.isStale(lastSampleAt: nil, startedAt: t0, now: t0.addingTimeInterval(1)))
        XCTAssertFalse(DynamicRest.isStale(lastSampleAt: nil, startedAt: t0, now: t0.addingTimeInterval(60)))
        XCTAssertTrue(DynamicRest.isStale(lastSampleAt: nil, startedAt: t0, now: t0.addingTimeInterval(60.1)))
        // With a sample: exact 60 s boundary is fresh, > 60 s is stale.
        let s = t0.addingTimeInterval(10)
        XCTAssertFalse(DynamicRest.isStale(lastSampleAt: s, startedAt: t0, now: s.addingTimeInterval(60)))
        XCTAssertTrue(DynamicRest.isStale(lastSampleAt: s, startedAt: t0, now: s.addingTimeInterval(60.1)))
    }

    func testStaleFallbackEnd() {
        let capEnd = t0.addingTimeInterval(DynamicRest.cap)
        // Fixed timer still ahead by more than grace: honors original fixed end.
        XCTAssertEqual(
            DynamicRest.staleFallbackEnd(startedAt: t0, fixedRest: 90, capEnd: capEnd, now: t0.addingTimeInterval(61)),
            t0.addingTimeInterval(90)
        )
        // Fixed timer already passed: never ends instantly (gives staleGrace).
        let pastFixedNow = t0.addingTimeInterval(120)
        let pastFixedEnd = DynamicRest.staleFallbackEnd(startedAt: t0, fixedRest: 90, capEnd: capEnd, now: pastFixedNow)
        XCTAssertEqual(pastFixedEnd, pastFixedNow.addingTimeInterval(10))
        XCTAssertGreaterThan(pastFixedEnd, pastFixedNow)
        // Near cap: never exceeds capEnd.
        let nearCapNow = t0.addingTimeInterval(295)
        XCTAssertEqual(
            DynamicRest.staleFallbackEnd(startedAt: t0, fixedRest: 90, capEnd: capEnd, now: nearCapNow),
            capEnd
        )
        // A fixed rest shorter than the floor: the stale end honors the floor, not the 30 s
        // (the Settings promise: not before 1 minute).
        XCTAssertEqual(
            DynamicRest.staleFallbackEnd(startedAt: t0, fixedRest: 30, capEnd: capEnd, now: t0.addingTimeInterval(1)),
            t0.addingTimeInterval(60)
        )
        // Never instantly even then: a "now" past the floor still gets the grace.
        XCTAssertEqual(
            DynamicRest.staleFallbackEnd(startedAt: t0, fixedRest: 30, capEnd: capEnd, now: t0.addingTimeInterval(75)),
            t0.addingTimeInterval(85)
        )
    }

    func testEndsNow() {
        let start = t0
        XCTAssertFalse(DynamicRest.endsNow(run: [], startedAt: start, floorSeconds: 60, now: start.addingTimeInterval(59)))
        let run = [start.addingTimeInterval(70), start.addingTimeInterval(74)]
        XCTAssertTrue(DynamicRest.endsNow(run: run, startedAt: start, floorSeconds: 60, now: start.addingTimeInterval(74)))
        XCTAssertFalse(DynamicRest.endsNow(run: run, startedAt: start, floorSeconds: 120, now: start.addingTimeInterval(100)), "before floor")
        // Exactly at the floor: ends.
        XCTAssertTrue(DynamicRest.endsNow(run: run, startedAt: start, floorSeconds: 74, now: start.addingTimeInterval(74)), "exactly at floor")
        XCTAssertFalse(DynamicRest.endsNow(run: [start.addingTimeInterval(70)], startedAt: start, floorSeconds: 60, now: start.addingTimeInterval(74)), "single signal")
    }

    func testRestEndRecordEncodesHowAndAnchor() throws {
        let r = DynamicRest.record(.anchor, anchor: 121, at: t0)
        XCTAssertEqual(r.at, t0.timeIntervalSince1970 * 1000, accuracy: 0.001)
        let data = try JSONEncoder().encode(r)
        let back = try JSONDecoder().decode(DynamicRest.RestEnd.self, from: data)
        XCTAssertEqual(back, r)
        XCTAssertEqual(back.how, .anchor)
        XCTAssertEqual(back.anchor, 121)
        XCTAssertEqual(back.at, 1_000_000_000)
        let fixed = DynamicRest.record(.fixed, anchor: nil, at: t0)
        let json = String(data: try JSONEncoder().encode(fixed), encoding: .utf8) ?? ""
        XCTAssertFalse(json.contains("anchor"))
    }

    func testRestWindow() {
        XCTAssertEqual(DynamicRest.restWindow(applies: true, fixedRest: 90), 300)
        XCTAssertEqual(DynamicRest.restWindow(applies: false, fixedRest: 90), 90)
        XCTAssertEqual(DynamicRest.restWindow(applies: false, fixedRest: 360), 360, "a plain rest has no cap")
    }

    func testAppliesOnlyWithAFreshReading() {
        func applies(on: Bool = true, threshold: Double? = 120, age: TimeInterval?) -> Bool {
            DynamicRest.applies(on: on, threshold: threshold, lastSampleAt: age.map { t0.addingTimeInterval(-$0) }, now: t0)
        }
        XCTAssertTrue(applies(age: 0))
        XCTAssertTrue(applies(age: 60))
        XCTAssertFalse(applies(age: 60.1))
        XCTAssertFalse(applies(age: nil), "a birth year alone is no heart rate")
        XCTAssertFalse(applies(threshold: nil, age: 0))
        XCTAssertFalse(applies(on: false, age: 0))
    }

    func testRestThatEndedWhileTheAppWasGoneIsSentAsItsPastEndNotAsASkip() throws {
        let now = 1_800_000_000_000.0
        var s = SessionState()
        s.workout = ActiveWorkout(id: "w", name: "", unit: "kg", cur: 0, restSec: 90, entries: [])
        s.restEnd = now - 30000
        s.restFrom = now - 120000
        s.restAt = now - 120000
        XCTAssertNil(SessionCore.restRanOut(s, off: 5000, id: "a"), "fixed rests end on the phone by themselves")
        s.settings.dynamicRest = true
        let r = try XCTUnwrap(SessionCore.restRanOut(s, off: 5000, id: "a"))
        XCTAssertNil(r.0.restEnd)
        XCTAssertNil(r.0.restFrom)
        XCTAssertEqual(r.1["endsAt"] as? Double, now - 30000)
        XCTAssertEqual(r.0.restAt, now - 119999, "just after the watch's last change, so a later one on the phone stands")
        XCTAssertNil(SessionCore.restRanOut(r.0, off: 5000, id: "b"))
    }
}
