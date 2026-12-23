import Foundation
import UIKit
#if canImport(ConnectIQ)
import ConnectIQ
#endif

/**
 * The iPhone's end of the Garmin link (docs/GARMIN.md, watch app in frontend/garmin): Garmin's
 * Connect IQ Mobile SDK. The Android twin is android/app/src/ciq/.../GarminLink.java; the page sees
 * both through WatchBridge (status `garmin`, sendSnapshot's `garmin`, the same queue file).
 *
 * On the iPhone the SDK talks to the watch itself over Bluetooth, but only to the watches the user
 * picked in Garmin Connect Mobile: `pick()` hands over to Garmin Connect (showDeviceSelection), which
 * comes back with them through the `opengym-ciq` URL scheme (Info.plist; SceneDelegate and
 * AppDelegate hand the URL here). They are kept on disk, so it is asked once.
 *
 * The SDK starts only once a Garmin was picked: it opens Bluetooth, and iOS then asks for it. An
 * iPhone without a Garmin never sees that question.
 *
 * Built with the SDK only when the Swift package is in the project (ios/ci/add-garmin.rb, which
 * CI and the release build run): without it, `canImport(ConnectIQ)` is false, this compiles to
 * "no Garmin" and Settings → Garmin says so.
 */
final class GarminLink: NSObject {
    static let shared = GarminLink()
    /// Garmin Connect Mobile comes back to the app with the picked watches through this scheme.
    static let urlScheme = "opengym-ciq"
    /// The watch app's id (frontend/garmin/manifest.xml).
    static let appId = UUID(uuidString: "3c533c63-754d-4018-9c00-0ad529e400b9")!
    /// The app's id in the Connect IQ Store (apps.garmin.com/apps/<id>, submitted 2026-11-09; docs/GARMIN.md).
    static let storeId: UUID? = UUID(uuidString: "62e66310-66de-4bdd-8e40-5d2c0d853a08")

    #if canImport(ConnectIQ)
    static let built = true
    private var started = false
    private var devices: [IQDevice] = []
    private var installed: [UUID: Bool] = [:]
    private var registered: Set<UUID> = []
    /// Watches whose openGym talked to us, and ones a message got through to, since the app started; and
    /// the workout a "not installed" one was last tried for (sendsTo, #2144).
    private var spoke: Set<UUID> = []
    private var took: Set<UUID> = []
    private var tried: [UUID: String] = [:]
    /// Counts the page's snapshots: one lost on the way goes again only while it is the latest.
    private var snapshotNo = 0
    private var lastSnapshot: [String: Any]?
    /// How the last message to a watch ended, since the app started (IQSendMessageResult, 0: delivered).
    private var lastSend: Int?
    /// Garmin Connect Mobile said it is missing (needsToInstallConnectMobile): Settings → Garmin says so.
    private var noConnect = false
    #else
    static let built = false
    #endif

    /// The SDK and this link's state live on the main thread (the SDK calls back there).
    static func onMain<T>(_ body: () -> T) -> T {
        Thread.isMainThread ? body() : DispatchQueue.main.sync(execute: body)
    }

