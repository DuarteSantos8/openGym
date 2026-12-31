import Foundation
import XCTest
@testable import GymReminderCore

final class SerialAsyncQueueTests: XCTestCase {
    func testNextOperationWaitsForPreviousCompletion() {
        let queue = SerialAsyncQueue()
        let lock = NSLock()
        var events: [String] = []
        var finishFirst: (() -> Void)?
        let firstStarted = expectation(description: "first started")
        let secondStarted = expectation(description: "second started")
        let unexpectedSecondStart = expectation(description: "second waits for first completion")
        unexpectedSecondStart.invert()
        let finished = expectation(description: "finished")

        func record(_ event: String) {
            lock.lock()
            events.append(event)
            lock.unlock()
        }

        queue.enqueue { finish in
            record("first:start")
            lock.lock()
            finishFirst = finish
            lock.unlock()
            firstStarted.fulfill()
        }
        queue.enqueue { finish in
            record("second:start")
            secondStarted.fulfill()
            finish()
            record("second:end")
            finished.fulfill()
        }

        wait(for: [firstStarted], timeout: 1)
        wait(for: [unexpectedSecondStart], timeout: 0.2)
        lock.lock()
        let release = finishFirst
        lock.unlock()
        XCTAssertNotNil(release)
        record("first:end")
        release?()
        wait(for: [secondStarted, finished], timeout: 1)

        lock.lock()
        defer { lock.unlock() }
        XCTAssertEqual(events, ["first:start", "first:end", "second:start", "second:end"])
    }
}
