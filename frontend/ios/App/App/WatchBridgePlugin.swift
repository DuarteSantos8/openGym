import AVFoundation
import Capacitor
import Foundation
import HealthKit
import ImageIO
import UIKit
import UniformTypeIdentifiers
import UserNotifications
import WatchConnectivity

/**
 * The phone's end of the Apple Watch link (frontend lib/watch-sync.js, watch app in ios/App/Watch).
 *
 * Phone → watch: the page hands over a snapshot of the running workout (what to lift, what is
 * done, the rest) as a JSON string. When the watch is reachable it goes as a live message, and
 * falls back to the application context on error; when unreachable, on workout end, on losing
 * reachability, or when the app leaves the foreground, the latest snapshot is saved to the
 * application context so the watch gets it whenever it next wakes.
 *
 * Watch → phone: the watch sends what happened on it (a set ticked, with its weight and reps) with
 * transferUserInfo, which iOS delivers even when this app is not running. Every event is written to
 * a file first, so one that arrives while the page is asleep (the phone locked in a pocket) is
 * still there when the page wakes: the page drains the file, applies each event once (by its id)
 * and acknowledges it, which removes it here. A live page is told at once ("watchEvent").
 *
 * The session itself is WatchLink's (below), activated at launch by AppDelegate and not only once
 * the page's plugin loads: iOS wakes the app in the background for what the watch sends, and a
 * session activated only with the page received nothing until the app was opened (#882). The watch
 * sends its events as a message while the phone is in reach (stored here, answered with the ids
 * stored, so they are there in a moment), else with transferUserInfo; it keeps each one until the
 * page has applied it and the snapshot says so (`acked`, lib/watch-sync.js).
 *
 * Without a paired watch nothing happens: status says so and sendSnapshot is a no-op.
 *
 * A Garmin rides along (GarminLink.swift, docs/GARMIN.md): status says `garmin: true` when one with
 * the openGym app was picked in Garmin Connect, the page then adds its cut-down snapshot
 * (`garmin`) to each sendSnapshot, and the Garmin's events land in the same queue file. The Apple
 * Watch keeps its own snapshot; both can be there at once.
 *
 * Usage from JS:
 *   const WatchBridge = registerPlugin('WatchBridge')
 *   await WatchBridge.status()            // { supported, paired, installed, reachable }
 *   await WatchBridge.sendSnapshot({ json })
 *   const { events } = await WatchBridge.drain()
 *   await WatchBridge.ack({ ids })
 *   WatchBridge.addListener('watchEvent', e => ...)
 *   await WatchBridge.sendClips({ wid, clips: [{ exId, path }] })   // the workout's animations
 *   await WatchBridge.openOnWatch()       // { ok }: a workout started here opens the watch app
 *   await WatchBridge.dropClips()         // the workout is over: clips still on their way are cancelled
 *   WatchBridge.addListener('watchState', ...)   // activated, paired, installed changed: ask status again
 *
 * Animations: only the running workout's, only as files sent with transferFile (the watch keeps
 * them while that workout runs and deletes them after). Each is what this phone shows for that
 * exercise: a file of a downloaded animation pack (`file`), or the app's built-in clip in the app
 * package (`path` under public/: the store build's animated WebP, an MP4 loop in other builds).
 * Made into a small looping GIF here (ImageIO reads animated WebP; AVFoundation the MP4), because
 * the watch shows a frame sequence. Nothing is fetched from anywhere.
 */