    private var fileURL: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("garmin-devices.plist")
    }

    /// At launch: the SDK comes up when a Garmin was picked before (else it waits for `pick`).
    func start() {
        #if canImport(ConnectIQ)
        let saved = loadDevices()
        guard !saved.isEmpty else { return }
        startSDK()
        use(saved)
        #endif
    }

    /// Settings → Garmin → Choose watches: Garmin Connect Mobile opens with its list.
    func pick() -> Bool {
        #if canImport(ConnectIQ)
        startSDK()
        noConnect = false
        guard let ciq = ConnectIQ.sharedInstance() else { return false }
        DispatchQueue.main.async { ciq.showDeviceSelection() }
        return true
        #else
        return false
        #endif
    }

    /// Garmin Connect's answer to `pick`. Whether the URL was Garmin's.
    func handle(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == GarminLink.urlScheme else { return false }
        #if canImport(ConnectIQ)
        startSDK()
        noConnect = false
        let picked = (ConnectIQ.sharedInstance()?.parseDeviceSelectionResponse(from: url) as? [IQDevice]) ?? []
        // What was learned about the watches starts over: the app may be gone from one.
        spoke = []; took = []; tried = [:]
        // Always the latest list only (Garmin's guide): the ones not picked again are let go of.
        saveDevices(picked)
        use(picked)
        #endif
        return true
    }

    func status() -> [String: Any] {
        #if canImport(ConnectIQ)
        let list: [[String: Any]] = devices.map { d in
            var o: [String: Any] = ["id": d.uuid.uuidString, "name": d.friendlyName ?? d.modelName ?? "Garmin", "connected": connected(d)]
            if let inst = installed[d.uuid] { o["installed"] = inst }
            return o
        }
        return ["supported": true, "state": noConnect ? "no-gcm" : started ? "ready" : "idle", "installed": anyInstalled(), "reachable": anyReachable(),
                "store": GarminLink.storeId != nil, "devices": list, "picker": true,
                // For "Check the connection": ms since 1970, 0 for never; the SDK's IQSendMessageResult.
                "heardAt": WatchBridgePlugin.noted("garminHeardAt"), "deliveredAt": WatchBridgePlugin.noted("garminDeliveredAt"),
                "lastSend": lastSend.map { String($0) } ?? ""]
        #else
        return ["supported": false, "state": "build", "installed": false, "reachable": false, "store": false, "devices": [], "picker": false]
        #endif
    }

    func anyInstalled() -> Bool {
        #if canImport(ConnectIQ)
        return installed.values.contains(true)
        #else
        return false
        #endif
    }

    func anyReachable() -> Bool {
        #if canImport(ConnectIQ)
        return devices.contains { connected($0) && installed[$0.uuid] == true }
        #else
        return false
        #endif
    }

    /// A watch that is there, "not installed" by Garmin's word only: the page makes its snapshot all the same, for the try (#2144).
    func anyToTry() -> Bool {
        #if canImport(ConnectIQ)
        return devices.contains { connected($0) && installed[$0.uuid] == false }
        #else
        return false
        #endif
    }

    /// Whether a snapshot goes to this watch: always unless it is said to be without openGym, which is
    /// wrong for some (#2144). Such a one gets a try once per workout, and all that follow once a
    /// message got through (GarminUse.sendsTo on Android).
    static func sendsTo(connected: Bool, installed: Bool?, took: Bool, wid: String?, tried: String?) -> Bool {
        guard connected else { return false }
        return installed != false || took || (wid != nil && wid != tried)
    }

    /// Whether a snapshot that did not get through goes once more by itself, by the SDK's
    /// IQSendMessageResult (IQConstants.h): lost on the way (1 unknown, 2 internal, 5 busy, 8 timeout,
    /// 9 out of retries), and only the first time. Not to a watch that is away (it gets the latest
    /// when it connects) or without the app, nor one the watch will never take
    /// (GarminUse.sendsAgain on Android, #2167).
    static func sendsAgain(_ result: Int, first: Bool) -> Bool {
        first && [1, 2, 5, 8, 9].contains(result)
    }

    /// The page's Garmin snapshot (lib/garmin-snapshot.js) to every connected Garmin with the app.
    func send(_ json: String) -> Bool {
        #if canImport(ConnectIQ)
        guard let data = json.data(using: .utf8),
              let snap = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return false }
        let clean = GarminLink.monkey(snap) as? [String: Any] ?? [:]
        lastSnapshot = clean
        snapshotNo += 1
        let wid = (clean["active"] as? [String: Any])?["id"] as? String
        var any = false
        for d in devices where GarminLink.sendsTo(connected: connected(d), installed: installed[d.uuid],
                                                  took: took.contains(d.uuid), wid: wid, tried: tried[d.uuid]) {
            if installed[d.uuid] == false, let wid { tried[d.uuid] = wid }
            sendTo(d, clean)
            any = true
        }
        return any
        #else
        return false
        #endif
    }

    /// A workout started on the phone: each connected Garmin with the app asks "open openGym?".
    func open() -> Bool {
        #if canImport(ConnectIQ)
        guard started, let ciq = ConnectIQ.sharedInstance() else { return false }
        var any = false
        for d in devices where connected(d) && (installed[d.uuid] == true || took.contains(d.uuid)) {
            ciq.openAppRequest(app(for: d)) { _ in }
            any = true
        }
        return any
        #else
        return false
        #endif
    }

    /// The openGym page in the Connect IQ Store, once it is published there.
    func openStore() -> Bool {
        #if canImport(ConnectIQ)
        guard started, GarminLink.storeId != nil, let d = devices.first, let ciq = ConnectIQ.sharedInstance() else { return false }
        ciq.showStore(for: app(for: d))
        return true
        #else
        return false
        #endif
    }

    /// The snapshot as Connect IQ carries it: no nulls (a missing key reads as null on the watch).
    static func monkey(_ v: Any) -> Any? {
        if v is NSNull { return nil }
        if let d = v as? [String: Any] {
            var out: [String: Any] = [:]
            for (k, x) in d { if let y = monkey(x) { out[k] = y } }
            return out
        }
        if let a = v as? [Any] { return a.compactMap { monkey($0) } }
        return v
    }

    /// The watch's events as JSON, as the other watches send them; hello is for the bridge only.
    static func events(in message: Any) -> (events: [String], hello: Bool) {
        guard let dict = message as? [String: Any], let list = dict["events"] as? [Any] else { return ([], false) }
        var out: [String] = [], hello = false
        for case let ev as [String: Any] in list {
            guard let id = ev["id"] as? String, !id.isEmpty else { continue }
            if (ev["type"] as? String) == "hello" { hello = true; continue }
            if JSONSerialization.isValidJSONObject(ev), let data = try? JSONSerialization.data(withJSONObject: ev),
               let s = String(data: data, encoding: .utf8) { out.append(s) }
        }
        return (out, hello)
    }
}

