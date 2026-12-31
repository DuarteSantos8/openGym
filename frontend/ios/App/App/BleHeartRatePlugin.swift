import Capacitor
import CoreBluetooth
import Foundation
import UIKit

/**
 * Standard Bluetooth Low Energy Heart Rate Monitor (0x180D / 0x2A37) plugin for iOS.
 *
 * Designed for real-world BLE sensors — including OS-connected peripherals such as Fitbit
 * in Heart Rate Broadcast mode that stop advertising while linked to iOS — by combining:
 *   1. `retrieveConnectedPeripherals(withServices: [0x180D])` alongside active BLE scanning.
 *   2. Lazy `CBCentralManager` startup (no Bluetooth prompt until the user scans/saves a sensor
 *      or iOS restores a background central).
 *   3. Background execution (`UIBackgroundModes: bluetooth-central`) with CoreBluetooth state
 *      restoration and durable JSONL sample buffering (`BleHrSampleBuffer`) so readings gathered
 *      with the screen locked survive WebView suspension or app termination.
 *
 * BLE heart rate is kept strictly in openGym's workout log and never written to Apple Health,
 * avoiding duplicate HR samples alongside companion apps (Fitbit, Garmin, Polar, etc.).
 */
@objc(BleHeartRatePlugin)
public class BleHeartRatePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BleHeartRatePlugin"
    public let jsName = "BleHeartRate"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startScan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopScan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "samples", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearSamples", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        let mgr = BleHrManager.shared
        mgr.onStateChange = { [weak self] payload in
            self?.notifyListeners("stateChange", data: payload)
        }
        mgr.onDeviceFound = { [weak self] payload in
            self?.notifyListeners("deviceFound", data: payload)
        }
        mgr.onHeartRate = { [weak self] payload in
            self?.notifyListeners("heartRate", data: payload)
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        BleHrManager.shared.status { payload in
            call.resolve(payload)
        }
    }

    @objc func startScan(_ call: CAPPluginCall) {
        let includeConnected = call.getBool("includeConnected") ?? true
        let timeoutMs = call.getInt("timeoutMs") ?? 12_000
        BleHrManager.shared.startScan(includeConnected: includeConnected, timeoutMs: timeoutMs) { payload in
            call.resolve(payload)
        }
    }

    @objc func stopScan(_ call: CAPPluginCall) {
        BleHrManager.shared.stopScan { payload in
            call.resolve(payload)
        }
    }

    @objc func connect(_ call: CAPPluginCall) {
        guard let deviceId = call.getString("deviceId"), !deviceId.isEmpty else {
            call.resolve(["ok": false, "reason": "missing_device_id"])
            return
        }
        let name = call.getString("name")
        let autoReconnect = call.getBool("autoReconnect") ?? true
        BleHrManager.shared.connect(deviceId: deviceId, name: name, autoReconnect: autoReconnect) { payload in
            call.resolve(payload)
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        let forget = call.getBool("forget") ?? false
        BleHrManager.shared.disconnect(forget: forget) { payload in
            call.resolve(payload)
        }
    }

    @objc func startRecording(_ call: CAPPluginCall) {
        guard let wid = call.getString("wid"), !wid.isEmpty else {
            call.resolve(["ok": false, "reason": "missing_wid"])
            return
        }
        let startedAt = call.getDouble("startedAt") ?? (Date().timeIntervalSince1970 * 1000)
        BleHrManager.shared.startRecording(wid: wid, startedAtMs: Int64(startedAt)) { payload in
            call.resolve(payload)
        }
    }

    @objc func stopRecording(_ call: CAPPluginCall) {
        let wid = call.getString("wid")
        let keepSamples = call.getBool("keepSamples") ?? false
        BleHrManager.shared.stopRecording(wid: wid, keepSamples: keepSamples) { payload in
            call.resolve(payload)
        }
    }

    @objc func samples(_ call: CAPPluginCall) {
        let wid = call.getString("wid")
        let since = call.getDouble("since").map { Int64($0) }
        BleHrManager.shared.samples(wid: wid, sinceMs: since) { list in
            call.resolve(["samples": list])
        }
    }

    @objc func clearSamples(_ call: CAPPluginCall) {
        let wid = call.getString("wid")
        BleHrManager.shared.clearSamples(wid: wid) {
            call.resolve(["ok": true])
        }
    }
}

