import XCTest
@testable import WatchCore

/// Synthetic wrist signals for the first slice. These prove the segmentation and the walking
/// gate, not accuracy on a real arm: no labelled motion data is in the repository.
final class RepCounterTests: XCTestCase {
    func samples(seconds: Double, hz: Double = 50, frequency: Double, amplitude: Double,
                 rotation: Double = 0.8, lateral: Double = 0.05, elevationGravity: Double = -1,
                 startAt: Double = 0) -> [RepSample] {
        let n = Int(seconds * hz)
        return (0..<n).map { i in
            let t = startAt + Double(i) / hz
            let cycle = 2 * Double.pi * frequency * Double(i) / hz
            let along = amplitude * sin(cycle)
            return RepSample(t: t,
                             ax: lateral * cos(cycle), ay: along * -1, az: 0,
                             gx: 0, gy: elevationGravity, gz: 0,
                             rx: rotation, ry: 0, rz: 0)
        }
    }

    func testAOneHertzCurlCountsOneRepPerCycle() {
        var counter = RepCounter()
        let reps = samples(seconds: 8, frequency: 1, amplitude: 0.5).compactMap { counter.add($0) }
        XCTAssertGreaterThanOrEqual(reps.count, 6)
        XCTAssertLessThanOrEqual(reps.count, 8)
        XCTAssertTrue(reps.allSatisfy { $0.amplitude > 0.2 && $0.symmetry > 0.5 })
        // The first rep has no previous one; every later period is the actual gap between starts,
        // not zero. The classifier reads this for its slow-rep feature.
        XCTAssertEqual(reps.first?.period, 0)
        XCTAssertTrue(reps.dropFirst().allSatisfy { $0.period > 0.5 })
    }

    func testASlowRepIsStillOneRep() {
        var counter = RepCounter()
        let reps = samples(seconds: 10, frequency: 0.5, amplitude: 0.5).compactMap { counter.add($0) }
        XCTAssertGreaterThanOrEqual(reps.count, 3)
        XCTAssertLessThanOrEqual(reps.count, 5)
    }

    func testAStrayTwitchAndFlatNoiseProduceNoRep() {
        var counter = RepCounter()
        let twitch = samples(seconds: 1, frequency: 4, amplitude: 0.02, rotation: 0.2)
        XCTAssertTrue(twitch.compactMap { counter.add($0) }.isEmpty)
        var noise = RepCounter()
        for i in 0..<400 {
            let t = Double(i) / 50
            let v = sin(Double(i) * 1.7) * 0.02
            XCTAssertNil(noise.add(RepSample(t: t, ax: 0, ay: -v, az: 0, gx: 0, gy: -1, gz: 0,
                                            rx: 0.1, ry: 0, rz: 0)))
        }
    }

    func testAWalkingCadenceIsRejected() {
        var counter = RepCounter()
        let reps = samples(seconds: 12, frequency: 1.8, amplitude: 0.35, rotation: 0.05, lateral: 0.02)
            .compactMap { counter.add($0) }
        XCTAssertTrue(reps.isEmpty, "a steady 1.8 Hz walk must not open a set")
    }

    func testAHeldTopIsNotASecondRep() {
        var counter = RepCounter()
        var reps: [Rep] = []
        // One second of a normal cycle, then a long hold near the top, then back down.
        for s in samples(seconds: 1, frequency: 1, amplitude: 0.5) { if let r = counter.add(s) { reps.append(r) } }
        for i in 0..<200 {
            let t = 1 + Double(i) / 50
            reps += [counter.add(RepSample(t: t, ax: 0, ay: -0.5, az: 0, gx: 0, gy: -1, gz: 0,
                                          rx: 0.8, ry: 0, rz: 0))].compactMap { $0 }
        }
        XCTAssertLessThanOrEqual(reps.count, 1)
    }
}

final class RepClassifierTests: XCTestCase {
    func rep(vertical: Double, lateral: Double, rotation: Double, elevation: Double,
             amplitude: Double = 0.7, period: Double = 1.2) -> Rep {
        Rep(start: 0, peak: 0.5, end: 1.2, amplitude: amplitude, period: period,
            vertical: vertical, lateral: lateral, rotation: rotation, elevation: elevation,
            symmetry: 0.8)
    }

    func testTheFourSyntheticSignaturesPickTheirOwnClass() {
        let curl = rep(vertical: 0.7, lateral: 0.1, rotation: 1.2, elevation: 0.2)
        let lateral = rep(vertical: 0.1, lateral: 0.8, rotation: 0.4, elevation: 0.4, amplitude: 0.8)
        let press = rep(vertical: 0.8, lateral: 0.1, rotation: 0.8, elevation: 1.0, amplitude: 0.9)
        let row = rep(vertical: 0.5, lateral: 0.3, rotation: 1.0, elevation: 0.1, amplitude: 0.5)

        XCTAssertEqual(RepClassifier.classify(curl, planned: .barbellCurl).best, .barbellCurl)
        XCTAssertEqual(RepClassifier.classify(lateral, planned: .lateralRaise).best, .lateralRaise)
        XCTAssertEqual(RepClassifier.classify(press, planned: .shoulderPress).best, .shoulderPress)
        XCTAssertEqual(RepClassifier.classify(row, planned: .bentOverRow).best, .bentOverRow)
    }

    func testAConfidentDifferentClassIsAMismatchAndALowScoreIsUncertain() {
        let press = rep(vertical: 0.8, lateral: 0.1, rotation: 0.8, elevation: 1.0, amplitude: 0.9)
        let wrong = RepClassifier.classify(press, planned: .barbellCurl)
        XCTAssertTrue(wrong.isMismatch)

        let weak = rep(vertical: 0, lateral: 0, rotation: 0, elevation: 0, amplitude: 0, period: 0)
        let unsure = RepClassifier.classify(weak, planned: .barbellCurl)
        XCTAssertEqual(unsure.confidence, .unsure)
    }
}
