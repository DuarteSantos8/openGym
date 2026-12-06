import Foundation

/// The buffer between CoreMotion and the rep counter, kept apart from the sensor so the stale-run
/// rule is testable on a Mac. A run gets a generation; starting or stopping advances it, and an
/// old run can neither add to the buffer nor receive a batch.
public struct RepBatchBuffer {
    public private(set) var pending: [RepSample] = []
    public let batchSize: Int
    private var generation = 0

    public init(batchSize: Int = 5) {
        self.batchSize = max(1, batchSize)
    }

    /// A new run, with an empty buffer. Returns the generation the callbacks must carry.
    public mutating func start() -> Int {
        generation += 1
        pending.removeAll(keepingCapacity: true)
        return generation
    }

    /// End the current run and discard anything it had not delivered.
    public mutating func stop() {
        generation += 1
        pending.removeAll(keepingCapacity: true)
    }

    /// Add one sample for `run`. Returns a full batch when it is time to deliver one; nil while
    /// the batch is still filling, or when `run` is no longer current.
    public mutating func append(_ sample: RepSample, run: Int) -> [RepSample]? {
        guard run == generation else { return nil }
        pending.append(sample)
        guard pending.count >= batchSize else { return nil }
        let batch = pending
        pending.removeAll(keepingCapacity: true)
        return batch
    }

    public func isCurrent(_ run: Int) -> Bool { run == generation }
}