/**
 * Process-wide CoreBluetooth Heart Rate coordinator.
 * All mutable state is accessed strictly on `queue`.
 */
final class BleHrManager: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    static let shared = BleHrManager()

    private static let hrServiceUUID = CBUUID(string: "180D")
    private static let hrMeasurementUUID = CBUUID(string: "2A37")

    private enum PrefKey {
        static let deviceId = "bleHr.deviceId"
        static let deviceName = "bleHr.deviceName"
        static let enabled = "bleHr.enabled"
        static let recordingWid = "bleHr.recordingWid"
        static let recordingStart = "bleHr.recordingStart"
    }

    private let queue = DispatchQueue(label: "ch.duartesantos.opengym.ble-hr")
    private let defaults = UserDefaults.standard

    private var central: CBCentralManager?
    private var discovered: [UUID: CBPeripheral] = [:]
    private var activePeripheral: CBPeripheral?
    private var activeDeviceId: UUID?
    private var activeDeviceName: String?
    private var autoReconnect = false

    private var connectionState: String = "idle" // idle | scanning | connecting | connected | reconnecting
    private var scanWorkItem: DispatchWorkItem?
    private var pendingScan: (includeConnected: Bool, timeoutMs: Int)?
    private var pendingConnectId: UUID?

    private var recordingWid: String?
    private var recordingStartMs: Int64?
    private var buffer: BleHrSampleBuffer?
    private var throttle = BleHrThrottle(minIntervalMs: 1000, minDeltaBpm: 3)
    private var lastContactLost = false
    private var staleRestoredPeripherals: [CBPeripheral] = []

    var onStateChange: (([String: Any]) -> Void)?
    var onDeviceFound: (([String: Any]) -> Void)?
    var onHeartRate: (([String: Any]) -> Void)?

    private override init() {
        super.init()
        if let rawId = defaults.string(forKey: PrefKey.deviceId), let uuid = UUID(uuidString: rawId) {
            activeDeviceId = uuid
            activeDeviceName = defaults.string(forKey: PrefKey.deviceName)
        }
        if let wid = defaults.string(forKey: PrefKey.recordingWid), !wid.isEmpty {
            let start = Int64(defaults.double(forKey: PrefKey.recordingStart))
            recordingWid = wid
            recordingStartMs = start > 0 ? start : nil
            buffer = BleHrSampleBuffer(fileURL: bufferURL(for: wid))
        }
    }

    /// Called from AppDelegate.didFinishLaunchingWithOptions. Never triggers the Bluetooth prompt
    /// unless a workout recording is active or iOS is restoring our background central.
    func restoreIfNeeded(launchOptions: [UIApplication.LaunchOptionsKey: Any]?) {
        let restored = (launchOptions?[.bluetoothCentrals] as? [String]) ?? []
        queue.async {
            let savedId = self.defaults.string(forKey: PrefKey.deviceId)
            let enabled = self.defaults.bool(forKey: PrefKey.enabled)
            guard BleHrPolicy.shouldStartAtLaunch(
                savedDeviceId: savedId,
                enabled: enabled,
                recordingWid: self.recordingWid,
                restoredIdentifiers: restored
            ) else {
                return
            }
            _ = self.ensureCentral()
        }
    }

    // MARK: - Public API (dispatched onto `queue`)

    func status(completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            let payload = self.buildStatusPayload()
            DispatchQueue.main.async { completion(payload) }
        }
    }

    func startScan(includeConnected: Bool, timeoutMs: Int, completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            guard Self.isRadioSupported else {
                DispatchQueue.main.async { completion(["ok": false, "reason": "unsupported"]) }
                return
            }
            let c = self.ensureCentral()
            let perm = Self.permissionString()
            if perm == "denied" {
                DispatchQueue.main.async { completion(["ok": false, "reason": "denied"]) }
                return
            }
            if c.state == .poweredOff {
                DispatchQueue.main.async { completion(["ok": false, "reason": "bluetooth_off"]) }
                return
            }
            self.discovered.removeAll()
            if c.state == .poweredOn {
                self.beginScanInternal(c, includeConnected: includeConnected, timeoutMs: timeoutMs)
            } else {
                self.pendingScan = (includeConnected, timeoutMs)
                self.setState("scanning")
            }
            DispatchQueue.main.async { completion(["ok": true]) }
        }
    }

    func stopScan(completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            self.stopScanInternal()
            DispatchQueue.main.async { completion(["ok": true]) }
        }
    }

    func connect(deviceId: String, name: String?, autoReconnect: Bool, completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            guard Self.isRadioSupported else {
                DispatchQueue.main.async { completion(["ok": false, "reason": "unsupported"]) }
                return
            }
            guard let uuid = UUID(uuidString: deviceId) else {
                DispatchQueue.main.async { completion(["ok": false, "reason": "invalid_device_id"]) }
                return
            }
            let c = self.ensureCentral()
            self.activeDeviceId = uuid
            let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines)
            if let trimmed = trimmed, !trimmed.isEmpty {
                self.activeDeviceName = trimmed
            }
            self.autoReconnect = autoReconnect
            self.defaults.set(uuid.uuidString, forKey: PrefKey.deviceId)
            if let n = self.activeDeviceName { self.defaults.set(n, forKey: PrefKey.deviceName) }
            self.defaults.set(true, forKey: PrefKey.enabled)

            if c.state == .poweredOn {
                let started = self.connectInternal(c, uuid: uuid, reconnecting: false)
                let dev = self.currentDevicePayload()
                DispatchQueue.main.async {
                    var res: [String: Any] = ["ok": started]
                    if let dev = dev { res["device"] = dev }
                    if !started { res["reason"] = "not_found" }
                    completion(res)
                }
            } else {
                self.pendingConnectId = uuid
                self.setState("connecting")
                let dev = self.currentDevicePayload()
                DispatchQueue.main.async {
                    var res: [String: Any] = ["ok": true]
                    if let dev = dev { res["device"] = dev }
                    completion(res)
                }
            }
        }
    }

    func disconnect(forget: Bool, completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            self.pendingConnectId = nil
            self.autoReconnect = false
            self.stopScanInternal(emit: false)
            if let p = self.activePeripheral, let c = self.central {
                self.unsubscribeHr(from: p)
                c.cancelPeripheralConnection(p)
            }
            self.activePeripheral = nil
            if forget {
                self.activeDeviceId = nil
                self.activeDeviceName = nil
                self.defaults.removeObject(forKey: PrefKey.deviceId)
                self.defaults.removeObject(forKey: PrefKey.deviceName)
                self.defaults.set(false, forKey: PrefKey.enabled)
            }
            self.setState("idle")
            DispatchQueue.main.async { completion(["ok": true]) }
        }
    }

    func startRecording(wid: String, startedAtMs: Int64, completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            guard Self.isRadioSupported else {
                DispatchQueue.main.async { completion(["ok": false, "reason": "unsupported"]) }
                return
            }
            guard let targetId = self.activeDeviceId else {
                DispatchQueue.main.async { completion(["ok": false, "reason": "no_device"]) }
                return
            }
            if self.recordingWid != wid {
                self.recordingWid = wid
                self.recordingStartMs = startedAtMs
                self.buffer = BleHrSampleBuffer(fileURL: self.bufferURL(for: wid))
                self.defaults.set(wid, forKey: PrefKey.recordingWid)
                self.defaults.set(Double(startedAtMs), forKey: PrefKey.recordingStart)
            }
            self.autoReconnect = true
            self.defaults.set(true, forKey: PrefKey.enabled)
            let c = self.ensureCentral()
            if c.state == .poweredOn {
                if self.activePeripheral?.identifier != targetId || self.activePeripheral?.state != .connected {
                    _ = self.connectInternal(c, uuid: targetId, reconnecting: false)
                } else {
                    self.throttle.reset()
                    self.lastContactLost = false
                    self.activePeripheral?.delegate = self
                    self.activePeripheral?.discoverServices([Self.hrServiceUUID])
                }
            } else {
                self.pendingConnectId = targetId
                self.setState("connecting")
            }
            let res: [String: Any] = ["ok": true, "wid": wid, "startedAt": Double(self.recordingStartMs ?? startedAtMs)]
            DispatchQueue.main.async { completion(res) }
        }
    }

    func stopRecording(wid: String?, keepSamples: Bool, completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            let targetWid = wid ?? self.recordingWid
            let buf: BleHrSampleBuffer?
            if let current = self.buffer, targetWid == nil || targetWid == self.recordingWid {
                buf = current
            } else if let w = targetWid {
                buf = BleHrSampleBuffer(fileURL: self.bufferURL(for: w))
            } else {
                buf = nil
            }
            let out = buf?.read(since: nil) ?? []
            if !keepSamples {
                buf?.clear()
            }
            if targetWid == nil || targetWid == self.recordingWid {
                self.recordingWid = nil
                self.recordingStartMs = nil
                self.buffer = nil
                self.defaults.removeObject(forKey: PrefKey.recordingWid)
                self.defaults.removeObject(forKey: PrefKey.recordingStart)
                // Release the peripheral link after the workout ends to conserve battery and let
                // watches such as Fitbit stop Heart Rate Broadcast cleanly.
                self.autoReconnect = false
                self.pendingConnectId = nil
                if let p = self.activePeripheral, let c = self.central {
                    self.unsubscribeHr(from: p)
                    c.cancelPeripheralConnection(p)
                }
                self.activePeripheral = nil
                self.setState("idle")
            }
            let payload: [String: Any] = ["ok": true, "samples": out]
            DispatchQueue.main.async { completion(payload) }
        }
    }

    func samples(wid: String?, sinceMs: Int64?, completion: @escaping ([[Double]]) -> Void) {
        queue.async {
            let out: [[Double]]
            if let current = self.buffer, wid == nil || wid == self.recordingWid {
                out = current.read(since: sinceMs)
            } else if let w = wid, !w.isEmpty {
                out = BleHrSampleBuffer(fileURL: self.bufferURL(for: w)).read(since: sinceMs)
            } else {
                out = []
            }
            DispatchQueue.main.async { completion(out) }
        }
    }

    func clearSamples(wid: String?, completion: @escaping () -> Void) {
        queue.async {
            if let w = wid, !w.isEmpty {
                if w == self.recordingWid {
                    self.buffer?.clear()
                } else {
                    BleHrSampleBuffer(fileURL: self.bufferURL(for: w)).clear()
                }
            } else {
                self.buffer?.clear()
            }
            DispatchQueue.main.async { completion() }
        }
    }

    // MARK: - Internal CoreBluetooth helpers

    private static var isRadioSupported: Bool {
        #if targetEnvironment(simulator)
        return false
        #else
        return true
        #endif
    }

    private func ensureCentral() -> CBCentralManager {
        if let existing = central { return existing }
        let options: [String: Any] = [
            CBCentralManagerOptionRestoreIdentifierKey: BleHrPolicy.restoreIdentifier,
            CBCentralManagerOptionShowPowerAlertKey: true,
        ]
        let mgr = CBCentralManager(delegate: self, queue: queue, options: options)
        central = mgr
        return mgr
    }

    private func beginScanInternal(_ central: CBCentralManager, includeConnected: Bool, timeoutMs: Int) {
        stopScanInternal(emit: false)
        setState("scanning")

        // 1. OS-connected peripherals exposing 0x180D (Fitbit HR broadcast, etc.) that do not advertise.
        if includeConnected {
            let connected = central.retrieveConnectedPeripherals(withServices: [Self.hrServiceUUID])
            for p in connected {
                discovered[p.identifier] = p
                emitDeviceFound(peripheral: p, rssi: nil, alreadyConnected: true)
            }
        }

        // 2. Active scan for advertising BLE HR straps (Polar, Garmin, Wahoo, etc.).
        central.scanForPeripherals(
            withServices: [Self.hrServiceUUID],
            options: [CBCentralManagerScanOptionAllowDuplicatesKey: false]
        )

        let secs = max(2.0, min(60.0, Double(timeoutMs) / 1000.0))
        let work = DispatchWorkItem { [weak self] in
            self?.stopScanInternal()
        }
        scanWorkItem = work
        queue.asyncAfter(deadline: .now() + secs, execute: work)
    }

    private func stopScanInternal(emit: Bool = true) {
        scanWorkItem?.cancel()
        scanWorkItem = nil
        pendingScan = nil
        if let c = central, c.state == .poweredOn, c.isScanning {
            c.stopScan()
        }
        if connectionState == "scanning" {
            let next = activePeripheral?.state == .connected ? "connected" : "idle"
            if emit { setState(next) } else { connectionState = next }
        }
    }

    private func unsubscribeHr(from peripheral: CBPeripheral) {
        guard peripheral.state == .connected,
              let service = peripheral.services?.first(where: { $0.uuid == Self.hrServiceUUID }),
              let hrChar = service.characteristics?.first(where: { $0.uuid == Self.hrMeasurementUUID }),
              hrChar.isNotifying else { return }
        peripheral.setNotifyValue(false, for: hrChar)
    }

    @discardableResult
    private func connectInternal(_ central: CBCentralManager, uuid: UUID, reconnecting: Bool) -> Bool {
        stopScanInternal(emit: false)
        if let existing = activePeripheral, existing.identifier != uuid {
            unsubscribeHr(from: existing)
            central.cancelPeripheralConnection(existing)
            activePeripheral = nil
        }

        var target = discovered[uuid]
        if target == nil {
            target = central.retrievePeripherals(withIdentifiers: [uuid]).first
        }
        if target == nil {
            target = central.retrieveConnectedPeripherals(withServices: [Self.hrServiceUUID])
                .first(where: { $0.identifier == uuid })
        }
        guard let peripheral = target else {
            setState("idle", error: "device_not_found")
            return false
        }

        discovered[uuid] = peripheral
        activePeripheral = peripheral
        peripheral.delegate = self
        if let pName = peripheral.name, !pName.isEmpty {
            activeDeviceName = pName
            defaults.set(pName, forKey: PrefKey.deviceName)
        }

        if peripheral.state == .connected {
            setState("connecting")
            peripheral.discoverServices([Self.hrServiceUUID])
        } else {
            setState(reconnecting ? "reconnecting" : "connecting")
            central.connect(peripheral, options: nil)
        }
        return true
    }

    private func bufferURL(for wid: String) -> URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("ble-hr", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent(BleHrSampleBuffer.fileName(forWorkoutId: wid))
    }

    // MARK: - Payload helpers

    private static func permissionString() -> String {
        guard isRadioSupported else { return "unsupported" }
        switch CBManager.authorization {
        case .allowedAlways: return "granted"
        case .denied, .restricted: return "denied"
        case .notDetermined: return "unknown"
        @unknown default: return "unknown"
        }
    }

    private func bluetoothStateString() -> String {
        guard Self.isRadioSupported else { return "unknown" }
        guard let c = central else { return "unknown" }
        switch c.state {
        case .poweredOn: return "on"
        case .poweredOff: return "off"
        case .resetting: return "resetting"
        case .unauthorized, .unsupported, .unknown: return "unknown"
        @unknown default: return "unknown"
        }
    }

    private func currentDevicePayload() -> [String: Any]? {
        guard let id = activeDeviceId else { return nil }
        return [
            "id": id.uuidString,
            "name": activeDeviceName ?? activePeripheral?.name ?? "Heart rate sensor",
        ]
    }

    private func buildStatusPayload(error: String? = nil) -> [String: Any] {
        var out: [String: Any] = [
            "supported": Self.isRadioSupported,
            "permission": Self.permissionString(),
            "bluetooth": bluetoothStateString(),
            "state": connectionState,
        ]
        if let dev = currentDevicePayload() { out["device"] = dev } else { out["device"] = NSNull() }
        if let wid = recordingWid { out["recordingWid"] = wid } else { out["recordingWid"] = NSNull() }
        if let start = recordingStartMs { out["recordingStart"] = Double(start) } else { out["recordingStart"] = NSNull() }
        if let err = error { out["error"] = err }
        return out
    }

    private func setState(_ next: String, error: String? = nil) {
        connectionState = next
        let payload = buildStatusPayload(error: error)
        DispatchQueue.main.async { [weak self] in
            self?.onStateChange?(payload)
        }
    }

    private func emitDeviceFound(peripheral: CBPeripheral, rssi: NSNumber?, alreadyConnected: Bool) {
        let name = (peripheral.name?.trimmingCharacters(in: .whitespacesAndNewlines)).flatMap { $0.isEmpty ? nil : $0 } ?? "Heart rate sensor"
        var payload: [String: Any] = [
            "id": peripheral.identifier.uuidString,
            "name": name,
            "alreadyConnected": alreadyConnected,
        ]
        if let r = rssi, r.intValue != 127 { payload["rssi"] = r.intValue }
        DispatchQueue.main.async { [weak self] in
            self?.onDeviceFound?(payload)
        }
    }

    // MARK: - CBCentralManagerDelegate

    func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        let restored = (dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral]) ?? []
        guard let targetId = activeDeviceId, recordingWid != nil else {
            // No active workout: release any restored peripheral links once Bluetooth powers on.
            staleRestoredPeripherals = restored
            return
        }
        if let p = restored.first(where: { $0.identifier == targetId }) ?? restored.first {
            activePeripheral = p
            discovered[p.identifier] = p
            p.delegate = self
            if let pName = p.name, !pName.isEmpty { activeDeviceName = pName }
            autoReconnect = true
            if p.state == .connected {
                connectionState = "connecting"
            } else if BleHrPolicy.shouldAutoReconnect(autoReconnect: autoReconnect, recordingWid: recordingWid, hasTargetDevice: true, bluetoothOn: true) {
                connectionState = "reconnecting"
            }
        }
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        switch central.state {
        case .poweredOn:
            if !staleRestoredPeripherals.isEmpty {
                let stale = staleRestoredPeripherals
                staleRestoredPeripherals = []
                for p in stale {
                    unsubscribeHr(from: p)
                    central.cancelPeripheralConnection(p)
                }
            }
            if let scan = pendingScan {
                pendingScan = nil
                beginScanInternal(central, includeConnected: scan.includeConnected, timeoutMs: scan.timeoutMs)
                return
            }
            if let pendingId = pendingConnectId {
                pendingConnectId = nil
                _ = connectInternal(central, uuid: pendingId, reconnecting: false)
                return
            }
            if let p = activePeripheral, p.state == .connected {
                p.delegate = self
                p.discoverServices([Self.hrServiceUUID])
                return
            }
            if let targetId = activeDeviceId,
               BleHrPolicy.shouldAutoReconnect(autoReconnect: autoReconnect, recordingWid: recordingWid, hasTargetDevice: true, bluetoothOn: true) {
                _ = connectInternal(central, uuid: targetId, reconnecting: true)
                return
            }
            setState(connectionState == "scanning" ? "idle" : connectionState)
        case .poweredOff, .unauthorized, .unsupported:
            stopScanInternal(emit: false)
            setState("idle", error: central.state == .poweredOff ? "bluetooth_off" : "permission")
        case .resetting, .unknown:
            setState(connectionState)
        @unknown default:
            setState(connectionState)
        }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        discovered[peripheral.identifier] = peripheral
        emitDeviceFound(peripheral: peripheral, rssi: RSSI, alreadyConnected: false)
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        guard peripheral.identifier == activeDeviceId else {
            central.cancelPeripheralConnection(peripheral)
            return
        }
        activePeripheral = peripheral
        peripheral.delegate = self
        if let pName = peripheral.name, !pName.isEmpty {
            activeDeviceName = pName
            defaults.set(pName, forKey: PrefKey.deviceName)
        }
        throttle.reset()
        lastContactLost = false
        peripheral.discoverServices([Self.hrServiceUUID])
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        guard peripheral.identifier == activeDeviceId else { return }
        if BleHrPolicy.shouldAutoReconnect(autoReconnect: autoReconnect, recordingWid: recordingWid, hasTargetDevice: true, bluetoothOn: central.state == .poweredOn) {
            setState("reconnecting", error: error?.localizedDescription)
            central.connect(peripheral, options: nil)
        } else {
            setState("idle", error: error?.localizedDescription ?? "connect_failed")
        }
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        guard peripheral.identifier == activeDeviceId else { return }
        if BleHrPolicy.shouldAutoReconnect(autoReconnect: autoReconnect, recordingWid: recordingWid, hasTargetDevice: true, bluetoothOn: central.state == .poweredOn) {
            setState("reconnecting")
            central.connect(peripheral, options: nil)
        } else {
            setState("idle")
        }
    }

    // MARK: - CBPeripheralDelegate

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard error == nil, let service = peripheral.services?.first(where: { $0.uuid == Self.hrServiceUUID }) else {
            setState("idle", error: error?.localizedDescription ?? "service_not_found")
            return
        }
        peripheral.discoverCharacteristics([Self.hrMeasurementUUID], for: service)
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard error == nil,
              let hrChar = service.characteristics?.first(where: { $0.uuid == Self.hrMeasurementUUID }) else {
            setState("idle", error: error?.localizedDescription ?? "characteristic_not_found")
            return
        }
        // Always assert notification subscription; on OS-shared peripherals (e.g. Fitbit),
        // cached `isNotifying == true` after state restoration can otherwise stay silent.
        let alreadyNotifying = hrChar.isNotifying
        peripheral.setNotifyValue(true, for: hrChar)
        if alreadyNotifying {
            setState("connected")
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        guard characteristic.uuid == Self.hrMeasurementUUID else { return }
        if let error = error {
            setState("idle", error: error.localizedDescription)
            return
        }
        if characteristic.isNotifying {
            setState("connected")
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard error == nil,
              characteristic.uuid == Self.hrMeasurementUUID,
              let data = characteristic.value,
              let measurement = BleHrPacket.parseMeasurement(data) else { return }

        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let deviceName = activeDeviceName ?? peripheral.name ?? "Heart rate sensor"

        if let bpm = measurement.bpm {
            lastContactLost = false
            if recordingWid != nil {
                buffer?.append(ms: nowMs, bpm: bpm)
            }
            if throttle.shouldEmit(bpm: bpm, atMs: nowMs) {
                var payload: [String: Any] = [
                    "bpm": bpm,
                    "at": Double(nowMs),
                    "device": deviceName,
                ]
                if let contact = measurement.contact { payload["contact"] = contact }
                DispatchQueue.main.async { [weak self] in
                    self?.onHeartRate?(payload)
                }
            }
        } else if measurement.contact == false && !lastContactLost {
            lastContactLost = true
            let payload: [String: Any] = [
                "bpm": 0,
                "at": Double(nowMs),
                "device": deviceName,
                "contact": false,
            ]
            DispatchQueue.main.async { [weak self] in
                self?.onHeartRate?(payload)
            }
        }
    }
}