@objc(WatchBridgePlugin)
public class WatchBridgePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WatchBridgePlugin"
    public let jsName = "WatchBridge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendSnapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "drain", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ack", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendClips", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendRoutines", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openOnWatch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ping", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dropClips", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "garminStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "garminPick", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "garminStore", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        WatchLink.shared.plugin = self
        WatchLink.shared.start()
    }

    /* ---------- the page's calls ---------- */

    @objc func status(_ call: CAPPluginCall) {
        // A Garmin with the openGym app counts as a watch for the page: it then sends snapshots.
        let g = GarminLink.shared
        let garmin = GarminLink.onMain { g.anyInstalled() }
        guard WCSession.isSupported() else {
            call.resolve(["supported": garmin, "paired": garmin, "installed": garmin, "reachable": GarminLink.onMain { g.anyReachable() }, "garmin": garmin])
            return
        }
        let s = WCSession.default
        call.resolve([
            "supported": true,
            // A Garmin needs no WatchConnectivity session to be up.
            "activated": s.activationState == .activated || garmin,
            "paired": s.isPaired || garmin,
            "installed": s.isWatchAppInstalled || garmin,
            "reachable": s.isReachable || GarminLink.onMain { g.anyReachable() },
            "garmin": garmin,
        ])
    }

    /* ---------- the Garmin (Settings → Garmin, views/GarminSettings.jsx) ---------- */

    @objc func garminStatus(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(GarminLink.shared.status()) }
    }

    /// Garmin Connect Mobile opens with its list of watches; the picked ones come back by URL.
    @objc func garminPick(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["ok": GarminLink.shared.pick()]) }
    }

    @objc func garminStore(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["ok": GarminLink.shared.openStore()]) }
    }

    /// A workout started on the phone: the watch app opens with it (Settings → Apple Watch, "Open on
    /// the watch"). HealthKit wakes the watch app with the workout's planned type (the page's
    /// `type`, else strength training), and the watch starts its workout session (OpenGymWatchApp's
    /// delegate). Only with a paired watch that has the app; anything else resolves { ok: false }
    /// and nothing happens.
    @objc func openOnWatch(_ call: CAPPluginCall) {
        // A Garmin with the app shows its own "open openGym?" prompt.
        let garmin = GarminLink.onMain { GarminLink.shared.open() }
        guard WCSession.isSupported(), WCSession.default.activationState == .activated,
              WCSession.default.isPaired, WCSession.default.isWatchAppInstalled,
              HKHealthStore.isHealthDataAvailable() else {
            call.resolve(["ok": garmin])
            return
        }
        let config = HKWorkoutConfiguration()
        // The type the page planned (lib/health-connect.js plannedType, #799): a run opens as a run.
        config.activityType = AppleHealthPlugin.activityTypes[call.getString("type") ?? ""] ?? .traditionalStrengthTraining
        config.locationType = .indoor
        WatchBridgePlugin.health.startWatchApp(with: config) { ok, _ in
            call.resolve(["ok": ok || garmin])
        }
    }

    /// The link check (Settings → Devices): a message the watch app answers, timed here. Only with a
    /// reachable watch; no answer in 5 s is { ok: false }. The page never waits on it.
    @objc func ping(_ call: CAPPluginCall) {
        guard WCSession.isSupported() else { call.resolve(["ok": false]); return }
        let s = WCSession.default
        guard s.activationState == .activated, s.isPaired, s.isWatchAppInstalled, s.isReachable else {
            call.resolve(["ok": false])
            return
        }
        let start = DispatchTime.now()
        var done = false // main queue only: the reply, the error and the timeout race to resolve once
        func finish(_ result: [String: Any]) {
            DispatchQueue.main.async {
                if done { return }
                done = true
                call.resolve(result)
            }
        }
        s.sendMessage(["ping": 1], replyHandler: { _ in
            let ms = Double(DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1_000_000
            finish(["ok": true, "ms": ms])
        }, errorHandler: { _ in finish(["ok": false]) })
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { finish(["ok": false]) }
    }

    private static let health = HKHealthStore()

    @objc func sendSnapshot(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else {
            call.reject("json is required")
            return
        }
        let hadActive = UserDefaults.standard.string(forKey: WatchBridgePlugin.idleWidKey) != nil
        let (hasActive, healthOn) = WatchBridgePlugin.keepActivity(of: json)
        let workoutEnded = hadActive && !hasActive
        // The Garmin's cut-down snapshot (lib/garmin-snapshot.js), when the page made one.
        var garminSent = false
        if let g = call.getString("garmin") { garminSent = GarminLink.onMain { GarminLink.shared.send(g) } }
        guard WCSession.isSupported() else { call.resolve(["sent": garminSent]); return }
        let s = WCSession.default
        guard s.activationState == .activated, s.isPaired, s.isWatchAppInstalled else {
            call.resolve(["sent": garminSent])
            return
        }
        // Stamped: iOS does not deliver an application context equal to the last one, and the page
        // sends the same snapshot again on purpose when the watch app was (re)installed. The watch
        // reads "snapshot", and skips a stamp older than the newest it applied (SnapshotOrder), so
        // the stamp goes up with every snapshot whatever the clock does (nextStamp).
        let payload: [String: Any] = ["snapshot": json, "at": WatchBridgePlugin.stampSnapshot()]
        let at = payload["at"] as? Double ?? 0
        WatchLink.shared.recordSnapshot(payload, at: at, health: healthOn)
        if s.isReachable {
            // Send live only when reachable; fall back to application context on failure, workout
            // end, health setting change, or while inactive/backgrounded so suspension cannot drop it.
            s.sendMessage(payload, replyHandler: nil, errorHandler: { _ in
                WatchLink.shared.flushSnapshotContext(s)
            })
            if workoutEnded || WatchLink.shared.needsContextPersist() {
                WatchLink.shared.flushSnapshotContext(s)
            }
        } else {
            do {
                try WatchLink.shared.syncSnapshotContext(payload, at: at, health: healthOn, session: s)
            } catch {
                call.resolve(["sent": garminSent, "error": error.localizedDescription])
                return
            }
        }
        call.resolve(["sent": true])
    }

    static let snapshotAtKey = "watchSnapshotAt"
    private static let stampLock = NSLock()

    /// The stamp for the next snapshot (seconds since 1970): the clock, but always after the last
    /// one given. The watch applies snapshots in the order of their stamps, and a phone whose
    /// clock went back (a time correction, a clock set by hand, less than SnapshotOrder's six
    /// hours) sent stamps the watch took for old: it skipped every snapshot until the clock had
    /// caught up, a set ticked on the phone never showing on the wrist. Kept on disk, so the order
    /// holds across launches of the app.
    static func nextStamp(now: Double, last: Double) -> Double {
        guard last.isFinite, last > 0 else { return now }
        return max(now, last + 0.001)
    }

    static func stampSnapshot() -> Double {
        stampLock.lock()
        defer { stampLock.unlock() }
        let d = UserDefaults.standard
        let at = nextStamp(now: Date().timeIntervalSince1970, last: d.double(forKey: snapshotAtKey))
        d.set(at, forKey: snapshotAtKey)
        return at
    }

    @objc func drain(_ call: CAPPluginCall) {
        WatchLink.shared.queue.async {
            call.resolve(["events": WatchLink.shared.readEvents()])
        }
    }

    @objc func ack(_ call: CAPPluginCall) {
        let ids = Set((call.getArray("ids") ?? []).compactMap { $0 as? String })
        WatchLink.shared.queue.async {
            let left = WatchLink.shared.readEvents().filter { event in
                guard let id = event["id"] as? String else { return false }
                return !ids.contains(id)
            }
            WatchLink.shared.writeEvents(left)
            call.resolve()
        }
    }

    /// Every routine the watch can start, as a file (lib/watch-routines-file.js): the snapshot is
    /// size-limited, a file is not. It queues until the watch is there; a newer one replaces any
    /// still waiting, and the watch keeps only the newest.
    @objc func sendRoutines(_ call: CAPPluginCall) {
        guard let json = call.getString("json"), WCSession.isSupported() else { call.resolve(["sent": false]); return }
        let s = WCSession.default
        guard s.activationState == .activated, s.isPaired, s.isWatchAppInstalled else { call.resolve(["sent": false]); return }
        // Named by its hash: a file still on its way is never written over.
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("routines-\(call.getString("hash") ?? "x").json")
        guard (try? json.write(to: url, atomically: true, encoding: .utf8)) != nil else { call.resolve(["sent": false]); return }
        for t in s.outstandingFileTransfers where t.file.metadata?["kind"] as? String == "routines" { t.cancel() }
        s.transferFile(url, metadata: ["kind": "routines"])
        call.resolve(["sent": true])
    }

    /// The workout is over: its clips still waiting to go to the watch are cancelled (they would
    /// pile up in the queue while the watch is away, and the watch drops them on arrival anyway).
    @objc func dropClips(_ call: CAPPluginCall) {
        setActiveClipWid(nil)
        if WCSession.isSupported(), WCSession.default.activationState == .activated {
            WCSession.default.outstandingFileTransfers.filter { $0.file.metadata?["kind"] == nil }.forEach { $0.cancel() }
        }
        clipQueue.async { self.clipsSent = [:] }
        call.resolve()
    }

    /// The phone's GIF cache (Caches/watch-clips): the most recently used few dozen are kept.
    static func pruneClipCache(keep: Int = 60) {
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("watch-clips")
        let keys: [URLResourceKey] = [.contentModificationDateKey]
        guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: keys), files.count > keep else { return }
        let dated = files.map { ($0, (try? $0.resourceValues(forKeys: Set(keys)).contentModificationDate) ?? .distantPast) }
        for (url, _) in dated.sorted(by: { $0.1 > $1.1 }).dropFirst(keep) { try? FileManager.default.removeItem(at: url) }
    }

    /// The clips already on their way for each workout, by exercise.
    private var clipsSent: [String: Set<String>] = [:]
    private let clipQueue = DispatchQueue(label: "ch.opengym.watch-clips", qos: .utility)
    private let clipLock = NSLock()
    private var activeClipWid: String?

    private func setActiveClipWid(_ wid: String?) {
        clipLock.lock()
        activeClipWid = wid
        clipLock.unlock()
    }

    private func isActiveClipWid(_ wid: String) -> Bool {
        clipLock.lock()
        defer { clipLock.unlock() }
        return activeClipWid == wid
    }

    @objc func sendClips(_ call: CAPPluginCall) {
        guard let wid = call.getString("wid"), WCSession.isSupported() else { call.resolve(["sent": 0]); return }
        let s = WCSession.default
        guard s.activationState == .activated, s.isPaired, s.isWatchAppInstalled else { call.resolve(["sent": 0]); return }
        let clips = (call.getArray("clips") ?? []).compactMap { $0 as? [String: Any] }
        call.resolve(["queued": clips.count])
        setActiveClipWid(wid)
        // Another workout's clips still queued (the watch was away): cancelled, this one's go first.
        for t in s.outstandingFileTransfers where t.file.metadata?["kind"] == nil && (t.file.metadata?["wid"] as? String) != wid { t.cancel() }
        clipQueue.async {
            guard self.isActiveClipWid(wid) else { return }
            var sent = self.clipsSent[wid] ?? []
            if self.clipsSent.count > 4 { self.clipsSent = self.clipsSent.filter { $0.key == wid } }
            var wroteGif = false
            defer { if wroteGif { WatchBridgePlugin.pruneClipCache() } }
            for clip in clips {
                guard self.isActiveClipWid(wid) else { return }
                guard let exId = clip["exId"] as? String, !sent.contains(exId) else { continue }
                var created = false
                guard let gif = WatchBridgePlugin.gifFor(clip, named: exId, created: &created) else { continue }
                if created { wroteGif = true }
                guard self.isActiveClipWid(wid) else { return }
                s.transferFile(gif, metadata: ["exId": exId, "wid": wid])
                sent.insert(exId)
            }
            if self.isActiveClipWid(wid) { self.clipsSent[wid] = sent }
        }
    }

    /// The clip as a small GIF: a file of a downloaded animation pack (`packId` + `drawing`, read
    /// through Background Assets, never by path) or a file in the app package (`path` under
    /// public/). Anything else is refused. Sets `created` when a new GIF file is written.
    static func gifFor(_ clip: [String: Any], named exId: String, created: inout Bool) -> URL? {
        created = false
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("watch-clips")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        if let pack = clip["packId"] as? String, let drawing = clip["drawing"] as? String {
            let out = dir.appendingPathComponent("\(pack)-\(drawing).gif")
            if FileManager.default.fileExists(atPath: out.path) { touch(out); return out }
            guard let data = AnimationPacksPlugin.packData(pack, drawing) else { return nil }
            guard ClipCodec.makeGif(data: data, to: out, maxPixels: 160) else { return nil }
            created = true
            return out
        }
        guard let path = clip["path"] as? String, !path.hasPrefix("/"), !path.contains(".."),
              ["webp", "gif", "mp4"].contains((path as NSString).pathExtension.lowercased()) else { return nil }
        let source = Bundle.main.bundleURL.appendingPathComponent("public").appendingPathComponent(path)
        guard FileManager.default.isReadableFile(atPath: source.path) else { return nil }
        let stem = (path as NSString).deletingPathExtension
        return gif(for: source, named: stem.isEmpty ? exId : "\(exId)-\(stem)", created: &created)
    }

    /// A small looping GIF of a clip (160 px), cached by exercise: an animated WebP or GIF frame by
    /// frame through ImageIO, an MP4 sampled about ten times a second through AVFoundation.
    static func gif(for source: URL, named name: String, created: inout Bool) -> URL? {
        created = false
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("watch-clips")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let safe = name.replacingOccurrences(of: "/", with: "_")
        let out = dir.appendingPathComponent(safe + ".gif")
        if FileManager.default.fileExists(atPath: out.path) { touch(out); return out }
        if source.pathExtension.lowercased() != "mp4" {
            guard let made = gifFromImage(source, to: out) else { return nil }
            created = true
            return made
        }
        let asset = AVURLAsset(url: source)
        let seconds = CMTimeGetSeconds(asset.duration)
        guard seconds.isFinite, seconds > 0 else { return nil }
        let gen = AVAssetImageGenerator(asset: asset)
        gen.appliesPreferredTrackTransform = true
        gen.maximumSize = CGSize(width: 160, height: 160)
        // Small tolerance lets AVFoundation avoid exact-frame decoding on every sample.
        let tolerance = CMTime(seconds: 0.05, preferredTimescale: 600)
        gen.requestedTimeToleranceBefore = tolerance
        gen.requestedTimeToleranceAfter = tolerance
        let count = max(2, min(30, SafeNum.int(seconds * 10)))
        let step = seconds / Double(count)
        guard let dest = CGImageDestinationCreateWithURL(out as CFURL, UTType.gif.identifier as CFString, count, nil) else { return nil }
        CGImageDestinationSetProperties(dest, [kCGImagePropertyGIFDictionary as String: [kCGImagePropertyGIFLoopCount as String: 0]] as CFDictionary)
        let frameProps = [kCGImagePropertyGIFDictionary as String: [kCGImagePropertyGIFDelayTime as String: step]] as CFDictionary
        var added = 0
        for i in 0..<count {
            let t = CMTime(seconds: step * Double(i), preferredTimescale: 600)
            if let img = try? gen.copyCGImage(at: t, actualTime: nil) {
                CGImageDestinationAddImage(dest, img, frameProps)
                added += 1
            }
        }
        guard added > 0, CGImageDestinationFinalize(dest) else {
            try? FileManager.default.removeItem(at: out)
            return nil
        }
        created = true
        return out
    }

    /// Used now: kept longest by the cache's pruning.
    private static func touch(_ url: URL) {
        try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: url.path)
    }

    /// An animated WebP or GIF, frame by frame with its delays (WatchCore ClipCodec, the same code
    /// CI tests on a synthetic clip).
    private static func gifFromImage(_ source: URL, to out: URL) -> URL? {
        ClipCodec.makeGif(from: source, to: out, maxPixels: 160) ? out : nil
    }

    /* ---------- "still going?" from the watch (#904) ---------- */

    static let idleWidKey = "watchIdleWid"
    static let idleActiveAtKey = "watchIdleActiveAt"

    /// The running workout and when it was last used on this phone, from the newest snapshot the
    /// page handed over (sent to the watch or not), kept on disk: the watch may ask while the app
    /// was woken in the background only to answer it. Returns whether a workout is active and the
    /// Apple Health setting carried in the snapshot, if present.
    @discardableResult
    static func keepActivity(of json: String) -> (active: Bool, health: Bool?) {
        let snap = json.data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
        let active = snap?["active"] as? [String: Any]
        let health = (snap?["settings"] as? [String: Any])?["health"] as? Bool
        let d = UserDefaults.standard
        if let wid = active?["id"] as? String { d.set(wid, forKey: idleWidKey) } else { d.removeObject(forKey: idleWidKey) }
        if let at = active?["activeAt"] as? NSNumber { d.set(at.doubleValue, forKey: idleActiveAtKey) } else { d.removeObject(forKey: idleActiveAtKey) }
        return (active != nil, health)
    }

}

