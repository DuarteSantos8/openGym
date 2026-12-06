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
    /// The batching and generation rule is pure WatchCore, so a stale run is tested without CoreMotion.
    private var batch = RepBatchBuffer()
    private(set) var running = false

    /// Called on the main queue with a small batch, in time order.
    var onSamples: (([RepSample]) -> Void)?
    /// Called on the main queue if CoreMotion reports an error after starting.
    var onFailure: (() -> Void)?

    /// Returns whether the sensor is actually running. The caller must not show the Auto badge on
    /// a watch whose device motion is unavailable: the set can still be counted by hand.
    @discardableResult
    func start() -> Bool {
        if running { return true }
        guard motion.isDeviceMotionAvailable else { return false }
        running = true
        lock.lock()
        let run = batch.start()
        lock.unlock()
        motion.deviceMotionUpdateInterval = 0.02   // 50 Hz, the design note's rate
        motion.startDeviceMotionUpdates(to: queue) { [weak self] data, error in
            guard let self = self else { return }
            if error != nil {
                DispatchQueue.main.async { [weak self] in
                    guard let self = self, self.isCurrent(run) else { return }
                    self.onFailure?()
                }
                return
            }
            guard let data = data else { return }
            let sample = RepSample(
                t: data.timestamp,
                ax: data.userAcceleration.x, ay: data.userAcceleration.y, az: data.userAcceleration.z,
                gx: data.gravity.x, gy: data.gravity.y, gz: data.gravity.z,
                rx: data.rotationRate.x, ry: data.rotationRate.y, rz: data.rotationRate.z
            )
            self.lock.lock()
            let ready = self.batch.append(sample, run: run)
            self.lock.unlock()
            if let ready = ready {
                DispatchQueue.main.async { [weak self] in
                    guard let self = self, self.isCurrent(run) else { return }
                    self.onSamples?(ready)
                }
            }
        }
        return true
    }

    func stop() {
        running = false
        motion.stopDeviceMotionUpdates()
        lock.lock()
        batch.stop()
        lock.unlock()
    }

    /// True while `run` is the current run. Stop and start both advance the buffer's generation.
    private func isCurrent(_ run: Int) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return batch.isCurrent(run)
    }
}
