import CoreMotion
import Foundation

/// The only CoreMotion code in the feature. It turns `CMDeviceMotion` into the plain `RepSample`
/// values WatchCore tests, batches five of them, and hands them to the store. No filtering,
/// counting or classification happens here.
final class RepSensor {
    private let motion = CMMotionManager()
    private let queue: OperationQueue = {
        let q = OperationQueue()
        q.name = "openGym.repSensor"
        q.maxConcurrentOperationCount = 1
        q.qualityOfService = .userInitiated
        return q
    }()
    private let lock = NSLock()
    private var buffer: [RepSample] = []
    private let batchSize = 5
    private(set) var running = false

    /// Called on the main queue with a small batch, in time order.
    var onSamples: (([RepSample]) -> Void)?

    func start() {
        guard !running, motion.isDeviceMotionAvailable else { return }
        running = true
        lock.lock()
        buffer.removeAll(keepingCapacity: true)
        lock.unlock()
        motion.deviceMotionUpdateInterval = 0.02   // 50 Hz, the design note's rate
        motion.startDeviceMotionUpdates(to: queue) { [weak self] data, _ in
            guard let self = self, let data = data else { return }
            let sample = RepSample(
                t: data.timestamp,
                ax: data.userAcceleration.x, ay: data.userAcceleration.y, az: data.userAcceleration.z,
                gx: data.gravity.x, gy: data.gravity.y, gz: data.gravity.z,
                rx: data.rotationRate.x, ry: data.rotationRate.y, rz: data.rotationRate.z
            )
            self.lock.lock()
            self.buffer.append(sample)
            var batch: [RepSample] = []
            if self.buffer.count >= self.batchSize {
                batch = self.buffer
                self.buffer.removeAll(keepingCapacity: true)
            }
            self.lock.unlock()
            if !batch.isEmpty {
                DispatchQueue.main.async { [weak self] in
                    guard let self = self, self.running else { return }
                    self.onSamples?(batch)
                }
            }
        }
    }

    func stop() {
        running = false
        motion.stopDeviceMotionUpdates()
        lock.lock()
        buffer.removeAll(keepingCapacity: true)
        lock.unlock()
    }
}
