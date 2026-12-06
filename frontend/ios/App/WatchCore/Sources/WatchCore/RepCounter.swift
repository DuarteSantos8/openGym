import Foundation

/// One device-motion sample, already in the watch's own frame. CoreMotion fills it; WatchCore
/// never imports CoreMotion, so the detector stays testable on a Mac.
public struct RepSample: Equatable, Sendable {
    /// Seconds since the watch booted (CMDeviceMotion.timestamp).
    public var t: Double
    public var ax: Double
    public var ay: Double
    public var az: Double
    public var gx: Double
    public var gy: Double
    public var gz: Double
    public var rx: Double
    public var ry: Double
    public var rz: Double

    public init(t: Double, ax: Double, ay: Double, az: Double,
                gx: Double, gy: Double, gz: Double,
                rx: Double, ry: Double, rz: Double) {
        self.t = t
        self.ax = ax
        self.ay = ay
        self.az = az
        self.gx = gx
        self.gy = gy
        self.gz = gz
        self.rx = rx
        self.ry = ry
        self.rz = rz
    }
}

/// One detected rep and the features the classifier uses. This is not a probability.
public struct Rep: Equatable, Sendable {
    public var start: Double
    public var peak: Double
    public var end: Double
    public var amplitude: Double
    /// Seconds since the previous rep, 0 for the first.
    public var period: Double
    /// Mean positive/negative acceleration along gravity; the ratio to `lateral` is a feature.
    public var vertical: Double
    public var lateral: Double
    /// Mean rotation-rate magnitude, radians per second.
    public var rotation: Double
    /// Mean `-gravity.y`: positive with the wrist above the elbow. Synthetic tests set it directly.
    public var elevation: Double
    /// The smaller half-cycle over the larger, 0 to 1.
    public var symmetry: Double
}

/// A streaming rep counter over `RepSample`s. It follows the design note: a band-passed vertical
/// signal, an adaptive threshold, a positive-to-negative-to-positive cycle, and a refractory
/// period. The constants are deliberately conservative and provisional; a device test changes
/// them in one place.
public struct RepCounter {
    public private(set) var samples: [RepSample] = []

    private var baseline = 0.0
    private var filtered = 0.0
    private var lastSampleT = 0.0
    private var state: Phase = .waiting
    private var startAt = 0.0
    private var peakValue = 0.0
    private var peakAt = 0.0
    private var troughValue = 0.0
    private var troughAt = 0.0
    private var lastRepEnd = 0.0
    private var lastRepStart = 0.0
    private var verticalSum = 0.0
    private var lateralSum = 0.0
    private var rotationSum = 0.0
    private var elevationSum = 0.0
    private var featureCount = 0

    private enum Phase {
        case waiting
        case positive
        case negative
    }

    public init() {}

    /// A fresh set: the next sample starts a new baseline and cycle.
    public mutating func reset() {
        samples.removeAll(keepingCapacity: true)
        baseline = 0
        filtered = 0
        lastSampleT = 0
        state = .waiting
        startAt = 0
        peakValue = 0
        peakAt = 0
        troughValue = 0
        troughAt = 0
        lastRepEnd = 0
        lastRepStart = 0
        verticalSum = 0
        lateralSum = 0
        rotationSum = 0
        elevationSum = 0
        featureCount = 0
    }

