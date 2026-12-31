import Foundation
import Dispatch

/// Runs asynchronous operations one at a time. Each operation calls its completion once.
final class SerialAsyncQueue {
    typealias Operation = (@escaping () -> Void) -> Void

    private let queue = DispatchQueue(label: "ch.opengym.serial-async-queue")
    private var operations: [Operation] = []

    init() {}

    func enqueue(_ operation: @escaping Operation) {
        queue.async {
            self.operations.append(operation)
            if self.operations.count == 1 {
                operation({ self.finish() })
            }
        }
    }

    private func finish() {
        queue.async {
            guard !self.operations.isEmpty else { return }
            self.operations.removeFirst()
            if let next = self.operations.first {
                next({ self.finish() })
            }
        }
    }
}
