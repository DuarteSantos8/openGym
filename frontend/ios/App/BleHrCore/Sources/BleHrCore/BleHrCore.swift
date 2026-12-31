import Foundation

/**
 * Bluetooth SIG Heart Rate Measurement (0x2A37) decoder.
 *
 * Byte 0 (flags):
 *   bit 0 (0x01): 0 = UInt8 BPM at byte 1, 1 = UInt16 little-endian BPM at bytes 1..2
 *   bit 1 (0x02): Sensor Contact Status (1 = detected, 0 = not detected)
 *   bit 2 (0x04): Sensor Contact Supported (1 = bit 1 is valid)
 *   bit 3 (0x08): Energy Expended present (ignored)
 *   bit 4 (0x10): RR-Interval present (ignored)
 */
public enum BleHrPacket {
    /// Same plausible range as frontend lib/heart-rate.js and PhoneWorkoutPlugin.swift.
    public static let minBpm = 25
    public static let maxBpm = 250

    public struct Measurement: Equatable {
        /// Valid BPM in [25, 250], or nil when sensor contact is lost.
        public let bpm: Int?
        /// nil when the sensor does not report contact status.
        public let contact: Bool?

        public init(bpm: Int?, contact: Bool?) {
            self.bpm = bpm
            self.contact = contact
        }
    }

    public static func parseMeasurement(_ data: Data) -> Measurement? {
        guard data.count >= 2 else { return nil }
        let start = data.startIndex
        let flags = data[start]
        let isUInt16 = (flags & 0x01) != 0
        let contactSupported = (flags & 0x04) != 0
        let contactDetected = (flags & 0x02) != 0
        let contact: Bool? = contactSupported ? contactDetected : nil

        let rawBpm: Int
        if isUInt16 {
            guard data.count >= 3 else { return nil }
            let lo = UInt16(data[start + 1])
            let hi = UInt16(data[start + 2])
            rawBpm = Int(lo | (hi << 8))
        } else {
            rawBpm = Int(data[start + 1])
        }

        // Explicit "no skin contact": surface contact=false so UI can warn, but never record BPM.
        if contact == false {
            return Measurement(bpm: nil, contact: false)
        }
        guard rawBpm >= minBpm && rawBpm <= maxBpm else { return nil }
        return Measurement(bpm: rawBpm, contact: contact)
    }
}

/**
 * Time-ordered native sample buffer backed by an append-only JSONL file (`[ms,bpm]\n`)
 * so samples gathered while the screen is locked survive WebView suspension or app jetsam.
 */
public final class BleHrSampleBuffer {
    public struct Sample: Equatable {
        public let ms: Int64
        public let bpm: Int
        public init(ms: Int64, bpm: Int) {
            self.ms = ms
            self.bpm = bpm
        }
    }

    /// Two readings closer than this are treated as duplicates of the same beat window.
    public static let dedupWindowMs: Int64 = 500
    /// 10 hours at 1 Hz: prevents unbounded memory growth on a forgotten workout.
    public static let maxSamples = 36_000

    public private(set) var samples: [Sample] = []
    public let fileURL: URL?

    public init(fileURL: URL? = nil) {
        self.fileURL = fileURL
        if fileURL != nil {
            loadFromDisk()
        }
    }

    /// Safe filename fragment for a workout id (prevents path traversal).
    public static func fileName(forWorkoutId wid: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        let cleaned = wid.unicodeScalars.map { allowed.contains($0) ? Character($0) : "_" }
        let safe = String(cleaned.prefix(80))
        return "ble-hr-\(safe.isEmpty ? "session" : safe).jsonl"
    }

    @discardableResult
    public func append(ms: Int64, bpm: Int) -> Bool {
        guard ms > 0, bpm >= BleHrPacket.minBpm, bpm <= BleHrPacket.maxBpm else { return false }
        var lo = 0, hi = samples.count
        while lo < hi {
            let mid = (lo + hi) / 2
            if samples[mid].ms < ms { lo = mid + 1 } else { hi = mid }
        }
        if lo < samples.count && abs(samples[lo].ms - ms) < Self.dedupWindowMs { return false }
        if lo > 0 && abs(samples[lo - 1].ms - ms) < Self.dedupWindowMs { return false }
        samples.insert(Sample(ms: ms, bpm: bpm), at: lo)
        if samples.count > Self.maxSamples {
            samples.removeFirst(samples.count - Self.maxSamples)
        }
        appendToDisk(ms: ms, bpm: bpm)
        return true
    }