    /// Feed one sample. Returns a rep when a complete cycle closes.
    ///
    /// The signal is the acceleration projected onto gravity. A high-pass removes the slowly
    /// changing arm position and a low-pass removes the sensor's jitter. A rep is the next
    /// positive threshold crossing after a negative half-cycle, with a minimum and maximum
    /// duration. A held top has no negative half, so it cannot become a second rep.
    public mutating func add(_ sample: RepSample) -> Rep? {
        let t = sample.t
        guard t >= lastSampleT else { return nil }
        lastSampleT = t
        samples.append(sample)
        let cutoff = t - 6
        if let first = samples.first?.t, first < cutoff {
            samples.removeAll { $0.t < cutoff }
        }

        let along = sample.ax * sample.gx + sample.ay * sample.gy + sample.az * sample.gz
        baseline += (along - baseline) * 0.02
        let high = along - baseline
        filtered += (high - filtered) * 0.25
        let magnitude = sqrt(sample.ax * sample.ax + sample.ay * sample.ay + sample.az * sample.az)
        let lateral = sqrt(max(0, magnitude * magnitude - along * along))
        let rotation = sqrt(sample.rx * sample.rx + sample.ry * sample.ry + sample.rz * sample.rz)
        let elevation = -sample.gy

        let recent = samples.filter { $0.t >= t - 5 }.map { abs(($0.ax * $0.gx + $0.ay * $0.gy + $0.az * $0.gz) - baseline) }
        let median = recent.isEmpty ? 0 : recent.sorted()[recent.count / 2]
        let threshold = max(0.05, median * 0.9)

        switch state {
        case .waiting:
            // Start on a positive half only. A signal that begins negative waits for its first
            // top; otherwise a single half-cycle could be counted as a whole rep.
            if filtered > threshold {
                begin(t, filtered, lateral, rotation, elevation, level: threshold)
            }
        case .positive:
            if filtered > peakValue {
                peakValue = filtered
                peakAt = t
            }
            addFeatures(lateral, rotation, elevation)
            if filtered < -threshold {
                troughValue = filtered
                troughAt = t
                state = .negative
            }
        case .negative:
            if filtered < troughValue {
                troughValue = filtered
                troughAt = t
            }
            addFeatures(lateral, rotation, elevation)
            if filtered > threshold {
                let amplitude = max(peakValue, -troughValue)
                let duration = t - startAt
                let symmetry = amplitude > 0 ? min(peakValue, -troughValue) / amplitude : 0
                let walking = duration >= 0.45 && duration <= 0.72
                    && rotationSum / Double(max(featureCount, 1)) < 0.30
                    && lateralSum / Double(max(featureCount, 1)) < 0.12
                let valid = amplitude >= threshold
                    && duration >= 0.6 && duration <= 4.2
                    && t - lastRepEnd >= 0.35
                    && symmetry >= 0.25
                    && !walking
                if valid {
                    let rep = Rep(
                        start: startAt,
                        peak: peakAt,
                        end: t,
                        amplitude: amplitude,
                        period: lastRepStart == 0 ? 0 : startAt - lastRepStart,
                        vertical: verticalSum / Double(max(featureCount, 1)),
                        lateral: lateralSum / Double(max(featureCount, 1)),
                        rotation: rotationSum / Double(max(featureCount, 1)),
                        elevation: elevationSum / Double(max(featureCount, 1)),
                        symmetry: symmetry
                    )
                    lastRepEnd = t
                    lastRepStart = startAt
                    // The closing positive half is the start of the next rep, not a lost sample.
                    begin(t, filtered, lateral, rotation, elevation, level: threshold)
                    return rep
                }
                begin(t, filtered, lateral, rotation, elevation, level: threshold)
            }
        }
        return nil
    }

    private mutating func begin(_ t: Double, _ value: Double, _ lateral: Double, _ rotation: Double,
                                _ elevation: Double, level: Double) {
        state = value >= 0 ? .positive : .negative
        startAt = t
        if value >= 0 {
            peakValue = value
            peakAt = t
            troughValue = -level
            troughAt = t
        } else {
            troughValue = value
            troughAt = t
            peakValue = level
            peakAt = t
        }
        verticalSum = abs(value)
        lateralSum = lateral
        rotationSum = rotation
        elevationSum = elevation
        featureCount = 1
    }

    private mutating func addFeatures(_ lateral: Double, _ rotation: Double, _ elevation: Double) {
        verticalSum += abs(filtered)
        lateralSum += lateral
        rotationSum += rotation
        elevationSum += elevation
        featureCount += 1
    }
}