#if canImport(ConnectIQ)
extension GarminLink: IQDeviceEventDelegate, IQAppMessageDelegate, IQUIOverrideDelegate {
    private func startSDK() {
        guard !started else { return }
        started = true
        ConnectIQ.sharedInstance()?.initialize(withUrlScheme: GarminLink.urlScheme, uiOverrideDelegate: self,
                                               stateRestorationIdentifier: "ch.opengym.app.garmin")
    }

    private func app(for d: IQDevice) -> IQApp {
        IQApp(uuid: GarminLink.appId, store: GarminLink.storeId ?? GarminLink.appId, device: d)
    }

    private func connected(_ d: IQDevice) -> Bool {
        ConnectIQ.sharedInstance()?.getDeviceStatus(d) == .connected
    }

    private func use(_ list: [IQDevice]) {
        guard let ciq = ConnectIQ.sharedInstance() else { return }
        devices = list
        installed = installed.filter { k, _ in list.contains { $0.uuid == k } }
        for d in list {
            // Once per watch: one no longer picked stays registered until the app restarts, but
            // gets nothing (it is not in `devices`) and what it sends is not asked for.
            if !registered.contains(d.uuid) {
                ciq.register(forDeviceEvents: d, delegate: self)
                ciq.register(forAppMessages: app(for: d), delegate: self)
                registered.insert(d.uuid)
            }
            askInstalled(d)
        }
        WatchLink.shared.tell("watchState", [:])
    }

    /// The link's state is the main thread's; the SDK's callbacks are brought there.
    private static func hop(_ body: @escaping () -> Void) {
        if Thread.isMainThread { body() } else { DispatchQueue.main.async(execute: body) }
    }

    private func askInstalled(_ d: IQDevice) {
        ConnectIQ.sharedInstance()?.getAppStatus(app(for: d)) { [weak self] st in
            GarminLink.hop {
                // No answer (the watch was not ready yet, or went away) is not a "no": what was
                // known stands, and the next time the watch is ready it is asked again.
                guard let self, let st else { return }
                // Nor is a "no" about a watch whose openGym has just talked to us (#2144).
                let now = st.isInstalled || self.spoke.contains(d.uuid)
                if self.installed[d.uuid] != now {
                    self.installed[d.uuid] = now
                    WatchLink.shared.tell("watchState", [:])
                }
                if now { self.sendTo(d, self.lastSnapshot) }
            }
        }
    }