    public func read(since: Int64? = nil) -> [[Double]] {
        let filtered: ArraySlice<Sample>
        if let since = since {
            var lo = 0, hi = samples.count
            while lo < hi {
                let mid = (lo + hi) / 2
                if samples[mid].ms < since { lo = mid + 1 } else { hi = mid }
            }
            filtered = samples[lo...]
        } else {
            filtered = samples[...]
        }
        return filtered.map { [Double($0.ms), Double($0.bpm)] }
    }

    public func clear() {
        samples.removeAll()
        if let url = fileURL {
            try? FileManager.default.removeItem(at: url)
        }
    }

    private func loadFromDisk() {
        guard let url = fileURL,
              let content = try? String(contentsOf: url, encoding: .utf8) else { return }
        for line in content.split(whereSeparator: \.isNewline) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            guard trimmed.hasPrefix("["), trimmed.hasSuffix("]") else { continue }
            let inner = trimmed.dropFirst().dropLast()
            let parts = inner.split(separator: ",")
            guard parts.count == 2,
                  let ms = Int64(parts[0].trimmingCharacters(in: .whitespaces)),
                  let bpm = Int(parts[1].trimmingCharacters(in: .whitespaces)),
                  ms > 0, bpm >= BleHrPacket.minBpm, bpm <= BleHrPacket.maxBpm else { continue }
            var lo = 0, hi = samples.count
            while lo < hi {
                let mid = (lo + hi) / 2
                if samples[mid].ms < ms { lo = mid + 1 } else { hi = mid }
            }
            if lo < samples.count && abs(samples[lo].ms - ms) < Self.dedupWindowMs { continue }
            if lo > 0 && abs(samples[lo - 1].ms - ms) < Self.dedupWindowMs { continue }
            samples.insert(Sample(ms: ms, bpm: bpm), at: lo)
        }
        if samples.count > Self.maxSamples {
            samples.removeFirst(samples.count - Self.maxSamples)
        }
    }

    private func appendToDisk(ms: Int64, bpm: Int) {
        guard let url = fileURL else { return }
        let line = "[\(ms),\(bpm)]\n"
        guard let bytes = line.data(using: .utf8) else { return }
        let fm = FileManager.default
        if !fm.fileExists(atPath: url.path) {
            try? fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? bytes.write(to: url, options: .atomic)
            return
        }
        if let fh = try? FileHandle(forWritingTo: url) {
            defer { try? fh.close() }
            _ = try? fh.seekToEnd()
            try? fh.write(contentsOf: bytes)
        }
    }
}

/**
 * Throttles live BPM events pushed across the Capacitor bridge to JS while the native buffer
 * retains every reading. Emits at most once per `minIntervalMs` unless BPM jumps by `minDeltaBpm`.
 */
public struct BleHrThrottle {
    public let minIntervalMs: Int64
    public let minDeltaBpm: Int
    private var lastEmitMs: Int64?
    private var lastBpm: Int?

    public init(minIntervalMs: Int64 = 1000, minDeltaBpm: Int = 3) {
        self.minIntervalMs = minIntervalMs
        self.minDeltaBpm = minDeltaBpm
    }

    public mutating func shouldEmit(bpm: Int, atMs: Int64) -> Bool {
        guard let prevMs = lastEmitMs, let prevBpm = lastBpm else {
            lastEmitMs = atMs
            lastBpm = bpm
            return true
        }
        if abs(bpm - prevBpm) >= minDeltaBpm || atMs - prevMs >= minIntervalMs {
            lastEmitMs = atMs
            lastBpm = bpm
            return true
        }
        return false
    }

    public mutating func reset() {
        lastEmitMs = nil
        lastBpm = nil
    }
}

/**
 * Pure policy helpers for lazy Bluetooth startup and background auto-reconnection.
 */
public enum BleHrPolicy {
    public static let restoreIdentifier = "ch.duartesantos.opengym.ble-hr"

    /// Whether CBCentralManager should be initialized at app launch without prompting new users.
    /// Kept strictly lazy: only wake CoreBluetooth at launch when iOS is restoring our central
    /// manager or an active workout recording is still in progress.
    public static func shouldStartAtLaunch(savedDeviceId: String?, enabled: Bool, recordingWid: String?, restoredIdentifiers: [String]) -> Bool {
        if restoredIdentifiers.contains(restoreIdentifier) { return true }
        guard enabled,
              let id = savedDeviceId, !id.isEmpty,
              let wid = recordingWid, !wid.isEmpty else { return false }
        return true
    }

    /// Whether a dropped peripheral connection should immediately queue a pending CoreBluetooth connect.
    public static func shouldAutoReconnect(autoReconnect: Bool, recordingWid: String?, hasTargetDevice: Bool, bluetoothOn: Bool) -> Bool {
        guard bluetoothOn, hasTargetDevice else { return false }
        return autoReconnect || (recordingWid != nil && !(recordingWid?.isEmpty ?? true))
    }
}
