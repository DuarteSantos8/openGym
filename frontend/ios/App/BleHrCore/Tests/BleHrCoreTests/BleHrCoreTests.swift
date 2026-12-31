import XCTest
@testable import BleHrCore

final class BleHrCoreTests: XCTestCase {
    func testParseUInt8HeartRate() {
        // flags = 0x00 (UInt8, contact not supported), bpm = 132
        let m = BleHrPacket.parseMeasurement(Data([0x00, 132]))
        XCTAssertEqual(m, BleHrPacket.Measurement(bpm: 132, contact: nil))
    }

    func testParseUInt16LittleEndianHeartRate() {
        // flags = 0x01 (UInt16), 205 = 0x00CD -> [0xCD, 0x00]
        let m = BleHrPacket.parseMeasurement(Data([0x01, 0xCD, 0x00]))
        XCTAssertEqual(m, BleHrPacket.Measurement(bpm: 205, contact: nil))
    }

    func testParseSensorContactSupportedAndDetected() {
        // flags = 0x06 (contact supported + detected), bpm = 148
        let m = BleHrPacket.parseMeasurement(Data([0x06, 148]))
        XCTAssertEqual(m, BleHrPacket.Measurement(bpm: 148, contact: true))
    }

    func testParseSensorContactLostReturnsNoBpm() {
        // flags = 0x04 (contact supported, NOT detected), bpm = 0 or stale 120
        XCTAssertEqual(BleHrPacket.parseMeasurement(Data([0x04, 0])), BleHrPacket.Measurement(bpm: nil, contact: false))
        XCTAssertEqual(BleHrPacket.parseMeasurement(Data([0x04, 120])), BleHrPacket.Measurement(bpm: nil, contact: false))
    }

    func testParseIgnoresEnergyAndRrTrailingBytes() {
        // flags = 0x1E (UInt8 + contact detected + energy + RR), bpm = 155 + trailing bytes
        let m = BleHrPacket.parseMeasurement(Data([0x1E, 155, 0x10, 0x00, 0x20, 0x03]))
        XCTAssertEqual(m, BleHrPacket.Measurement(bpm: 155, contact: true))
    }

    func testParseRejectsShortOrImplausiblePackets() {
        XCTAssertNil(BleHrPacket.parseMeasurement(Data()))
        XCTAssertNil(BleHrPacket.parseMeasurement(Data([0x00])))
        XCTAssertNil(BleHrPacket.parseMeasurement(Data([0x01, 100]))) // UInt16 missing high byte
        XCTAssertNil(BleHrPacket.parseMeasurement(Data([0x00, 0])))
        XCTAssertNil(BleHrPacket.parseMeasurement(Data([0x00, 24])))
        XCTAssertNil(BleHrPacket.parseMeasurement(Data([0x00, 251])))
        XCTAssertNil(BleHrPacket.parseMeasurement(Data([0x01, 0x04, 0x01]))) // 260 bpm
    }

    func testSampleBufferDedupsSortsAndPersistsToDisk() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("blehr-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let file = dir.appendingPathComponent(BleHrSampleBuffer.fileName(forWorkoutId: "w/123:abc"))
        XCTAssertEqual(file.lastPathComponent, "ble-hr-w_123_abc.jsonl")

        let buf = BleHrSampleBuffer(fileURL: file)
        XCTAssertTrue(buf.append(ms: 10_000, bpm: 120))
        XCTAssertFalse(buf.append(ms: 10_300, bpm: 121)) // within 500ms dedup window
        XCTAssertTrue(buf.append(ms: 11_000, bpm: 125))
        XCTAssertTrue(buf.append(ms: 9_000, bpm: 115))   // out-of-order insert stays sorted
        XCTAssertFalse(buf.append(ms: 12_000, bpm: 10))  // out-of-range bpm ignored

        XCTAssertEqual(buf.read(), [[9_000, 115], [10_000, 120], [11_000, 125]])
        XCTAssertEqual(buf.read(since: 10_000), [[10_000, 120], [11_000, 125]])

        // Reload from disk (simulates app jetsam + recovery)
        let reloaded = BleHrSampleBuffer(fileURL: file)
        XCTAssertEqual(reloaded.read(), [[9_000, 115], [10_000, 120], [11_000, 125]])

        reloaded.clear()
        XCTAssertEqual(reloaded.read(), [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    func testThrottle() {
        var th = BleHrThrottle(minIntervalMs: 1000, minDeltaBpm: 3)
        XCTAssertTrue(th.shouldEmit(bpm: 120, atMs: 1000))
        XCTAssertFalse(th.shouldEmit(bpm: 121, atMs: 1500)) // <1000ms and delta <3
        XCTAssertTrue(th.shouldEmit(bpm: 124, atMs: 1600))  // delta >=3
        XCTAssertFalse(th.shouldEmit(bpm: 124, atMs: 2000)) // <1000ms since 1600
        XCTAssertTrue(th.shouldEmit(bpm: 124, atMs: 2600))  // >=1000ms since 1600
        th.reset()
        XCTAssertTrue(th.shouldEmit(bpm: 124, atMs: 2650))
    }

    func testPolicyLazyLaunchAndReconnect() {
        XCTAssertFalse(BleHrPolicy.shouldStartAtLaunch(savedDeviceId: nil, enabled: false, recordingWid: nil, restoredIdentifiers: []))
        XCTAssertFalse(BleHrPolicy.shouldStartAtLaunch(savedDeviceId: "uuid-1", enabled: false, recordingWid: "w1", restoredIdentifiers: []))
        XCTAssertFalse(BleHrPolicy.shouldStartAtLaunch(savedDeviceId: "uuid-1", enabled: true, recordingWid: nil, restoredIdentifiers: []))
        XCTAssertTrue(BleHrPolicy.shouldStartAtLaunch(savedDeviceId: "uuid-1", enabled: true, recordingWid: "w1", restoredIdentifiers: []))
        XCTAssertTrue(BleHrPolicy.shouldStartAtLaunch(savedDeviceId: nil, enabled: false, recordingWid: nil, restoredIdentifiers: [BleHrPolicy.restoreIdentifier]))

        XCTAssertTrue(BleHrPolicy.shouldAutoReconnect(autoReconnect: false, recordingWid: "w1", hasTargetDevice: true, bluetoothOn: true))
        XCTAssertTrue(BleHrPolicy.shouldAutoReconnect(autoReconnect: true, recordingWid: nil, hasTargetDevice: true, bluetoothOn: true))
        XCTAssertFalse(BleHrPolicy.shouldAutoReconnect(autoReconnect: true, recordingWid: "w1", hasTargetDevice: true, bluetoothOn: false))
        XCTAssertFalse(BleHrPolicy.shouldAutoReconnect(autoReconnect: false, recordingWid: nil, hasTargetDevice: true, bluetoothOn: true))
    }
}
