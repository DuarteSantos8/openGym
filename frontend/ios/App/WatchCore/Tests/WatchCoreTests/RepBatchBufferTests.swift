import XCTest
@testable import WatchCore

/// The CoreMotion adapter's batching rule, tested without CoreMotion: a switched set starts a new
/// run, and samples or a batch from the old run cannot reach the new counter.
final class RepBatchBufferTests: XCTestCase {
    private func sample(_ t: Double) -> RepSample {
        RepSample(t: t, ax: 0, ay: 0, az: 0, gx: 0, gy: -1, gz: 0, rx: 0, ry: 0, rz: 0)
    }

    func testFiveSamplesMakeOneBatchAndStartEmpty() {
        var buffer = RepBatchBuffer()
        let run = buffer.start()
        for i in 0..<4 {
            XCTAssertNil(buffer.append(sample(Double(i)), run: run))
        }
        XCTAssertEqual(buffer.pending.count, 4)
        XCTAssertEqual(buffer.append(sample(4), run: run)?.map(\.t), [0, 1, 2, 3, 4])
        XCTAssertTrue(buffer.pending.isEmpty)
    }

    func testRestartDropsTheOldRunsPendingSamplesAndRejectsItsNextOne() {
        var buffer = RepBatchBuffer()
        let old = buffer.start()
        XCTAssertNil(buffer.append(sample(0), run: old))
        XCTAssertEqual(buffer.pending.count, 1)

        let fresh = buffer.start()
        XCTAssertFalse(buffer.isCurrent(old))
        XCTAssertTrue(buffer.pending.isEmpty, "a new set never inherits the old set's buffer")
        XCTAssertNil(buffer.append(sample(1), run: old))
        XCTAssertTrue(buffer.pending.isEmpty)

        XCTAssertNil(buffer.append(sample(2), run: fresh))
        XCTAssertEqual(buffer.pending.map(\.t), [2])
    }

    func testStopRejectsSamplesThatWereAlreadyOnTheirWay() {
        var buffer = RepBatchBuffer(batchSize: 2)
        let run = buffer.start()
        XCTAssertNil(buffer.append(sample(0), run: run))
        buffer.stop()
        XCTAssertFalse(buffer.isCurrent(run))
        XCTAssertNil(buffer.append(sample(1), run: run))
        XCTAssertTrue(buffer.pending.isEmpty)
    }
}