/**
 * The phone's WatchConnectivity session, from launch on (AppDelegate), for the page's plugin and
 * for the background launches iOS makes for the watch: a set sent while the phone is locked is on
 * disk here at once, and the watch's "still going?" is answered with the page asleep.
 */
final class WatchLink: NSObject, WCSessionDelegate {
    static let shared = WatchLink()
    /// A new event from the watch is on disk (userInfo "event": it as sent).
    static let eventStored = Notification.Name("OpenGymWatchEventStored")
    /// The page's plugin, once it loaded: told of new events and of the link changing.
    weak var plugin: WatchBridgePlugin?
    let queue = DispatchQueue(label: "ch.opengym.watch-events")
    private let snapshotLock = NSLock()
    private let contextLock = NSLock()
    private var lastSnapshotPayload: [String: Any]?
    private var lastSnapshotAt: Double = 0
    private var lastSnapshotHealth: Bool?
    private var contextSyncedAt: Double = 0
    private var syncedHealth: Bool?
    private var appActive = false
    private var observingLifecycle = false

    func start() {
        guard WCSession.isSupported() else { return }
        if !observingLifecycle {
            observingLifecycle = true
            let nc = NotificationCenter.default
            nc.addObserver(self, selector: #selector(appBecameActive), name: UIApplication.didBecomeActiveNotification, object: nil)
            nc.addObserver(self, selector: #selector(appLeavingForeground), name: UIApplication.willResignActiveNotification, object: nil)
            nc.addObserver(self, selector: #selector(appLeavingForeground), name: UIApplication.didEnterBackgroundNotification, object: nil)
            let readState = {
                let active = UIApplication.shared.applicationState == .active
                self.snapshotLock.lock()
                self.appActive = active
                self.snapshotLock.unlock()
            }
            if Thread.isMainThread { readState() } else { DispatchQueue.main.sync(execute: readState) }
        }
        let session = WCSession.default
        session.delegate = self
        if session.activationState != .activated { session.activate() }
    }

    func recordSnapshot(_ payload: [String: Any], at: Double, health: Bool? = nil) {
        snapshotLock.lock()
        if at >= lastSnapshotAt {
            lastSnapshotPayload = payload
            lastSnapshotAt = at
            lastSnapshotHealth = health
        }
        snapshotLock.unlock()
    }

    func needsContextPersist() -> Bool {
        snapshotLock.lock()
        defer { snapshotLock.unlock() }
        if !appActive { return true }
        if let health = lastSnapshotHealth, health != syncedHealth { return true }
        return false
    }

    func markContextSynced(at: Double, health: Bool? = nil) {
        snapshotLock.lock()
        if at > contextSyncedAt {
            contextSyncedAt = at
            if let health = health { syncedHealth = health }
        }
        snapshotLock.unlock()
    }

    func newestSnapshot(over context: [String: Any]) -> [String: Any] {
        snapshotLock.lock()
        let latest = lastSnapshotPayload
        snapshotLock.unlock()
        guard let latest = latest,
              (latest["at"] as? Double ?? 0) >= (context["at"] as? Double ?? 0) else { return context }
        return latest
    }

    /// Writes a snapshot to applicationContext serialized with flushSnapshotContext so an older
    /// payload can never overwrite a newer one.
    func syncSnapshotContext(_ payload: [String: Any], at: Double, health: Bool? = nil, session: WCSession) throws {
        contextLock.lock()
        defer { contextLock.unlock() }
        snapshotLock.lock()
        let skip = at <= contextSyncedAt
        snapshotLock.unlock()
        guard !skip else { return }
        try session.updateApplicationContext(payload)
        markContextSynced(at: at, health: health)
    }

    /// Writes the latest snapshot to applicationContext if it has not been synced yet.
    func flushSnapshotContext(_ session: WCSession) {
        guard session.activationState == .activated, session.isPaired, session.isWatchAppInstalled else { return }
        contextLock.lock()
        defer { contextLock.unlock() }
        snapshotLock.lock()
        guard let payload = lastSnapshotPayload, lastSnapshotAt > contextSyncedAt else {
            snapshotLock.unlock()
            return
        }
        let at = lastSnapshotAt
        let health = lastSnapshotHealth
        snapshotLock.unlock()
        do {
            try session.updateApplicationContext(payload)
            markContextSynced(at: at, health: health)
        } catch {}
    }

    @objc private func appBecameActive() {
        snapshotLock.lock()
        appActive = true
        snapshotLock.unlock()
    }

    @objc private func appLeavingForeground() {
        snapshotLock.lock()
        appActive = false
        snapshotLock.unlock()
        guard WCSession.isSupported() else { return }
        flushSnapshotContext(WCSession.default)
    }

    func tell(_ name: String, _ data: [String: Any]) {
        DispatchQueue.main.async { self.plugin?.notifyListeners(name, data: data) }
    }

    /// Before it ends a workout as forgotten, the watch asks whether it goes on here (its copy may
    /// be stale): the answer is the workout this phone runs and when it was last used in it.
    /// The watch's events while the phone is in reach come the same way, as one message: each is
    /// stored (on disk before the answer), and the answer names the ids stored, so the watch need
    /// not send them again by transfer.
    public func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
        if let list = message["events"] as? [String] {
            let got = list.compactMap { store($0) }
            if !got.isEmpty { tell("watchEvent", [:]) }
            replyHandler(["got": got])
            return
        }
        guard message["idleCheck"] != nil else { replyHandler([:]); return }
        let d = UserDefaults.standard
        var answer: [String: Any] = [:]
        if let wid = d.string(forKey: WatchBridgePlugin.idleWidKey) { answer["wid"] = wid }
        if d.object(forKey: WatchBridgePlugin.idleActiveAtKey) != nil { answer["activeAt"] = d.double(forKey: WatchBridgePlugin.idleActiveAtKey) }
        replyHandler(answer)
    }

    /* ---------- the watch's side ---------- */

    public func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        guard let json = userInfo["event"] as? String, store(json) != nil else { return }
        tell("watchEvent", [:])
    }

    /// One event from the watch into the queue file, once (by its id). On disk before this returns:
    /// once a transfer's delegate call has returned, WatchConnectivity counts it as delivered, and
    /// an app woken in the background for it may be suspended right after. Returns its id, or nil
    /// when it is not an event.
    @discardableResult
    func store(_ json: String) -> String? {
        guard let data = json.data(using: .utf8),
              let event = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let id = event["id"] as? String else { return nil }
        // Stored (or there already) is what the answer to the watch means: an event that could not
        // be written is not named, so the watch keeps sending it instead of counting it delivered.
        var stored = true, added = false
        queue.sync {
            var events = self.readEvents()
            if !events.contains(where: { ($0["id"] as? String) == id }) {
                events.append(event)
                stored = self.writeEvents(events)
                added = stored
                if stored { self.endsPhoneWorkout(event) }
            }
        }
        // The rest alarm follows a +15, −15 or Skip at the wrist while the page sleeps (RestAlertPlugin).
        if added { NotificationCenter.default.post(name: WatchLink.eventStored, object: nil, userInfo: ["event": event]) }
        return stored ? id : nil
    }

    /// The watch ended the workout this phone runs: its "Still training?" (lib/forgotten-phone.js,
    /// id 3100) is taken back now, with the page asleep, not 45 minutes later when it has gone out.
    /// A finish the page then refuses (it kept the workout going) gets it back with its next set.
    private func endsPhoneWorkout(_ event: [String: Any]) {
        guard let type = event["type"] as? String, type == "finish" || type == "discard",
              let wid = event["wid"] as? String,
              wid == UserDefaults.standard.string(forKey: WatchBridgePlugin.idleWidKey) else { return }
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["3100"])
    }