    private func sendTo(_ d: IQDevice, _ snap: [String: Any]?, first: Bool = true) {
        guard let snap, let ciq = ConnectIQ.sharedInstance() else { return }
        let no = snapshotNo
        ciq.sendMessage(GarminLink.stamped(snap, now: Date()), to: app(for: d), progress: { _, _ in }, completion: { [weak self] result in
            let code = result.rawValue // 0: delivered
            GarminLink.hop {
                guard let self else { return }
                self.lastSend = Int(code)
                if code == 0 { WatchBridgePlugin.note("garminDeliveredAt") }
                if code == 0 { self.took.insert(d.uuid) } else { self.took.remove(d.uuid) }
                guard GarminLink.sendsAgain(code, first: first) else { return }
                // Lost on the way: once more, while it is still the latest (it names the events the watch
                // may let go of; nothing else would send it again before the next connect or hello).
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
                    guard let self, self.snapshotNo == no, self.devices.contains(where: { $0.uuid == d.uuid }) else { return }
                    self.sendTo(d, snap, first: false)
                }
            }
        })
    }

    /// The snapshot as it leaves for a watch, its `now` (the phone's clock, from which the watch
    /// works out how far off its own is: docs/WATCH_SYNC.md "Clocks") the moment it goes. The last
    /// one is kept and sent again at a hello or a reconnect, maybe minutes after the page made it;
    /// with the page's time the watch would take those minutes for its clock being off. One
    /// without `now` (an older page) goes as it is (GarminMessages.stamped on Android).
    static func stamped(_ snap: [String: Any], now: Date) -> [String: Any] {
        guard snap["now"] != nil else { return snap }
        var out = snap
        out["now"] = NSNumber(value: Int64((now.timeIntervalSince1970 * 1000).rounded()))
        return out
    }

    func deviceStatusChanged(_ device: IQDevice, status: IQDeviceStatus) {
        GarminLink.hop {
            if status == .connected { self.askInstalled(device) }
            WatchLink.shared.tell("watchState", [:])
        }
    }

    /// Connected is not ready yet (Garmin's header: the watch's services are discovered after it,
    /// and only then can it be talked to). Asked again here, which also sends the latest snapshot:
    /// what was asked or sent at "connected" may have gone nowhere.
    func deviceCharacteristicsDiscovered(_ device: IQDevice) {
        GarminLink.hop {
            self.askInstalled(device)
            WatchLink.shared.tell("watchState", [:])
        }
    }

    func receivedMessage(_ message: Any, from app: IQApp) {
        let (events, hello) = GarminLink.events(in: message)
        // On disk first, whichever thread this is: a set logged on the watch counts whichever watch
        // it came from; the rest only for a picked one.
        let got = events.compactMap { WatchLink.shared.store($0) }
        if !got.isEmpty { WatchLink.shared.tell("watchEvent", [:]) }
        GarminLink.hop {
            guard let d = app.device, self.devices.contains(where: { $0.uuid == d.uuid }) else { return }
            self.spoke.insert(d.uuid)
            WatchBridgePlugin.note("garminHeardAt")
            let new = self.installed[d.uuid] != true
            if new { self.installed[d.uuid] = true }
            if hello { self.sendTo(d, self.lastSnapshot) }
            // The watch app just started (hello): the page sends its latest again, also when
            // there is none kept here yet (the app was relaunched since).
            if new || hello { WatchLink.shared.tell("watchState", [:]) }
        }
    }

    /// Garmin Connect Mobile is not on this iPhone: Settings → Garmin says so (no alert of the SDK's).
    func needsToInstallConnectMobile() {
        GarminLink.hop {
            self.noConnect = true
            WatchLink.shared.tell("watchState", ["garminConnect": false])
        }
    }

    private func loadDevices() -> [IQDevice] {
        guard let data = try? Data(contentsOf: fileURL) else { return [] }
        if let list = try? NSKeyedUnarchiver.unarchivedArrayOfObjects(ofClass: IQDevice.self, from: data), !list.isEmpty { return list }
        // Should Garmin's IQDevice not decode under the strict rules (it is their class, not ours):
        // the file is our own, written below, so it is read plainly. Without this the picked
        // watches would be gone at every launch and the link silently dead until picked again.
        guard let plain = try? NSKeyedUnarchiver(forReadingFrom: data) else { return [] }
        plain.requiresSecureCoding = false
        defer { plain.finishDecoding() }
        return (plain.decodeObject(forKey: NSKeyedArchiveRootObjectKey) as? [IQDevice]) ?? []
    }

    private func saveDevices(_ list: [IQDevice]) {
        let data = (try? NSKeyedArchiver.archivedData(withRootObject: list, requiringSecureCoding: true))
            ?? (try? NSKeyedArchiver.archivedData(withRootObject: list, requiringSecureCoding: false))
        if let data { try? data.write(to: fileURL, options: .atomic) }
    }
}
#endif