    /// The page asked for the status before the session was up (right after launch): it is told now.
    public func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        tell("watchState", ["activated": activationState == .activated])
    }

    /// A watch paired or unpaired, the app installed on it or removed.
    public func sessionWatchStateDidChange(_ session: WCSession) {
        tell("watchState", ["paired": session.isPaired, "installed": session.isWatchAppInstalled])
    }
    /// The watch app came into reach (launched mid-workout, back in range): it gets the running
    /// workout now. iOS hands the application context over when it chooses, which lagged far behind
    /// a watch switched on mid-workout, and the page that would send again sleeps while the app is in
    /// the background. The last snapshot goes as a message (its stamp unchanged, which the watch
    /// accepts), and an awake page is told so it sends a fresh one.
    public func sessionReachabilityDidChange(_ session: WCSession) {
        guard session.isReachable else { flushSnapshotContext(session); return }
        tell("watchState", ["reachable": true])
        var last = session.applicationContext
        last = newestSnapshot(over: last)
        if last["snapshot"] != nil {
            // Cached context replay: replyHandler routes even v1.4.6 watch apps to live: false,
            // and `cached: true` marks it explicitly so ClockOffset never mistakes age for skew.
            last["cached"] = true
            session.sendMessage(last, replyHandler: { _ in }, errorHandler: nil)
        }
    }
    public func sessionDidBecomeInactive(_ session: WCSession) {}
    public func sessionDidDeactivate(_ session: WCSession) {
        // A different watch was paired: start a session with that one.
        WCSession.default.activate()
    }

    /* ---------- the queue file ---------- */

    private var fileURL: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("watch-events.json")
    }

    /// Only on `queue`.
    func readEvents() -> [[String: Any]] {
        guard let data = try? Data(contentsOf: fileURL),
              let list = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else { return [] }
        return list
    }

    /// Only on `queue`. Whether the file was written.
    @discardableResult
    func writeEvents(_ events: [[String: Any]]) -> Bool {
        // A queue no page drained for a long time is capped, oldest first: many workouts' sets.
        let kept = Array(events.suffix(1000))
        guard let data = SafeJSON.data(kept) else { return false }
        return (try? data.write(to: fileURL, options: .atomic)) != nil
    }
}
