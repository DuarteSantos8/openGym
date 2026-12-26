import Foundation
import HealthKit
import SwiftUI
import UIKit
import UserNotifications
import WatchConnectivity
import WatchKit

/*
 * The watch's side of a workout, around WatchCore's SessionCore (the session as plain data and
 * every change to it as a pure, tested function; its header lists the sync cases). This class
 * only feeds it what arrives (snapshots from the phone, taps), saves the result after every change
 * so a relaunch mid-workout loses nothing, and sends the events it returns through the outbox
 * (WatchCore Outbox.swift): saved first, then a message while the phone is in reach, else
 * transferUserInfo (queued by the system, delivered even when the phone app is not running), and
 * sent again until a snapshot says the phone applied it.
 *
 * Exercise animations: never part of the watch app. The phone sends the running workout's own,
 * as small GIF files (WatchBridgePlugin.sendClips); they are kept only while that workout runs and
 * deleted when it ends. Without them the page shows the exercise by name.
 */

/// One animation, as frames to cycle through.
struct ClipFrames {
    let images: [UIImage]
    let duration: Double
}

final class SessionStore: NSObject, ObservableObject, WCSessionDelegate, UNUserNotificationCenterDelegate {
    /// Everything the watch knows about the session, saved after every change.
    @Published private(set) var state = SessionState() {
        didSet {
            if !isDemo, state != oldValue { save() }
            // The page changed without a swipe (Done moved on, a snapshot): a moment without taps.
            if state.entryIndex != oldValue.entryIndex { touchLock.lock(at: Date()) }
            if state.workout?.id != oldValue.workout?.id { watchIdle() }
        }
    }

    var workout: ActiveWorkout? { state.workout }
    /// Every routine the phone sent as a file (lib/watch-routines-file.js), kept across launches.
    @Published private(set) var routines: RoutinesFile? = nil
    var ready: Ready? { Plan.merged(state.ready, hash: state.routinesHash, file: routines) }
    var entryIndex: Int { state.entryIndex }
    var unit: String { workout?.unit ?? state.unit }
    var weightStep: Double { unit == "lb" ? 5 : 2.5 }
    var restHaptics: Bool { state.settings.restHaptics ?? true }
    /// What a workout screen shows (the phone's Settings → Apple Watch).
    var show: WatchShow { state.settings.show ?? WatchShow() }

    /* ---------- the app's language, not the watch's ---------- */

    /// The .lproj the watch has for the app's language ("pt" is pt-PT here, "zh" Simplified), or
    /// nil for English and for a language the watch has no words for.
    static func lproj(for lang: String?) -> String? {
        guard let l = lang, !l.isEmpty, l != "en" else { return nil }
        let map = ["pt": "pt-PT", "zh": "zh-Hans", "zh-TW": "zh-Hant"]
        let name = map[l] ?? l
        return Bundle.main.path(forResource: name, ofType: "lproj") != nil ? name : nil
    }

    /// The locale the views use (SwiftUI looks its strings up by it): the app's language from the
    /// phone; until the phone has said, the watch's own.
    var locale: Locale {
        guard let lang = state.settings.lang else { return .current }
        return Locale(identifier: SessionStore.lproj(for: lang) ?? "en")
    }

    /// A string in the app's language, for what is not a view (the rest notification).
    func L(_ key: String) -> String {
        guard let lang = state.settings.lang else { return NSLocalizedString(key, comment: "") }
        // English, and a language with no pack here, read en.lproj, as `locale` falls back to "en":
        // some keys are not their English words ("min (minutes)" is "min").
        guard let path = Bundle.main.path(forResource: SessionStore.lproj(for: lang) ?? "en", ofType: "lproj"),
              let bundle = Bundle(path: path) else { return key }
        return bundle.localizedString(forKey: key, value: key, table: nil)
    }
    var crownStartsOnWeight: Bool { state.settings.crown == "weight" }

    /// The app's accent as the phone sends it (its dark shade), and the ink on it; green and black
    /// until the phone has said.
    var accent: Color { Color(hex: state.settings.accent) ?? Theme.green }
    var onAccent: Color { Color(hex: state.settings.onAccent) ?? Theme.onGreen }

    /// Apple Health: the workout session, its heart rate, and the switch (WorkoutManager).
    let health = WorkoutManager()
    /// The running workout's animations, by exercise id, from the phone.
    @Published private(set) var clips: [String: ClipFrames] = [:]
    /// What happened to the animations, newest last (the hidden debug screen).
    @Published private(set) var clipLog: [String] = []
    @Published var weight: Double = 0 { didSet { if weight != oldValue { ackRestOver() } } }
    @Published var reps: Double = 0 { didSet { if reps != oldValue { ackRestOver() } } }
    /// A hold's seconds, for the set up next (the crown turns it).
    @Published var seconds: Double = 0 { didSet { if seconds != oldValue { ackRestOver() } } }
    /// The scale the phone's profile logs, when it logs one ("rpe" / "rir"): the set page offers it.
    var effortKind: String? { Effort.notches(state.settings.effort) != nil ? state.settings.effort : nil }
    /// A hold running: when it ends, and when it started.
    @Published private(set) var holdEndsAt: Date?
    @Published private(set) var holdStartedAt: Date?
    /// The set a hold (or its 3-2-1) runs for: if the phone logs it first, that is over (SessionCore.holdOpen).
    private var holdFor: (entry: Int, set: Int, side: String?, sid: String?)?
    /// The end of the last workout, on one screen, until the lifter is done looking at it.
    @Published private(set) var summary: WorkoutSummary? {
        didSet { if summary == nil { Haptics.cancelFinished() } }   // the medal's taps stop with its screen
    }
    /// Whether the phone is in reach now, and how many of this watch's events still wait for it.
    @Published private(set) var reachable = true
    @Published private(set) var queued = 0
    /// Sets logged here that have not reached the phone yet (OutboxCore.waitingSets).
    @Published private(set) var unsentSets = 0
    /// Whether a snapshot from the phone ever arrived on this watch. The phone sends only while
    /// openGym runs there, so until then the start screen says to open it once.
    @Published private(set) var heardFromPhone = UserDefaults.standard.bool(forKey: SessionStore.heardKey)
    private static let heardKey = "heardFromPhone"
    @Published private(set) var restEndsAt: Date?
    @Published private(set) var restStartedAt: Date?
    /// The net seconds this rest was moved by −15 and +15 here (the chip after "Rest"); a new rest starts at 0.
    @Published private(set) var restShift: TimeInterval = 0
    /// The phone paused its rest (protocol 2, `restPaused`): the countdown stands from then.
    @Published private(set) var restPausedAt: Date?
    /// How far this watch's clock is off the phone's (WatchCore ClockOffset), from snapshots that
    /// came as messages; saved, so a relaunch does not start from nothing.
    private var clockSamples: [ClockSample] = {
        guard let d = UserDefaults.standard.data(forKey: SessionStore.clockKey),
              let v = try? JSONDecoder().decode([ClockSample].self, from: d) else { return [] }
        return v
    }()
    private static let clockKey = "clockSamples"
    /// Watch clock minus phone clock (ms): every event carries it, phone times are shown + it.
    var off: Double { ClockOffset.offset(clockSamples, now: SessionStore.nowMs()) }
    /// The last rest end a snapshot carried (ms): followed once, not again.
    private var phoneRestEnd: Double?
    /// The id of the last set ticked here, until a snapshot names it applied: that snapshot's rest
    /// is the phone's copy of the watch's own (RestMath.phoneRest), only on main.
    private var echoOf: String?
    /// "Still training?": the workout has had no set logged for the phone's quiet spell (WatchCore's Idle).
    @Published var askDone = false
    /// The question is "Looks like you left the gym" (the phone walked out of the gym).
    @Published private(set) var idleLeft = false
    /// When the workout ends by itself if nobody answers, for the card's words.
    @Published private(set) var idleEndsAt: Date?
    /// How long nothing has happened in the workout, for the card's words.
    @Published private(set) var idleMinutes = 0
    /// A set picked by hand in an exercise (entry index → set index); otherwise the first not done.
    @Published private var picked: [Int: Int] = [:]

    /// When the set now up began: the end of the rest before it, or the start of the session.
    private var setStartedAt = Date()
    /// The last Done, against a double tap.
    private var lastTick: Date?
    /// Taps ignored for a second after the watch turns the page by itself (WatchCore's TouchLock).
    private var touchLock = TouchLock()
    var touchAllowed: Bool { touchLock.allows(at: Date()) }
    /// When this watch first had the running workout (its start, for a phone that sends none).
    private var workoutSeenAt: Date?
    /// The rest running after a set, for that rest's heart rate once it is over. What the saved
    /// state must remember of it across a relaunch is kept in step by `syncRunningRest`.
    private var restAfter: (exId: String, entryIdx: Int, setIdx: Int, wid: String, from: Date, sid: String?)? {
        didSet { syncRunningRest() }
    }
    private var restTimer: Timer?
    /// Counts each arming of a rest: the 3-2-1 taps of one armed before stay quiet, even at the same end (+15 then −15).
    private var restArm = 0
    private var holdTimer: Timer?
    /// The rest-over taps again once if nobody reacts to the first ones within a few seconds.
    private var restOverRepeat: DispatchWorkItem?

    /* ---------- dynamic rest: the rest's end follows its own anchor) ---------- */

    /// A dynamic rest in progress: its original start, plain length, floor, cap, and the threshold
    /// it ends at (anchor, or 60% of age-predicted HRmax without one).
    private struct DynRest {
        let exId: String
        let start: Date
        let fixed: TimeInterval
        let floor: TimeInterval
        let capEnd: Date
        let anchor: Double?
        let threshold: Double?
        var run: [Date] = []
        var lastProcessedSampleAt: Date? = nil
    }
    private var dyn: DynRest? { didSet { syncRunningRest() } }
    /// Anchors by exercise id: captured once, after that exercise's first working set.
    private var dynAnchors: [String: Double] = [:] { didSet { syncAnchors() } }
    /// Exercises whose anchor capture is already scheduled in this workout.
    private var dynAnchorScheduled: Set<String> = [] { didSet { syncAnchors() } }
    /// Anchor captures on their way, by exercise id: what a relaunch needs to arm them again.
    private var dynAnchorPending: [String: PendingAnchorCapture] = [:] { didSet { syncAnchors() } }

    /// Keep the saved state holding the workout's anchors, so a relaunch restores them and the
    /// first working set stays the anchor's source. Cleared with the workout.
    private func syncAnchors() {
        let a = dynAnchors.isEmpty ? nil : dynAnchors
        if state.dynAnchors != a { state.dynAnchors = a }
        let s = dynAnchorScheduled.isEmpty ? nil : dynAnchorScheduled.sorted()
        if state.dynAnchorScheduled != s { state.dynAnchorScheduled = s }
        let q = dynAnchorPending.isEmpty ? nil : dynAnchorPending
        if state.dynAnchorPending != q { state.dynAnchorPending = q }
    }
    private var dynTick: Timer?
    /// How the last rest ended, for the set's `restEnd` field when the rest's setHr goes out.
    private var dynHow: DynamicRest.RestEnd.How? { didSet { syncRunningRest() } }
    private var dynAnchor: Double? { didSet { syncRunningRest() } }

    /// The running rest as the saved state carries it (RunningRest), kept in step with the
    /// store's own copies above, so a relaunch mid-rest still records the rest's ending.
    private func syncRunningRest() {
        guard let r = restAfter else {
            if state.restRunning != nil { state.restRunning = nil }
            return
        }
        let next = RunningRest(exId: r.exId, entryIdx: r.entryIdx, setIdx: r.setIdx, wid: r.wid,
                               from: r.from.timeIntervalSince1970 * 1000, sid: r.sid,
                               how: dynHow, anchor: dynAnchor, dyn: dyn != nil)
        if state.restRunning != next { state.restRunning = next }
    }
    /// Age for the fallback threshold: the phone's birth year when it sent one, else Apple Health's.
    private var dynAge: Int? {
        if let y = state.settings.birthYear, (10...100).contains(Calendar.current.component(.year, from: Date()) - y) {
            return Calendar.current.component(.year, from: Date()) - y
        }
        return health.age
    }

    /// Anchor capture for an exercise: the reading +45 s after its first working set (never a
    /// warm-up), taken once. Scheduled when that set completes, whether or not it starts a rest:
    /// a first working set with no rest after it anchors the exercise just the same, or a later
    /// set's rest would follow that later set's reading instead of the first one's. `row` is the
    /// set as its tick left it: the capture is the completed set's, so one side of a per-side
    /// set does not schedule it.
    private func scheduleAnchorCapture(entry e: Entry, setIdx si: Int, row: SetRow, at now: Date, setFrom: Date, wid: String) {
        guard state.settings.dynamicRest == true,
              DynamicRest.anchorCaptureDue(warmup: row.warmup, complete: row.done, anchored: dynAnchors[e.id] != nil,
                                           scheduled: dynAnchorScheduled.contains(e.id)) else { return }
        let peak = health.stats(from: setFrom, to: now)?["max"]
        // Remembered with the state first, the marker second (the state is saved after every
        // change): a save between the two writes still carries the capture, and the restore
        // counts its exercise as scheduled from the pending record (restoredScheduled). A
        // relaunch before it fires arms it again (init), where the scheduled marker alone
        // would leave the exercise on the fallback all workout.
        dynAnchorPending[e.id] = PendingAnchorCapture(exId: e.id, setDone: now.timeIntervalSince1970 * 1000, peak: peak)
        dynAnchorScheduled.insert(e.id)
        armAnchorCapture(exId: e.id, setDone: now, peak: peak, wid: wid, delay: DynamicRest.anchorCaptureDelay)
    }

    /// The capture itself, armed for `delay` from now: the newest reading in the +45 s ± 5 s
    /// window becomes the exercise's anchor if it passes the checks (rules 1 and 3). The
    /// pending record goes either way: the capture has had its one chance, and a reading that
    /// failed the checks blocks a later set's capture like a taken one does.
    private func armAnchorCapture(exId: String, setDone: Date, peak: Double?, wid: String, delay: TimeInterval) {
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self = self, self.workout?.id == wid else { return }
            guard let raw = DynamicRest.anchor(from: self.health.heartSamples, setDone: setDone),
                  let ok = DynamicRest.validAnchor(bpm: raw, setPeak: peak) else {
                self.dynAnchorPending[exId] = nil
                return
            }
            // The anchor is saved before the pending record goes: a save between the two
            // carries both, and the restore drops the record of a landed capture.
            self.dynAnchors[exId] = ok
            self.dynAnchorPending[exId] = nil
            guard let d = self.dyn, d.anchor == nil, d.exId == exId else { return }
            self.dyn = DynRest(exId: d.exId, start: d.start, fixed: d.fixed, floor: d.floor, capEnd: d.capEnd,
                               anchor: ok, threshold: ok, run: [], lastProcessedSampleAt: d.lastProcessedSampleAt)
            self.dynAnchor = ok
        }
    }

    /// The set done here opened a rest: dynamic rest follows it if on, else the plain rest stands.
    private func beginDynamicRest(entry e: Entry, entryIdx ei: Int, setIdx si: Int, at now: Date,
                                  dynamic: Bool, restFor: TimeInterval, setFrom: Date, wid: String) {
        dynHow = nil
        dynAnchor = nil
        let fixed = max(0, restFor)
        guard fixed > 0 else { return }
        guard state.settings.dynamicRest == true else {
            startRest(until: now.addingTimeInterval(fixed), notify: true)
            return
        }
        let anchor = dynAnchors[e.id]
        let threshold = anchor ?? DynamicRest.fallbackThreshold(age: dynAge)
        guard dynamic, threshold != nil else {
            dynHow = .fixed
            startRest(until: now.addingTimeInterval(fixed), notify: true)
            restStartedAt = now
            state.restFrom = now.timeIntervalSince1970 * 1000
            return
        }
        let floor = min(DynamicRest.floorSeconds(fixedRest: fixed), DynamicRest.cap)
        let capEnd = now.addingTimeInterval(DynamicRest.cap)
        if fixed >= DynamicRest.cap {
            dynHow = .cap
            startRest(until: capEnd, notify: true)
            restStartedAt = now
            state.restFrom = now.timeIntervalSince1970 * 1000
            return
        }
        dyn = DynRest(exId: e.id, start: now, fixed: fixed, floor: floor, capEnd: capEnd, anchor: anchor, threshold: threshold)
        dynAnchor = anchor
        // The rest runs to the cap: the HR tick may bring it in earlier, or after the plain rest.
        startRest(until: capEnd, notify: true)
        state.restEnd = now.addingTimeInterval(fixed).timeIntervalSince1970 * 1000
        restStartedAt = now
        restShift = 0
        state.restFrom = now.timeIntervalSince1970 * 1000
        armDynamicTick()
    }

    private func stopDynamicTick() {
        dynTick?.invalidate()
        dynTick = nil
    }

    private func armDynamicTick() {
        stopDynamicTick()
        let t = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.tickDynamic() }
        t.tolerance = 0.3
        RunLoop.main.add(t, forMode: .common)
        dynTick = t
    }

    /// The lifter's own change (±15, Skip, a phone rest, a pause): HR no longer ends this rest,
    /// and its ending is a manual one (rule 4) — also for a rest with no HR trigger left, which
    /// already fell back to its fixed timer or hit the cap and was given that ending when it
    /// began: the lifter's change replaces it.
    private func dynManual() {
        if let d = dyn {
            dyn = nil
            dynHow = .manual
            dynAnchor = d.anchor
            stopDynamicTick()
            return
        }
        if restAfter != nil { dynHow = DynamicRest.manualEnding(dynHow) }
    }

    /// The dynamic rest is off on the phone: back on the fixed timer from its original start.
    private func revertDynamicRest() {
        guard let d = dyn else { return }
        dyn = nil
        stopDynamicTick()
        dynHow = .fixed
        dynAnchor = d.anchor
        let fixedEnd = d.start.addingTimeInterval(d.fixed)
        guard restEndsAt != nil, restPausedAt == nil else { return }
        let to = min(fixedEnd, d.capEnd)
        if to <= Date() {
            restEndsAt = to
            restRanOutIfDue()
            sendRest(to)
            return
        }
        startRest(until: to, notify: true)
        restStartedAt = d.start
        state.restFrom = d.start.timeIntervalSince1970 * 1000
        sendRest(to)
    }

    private func tickDynamic() {
        guard let d = dyn, restPausedAt == nil, let end = restEndsAt else { stopDynamicTick(); return }
        let now = Date()
        guard now < end else { return }
        if !DynamicRest.isStale(lastSampleAt: health.heartSamples.last?.0, startedAt: d.start, now: now) {
            guard let threshold = d.threshold else { return }
            var next = d
            let stepped = DynamicRest.advance(run: d.run, samples: health.heartSamples,
                                              after: d.lastProcessedSampleAt, startedAt: d.start,
                                              threshold: threshold)
            next.run = stepped.run
            next.lastProcessedSampleAt = stepped.lastProcessedAt
            dyn = next
            if DynamicRest.endsNow(run: next.run, startedAt: d.start, floorSeconds: d.floor, now: now) {
                endDynamicByHr(d.anchor != nil ? .anchor : .fallback)
            }
            return
        }
        // Stale (or no) HR: the rest finishes on the fixed timer from its original start, never
        // instantly and never past the cap.
        dyn = nil
        stopDynamicTick()
        dynHow = .fixed
        dynAnchor = d.anchor
        let to = DynamicRest.staleFallbackEnd(startedAt: d.start, fixedRest: d.fixed, capEnd: d.capEnd, now: now)
        if to <= now {
            restEndsAt = to
            restRanOutIfDue()
            sendRest(to)
            return
        }
        startRest(until: to, notify: true)
        restStartedAt = d.start
        state.restFrom = d.start.timeIntervalSince1970 * 1000
        sendRest(to)
    }

    /// The HR trigger ended the rest, once (dyn is cleared before anything else).
    private func endDynamicByHr(_ how: DynamicRest.RestEnd.How) {
        guard let d = dyn else { return }
        dyn = nil
        stopDynamicTick()
        dynHow = how
        dynAnchor = d.anchor
        let at = Date()
        touchLock.lock(at: at)
        restOver()
        closeRest(at: at)
        sendRest(at)
        restTimer?.invalidate()
        restEndsAt = nil
        restStartedAt = nil
        restPausedAt = nil
        restShift = 0
        if state.restEnd != nil || state.restFrom != nil { state.restEnd = nil; state.restFrom = nil }
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [SessionStore.restNotificationId])
        autoHoldIfDue()
    }

    private static let stateKey = "sessionState"
    private static let restNotificationId = "opengym.rest"
    private static var clipDir: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("clips")
    }

    private static var routinesURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("routines.json")
    }
    static let demoArgument = "-OpenGymWatchDemo"
    /// CI screenshots: "-OpenGymWatchScreen rest" opens the demo on that screen.
    static var demoScreen: String? { argument("-OpenGymWatchScreen") }
    /// CI: a synthetic clip (not exercise media) shown on the demo's first exercise.
    static var demoClip: String? { argument("-OpenGymWatchDemoClip") }
    static func argument(_ name: String) -> String? {
        let a = ProcessInfo.processInfo.arguments
        guard let i = a.firstIndex(of: name), i + 1 < a.count else { return nil }
        return a[i + 1]
    }
    var isDemo: Bool { ProcessInfo.processInfo.arguments.contains(SessionStore.demoArgument) }

    override init() {
        super.init()
        // Sets still on their way from before a relaunch may have waited for hours: no grace for those.
        if !isDemo, OutboxCore.waitingSets(box) > 0 { unsentSince = .distantPast }
        if !isDemo, let d = try? Data(contentsOf: SessionStore.routinesURL) { routines = try? JSONDecoder().decode(RoutinesFile.self, from: d) }
        if isDemo {
            startDemo()
        } else if let data = UserDefaults.standard.data(forKey: SessionStore.stateKey),
                  let saved = try? JSONDecoder().decode(SessionState.self, from: data) {
            // Relaunched (mid-workout or not): the session as it was, then the latest from the phone.
            state = SessionCore.upgraded(saved)   // 1.4.5 keyed skips and ratings by exercise only (#1455)
            // The workout's anchors with it, so the relaunch cannot re-anchor an exercise on a
            // later set. (Assignments here run in init, where the observers do not fire.)
            dynAnchors = saved.dynAnchors ?? [:]
            dynAnchorPending = saved.dynAnchorPending ?? [:]
            dynAnchorScheduled = DynamicRest.restoredScheduled(saved: saved.dynAnchorScheduled ?? [], pending: dynAnchorPending)
            loadTargets()
            // Captures on their way when the app went away, armed again for the time left:
            // the timer that was to fire them died with the app, and the scheduled marker
            // alone would leave those exercises on the fallback threshold all workout. A
            // pending capture whose exercise has its anchor is stale, and goes here. (The
            // assignments above run in init, where the observers do not fire: the reconciled
            // sets are written into the state directly, so its next save carries them.)
            if let w = saved.workout {
                let rearm = DynamicRest.capturesToRearm(pending: dynAnchorPending, anchors: dynAnchors)
                dynAnchorPending = Dictionary(uniqueKeysWithValues: rearm.map { ($0.exId, $0) })
                state.dynAnchorPending = dynAnchorPending.isEmpty ? nil : dynAnchorPending
                state.dynAnchorScheduled = dynAnchorScheduled.isEmpty ? nil : dynAnchorScheduled.sorted()
                for pending in rearm {
                    let setDone = Date(timeIntervalSince1970: pending.setDone / 1000)
                    armAnchorCapture(exId: pending.exId, setDone: setDone, peak: pending.peak, wid: w.id ?? "",
                                     delay: DynamicRest.anchorCaptureRemaining(setDone: setDone, now: Date()))
                }
            }
            // A rest that was running: its countdown goes on (a snapshot no longer brings back a rest
            // this watch already knows of, protocol 2).
            if let w = saved.workout, let end = saved.restEnd {
                let until = Date(timeIntervalSince1970: end / 1000)
                DispatchQueue.main.async { [weak self] in
                    // Decided here, not before: the rest can run out while this waits its turn.
                    guard let self = self, self.restEndsAt == nil, self.state.workout?.id == w.id,
                          self.state.restAt == saved.restAt else { return }
                    // The rest's set and its recording, back from the saved state: without them
                    // the rest below would end (or have ended) with nothing sent for its set.
                    if let rr = saved.restRunning, rr.wid == w.id {
                        self.dynHow = rr.restoredHow
                        self.dynAnchor = rr.anchor
                        self.restAfter = (rr.exId, rr.entryIdx, rr.setIdx, rr.wid,
                                          Date(timeIntervalSince1970: rr.from / 1000), rr.sid)
                    }
                    guard !DynamicRest.restoredRestRanOut(until: until, now: Date()) else {
                        // The rest ran out while the app was gone: over here, so over on the phone
                        // too — with dynamic rest on, restRanOut tells it the passed end.
                        if let r = SessionCore.restRanOut(self.state, off: self.off, id: UUID().uuidString) {
                            self.state = r.0
                            self.send(event: r.1)
                        }
                        // And its ending, for the set it followed, as had it run out in the app.
                        // With dynamic rest off restRanOut sends nothing (the phone ends a plain
                        // rest by itself), but the context closes here either way: left open, the
                        // next set's close would measure this rest from the old set's end to
                        // then, and pin its readings on that set.
                        self.closeRest(at: until)
                        if self.state.restEnd != nil || self.state.restFrom != nil { self.state.restEnd = nil; self.state.restFrom = nil }
                        return
                    }
                    self.startRest(until: until, notify: true)
                    if let from = saved.restFrom { self.restStartedAt = Date(timeIntervalSince1970: from / 1000); self.state.restFrom = from }
                    // The phone may still count this rest to the cap. Stamped just after the watch's
                    // last change, so a rest moved on the phone since then stands. The saved end, never
                    // restEndsAt: that is nil once the rest is over, and nil tells the phone Skip.
                    if self.state.settings.dynamicRest == true, let stamp = self.state.restAt {
                        self.sendRest(until, at: stamp + self.off + 1)
                    }
                }
            }
            // The Apple Health session of a workout that was running when the app was killed is
            // recovered (WatchAppDelegate.handleActiveWorkoutRecovery); a new one starts only if
            // none came back by then, so one workout never becomes two.
            // A workout left open for hours (SensorPlan) starts no session until something happens in it.
            if let w = saved.workout {
                workoutSeenAt = w.start.map { Date(timeIntervalSince1970: $0 / 1000) }
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
                    guard let self = self, self.state.workout?.id == w.id else { return }
                    if !SensorPlan.idle(w, seen: nil, now: Date().timeIntervalSince1970 * 1000, busy: false) {
                        self.health.start(workoutId: w.id, type: w.healthType)
                        // Paused on the phone (#976): the new session rests too.
                        if self.workoutPausedAt != nil { self.health.pause() }
                    }
                    self.armIdleCheck()
                    // `state = saved` above ran in init, where its didSet does not: the forgotten-
                    // workout check is armed here (a workout left running overnight ends now).
                    self.watchIdle()
                }
            }
        }
        health.onStatus = { [weak self] in self?.sendStatus() }
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        if !isDemo { center.requestAuthorization(options: [.alert, .sound]) { _, _ in } }
        if WCSession.isSupported() {
            WCSession.default.delegate = self
            WCSession.default.activate()
        }
    }

    /* ---------- the heart-rate sensor in a workout nobody finishes (SensorPlan) ---------- */

    /// The last thing that happened here or came from the phone in the running workout.
    private var activityAt: Date?
    private var idleCheck: DispatchWorkItem?

    /// Something happened in the workout: a paused session resumes (or one starts, for a restored
    /// workout that was idle at launch), and the idle check moves out.
    private func noteActivity() {
        guard !isDemo, let w = workout else { return }
        activityAt = Date()
        if health.paused { health.resume() } else { health.start(workoutId: w.id, type: w.healthType) }
        armIdleCheck()
    }

    /// One check, at the moment the workout would turn idle; nothing runs in between.
    private func armIdleCheck() {
        idleCheck?.cancel()
        idleCheck = nil
        guard !isDemo, let at = SensorPlan.checkAt(workout, seen: activityAt.map { $0.timeIntervalSince1970 * 1000 }) else { return }
        let item = DispatchWorkItem { [weak self] in
            guard let self = self, self.workout != nil else { return }
            let busy = self.restEndsAt != nil || self.holdEndsAt != nil
            if SensorPlan.idle(self.workout, seen: self.activityAt.map { $0.timeIntervalSince1970 * 1000 },
                               now: Date().timeIntervalSince1970 * 1000, busy: busy) {
                self.log("idle \(Int(SensorPlan.idleLimitMs / 60000)) min: workout session paused")
                self.health.pause()
            } else if busy {
                // A rest or hold runs on: look again once it is surely over.
                self.idleCheck = nil
                let again = DispatchWorkItem { [weak self] in self?.armIdleCheck() }
                self.idleCheck = again
                DispatchQueue.main.asyncAfter(deadline: .now() + 300, execute: again)
            } else {
                self.armIdleCheck()
            }
        }
        idleCheck = item
        let delay = max(0, at - Date().timeIntervalSince1970 * 1000) / 1000 + 1
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: item)
    }

    private func save() {
        if let data = try? JSONEncoder().encode(state) { UserDefaults.standard.set(data, forKey: SessionStore.stateKey) }
    }

    /* ---------- what the views read ---------- */

    var entry: Entry? {
        guard let w = workout, w.entries.indices.contains(entryIndex) else { return nil }
        return w.entries[entryIndex]
    }

    var setIndex: Int? { setIndex(in: entryIndex) }
    func setIndex(in ei: Int) -> Int? { SessionCore.setIndex(state, entry: ei, picked: picked[ei]) }

    var progress: (done: Int, total: Int) { SessionCore.progress(state) }

    /// When the running workout started: the phone's start, else when this watch first had it.
    var workoutStart: Date? {
        // SafeNum.date: a start of 1e20 ms (past distantFuture) would make the clock's range trap.
        if let d = SafeNum.date(ms: workout?.start), d.timeIntervalSince1970 > 0 { return d }
        return workout == nil ? nil : workoutSeenAt
    }

    /// The rest page is what the set page shows (one source for LivePage and the badges).
    var restPanel: Bool {
        holdCountFrom == nil && holdEndsAt == nil && viewing == nil && restEndsAt != nil
            && (restPausedAt != nil || (restEndsAt ?? .distantPast) > Date())
    }

    /// When the phone paused the workout (#976), nil while it runs.
    var workoutPausedAt: Date? {
        guard let d = SafeNum.date(ms: workout?.pausedAt), d.timeIntervalSince1970 > 0 else { return nil }
        return d
    }

    /// Events wait on the watch for a phone out of reach: "Saved on the watch, syncs later".
    var offline: Bool { queued > 0 && !reachable }

    /// Whether the sets logged here have reached the iPhone (WatchCore SyncState).
    /// A set just logged is not said for a moment (SyncState.graceMs), so the pill does not flash.
    var sync: SyncState {
        let waited = unsentSince.map { Date().timeIntervalSince($0) * 1000 } ?? .infinity
        return SyncState.of(waiting: unsentSets, reachable: reachable, waitedMs: waited)
    }
    /// When the oldest set still on its way started waiting; nil with none waiting (and on the demo
    /// screens, which set the count by hand and show it at once), long ago for sets from before a relaunch.
    private var unsentSince: Date?
    /// Bumped once the grace is over, so the views read `sync` again.
    @Published private var syncGraceOver = 0

    private func noteUnsent(_ n: Int) {
        if n == 0 { unsentSince = nil; return }
        guard unsentSince == nil else { return }
        unsentSince = Date()
        DispatchQueue.main.asyncAfter(deadline: .now() + SyncState.graceMs / 1000 + 0.1) { [weak self] in
            self?.syncGraceOver += 1
        }
    }

    func isSkipped(entry ei: Int, _ si: Int) -> Bool { SessionCore.isSkipped(state, entry: ei, si) }

    /// The side of a per-side set that is up ("L" or "R"), or nil.
    var sideUp: String? {
        guard let e = entry, let si = setIndex else { return nil }
        return e.sets[si].sideUp
    }

    /// The weight and reps of the set up next, for the rest screen's "Next" (#911): "60 kg × 8",
    /// "+10 kg × 8", "× 12" or "45 s", the side's own numbers on a per-side set. Nil for cardio,
    /// or when the set has nothing to say. Read from the snapshot's set rows, nothing new sent.
    var nextSetNumbers: String? {
        guard let w = workout, let e = entry, let si = setIndex, e.sets.indices.contains(si) else { return nil }
        let s = e.sets[si]
        var weight = s.w
        var reps = s.r
        if let side = s.sideUp, let sides = s.sides {
            weight = sides[side].w ?? weight
            reps = sides[side].r ?? reps
        }
        if e.isCardio { return nil }
        if e.isTimed {
            guard let sec = s.sec, sec > 0 else { return nil }
            return "\(formatNumber(sec)) s"
        }
        let unit = e.weightUnit(w.unit)
        let times: String? = (reps ?? 0) > 0 ? "× \(formatNumber(reps ?? 0))" : nil
        let load = weight ?? 0
        if load > 0 {
            let kg = e.isBodyweight ? "+\(formatNumber(load)) \(unit)" : "\(formatNumber(load)) \(unit)"
            return times.map { "\(kg) \($0)" } ?? kg
        }
        return times
    }

    func pick(set si: Int, in ei: Int) {
        ackRestOver()
        viewing = nil
        picked[ei] = si
        if ei == entryIndex { loadTargets() }
    }

    /// Another exercise on the set page, picked by hand (an Overview row).
    func show(entry ei: Int) {
        guard ei != state.entryIndex else { return }
        ackRestOver()
        state.entryIndex = ei
        touchLock.unlock()          // picked by hand: the page is the lifter's own choice
        loadTargets()
    }

    /// The page of the session screen on show (SessionView): the set, unless the lifter swiped.
    @Published var tab: SessionTab = .set

    /// A tap on an Overview row: that exercise, on the set page.
    func jump(to ei: Int) {
        closeFix()
        show(entry: ei)
        tab = .set
    }

    /// Every set done or passed over: the Overview, where Finish is.
    private func overviewIfDone() {
        if Overview.atEnd(state) { tab = .overview }
    }

    /* ---------- ‹ › and fixing a logged set (WatchCore SetNav, SetFix) ---------- */

    /// A done set open on the set page to be fixed; nil: the set up next is there.
    @Published private(set) var viewing: SetRef?
    /// The numbers of the set being fixed (the crown and the keypad turn these, not the next set's).
    @Published var fixW: Double = 0
    @Published var fixR: Double = 0
    @Published var fixSec: Double = 0
    /// The side of a per-side set being fixed.
    @Published private(set) var fixSide: String?
    /// What was logged, to tell whether anything changed.
    private var fixFrom: SetFix.Numbers?

    /// The set on the set page: the one being fixed, else the one up next.
    var shownRef: SetRef? {
        viewing ?? setIndex.map { SetRef(entry: entryIndex, set: $0) }
    }

    var shownEntry: Entry? {
        guard let w = workout, let ref = shownRef, w.entries.indices.contains(ref.entry) else { return entry }
        return w.entries[ref.entry]
    }

    private func fixRow(_ ref: SetRef) -> SetRow? {
        guard let w = workout, w.entries.indices.contains(ref.entry), w.entries[ref.entry].sets.indices.contains(ref.set) else { return nil }
        let row = w.entries[ref.entry].sets[ref.set]
        return row.done ? row : nil
    }

    /// Where ‹ (-1) or › (+1) goes from the set on the page; from an exercise with nothing left,
    /// ‹ is its last set.
    private func target(_ d: Int) -> SetRef? {
        if let ref = shownRef {
            guard let w = workout else { return nil }
            return SetNav.cross(w.entries, from: ref, by: d)
        }
        guard let e = entry, !e.sets.isEmpty else { return nil }
        return d < 0 ? SetRef(entry: entryIndex, set: e.sets.count - 1) : nil
    }

    func canStep(_ d: Int) -> Bool { target(d) != nil || (d > 0 && viewing != nil) }

    func step(_ d: Int) {
        if let to = target(d) {
            lastStep = d < 0 ? -1 : 1
            open(to)
        } else if d > 0, viewing != nil {
            // Past the last set in fix mode: exit back to the live rest or next set.
            lastStep = 1
            ackRestOver()
            closeFix()
        }
    }

    /// A set on the set page: a done one opens to be fixed, one still to do becomes the set up next.
    func open(_ ref: SetRef) {
        ackRestOver()
        if let row = fixRow(ref) {
            viewing = ref
            fixSide = row.sides != nil ? "L" : nil
            loadFix()
        } else {
            viewing = nil
            if ref.entry != entryIndex { show(entry: ref.entry) }
            pick(set: ref.set, in: ref.entry)
        }
    }

    func setFixSide(_ side: String) {
        fixSide = side
        loadFix()
    }

    private func loadFix() {
        guard let ref = viewing, let row = fixRow(ref), let n = SetFix.logged(row, side: fixSide) else { viewing = nil; return }
        fixFrom = n
        fixW = n.w ?? 0
        fixR = n.r ?? 0
        fixSec = n.sec ?? 0
        fixEffort = nil
    }

    /// Whether the numbers on a set being fixed differ from what was logged.
    var fixChanged: Bool {
        guard let f = fixFrom, viewing != nil else { return false }
        return fixW != (f.w ?? 0) || fixR != (f.r ?? 0) || fixSec != (f.sec ?? 0) || fixEffort != nil
    }

    /// Save on a set being fixed: the phone gets it as the set done again (SetFix.correct).
    func saveFix() {
        guard let ref = viewing, fixChanged else { return }
        let rated = effortKind.flatMap { k in fixEffort.map { Effort.Rating(kind: k, value: $0) } }
        let (next, event) = SetFix.correct(state, entry: ref.entry, set: ref.set, side: fixSide,
                                           to: SetFix.Numbers(w: fixW, r: fixR, sec: fixSec), effort: rated,
                                           now: Date().timeIntervalSince1970 * 1000, id: UUID().uuidString, off: off)
        guard let ev = event else { return }
        send(event: ev)
        state = next
        if ref == lastLogged, let r = fixEffort { lastRated = r }
        viewing = nil
        fixFrom = nil
        noteActivity()
        Haptics.done()
        loadTargets()
    }

    /* ---------- the effort, rated during the rest ---------- */

    /// The set logged last here (its side, for a per-side set), and what the rest rated it.
    @Published private(set) var lastLogged: SetRef?
    private var lastSide: String?
    @Published private(set) var lastRated: Double?

    /// The rest offers the chips: the profile rates effort and the set just done is a work set.
    var canRateLast: Bool {
        guard effortKind != nil, let ref = lastLogged, let w = workout, w.entries.indices.contains(ref.entry),
              w.entries[ref.entry].sets.indices.contains(ref.set) else { return false }
        let e = w.entries[ref.entry]
        return !e.isCardio && !e.sets[ref.set].warmup
    }

    /// A chip: the set just done gets this effort (the setDone again, its numbers as logged); on a
    /// per-side set both sides done so far, the first having had no rest to be rated on (#1929).
    func rateLast(_ v: Double) {
        guard touchAllowed, let kind = effortKind, let ref = lastLogged else { return }
        let (next, events) = SetFix.rate(state, entry: ref.entry, set: ref.set, side: lastSide,
                                         effort: Effort.Rating(kind: kind, value: v),
                                         now: Date().timeIntervalSince1970 * 1000, id: { UUID().uuidString }, off: off)
        guard !events.isEmpty else { return }
        ackRestOver()
        for ev in events { send(event: ev) }
        state = next
        lastRated = v
        WKInterfaceDevice.current().play(.click)
    }

    /// ‹ on the rest: the set just done, open to be fixed while the rest runs on.
    func fixLast() {
        guard let ref = lastLogged else { return }
        open(ref)
        if let side = lastSide, viewing != nil { setFixSide(side) }
    }

    /// The effort picked on a set being fixed (nil: left as it was).
    @Published var fixEffort: Double?

    /// Back to the set up next without saving.
    func closeFix() {
        viewing = nil
        fixFrom = nil
    }

    /// What the complications and the Smart Stack widget show (WidgetState), in the app's language.
    var widgetState: WidgetState {
        var w = widgetStateWithoutLang
        w.lang = state.settings.lang
        w.unsent = unsentSets > 0 ? unsentSets : nil
        return w
    }

    private var widgetStateWithoutLang: WidgetState {
        if let w = workout {
            let p = progress
            // A rest paused on the phone is no running countdown: the complication would count it down.
            if let end = restEndsAt, end > Date(), restPausedAt == nil {
                return WidgetState(mode: "rest", title: entry?.name ?? w.name, detail: "", restEndsAt: end, done: p.done, total: p.total)
            }
            if let e = entry, let si = setIndex {
                let s = e.sets[si]
                let (weight, reps) = s.activeNumbers
                let added = weight ?? 0
                let numbers: String = e.isTimed ? "\(formatNumber(s.sec ?? 0)) s"
                    : e.isCardio ? ""
                    : e.isBodyweight ? (added > 0 ? "+\(formatNumber(added)) \(e.weightUnit(w.unit)) × \(formatNumber(reps ?? 0))" : "× \(formatNumber(reps ?? 0))")
                    : "\(formatNumber(weight ?? 0)) \(e.weightUnit(w.unit)) × \(formatNumber(reps ?? 0))"
                let place = SetNav.place(e, si)
                return WidgetState(mode: "set", title: e.name, detail: numbers, restEndsAt: nil, done: p.done, total: p.total,
                                   setLabel: "\(place.n)/\(place.of)")
            }
            return WidgetState(mode: "set", title: w.name, detail: "", restEndsAt: nil, done: p.done, total: p.total)
        }
        if let today = ready?.today {
            let total = today.entries.flatMap { $0.sets }.filter { !$0.warmup }.count
            return WidgetState(mode: "today", title: today.name, detail: "", restEndsAt: nil, done: 0, total: total)
        }
        return .idle
    }

    /// HealthKit opened the app for a workout started on the iPhone: the workout session starts
    /// now (Apple expects one right away), for the workout the phone sent or is about to send.
    func openedForWorkout(_ opened: HKWorkoutActivityType? = nil) {
        DispatchQueue.main.async {
            self.log("opened by the phone for a workout")
            if WCSession.isSupported() { self.receive(WCSession.default.receivedApplicationContext) }
            self.health.start(workoutId: self.state.workout?.id, type: self.state.workout?.healthType, opened: opened)
            // Nothing came after all (the phone's workout was discarded at once): no session left running.
            DispatchQueue.main.asyncAfter(deadline: .now() + 60) {
                if self.state.workout == nil { self.health.end(save: false) }
            }
        }
    }

    /* ---------- snapshots from the phone ---------- */

    /// `arrived`: the watch's clock when it came (ms); `live`: it came as a message, so its `now`
    /// tells how far the clocks are apart (rule 1: never from the application context).
    func apply(json: String, arrived: Double = SessionStore.nowMs(), live: Bool = false) {
        guard let data = json.data(using: .utf8),
              let snap = try? JSONDecoder().decode(Snapshot.self, from: data) else {
            // Shown on the hidden debug screen: a snapshot this build cannot read is otherwise silent.
            log("a snapshot from the phone could not be read")
            return
        }
        DispatchQueue.main.async {
            if live, !self.isDemo, snap.now != nil {
                self.clockSamples = ClockOffset.add(self.clockSamples, phoneNow: snap.now, watchNow: arrived)
                if let d = try? JSONEncoder().encode(self.clockSamples) { UserDefaults.standard.set(d, forKey: SessionStore.clockKey) }
            }
            if !self.heardFromPhone {
                self.heardFromPhone = true
                if !self.isDemo { UserDefaults.standard.set(true, forKey: SessionStore.heardKey) }
            }
            let before = self.state
            let next = SessionCore.applySnapshot(before, snap)
            self.state = next
            self.reportRoutines()
            // Discarded there (#776): nothing of it is saved, and there is nothing to sum up. Also
            // when the phone already runs the next workout (no snapshot without one in between):
            // the session ends unsaved instead of carrying on as the next one. Remembered as run
            // here, so its sync id stays on the list of copies to take out of Apple Health should
            // one turn up after all (the phone names discarded workouts in healthGone).
            // Finished there before the next workout started: save and end the prior Apple Health
            // session and drop its clips before starting the new one.
            let rollover = SessionCore.healthRollover(from: before.workout, to: next.workout, in: snap)
            if let ended = before.workout, let end = rollover.end {
                if end == .discard {
                    self.health.end(save: false)
                    self.ran(ended.id)
                } else {
                    if next.workout == nil && !self.isDemo {
                        self.summary = SessionCore.summary(ended, end: Date().timeIntervalSince1970 * 1000,
                                                           startedAt: self.workoutSeenAt.map { $0.timeIntervalSince1970 * 1000 }, endedOnPhone: true)
                    }
                    self.ran(ended.id)
                    self.health.end(save: true, totals: next.workout == nil ? { totals in self.addTotals(totals) } : nil)
                }
                self.dropClips()
                self.stopHold()
                // Cleared before skipRest: its closeRest records manual only while dyn is live.
                self.dyn = nil
                self.dynHow = nil
                self.dynAnchor = nil
                self.dynAnchors = [:]
                self.dynAnchorScheduled = []
                self.dynAnchorPending = [:]
                self.stopDynamicTick()
                self.skipRest()
            }
            if rollover.start, let started = next.workout {
                // A workout this watch picks up (the app opened mid-workout, or the phone started one).
                // The rest of the one before (the phone went straight to the next) is that one's (rule 2).
                if before.workout != nil {
                    self.stopHold()
                    self.skipRest()
                }
                self.cancelCheckin()
                self.cancelWeighIn()
                self.stopCountdown()
                self.setStartedAt = Date()
                self.workoutSeenAt = Date()
                self.picked = [:]
                self.lastLogged = nil; self.lastRated = nil
                self.tab = .set
                self.viewing = nil
                self.summary = nil
                self.health.start(workoutId: started.id, type: started.healthType)
                self.dynAnchors = [:]
                self.dynAnchorScheduled = []
                self.dynAnchorPending = [:]
                self.dyn = nil
                self.dynHow = nil
                self.dynAnchor = nil
                self.stopDynamicTick()
            }
            if next.workout != nil && next.workout != before.workout {
                // Paused on the phone (#976): the sensor rests too, as in Apple's own Workout. Not
                // noteActivity, which would resume it first. The snapshot that resumes the workout
                // changes it again, and noteActivity picks the session up.
                if self.workoutPausedAt != nil { self.health.pause() } else { self.noteActivity() }
            }
            // Sets ticked on the phone: their heart rate from this watch's readings (Discord fuckdv).
            let ticks = SessionCore.phoneTicks(before.workout, next.workout)
            for tick in ticks {
                self.phoneTicked(tick, wid: next.workout?.id ?? "", resting: snap.active?.rest != nil)
            }
            // The phone logged the set this hold runs for (its own hold ended first): this one ends with
            // it, unlogged, instead of logging the set after it.
            if let h = self.holdFor, !SessionCore.holdOpen(self.state, entry: h.entry, set: h.set, side: h.side, sid: h.sid) {
                self.stopHold()
            }
            // The newest of them takes the watch to the set after it, on whichever exercise (#1101,
            // the twin of Wear's #1165): not while a set is open to be fixed or a hold runs here.
            if let last = ticks.last, self.viewing == nil, self.holdEndsAt == nil, self.holdCountFrom == nil,
               let to = SessionCore.followTick(self.state, entry: last.entryIdx, set: last.setIdx) {
                self.picked[to] = nil
                self.state.entryIndex = to
            }
            if !ticks.isEmpty { self.overviewIfDone() }
            let ours = next.workout != nil && next.workout?.id == snap.active?.id
            if ours, let a = snap.active,
               let f = RestMath.follow(restAt: a.restAt, mine: self.state.restAt ?? 0, rest: a.rest, paused: a.restPaused,
                                       left: a.restLeft, off: self.off, current: self.restEndsAt.map { $0.timeIntervalSince1970 * 1000 },
                                       now: SessionStore.nowMs()) {
                // Protocol 2: the phone's rest by its stamp (rule 3). Newer than the watch's own last
                // change: followed, whatever it is; older or the same: never (opening the phone, a late
                // snapshot or a relaunch no longer restarts the rest here).
                self.state.restAt = f.restAt
                self.echoOf = nil
                self.followPhoneRest(f.action, newRest: !ticks.isEmpty)
            } else {
                // An older phone (no `restAt`): only a rest end the phone has not sent before: the same
                // one again (with some other change) would undo a ±15 here, or bring back a rest skipped
                // here. The first snapshot that applied our latest tick carries the rest the phone started
                // for it, an echo of the watch's own: a +15 or Skip pressed since must stand (Wear, Garmin).
                let echo = self.echoOf.map { (snap.acked ?? []).contains($0) } ?? false
                if echo { self.echoOf = nil }
                let step = RestMath.phoneRest(ours ? snap.active?.rest?.endsAt : nil, last: self.phoneRestEnd, echo: echo)
                self.phoneRestEnd = step.last
                if step.start, let endsAt = step.last {
                    let end = Date(timeIntervalSince1970: endsAt / 1000)
                    if end != self.restEndsAt { self.startRest(until: end, notify: true) }
                }
            }
            self.health.wantsAge = (next.settings.show?.showZones ?? true) || next.settings.dynamicRest == true
            self.health.syncSetting(next.settings.health)
            if self.dyn != nil, next.settings.dynamicRest != true { self.revertDynamicRest() }
            // What the phone has applied leaves the outbox; what it lacks goes again.
            if !self.isDemo { self.phoneApplied(snap.acked) }
            self.removeDeletedFromHealth(snap.healthGone)
            self.loadTargets()
        }
    }

    /// The weight and reps the crown starts from: the set's own target.
    func loadTargets() {
        // A set being fixed that is no longer done (unticked on the phone): nothing left to fix.
        if let v = viewing, fixRow(v) == nil { viewing = nil }
        guard let e = entry else { return }
        let s = setIndex.map { e.sets[$0] } ?? e.sets.last
        if let row = s, let side = row.sideUp, let one = row.sides?[side] {
            weight = one.w ?? row.w ?? 0
            reps = one.r ?? 0
        } else {
            weight = s?.w ?? 0
            reps = s?.r ?? 0
        }
        seconds = s?.sec ?? 30
    }

    /* ---------- what the lifter does here ---------- */

    /// The set up next, done: the numbers on the screen (a hold's seconds as it lasted, one side of
    /// a per-side set, nothing for cardio), then where SessionCore.next says, with a rest when due.
    func completeSet(sec heldFor: Double? = nil) {
        guard let w = workout, let e = entry, let si = setIndex else { return }
        // A double tap on Done (a sweaty finger) is one set, not this one and the next.
        if heldFor == nil, let last = lastTick, Date().timeIntervalSince(last) < 0.7 { return }
        // In a superset the page flips to the partner: a slower second tap would log its set.
        if heldFor == nil, !touchAllowed { return }
        lastTick = Date()
        ackRestOver()
        let ei = entryIndex
        let now = Date()
        let setFrom = setStartedAt
        closeRest(at: now)
        let hr = health.stats(from: setFrom, to: now)
        let side = e.sets[si].sideUp
        var tw: Double? = nil, tr: Double? = nil, tsec: Double? = nil
        if e.isTimed {
            tsec = heldFor ?? seconds
            if (e.sets[si].w ?? 0) > 0 { tw = weight }       // a weighted hold keeps its weight
        } else if !e.isCardio {
            tw = weight
            tr = reps
        }
        let off = self.off
        let nowMs = now.timeIntervalSince1970 * 1000
        let (next, event0) = SessionCore.tick(state, entry: ei, set: si, side: side, w: tw, r: tr, sec: tsec,
                                              at: nowMs, id: UUID().uuidString, hr: hr, off: off)
        let (to, rest) = SessionCore.next(after: next, entry: ei, set: si)
        // The set's own rest first (a warm-up's, a pyramid step's, #1839), then the exercise's.
        let restFor = e.sets[si].rest ?? e.restSec ?? w.restSec
        let rests = rest && restFor > 0 && to < (next.workout?.entries.count ?? 0)
        // Protocol 2: the rest this tick starts goes with it (0: none), so the phone runs the same one
        // even while its page sleeps; the watch's rest stamp moves to the tick (rule 4).
        var event = event0
        let dynamic = DynamicRest.applies(on: state.settings.dynamicRest == true,
                                          threshold: dynAnchors[e.id] ?? DynamicRest.fallbackThreshold(age: dynAge),
                                          lastSampleAt: health.heartSamples.last?.0, now: now)
        let restWindow = DynamicRest.restWindow(applies: dynamic, fixedRest: restFor)
        event?["restEnd"] = rests ? nowMs + restWindow * 1000 : 0
        // Sent first, saved second: killed in between, the phone still has the tick (and the next
        // snapshot brings it back here); the other way round the tick would be lost on the phone.
        if let event = event { send(event: event) }
        state = next
        state.restAt = max(state.restAt ?? 0, nowMs - off)
        setStartedAt = now
        picked[ei] = nil
        noteActivity()
        if side != nil && !rest {
            Haptics.side()          // the other side now
        } else {
            Haptics.done()
        }
        // The exercise's anchor capture is due from this set if it is its first working one,
        // rest or no rest (scheduleAnchorCapture). The row as the tick left it: one side of a
        // per-side set is not the set yet, and does not schedule it.
        if let row = next.workout?.entries[ei].sets[si] {
            scheduleAnchorCapture(entry: e, setIdx: si, row: row, at: now, setFrom: setFrom, wid: w.id ?? "")
        }
        var rested = false
        if rests {
            restAfter = (e.id, ei, si, w.id ?? "", now, e.sets[si].sid)
            beginDynamicRest(entry: e, entryIdx: ei, setIdx: si, at: now, dynamic: dynamic, restFor: restFor, setFrom: setFrom, wid: w.id ?? "")
            rested = true
            // The thumb that hit Done is still there: the rest's buttons wait a second for it.
            touchLock.lock(at: now)
        }
        lastLogged = SetRef(entry: ei, set: si)
        lastSide = side
        lastRated = nil
        lastStep = 1
        if to != ei { state.entryIndex = to }
        loadTargets()
        // The last set of the workout stays on the done panel to be rated (no rest follows it); Finish is there.
        if !canRateLast { overviewIfDone() }
        // A hold with no rest after it (the other side, or the rest timer off): the next one counts in.
        if heldFor != nil && !rested { autoHoldIfDue() }
    }

    /// A set ticked on the phone while this watch runs the session: the watch has the sensor, so
    /// the set's heart rate is worked out here as for a tick on the wrist (completeSet), from when
    /// the set started up to the phone's tick, and sent as a setHr. The rest before it closes at
    /// the tick, and the rest after it (when the phone started one) is measured for that set.
    private func phoneTicked(_ t: SessionCore.PhoneTick, wid: String, resting: Bool) {
        // The phone's clock, on this watch's (protocol 2: `off` apart; 0 with an older phone).
        let at = Date(timeIntervalSince1970: (t.at + off) / 1000)
        // A tick from before this set started (one the phone made while the watch was away, already
        // past) or from the future (a clock off between the two): no window to measure.
        guard at > setStartedAt, at <= Date().addingTimeInterval(60) else { return }
        let setFrom = setStartedAt
        closeRest(at: at)
        if let hr = health.stats(from: setFrom, to: at) {
            var ev: [String: Any] = [
                "id": UUID().uuidString, "type": "setHr", "wid": wid, "exId": t.exId,
                "entryIdx": t.entryIdx, "setIdx": t.setIdx, "hr": hr,
                "at": at.timeIntervalSince1970 * 1000,
            ]
            if let sid = t.sid { ev["sid"] = sid }
            send(event: ev)
        }
        setStartedAt = at
        // A set ticked on the phone is a completed set here too: its exercise's anchor capture
        // is due from it as from a tick on the wrist.
        if let w = state.workout, w.entries.indices.contains(t.entryIdx), w.entries[t.entryIdx].id == t.exId,
           w.entries[t.entryIdx].sets.indices.contains(t.setIdx) {
            scheduleAnchorCapture(entry: w.entries[t.entryIdx], setIdx: t.setIdx, row: w.entries[t.entryIdx].sets[t.setIdx],
                                  at: at, setFrom: setFrom, wid: wid)
        }
        if resting { restAfter = (t.exId, t.entryIdx, t.setIdx, wid, at, t.sid) }
    }

    /// A set passed over (a long press on Done): not done, the next one comes up.
    func skipSet() {
        guard touchAllowed, let si = setIndex else { return }
        ackRestOver()
        let ei = entryIndex
        state = SessionCore.skip(state, entry: ei, set: si)
        picked[ei] = nil
        lastLogged = nil; lastRated = nil   // a skipped set ends the last one's rating (its chips would rate an older set)
        noteActivity()
        if setIndex == nil {
            let (to, _) = SessionCore.next(after: state, entry: ei, set: si)
            state.entryIndex = to
        }
        loadTargets()
        overviewIfDone()
        Haptics.skip()
    }

    /* ---------- holds (timed sets) ---------- */

    /* ---------- holds that start by themselves (the phone's setting) ---------- */

    /// The 3-2-1 before a hold that starts by itself: when it began (HoldCountView).
    @Published private(set) var holdCountFrom: Date?
    private var holdCountTimer: Timer?

    /// The rest is over (or a hold ended with none after it): with the phone's "Timed holds start
    /// by themselves" on and a timed set up next, a 3-2-1 with a tap each second, then the hold.
    func autoHoldIfDue() {
        guard state.settings.autoHolds == true, workout != nil, viewing == nil, entry?.isTimed == true, let si = setIndex,
              holdEndsAt == nil, restEndsAt == nil, holdCountFrom == nil, seconds > 0 else { return }
        let from = Date()
        holdCountFrom = from
        holdFor = (entryIndex, si, entry?.sets[si].sideUp, entry?.sets[si].sid)
        Haptics.count()
        holdCountTimer?.invalidate()
        holdCountTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            DispatchQueue.main.async {
                guard let self = self, self.holdCountFrom == from else { return }
                if Countdown.number(at: Date().timeIntervalSince(from) + 0.05) == 0 {
                    self.stopHoldCount()
                    self.startHold(auto: true)
                    if self.holdEndsAt != nil { self.showGo() }
                } else {
                    Haptics.count()
                }
            }
        }
    }

    /// Cancel on the count-in: no hold starts, the set waits for its Start as it always did.
    func stopHoldCount() {
        holdCountTimer?.invalidate()
        holdCountTimer = nil
        holdCountFrom = nil
        holdFor = nil
    }

    /// Skip on the rest: the rest ends, and a hold that starts by itself counts in.
    func skipRestAndGo() {
        guard touchAllowed else { return }
        let had = restEndsAt != nil
        skipRest()
        if had { sendRest(nil) }
        // The set page comes back under the finger that hit Skip.
        touchLock.lock(at: Date())
        autoHoldIfDue()
    }

    /// −15 s on the rest; with 15 s or less left, a Skip (as on the phone).
    func minusRest() {
        guard touchAllowed, let end = restEndsAt, restPausedAt == nil else { return }
        ackRestOver()
        dynManual()
        guard let to = RestMath.minus(end: end, now: Date()) else { skipRestAndGo(); return }
        let start = restStartedAt, shift = restShift
        startRest(until: to, notify: true)
        restStartedAt = start
        restShift = shift + to.timeIntervalSince(end) // what it really moved: a short rest can't lose a full 15 s
        sendRest(to)
    }

    /// +15, −15 or Skip pressed here: the phone moves or ends its rest too (protocol 2, a `rest`
    /// event), and the watch's rest stamp is now. Never for a rest a snapshot ended or moved.
    private func sendRest(_ end: Date?, at: Double = SessionStore.nowMs()) {
        guard !isDemo else { return }
        let off = self.off
        guard let r = SessionCore.rest(state, endsAt: end.map { $0.timeIntervalSince1970 * 1000 },
                                       at: at, off: off, id: UUID().uuidString) else { return }
        state = r.0
        send(event: r.1)
    }

    /// What the phone did to the rest, newer than the watch's own last change (RestMath.follow).
    /// `newRest`: the same snapshot ticked a set there, so a running rest here is not moved, it is over.
    private func followPhoneRest(_ action: RestMath.Follow, newRest: Bool) {
        switch action {
        case .ignore, .keep:
            break
        case .run(let endMs):
            dynManual()
            let end = Date(timeIntervalSince1970: endMs / 1000)
            let start = restEndsAt != nil && !newRest ? restStartedAt : nil, shift = restShift
            startRest(until: end, notify: true)
            if start != nil { restShift = shift } // the same rest, moved or resumed on the phone
            // Moved there (±15 on the phone): the bar keeps its start; a new rest starts now.
            if let start = start { restStartedAt = start; state.restFrom = start.timeIntervalSince1970 * 1000 }
        case .pause(let left):
            // Seconds already (the phone timer's `left`): a 47 s pause is 47 s here, not 0.047.
            pauseRest(left: left)
        case .end:
            // As this watch's own Skip, without telling the phone what it told the watch.
            guard restEndsAt != nil else { return }
            dynManual()
            skipRest()
            touchLock.lock(at: Date())
            autoHoldIfDue()
        }
    }

    /// The phone paused its rest: the countdown stands at what is left, no alarm, until the phone
    /// resumes it (a newer stamp with a running rest) or ends it.
    private func pauseRest(left: TimeInterval) {
        restTimer?.invalidate()
        dynManual()
        stopDynamicTick()
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [SessionStore.restNotificationId])
        guard left > 0 else { skipRest(); return }
        let now = Date()
        if restStartedAt == nil { restStartedAt = now }
        restEndsAt = now.addingTimeInterval(left)
        restPausedAt = now
        state.restEnd = nil          // nothing to pick up after a relaunch: the phone says again
    }

    /// The hold starts: a countdown from the seconds on the screen; at zero it is done by itself.
    /// `auto`: the count-in started it, so the touch lock after a rest does not hold it back.
    func startHold(auto: Bool = false) {
        guard auto || touchAllowed, entry?.isTimed == true, setIndex != nil, seconds > 0 else { return }
        closeFix()
        stopHoldCount()
        ackRestOver()
        skipRest()
        noteActivity()
        let now = Date()
        let end = now.addingTimeInterval(seconds)
        holdStartedAt = now
        holdEndsAt = end
        if let si = setIndex { holdFor = (entryIndex, si, entry?.sets[si].sideUp, entry?.sets[si].sid) }
        Haptics.start()
        holdTimer?.invalidate()
        holdTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
            DispatchQueue.main.async { self?.endHold(early: false) }
        }
        // The last three seconds, one click each, so the wrist knows without a look.
        holdTicks.forEach { $0.cancel() }
        holdTicks = [3.0, 2.0, 1.0].filter { seconds > $0 + 1 }.map { (left: Double) -> DispatchWorkItem in
            let item = DispatchWorkItem { Haptics.count() }
            DispatchQueue.main.asyncAfter(deadline: .now() + seconds - left, execute: item)
            return item
        }
    }

    private var holdTicks: [DispatchWorkItem] = []

    /// Stopped by hand: done with the seconds it lasted (a hold under a second is not one).
    func endHold(early: Bool) {
        guard let from = holdStartedAt, let end = holdEndsAt else { return }
        let lasted = early ? Date().timeIntervalSince(from).rounded() : end.timeIntervalSince(from).rounded()
        // The set the hold began for, as the phone has it now: a set it added before this one, or its Next
        // to another exercise meanwhile, must not take the log.
        let own = holdFor.flatMap { SessionCore.holdPlace(state, entry: $0.entry, set: $0.set, sid: $0.sid) }
        stopHold()
        if lasted >= 1 {
            if let own = own, own.entry != entryIndex || own.set != setIndex {
                state.entryIndex = own.entry
                picked[own.entry] = own.set
                loadTargets()   // the numbers on screen were the other set's (a weighted hold logs its weight)
            }
            completeSet(sec: lasted)
        }
    }

    /// The hold ends without a set (the workout ended meanwhile).
    func stopHold() {
        stopHoldCount()     // a 3-2-1 still running would start a hold on the next workout's set
        holdTimer?.invalidate()
        holdTimer = nil
        holdTicks.forEach { $0.cancel() }
        holdTicks = []
        holdEndsAt = nil
        holdStartedAt = nil
        holdFor = nil
    }

    /* ---------- the summary ---------- */

    /// The heart rate and calories of the session that just ended, when Apple Health has them.
    private func addTotals(_ t: WorkoutManager.Totals) {
        guard var s = summary else { return }
        s.hrAvg = t.hrAvg
        s.hrMax = t.hrMax
        s.calories = t.calories
        summary = s
    }

    func closeSummary() {
        summary = nil
        homeLock.lock(at: Date())
    }

    /* ---------- workouts deleted in openGym, out of Apple Health ---------- */

    private static let healthDeletedKey = "healthDeleted"
    private var healthDeleting = false
    /// The last few workouts that ran here (their Apple Health copy may still be being saved).
    private var recentWorkouts: [String] = []
    private func ran(_ wid: String?) {
        guard let wid = wid else { return }
        recentWorkouts = Array((recentWorkouts.filter { $0 != wid } + [wid]).suffix(3))
    }

    /// The copies this watch saved of workouts deleted in openGym: taken out once (the ids settled
    /// are remembered), and the phone told, so it stops retrying what it could not delete itself.
    private func removeDeletedFromHealth(_ gone: [String]?) {
        guard !isDemo, !healthDeleting else { return }
        let done = UserDefaults.standard.stringArray(forKey: SessionStore.healthDeletedKey) ?? []
        let todo = SessionCore.healthToDelete(gone: gone, done: done)
        guard !todo.isEmpty else { return }
        healthDeleting = true
        let recent = Set(recentWorkouts.map { "opengym-w-\($0)" })
        health.deleteWorkouts(syncIds: todo, keepTrying: recent) { [weak self] settled in
            guard let self = self else { return }
            self.healthDeleting = false
            guard !settled.isEmpty else { return }
            let now = UserDefaults.standard.stringArray(forKey: SessionStore.healthDeletedKey) ?? []
            UserDefaults.standard.set(SessionCore.healthDeleted(now, adding: settled), forKey: SessionStore.healthDeletedKey)
            if let ev = SessionCore.healthDeletedEvent(settled, id: UUID().uuidString) { self.send(event: ev) }
            self.log("removed from Apple Health: \(settled.count)")
        }
    }

    /// The weigh-in before a workout started here (the phone's check-in), when the phone asks for one.
    @Published private(set) var weighInFor: ReadySession?
    /// The body weight on the weigh-in's crown.
    @Published var bodyWeight: Double = 70

    /// Taps on Start are held back for a second after the summary's Done: the thumb that closed it
    /// is still on the glass, right where Start comes up. The complication's Start is never held back.
    private var homeLock = TouchLock()

    /// The daily check-in before a workout started here (#1535), when the phone asks for it: the
    /// question up (an index into DailyForm.keys) and the answers so far.
    @Published private(set) var checkinFor: ReadySession?
    @Published private(set) var checkinStep = 0
    @Published private(set) var checkinAnswers: [String: Int] = [:]
    /// The day this watch last asked (answered or skipped): never twice a day.
    private static let checkinAskedKey = "checkinAsked"

    /// Starts a ready session here, the phone asleep or not: first the daily check-in and the
    /// weigh-in, as on the phone, unless they are switched off there (Settings → Workout).
    func start(_ session: ReadySession, fromLink: Bool = false) {
        guard workout == nil, fromLink || homeLock.allows(at: Date()) else { return }
        let today = DailyForm.day(Date())
        if !isDemo && DailyForm.due(on: state.settings.checkin, answeredDay: state.settings.checkinDay,
                                    askedDay: UserDefaults.standard.string(forKey: SessionStore.checkinAskedKey), today: today) {
            checkinAnswers = [:]
            checkinStep = 0
            checkinFor = session
            return
        }
        weighInOrCountIn(session)
    }

    /// One question of the check-in answered (1 to 5) or passed over (nil): the next one comes up,
    /// and after the last the workout goes on to the weigh-in or the 3-2-1.
    func answerCheckin(_ value: Int?) {
        guard checkinFor != nil else { return }
        let keys = DailyForm.keys
        if checkinStep < keys.count, let v = value { checkinAnswers[keys[checkinStep]] = v }
        if checkinStep + 1 < keys.count { checkinStep += 1 } else { finishCheckin(skip: false) }
    }

    /// The check-in done (its answers go to the phone) or skipped for today; the workout starts either way.
    func finishCheckin(skip: Bool) {
        guard let session = checkinFor else { return }
        checkinFor = nil
        UserDefaults.standard.set(DailyForm.day(Date()), forKey: SessionStore.checkinAskedKey)
        if !skip, let ev = DailyForm.event(checkinAnswers, at: Date().timeIntervalSince1970 * 1000, id: UUID().uuidString) {
            send(event: ev)
        }
        checkinAnswers = [:]
        weighInOrCountIn(session)
    }

    /// Cancel: nothing starts, and the check-in is asked again next time.
    func cancelCheckin() {
        checkinFor = nil
        checkinAnswers = [:]
    }

    private func weighInOrCountIn(_ session: ReadySession) {
        guard workout == nil else { return }
        if state.settings.weighIn != false && !isDemo {
            bodyWeight = state.settings.lastBw ?? (unit == "lb" ? 160 : 70)
            weighInFor = session
            return
        }
        countIn(session, bw: nil)
    }

    /// The weigh-in answered: saved (a weigh-in for the phone, and the session's body weight) or
    /// skipped; the workout starts either way. `nil` session: cancelled, nothing starts.
    func finishWeighIn(save: Bool) {
        guard let session = weighInFor else { return }
        weighInFor = nil
        var bw: Double? = nil
        if save, let ev = SessionCore.weighIn(bodyWeight, at: Date().timeIntervalSince1970 * 1000, id: UUID().uuidString) {
            send(event: ev)
            bw = bodyWeight
        }
        countIn(session, bw: bw)
    }

    func cancelWeighIn() { weighInFor = nil }

    /// The 3-2-1 before the workout, while it runs: when it began (CountdownView).
    @Published private(set) var countdownFrom: Date?
    private var countdownFor: (session: ReadySession, bw: Double?)?
    private var countdownTimer: Timer?

    /// With Apple Health on, a 3-2-1 first: the workout session is prepared meanwhile, so the heart
    /// rate sensor is warm by set 1. Without it there is nothing to wait for.
    private func countIn(_ session: ReadySession, bw: Double?) {
        guard workout == nil else { return }
        guard health.enabled, !isDemo else { begin(session, bw: bw); return }
        countdownFor = (session, bw)
        let from = Date()
        countdownFrom = from
        health.prepare(type: session.healthType)
        Haptics.count()
        countdownTimer?.invalidate()
        countdownTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            if Countdown.number(at: Date().timeIntervalSince(from) + 0.05) == 0 { self?.startNow() } else { Haptics.count() }
        }
    }

    /// The countdown ran out, or a tap on it: the workout starts.
    func startNow() {
        guard let c = countdownFor else { return }
        stopCountdown()
        // A workout came from the phone meanwhile: that one runs (its session took the prepared one).
        guard workout == nil else { return }
        begin(c.session, bw: c.bw)
        showGo()
    }

    /// GO! on top of what just started, for a moment (Motion's GoView).
    @Published private(set) var goAt: Date?

    private func showGo() {
        let at = Date()
        goAt = at
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { [weak self] in
            if self?.goAt == at { self?.goAt = nil }
        }
    }

    /// Which way the set page last moved (‹ -1, › and Done +1): the set's lines come in from there.
    @Published private(set) var lastStep = 1

    /// Cancel on the countdown: nothing starts, the prepared session is dropped.
    func cancelCountdown() {
        guard countdownFor != nil else { return }
        stopCountdown()
        if workout == nil { health.end(save: false) }
    }

    private func stopCountdown() {
        countdownTimer?.invalidate()
        countdownTimer = nil
        countdownFor = nil
        countdownFrom = nil
    }

    private func begin(_ session: ReadySession, bw: Double?) {
        guard workout == nil else { return }
        let now = Date()
        let (next, event) = SessionCore.start(state, session, wid: "watch-" + UUID().uuidString,
                                              at: now.timeIntervalSince1970 * 1000, id: UUID().uuidString, bw: bw)
        send(event: event)
        state = next
        lastLogged = nil; lastRated = nil   // the last workout's set is not this one's to rate
        picked = [:]
        tab = .set
        viewing = nil
        setStartedAt = now
        workoutSeenAt = now
        restAfter = nil
        dyn = nil
        dynHow = nil
        dynAnchor = nil
        dynAnchors = [:]
        dynAnchorScheduled = []
        dynAnchorPending = [:]
        stopDynamicTick()
        loadTargets()
        health.start(workoutId: next.workout?.id, type: next.workout?.healthType)
        activityAt = now
        armIdleCheck()
        summary = nil
        Haptics.start()
    }

    /* ---------- a workout left running ---------- */

    private var idleTimer: Timer?
    /// "Keep going" answered: idle time counts from then.
    private var idleSnooze: Date?

    /// A workout runs: checked every 30 s (the Apple Health session keeps the app running with the
    /// wrist down; without one, a suspended app checks when it wakes). No workout, no timer.
    private func watchIdle() {
        idleTimer?.invalidate()
        idleTimer = nil
        idleSnooze = nil
        askDone = false
        idleLeft = false
        guard workout != nil, !isDemo else { return }
        let t = Timer(timeInterval: 30, repeats: true) { [weak self] _ in self?.checkIdle() }
        t.tolerance = 10
        RunLoop.main.add(t, forMode: .common)
        idleTimer = t
        DispatchQueue.main.async { self.checkIdle() }     // relaunched hours later: ended at once
    }

    private func checkIdle() {
        // A rest or a hold running is a workout going on, however long it takes.
        guard let w = workout, holdEndsAt == nil, restEndsAt == nil else { return }
        let now = Date().timeIntervalSince1970 * 1000
        let ms = { (d: Date?) in d.map { $0.timeIntervalSince1970 * 1000 } }
        let seen = ms(workoutSeenAt)
        let last = Idle.lastSet(w) ?? seen ?? now
        // Picked up from the phone, changed there (a set edited, an exercise added) or answered
        // "keep going" since: counted from then, never ended earlier.
        let since = Idle.since(lastSet: last, seen: seen, activity: ms(activityAt), snooze: ms(idleSnooze))
        idleMinutes = max(0, SafeNum.int((now - since) / 60000))
        let rules = idleRules
        switch Idle.state(since: since, now: now, rules: rules, leftAt: w.leftGymAt, paused: Idle.isPaused(w)) {
        case .active:
            // Something happened since (a set on the phone): the card goes away by itself.
            if askDone { askDone = false }
        case .ask:
            raiseIdle(left: false, endsAt: since + rules.askAfter + rules.grace)
        case .left:
            raiseIdle(left: true, endsAt: (w.leftGymAt ?? now) + rules.grace)
        case .end:
            confirmEnd(wid: w.id, since: since, last: last)
        }
    }

    /// The phone's Settings → Workout → Forgotten workouts (an older phone: 20 and 45 minutes).
    private var idleRules: Idle.Rules { Idle.Rules.from(state.settings.forgotten) }

    private func raiseIdle(left: Bool, endsAt: Double) {
        idleEndsAt = Date(timeIntervalSince1970: endsAt / 1000)
        if !askDone || idleLeft != left { idleLeft = left; askDone = true; Haptics.ask() }
    }

    /// The phone being asked whether the workout goes on there.
    private var askingPhone = false

    /// Before a workout ends as forgotten, the phone has its say (#904): the watch's copy can be
    /// stale (snapshots that never reached it), and it ended a workout being logged set by set on
    /// the phone. The phone's native side answers from its newest snapshot, also while its page
    /// sleeps. No answer: the watch only asks, never ends (Idle.verdict).
    private func confirmEnd(wid: String?, since: Double, last: Double) {
        guard !askingPhone else { return }
        guard WCSession.isSupported(), WCSession.default.activationState == .activated, WCSession.default.isReachable else {
            settleIdle(wid: wid, since: since, last: last, reply: nil)
            return
        }
        askingPhone = true
        WCSession.default.sendMessage(["idleCheck": wid ?? ""], replyHandler: { [weak self] answer in
            let reply = Idle.PhoneReply(wid: answer["wid"] as? String, activeAt: (answer["activeAt"] as? NSNumber)?.doubleValue)
            DispatchQueue.main.async {
                self?.askingPhone = false
                self?.settleIdle(wid: wid, since: since, last: last, reply: reply)
            }
        }, errorHandler: { [weak self] _ in
            DispatchQueue.main.async {
                self?.askingPhone = false
                self?.settleIdle(wid: wid, since: since, last: last, reply: nil)
            }
        })
    }

    private func settleIdle(wid: String?, since: Double, last: Double, reply: Idle.PhoneReply?) {
        // Finished, discarded or replaced while the phone was being asked: nothing to settle.
        guard let w = workout, w.id == wid, holdEndsAt == nil, restEndsAt == nil else { return }
        // Used here while the phone was asked ("Keep going", a set): stale, the next check counts from then.
        let ms = { (d: Date?) in d.map { $0.timeIntervalSince1970 * 1000 } }
        guard Idle.since(lastSet: Idle.lastSet(w) ?? since, seen: ms(workoutSeenAt), activity: ms(activityAt), snooze: ms(idleSnooze)) <= since else { return }
        // Used on the phone since: the idle clock counts from then, like a change from the phone.
        if let r = reply, r.wid == wid, let at = r.activeAt, at > since {
            let phoneAt = Date(timeIntervalSince1970: at / 1000)
            if activityAt.map({ $0 < phoneAt }) ?? true {
                activityAt = phoneAt
                // In use on the phone: a session the idle rule rested picks up again, and the next check counts from then.
                if health.paused, workoutPausedAt == nil { health.resume() }
                armIdleCheck()
            }
        }
        let now = Date().timeIntervalSince1970 * 1000
        let rules = idleRules
        // Past ending but the phone could not be asked: the workout stays, the sensor rests until the next activity.
        if Idle.sensorRests(since: since, now: now, reply: reply, rules: rules, leftAt: w.leftGymAt, paused: Idle.isPaused(w)) { health.pause() }
        switch Idle.verdict(since: since, now: now, wid: wid, reply: reply, rules: rules, leftAt: w.leftGymAt, paused: Idle.isPaused(w)) {
        case .active:
            askDone = false
        case .ask:
            raiseIdle(left: false, endsAt: since + rules.askAfter + rules.grace)
        case .left:
            raiseIdle(left: true, endsAt: (w.leftGymAt ?? now) + rules.grace)
        case .end:
            askDone = false
            // Its last set plus that set's rest, so the duration stays honest (never a later "now").
            let left = rules.leaveGym && (w.leftGymAt ?? 0) > since
            finish(at: Date(timeIntervalSince1970: Idle.endAt(w, now: now) / 1000), idle: true, left: left)
        }
    }

    /// The Overview's note button: shown when the phone applies a workout's note.
    var canNote: Bool { SessionCore.canNote(state) }
    var noteShown: String { SessionCore.shownNote(state) }

    /// The note typed or dictated on the Overview (empty clears it). Nothing changed sends nothing.
    func saveNote(_ text: String) {
        guard let (s, ev) = SessionCore.workoutNote(state, text, at: SessionStore.nowMs(), id: UUID().uuidString) else { return }
        state = s
        send(event: ev)
        WKInterfaceDevice.current().play(.success)
    }

    /// "Keep going" on "Still training?" (or on "Looks like you left the gym"): idle counts from
    /// now, here and on the phone, which stops asking too.
    func keepGoing() {
        let at = Date()
        idleSnooze = at
        askDone = false
        idleLeft = false
        noteActivity()   // a session the idle rule rested picks up again
        if let ev = SessionCore.stillHere(state, at: at.timeIntervalSince1970 * 1000, id: UUID().uuidString) { send(event: ev) }
    }

    /// Finishes the session: the phone saves it with its own Finish and save. `end`: when it really
    /// ended (a workout left running ends at its last set), else now.
    func finish(at end: Date = Date(), idle: Bool = false, left: Bool = false) {
        // Finished mid-hold: the seconds held so far are that set, not lost.
        if !idle, holdEndsAt != nil { endHold(early: true) }
        stopDynamicTick()
        closeRest(at: end)
        let now = end.timeIntervalSince1970 * 1000
        let ended = workout
        let (next, event) = SessionCore.finish(state, at: now, id: UUID().uuidString, idle: idle, left: left)
        guard let ev = event else { return }
        if let w = ended { summary = SessionCore.summary(w, end: now, startedAt: workoutSeenAt.map { $0.timeIntervalSince1970 * 1000 }) }
        ran(ended?.id)
        health.end(save: true, at: end) { [weak self] totals in self?.addTotals(totals) }
        stopHoldCount()
        stopHold()
        skipRest()
        dropClips()
        closeFix()
        send(event: ev)
        state = next
        Haptics.finished(records: summary?.prs.count ?? 0)
    }

    /// Discards the session: nothing saved here or in Apple Health, and the phone drops it too.
    func discard() {
        stopDynamicTick()
        closeRest(at: Date())
        let (next, event) = SessionCore.finish(state, at: Date().timeIntervalSince1970 * 1000, id: UUID().uuidString, discard: true)
        guard let ev = event else { return }
        health.end(save: false)
        stopHoldCount()
        stopHold()
        skipRest()
        dropClips()
        closeFix()
        send(event: ev)
        state = next
        summary = nil
        Haptics.discarded()
    }

    /// The rest ends here (a Skip, a hold or a set started, the workout over), saying nothing to the
    /// phone: the lifter's own Skip is skipRestAndGo, which does.
    func skipRest() {
        ackRestOver()
        dynManual()
        closeRest(at: Date())
        restTimer?.invalidate()
        restEndsAt = nil
        restStartedAt = nil
        restPausedAt = nil
        restShift = 0
        if state.restEnd != nil || state.restFrom != nil { state.restEnd = nil; state.restFrom = nil }
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [SessionStore.restNotificationId])
    }

    /// The rest's end has come (its timer, or a check when the app comes back to the front after a
    /// timer that never fired while it was away, #1101): the set page comes back.
    func restRanOutIfDue() {
        guard restPausedAt == nil, let end = restEndsAt, end <= Date() else { return }
        restTimer?.invalidate()
        // The alarm and a hold that starts by itself only when it is the moment: a rest that ran out
        // long ago while the app was away starts nothing (#884: a hold nobody saw start would be
        // logged at full length).
        let onTime = Date().timeIntervalSince(end) < 5
        if onTime { restOver() }
        touchLock.lock(at: Date())
        if let d = dyn {
            dyn = nil
            stopDynamicTick()
            dynHow = end >= d.capEnd ? .cap : .fixed
            dynAnchor = d.anchor
        }
        closeRest(at: end)
        restEndsAt = nil
        restStartedAt = nil
        restShift = 0
        if state.restEnd != nil || state.restFrom != nil { state.restEnd = nil; state.restFrom = nil }
        closeFix()
        if onTime { autoHoldIfDue() }
    }

    func addRest(_ seconds: TimeInterval) {
        guard touchAllowed, let end = restEndsAt, restPausedAt == nil else { return }
        ackRestOver()
        dynManual()
        let start = restStartedAt, shift = restShift
        let to = end.addingTimeInterval(seconds)
        startRest(until: to, notify: true)
        restStartedAt = start
        restShift = shift + seconds
        if let start = start { state.restFrom = start.timeIntervalSince1970 * 1000 }
        sendRest(to)
    }

    /// The rest as a timer here (with the app in front: the haptic pattern) and as a notification
    /// for its end (with the app not in front: banner and haptic from the system). A new rest or a
    /// skip takes the old one back.
    private func startRest(until end: Date, notify: Bool) {
        restTimer?.invalidate()
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [SessionStore.restNotificationId])
        restPausedAt = nil
        restShift = 0
        guard end > Date() else {
            restEndsAt = nil; restStartedAt = nil
            if state.restEnd != nil { state.restEnd = nil; state.restFrom = nil }
            return
        }
        restEndsAt = end
        restStartedAt = Date()
        // Saved with the session: a relaunch mid-rest picks the countdown up.
        state.restEnd = end.timeIntervalSince1970 * 1000
        state.restFrom = SessionStore.nowMs()
        restTimer = Timer.scheduledTimer(withTimeInterval: end.timeIntervalSinceNow, repeats: false) { [weak self] _ in
            // The set page comes back under the finger: a tap meant for the rest is not a Done.
            DispatchQueue.main.async { self?.restRanOutIfDue() }
        }
        // The last three seconds, one tap each, as a timed hold's: the wrist knows without a look
        // (the workout session keeps the app running with the wrist down). Each tap is for this
        // rest only: one paused, skipped or moved since stays quiet.
        let left = end.timeIntervalSinceNow
        restArm += 1
        let arm = restArm
        for s in [3.0, 2.0, 1.0] where left > s + 1 {
            DispatchQueue.main.asyncAfter(deadline: .now() + left - s) { [weak self] in
                guard let self = self, self.restArm == arm, self.restEndsAt == end, self.restPausedAt == nil, self.restHaptics, !self.isDemo, Date() < end else { return }   // late (app held back): the rest-over alarm speaks now
                Haptics.restCount()
            }
        }
        guard notify, !isDemo else { return }
        let content = UNMutableNotificationContent()
        content.title = L("Rest’s over. Next set!")
        if let e = entry, let si = setIndex {
            content.body = String(format: L("%@, set %lld"), e.name, Int64(si + 1))
        }
        content.sound = restHaptics ? .default : nil
        content.interruptionLevel = .timeSensitive
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: SafeNum.interval(end.timeIntervalSinceNow), repeats: false)
        center.add(UNNotificationRequest(identifier: SessionStore.restNotificationId, content: content, trigger: trigger))
    }

    /// The rest after a set is over (it ran out, was skipped, or the next set is done): its heart
    /// rate goes to that set, and the next set starts counting from here.
    private func closeRest(at end: Date) {
        // Any non-HR end of an active dynamic rest (skips, pauses, a set, the workout over) records manual.
        if let d = dyn {
            dyn = nil
            stopDynamicTick()
            dynHow = .manual
            dynAnchor = d.anchor
        }
        guard let r = restAfter else { return }
        restAfter = nil
        setStartedAt = end
        let hr = health.stats(from: r.from, to: end)
        let how = dynHow
        let anchor = dynAnchor
        dynHow = nil
        dynAnchor = nil
        guard hr != nil || how != nil else { return }
        var ev: [String: Any] = [
            "id": UUID().uuidString, "type": "setHr", "wid": r.wid, "exId": r.exId,
            "entryIdx": r.entryIdx, "setIdx": r.setIdx,
            "at": end.timeIntervalSince1970 * 1000,
        ]
        if let hr = hr { ev["restHr"] = hr }
        if let sid = r.sid { ev["sid"] = sid }
        if let how = how {
            let rec = DynamicRest.record(how, anchor: anchor, at: end)
            if let data = try? JSONEncoder().encode(rec) { ev["restEnd"] = String(data: data, encoding: .utf8) }
        }
        send(event: ev)
    }

    /// The rest ran out with the app in front: the alarm on the wrist (when the phone's "tap the
    /// wrist" is on), once more after a few seconds if nobody reacts (a tap, the crown, a set).
    private func restOver() {
        guard restHaptics, !isDemo else { return }
        Haptics.restOver()
        restOverRepeat?.cancel()
        let again = DispatchWorkItem { Haptics.restOver() }
        restOverRepeat = again
        DispatchQueue.main.asyncAfter(deadline: .now() + 5, execute: again)
    }

    /// Anything the lifter does: the rest-over alarm has been noticed.
    func ackRestOver() {
        restOverRepeat?.cancel()
        restOverRepeat = nil
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        // With the app in front the rest's own alarm (restOver) is the alert: the system's banner on
        // top of it was dismissed to the watch face, after every rest (#936).
        completionHandler(notification.request.identifier == SessionStore.restNotificationId ? [] : [.banner, .sound])
    }

    /// One event for the phone: into the outbox first (saved, WatchCore's Outbox.swift), then out.
    /// It stays in the outbox until the phone has applied it (its id in a snapshot's `acked`).
    private func send(event e0: [String: Any]) {
        guard !isDemo, WCSession.isSupported() else { return }
        // Every event says how far this watch's clock is off the phone's (protocol 2): the phone
        // moves its times onto its own clock. Older phones ignore it.
        var event = e0
        if event["off"] == nil { event["off"] = off }
        let item: OutItem? = editBox { o in
            guard let added = OutboxCore.add(o, event) else { return nil }
            o = added.0
            return added.1
        }
        // A tick made here: the snapshot that applies it echoes its rest (RestMath.phoneRest).
        if (event["type"] as? String) == "setDone", let id = event["id"] as? String {
            if Thread.isMainThread { echoOf = id } else { DispatchQueue.main.async { self.echoOf = id } }
        }
        if let item = item { deliver([item]) }
    }

    /* ---------- the outbox (1.4.5) ---------- */

    /// The events not applied on the phone yet, saved: they outlive a killed app, a failed
    /// transfer and a phone that was off all day. ("outbox" held the old list of events waiting
    /// for the session to start; carried over once, in flushOutbox.)
    private static let outboxKey = "outbox2"
    private static let oldOutboxKey = "outbox"
    private let boxLock = NSLock()

    private var box: Outbox {
        guard let data = UserDefaults.standard.data(forKey: SessionStore.outboxKey),
              let o = try? JSONDecoder().decode(Outbox.self, from: data) else { return Outbox() }
        return o
    }

    /// The outbox changed under the lock (WatchConnectivity calls back on its own threads), saved.
    @discardableResult
    private func editBox<T>(_ change: (inout Outbox) -> T) -> T {
        boxLock.lock()
        var o = box
        let out = change(&o)
        if let data = try? JSONEncoder().encode(o) { UserDefaults.standard.set(data, forKey: SessionStore.outboxKey) }
        boxLock.unlock()
        updateLink()
        return out
    }

    static func nowMs() -> Double { Date().timeIntervalSince1970 * 1000 }

    /// The id inside an event's JSON (a transfer queued by an older build carries no "id" of its own).
    private static func eventId(_ json: String?) -> String? {
        guard let data = json?.data(using: .utf8),
              let ev = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        return ev["id"] as? String
    }

    /// Out to the phone, in order: as one message while it is in reach (there in a moment, #882;
    /// the phone answers with the ids it stored), else, or when that fails, with transferUserInfo,
    /// which the system keeps and delivers later, even to a phone app that is not running. An older
    /// phone app answers the message with nothing: the transfer carries it then.
    private func deliver(_ items: [OutItem]) {
        guard !items.isEmpty, !isDemo, WCSession.isSupported() else { return }
        let session = WCSession.default
        // Not before the session is up: activationDidComplete sends what waits.
        guard session.activationState == .activated else { return }
        let ids = items.map { $0.id }
        editBox { o in o = OutboxCore.sent(o, ids, now: SessionStore.nowMs()) }
        guard session.isReachable else { transferAll(items); return }
        // A message holds some 65 KB: a long backlog goes in batches.
        for start in stride(from: 0, to: items.count, by: 40) {
            let batch = Array(items[start..<min(start + 40, items.count)])
            session.sendMessage(["events": batch.map { $0.json }], replyHandler: { [weak self] reply in
                guard let self = self else { return }
                let got = Set((reply["got"] as? [String]) ?? [])
                if !got.isEmpty { self.editBox { o in o = OutboxCore.delivered(o, Array(got)) } }
                let missed = batch.filter { !got.contains($0.id) }
                if !missed.isEmpty { self.transferAll(missed) }
            }, errorHandler: { [weak self] _ in
                self?.transferAll(batch)
            })
        }
    }

    /// Queued with the system, each once: an event whose transfer is still outstanding is not
    /// queued a second time.
    private func transferAll(_ items: [OutItem]) {
        let session = WCSession.default
        guard session.activationState == .activated else { return }
        let outstanding = Set(session.outstandingUserInfoTransfers.compactMap { $0.userInfo["id"] as? String })
        for item in items where !outstanding.contains(item.id) {
            session.transferUserInfo(["event": item.json, "id": item.id])
        }
        updateLink()
    }

    /// What is due goes out: at launch, when the phone comes back in reach, when a snapshot shows
    /// the phone up. `reconnect`: everything not delivered yet, however recently it went out.
    private func flush(reconnect: Bool = false) {
        guard !isDemo, WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
        migrateOldOutbox()
        let o = box
        deliver(reconnect ? OutboxCore.onReconnect(o, now: SessionStore.nowMs()) : OutboxCore.due(o, now: SessionStore.nowMs()))
    }

    private func flushOutbox() { flush(reconnect: true) }

    /// Events an older build left waiting for the session (plain JSON strings): into the outbox.
    private func migrateOldOutbox() {
        let old = UserDefaults.standard.stringArray(forKey: SessionStore.oldOutboxKey) ?? []
        guard !old.isEmpty else { return }
        UserDefaults.standard.removeObject(forKey: SessionStore.oldOutboxKey)
        editBox { o in
            for json in old {
                guard let data = json.data(using: .utf8),
                      let ev = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                      let added = OutboxCore.add(o, ev) else { continue }
                o = added.0
            }
        }
    }

    /// The phone applied these (a snapshot's `acked`): out of the outbox; then what it lacks goes again.
    private func phoneApplied(_ ids: [String]?) {
        if let ids = ids, !ids.isEmpty { editBox { o in o = OutboxCore.ack(o, ids) } }
        flush()
    }

    /// The phone in reach or not, and the events it has not stored yet: the small "syncs later" sign.
    private func updateLink() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        DispatchQueue.main.async {
            // The outbox too: one read on another thread can land after a newer one and undo it.
            self.boxLock.lock()
            let o = self.box
            self.boxLock.unlock()
            let q = OutboxCore.waiting(o)
            let sets = OutboxCore.waitingSets(o)
            // Read here, not before the hop: updates queued out of order must not leave an old state on screen.
            let r = session.activationState == .activated && session.isReachable
            // The demo screens set reachability by hand (idle-away); a live link must not undo it.
            if !self.isDemo, self.reachable != r { self.reachable = r }
            if self.queued != q { self.queued = q }
            if self.unsentSets != sets { self.unsentSets = sets }
            self.noteUnsent(sets)
        }
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        updateLink()
        // Back in reach: what it may have missed goes now, quickly, as a message.
        if session.isReachable { DispatchQueue.main.async { self.flush(reconnect: true) } }
    }

    func session(_ session: WCSession, didFinish userInfoTransfer: WCSessionUserInfoTransfer, error: Error?) {
        let id = (userInfoTransfer.userInfo["id"] as? String) ?? SessionStore.eventId(userInfoTransfer.userInfo["event"] as? String)
        if error == nil, let id = id {
            // On the phone now (its queue file): only rarely sent again, kept until applied.
            editBox { o in o = OutboxCore.delivered(o, [id]) }
        } else if error != nil {
            // Not tried again by the system: the outbox sends it again in a while.
            DispatchQueue.main.asyncAfter(deadline: .now() + OutboxCore.resendMs / 1000 + 1) { self.flush() }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.updateLink() }
    }

    /* ---------- the animations ---------- */

    private func log(_ line: String) {
        let stamp = DateFormatter.localizedString(from: Date(), dateStyle: .none, timeStyle: .medium)
        DispatchQueue.main.async { self.clipLog = Array((self.clipLog + ["\(stamp) \(line)"]).suffix(30)) }
    }

    /// The workout is over: its animations go, from memory and from the disk.
    func dropClips() {
        clips = [:]
        try? FileManager.default.removeItem(at: SessionStore.clipDir)
        log("clips deleted")
    }

    static func frames(of url: URL) -> ClipFrames? {
        guard let f = ClipCodec.decode(url) else { return nil }
        return ClipFrames(images: f.images.map { UIImage(cgImage: $0) }, duration: f.duration)
    }

    func session(_ session: WCSession, didReceive file: WCSessionFile) {
        // The file is gone once this returns: read now.
        if file.metadata?["kind"] as? String == "routines" { keepRoutines(file.fileURL); return }
        guard let exId = file.metadata?["exId"] as? String else { log("file without an exercise"); return }
        let dir = SessionStore.clipDir
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dest = dir.appendingPathComponent(exId.replacingOccurrences(of: "/", with: "_") + ".gif")
        try? FileManager.default.removeItem(at: dest)
        guard (try? FileManager.default.moveItem(at: file.fileURL, to: dest)) != nil else { log("\(exId): could not keep the file"); return }
        guard let frames = SessionStore.frames(of: dest) else { log("\(exId): could not decode"); return }
        let wid = file.metadata?["wid"] as? String
        log("\(exId): \(frames.images.count) frames, \(String(format: "%.1f", frames.duration)) s")
        DispatchQueue.main.async {
            // Only for the workout running here; a late file of an earlier one is dropped.
            guard self.workout != nil, wid == nil || wid == self.workout?.id else {
                try? FileManager.default.removeItem(at: dest)
                self.log("\(exId): not for this workout, dropped")
                return
            }
            self.clips[exId] = frames
        }
    }

    /// The phone's routines file: kept in place of the one before (one file, so nothing piles up). A
    /// file that cannot be read leaves the old one, and the snapshot's own list covers the gap.
    private func keepRoutines(_ url: URL) {
        guard let data = try? Data(contentsOf: url), let f = try? JSONDecoder().decode(RoutinesFile.self, from: data) else { log("routines file could not be read"); return }
        let dest = SessionStore.routinesURL
        try? FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
        // Not kept, not reported: the phone sees the old hash and the pill says so, instead of a list lost at the next launch.
        guard (try? data.write(to: dest, options: .atomic)) != nil else { log("routines file could not be kept"); return }
        DispatchQueue.main.async { self.routines = f; self.reportRoutines() }
        log("routines file: \(f.others.count) routines")
    }

    /* ---------- WCSessionDelegate ---------- */

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        // The phone's latest snapshot: also what a watch app opened mid-workout picks the session up from.
        receive(session.receivedApplicationContext)
        DispatchQueue.main.async { self.flushOutbox() }
        sendStatus()
        updateLink()
    }

    /// The routines last told to the phone (hash and count): told again when they change.
    private var reportedRoutines = ""

    /// A new routines file, or a snapshot that makes the file count: the phone's Settings → Apple Watch is told now.
    private func reportRoutines() {
        let r = Plan.routinesReport(state.ready, hash: state.routinesHash, file: routines)
        if r.hash + "#\(r.count)" != reportedRoutines { sendStatus() }
    }

    /// What the phone's Settings → Apple Watch shows about this watch.
    func sendStatus() {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        let r = Plan.routinesReport(state.ready, hash: state.routinesHash, file: routines)
        reportedRoutines = r.hash + "#\(r.count)"
        send(event: ["id": UUID().uuidString, "type": "watchStatus", "health": health.status, "version": version,
                     "routinesHash": r.hash, "routinesCount": r.count,
                     "at": Date().timeIntervalSince1970 * 1000])
    }

    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        receive(applicationContext)
    }

    /// Only a snapshot that came as a message tells how far the clocks are apart (rule 1).
    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        receive(message, live: true)
    }

    /// The phone's stamp on the newest snapshot applied (SnapshotOrder), only touched on main.
    private var snapshotAt: Double?

    /// A snapshot as the phone sent it, message or application context: applied unless older than
    /// the newest one already applied (the two travel apart, REDDIT-146). Checked on main, in the
    /// order they arrived, so two of them never overtake each other on the way to apply.
    func receive(_ payload: [String: Any], live: Bool = false) {
        guard let json = payload["snapshot"] as? String else { return }
        let arrived = SessionStore.nowMs()
        let at = SnapshotOrder.stamp(payload)
        let fresh = SnapshotOrder.isLive(payload, viaMessage: live)
        DispatchQueue.main.async {
            guard SnapshotOrder.accept(at, after: self.snapshotAt) else {
                self.log("an older snapshot from the phone was skipped")
                return
            }
            self.snapshotAt = SnapshotOrder.next(at, after: self.snapshotAt)
            self.apply(json: json, arrived: arrived, live: fresh)
        }
    }

    /// The phone's link check ("ping") is answered; a snapshot sent with a reply handler is applied.
    func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
        if message["ping"] != nil { replyHandler(["pong": 1]); return }
        receive(message)
        replyHandler([:])
    }

    /* ---------- the demo the CI screenshots show (text only; a synthetic clip at most) ---------- */

    /// CI: the screens at an accessibility text size (OpenGymWatchApp reads it too).
    static var demoAX: Bool { ProcessInfo.processInfo.arguments.contains("-OpenGymWatchAX") }
    /// CI: as in Always On (wrist down), for what it costs to keep the screen up to date.
    static var demoAOD: Bool { ProcessInfo.processInfo.arguments.contains("-OpenGymWatchAOD") }

    /// CI: the part of the Metrics stack the demo opens on ("metrics-pulse", "metrics-effort").
    static var demoMetricsPart: MetricsStack.Part {
        switch demoScreen {
        case "metrics-pulse": return .pulse
        case "metrics-effort": return .effort
        case "metrics-zones": return .zones
        case "metrics-muscles": return .muscles
        default: return .summary
        }
    }

    /// One screen of the demo workout (demoJSON: every kind of set), as CI photographs it.
    private func startDemo() {
        let screen = SessionStore.demoScreen ?? "set"
        if screen != "empty" { apply(json: SessionStore.demoLong(screen == "idle" || screen == "idle-away" || screen == "countdown" ? SessionStore.demoReadyJSON : screen == "folders" ? SessionStore.demoFoldersJSON : SessionStore.demoJSON)) }
        // The 3-2-1 as it runs before a workout started here (without Apple Health, which the demo has not).
        if screen == "countdown" { countdownFrom = Date() }
        DispatchQueue.main.async {
            switch screen {
            case "set", "weight", "rest", "offline", "edit-weight", "edit-reps", "keypad": self.picked[0] = 2
            case "fix": self.picked[0] = 2; self.open(SetRef(entry: 0, set: 1)); self.fixR = 7
            case "metrics", "metrics-pulse", "metrics-effort", "metrics-zones", "metrics-muscles":
                self.picked[0] = 2; self.tab = .metrics
                if screen != "metrics-effort" {
                    // 52 minutes of readings, a wave per set, so the sparkline has something to show.
                    let t0 = Date().addingTimeInterval(-3133)
                    let readings = stride(from: 0.0, to: 3133, by: 5).map { (t0.addingTimeInterval($0), 125 + 22 * sin($0 / 200) + 6 * sin($0 / 23)) }
                    self.health.demo(heartRate: 128, calories: 312, readings: readings, age: 38)
                }
                if screen == "metrics-muscles", var w = self.state.workout {
                    // Two sets done of each exercise, with what a phone would send for them.
                    // The second one (a hanging leg raise) puts the longest German and Russian names in the top five.
                    let trains: [[String: Double]] = [["chest": 1, "triceps": 0.4, "front-delts": 0.4], ["obliques": 1, "hip-flexors": 1, "abs": 0.4],
                                                      ["lats": 1, "biceps": 0.4, "upper-back": 0.4, "rear-delts": 0.4], ["triceps": 1, "side-delts": 0.4]]
                    for i in w.entries.indices {
                        w.entries[i].muscles = trains[i % trains.count]
                        for j in w.entries[i].sets.indices.prefix(2) { w.entries[i].sets[j].done = true }
                    }
                    // The names as the phone sends them in the app's language (its own words, de and ru for CI's long-name shots).
                    let names: [String: [String: String]] = [
                        "de": ["chest": "Brust", "triceps": "Trizeps", "front-delts": "Vordere Schulter", "abs": "Bauch", "obliques": "Schräge Bauchmuskeln",
                               "hip-flexors": "Hüftbeuger", "lats": "Latissimus", "biceps": "Bizeps", "upper-back": "Oberer Rücken",
                               "rear-delts": "Hintere Schulter", "side-delts": "Seitliche Schulter"],
                        "ru": ["chest": "Грудь", "triceps": "Трицепс", "front-delts": "Передние дельты", "abs": "Пресс", "obliques": "Косые мышцы",
                               "hip-flexors": "Сгибатели бедра", "lats": "Широчайшие", "biceps": "Бицепс", "upper-back": "Верх спины",
                               "rear-delts": "Задние дельты", "side-delts": "Средние дельты"],
                    ]
                    w.muscleNames = names[SessionStore.argument("-OpenGymWatchLang") ?? ""] ?? [
                        "chest": "Chest", "triceps": "Triceps", "front-delts": "Front delts", "abs": "Abs", "obliques": "Obliques",
                        "hip-flexors": "Hip flexors", "lats": "Lats", "biceps": "Biceps", "upper-back": "Upper back",
                        "rear-delts": "Rear delts", "side-delts": "Side delts"]
                    self.state.workout = w
                }
                if screen == "metrics-effort", let w = self.state.workout {
                    self.state.settings.effort = "rir"
                    self.state.efforts = Dictionary(uniqueKeysWithValues: zip(w.entries.indices, [2.0, 2.5, 1.0, 3.0]).map { (SessionCore.placeKey(w, entry: $0, set: 0), $1) })
                }
            case "music": self.tab = .music
            case "prompt": self.idleMinutes = 47; self.idleEndsAt = Date().addingTimeInterval(180); self.askDone = true
            case "left": self.idleLeft = true; self.idleEndsAt = Date().addingTimeInterval(240); self.askDone = true
            case "go": self.goAt = .distantFuture
            case "hold": self.state.entryIndex = 1
            case "done":
                // An exercise with every set done while the phone stays on it (ExerciseDonePanel).
                if var w = self.state.workout {
                    for i in w.entries[0].sets.indices { w.entries[0].sets[i].done = true; w.entries[0].sets[i].at = 1 }
                    self.state.workout = w
                }
            case "rest-last":
                // Rest right after the last set of entry 0, with entry 1 up next (FixLastSetUITests).
                if var w = self.state.workout {
                    for i in w.entries[0].sets.indices { w.entries[0].sets[i].done = true; w.entries[0].sets[i].at = 1 }
                    self.state.workout = w
                    self.lastLogged = SetRef(entry: 0, set: w.entries[0].sets.count - 1)
                }
                self.state.entryIndex = 1
            case "lastset":
                // The last set of the workout just done: the done panel offers its effort ("-OpenGymWatchRpe": RPE; "-OpenGymWatchRated 2": already rated).
                if var w = self.state.workout {
                    for e in w.entries.indices { for i in w.entries[e].sets.indices { w.entries[e].sets[i].done = true; w.entries[e].sets[i].at = 1 } }
                    self.state.workout = w
                    self.state.entryIndex = w.entries.count
                    self.state.settings.effort = ProcessInfo.processInfo.arguments.contains("-OpenGymWatchRpe") ? "rpe" : "rir"
                    if ProcessInfo.processInfo.arguments.contains("-OpenGymWatchNoEffort") { self.state.settings.effort = nil }
                    self.lastLogged = SetRef(entry: 0, set: w.entries[0].sets.count - 1)
                    self.lastRated = SessionStore.argument("-OpenGymWatchRated").flatMap(Double.init)
                }
            case "bodyweight": self.state.entryIndex = 2
            case "side": self.state.entryIndex = 3
            case "superset": self.state.entryIndex = 4
            case "finish", "overview": self.state.settings.workoutNote = true; self.picked[0] = 2; self.tab = .overview
            case "overview-note":
                self.state.settings.workoutNote = true
                self.state.workout?.note = "Left shoulder felt tight, grip slipped on the last rep"
                self.picked[0] = 2; self.tab = .overview
            case "weighin":
                self.bodyWeight = 81.4
                self.weighInFor = ReadySession(routineIds: ["r1"], name: "Push day", entries: [])
            case "checkin":
                self.checkinFor = ReadySession(routineIds: ["r1"], name: "Push day", entries: [])
            default: break
            }
            // CI: the watch in another language than its own (the app's, as the phone sends it).
            if let lang = SessionStore.argument("-OpenGymWatchLang") { self.state.settings.lang = lang }
            if let show = SessionStore.argument("-OpenGymWatchShow") {
                // "all": every optional thing on, for a look at the fullest screen.
                if show == "all" { self.state.settings.show = WatchShow(clip: true, hr: true, last: true, kcal: true, next: true, rest: "ring") }
                if show == "plain" { self.state.settings.show = WatchShow(rest: "plain") }
                if show == "noclip" { self.state.settings.show = WatchShow(clip: false) }
            }
            self.loadTargets()
            // CI: "-OpenGymWatchRestSeconds 6" is a rest that ends within a test's wait.
            let restSeconds = SessionStore.argument("-OpenGymWatchRestSeconds").flatMap(Double.init) ?? 83
            if screen == "rest" || screen == "effort" || screen == "rest-last" { self.startRest(until: Date().addingTimeInterval(restSeconds), notify: false) }
            // CI: the rest as it stands while the phone has it paused (protocol 2, restPaused).
            if screen == "rest", ProcessInfo.processInfo.arguments.contains("-OpenGymWatchRestPaused") {
                self.pauseRest(left: 47)
            }
            if screen == "effort" {
                self.state.settings.effort = "rir"
                self.lastLogged = SetRef(entry: 0, set: 1)
            }
            if screen == "rest" || screen == "effort" || screen == "rest-last" {
                self.health.setDemoHeartRate(128)
                self.workoutSeenAt = Date().addingTimeInterval(-(24 * 60 + 10))
                if let n = SessionStore.argument("-OpenGymWatchRated").flatMap(Double.init), screen == "effort" { self.lastRated = n }
                if let n = SessionStore.argument("-OpenGymWatchUnsynced").flatMap(Int.init) { self.unsentSets = n }
            }
            if screen == "hold" { self.startHold() }
            if screen == "offline" { self.reachable = false; self.queued = 3; self.unsentSets = 3 }
            if screen == "idle-away" { self.reachable = false }
            if screen == "waiting" { self.queued = 2; self.unsentSets = 2; self.tab = .overview }
            // The medal: a records day (gold), its back, its end with Done, a day without records (steel).
            if screen.hasPrefix("summary") || screen == "ended" {
                let now = Date().timeIntervalSince1970 * 1000
                let long = ProcessInfo.processInfo.arguments.contains("-OpenGymWatchLong")
                self.summary = screen == "summary-steel"
                    ? WorkoutSummary(name: long ? "Upper body hypertrophy A" : "Pull day", unit: "kg", duration: 48 * 60 + 5, sets: 16, volume: 5180,
                                     prs: [], hrAvg: 128, hrMax: 155, calories: 286, endedOnPhone: false, endedAt: now)
                    : WorkoutSummary(name: long ? "Upper body hypertrophy A" : "Push day", unit: "kg", duration: 52 * 60 + 13, sets: 18, volume: 6240,
                                     prs: ["Bench Press", "Incline Dumbbell Press"], hrAvg: 132, hrMax: 162, calories: 312,
                                     endedOnPhone: screen == "ended",
                                     records: [RecordLine(name: "Bench Press", kind: .weight, old: 100, new: 105, unit: "kg"),
                                               RecordLine(name: "Incline Dumbbell Press", kind: .weight, old: 32, new: 34, unit: "kg")],
                                     endedAt: now)
            }
            if let path = SessionStore.demoClip, let frames = SessionStore.frames(of: URL(fileURLWithPath: path)) {
                self.clips["0025"] = frames
                self.log("demo clip: \(frames.images.count) frames")
            }
        }
    }

    /// CI (-OpenGymWatchLong): the demo with a long workout name and a long German compound for the
    /// first exercise, the names that ran into the screen's corners on a 42 mm (mail, 11-12).
    static func demoLong(_ json: String) -> String {
        guard ProcessInfo.processInfo.arguments.contains("-OpenGymWatchLong") else { return json }
        return json.replacingOccurrences(of: #""name":"Push day""#, with: #""name":"Upper body: push, pull and core""#)
            .replacingOccurrences(of: #""name":"Bench Press""#, with: #""name":"Kurzhantel-Schrägbankdrücken, enger Griff""#)
            .replacingOccurrences(of: #""name":"Bulgarian Split Squat""#, with: #""name":"Bulgarian Split Squat with Dumbbells""#)
    }

    static let demoReadyJSON = """
    {"v":1,"unit":"kg","restSec":90,"active":null,"ready":{"today":{"routineIds":["r1"],"name":"Push day","entries":[
    {"id":"0025","name":"Bench Press","mode":"reps","restSec":120,"last":null,"sets":[{"w":62.5,"r":8,"sec":null,"done":false,"warmup":false}]}]},
    "others":[{"routineIds":["r2"],"name":"Pull day","entries":[]},{"routineIds":["r3"],"name":"Legs","entries":[]}]}}
    """

    /// CI (-OpenGymWatchScreen folders): the start screen with its routines under the phone's folders.
    static let demoFoldersJSON = """
    {"v":1,"unit":"kg","restSec":90,"active":null,"ready":{"today":{"routineIds":["r1"],"name":"Push day","entries":[
    {"id":"0025","name":"Bench Press","mode":"reps","restSec":120,"last":null,"sets":[{"w":62.5,"r":8,"sec":null,"done":false,"warmup":false}]}]},
    "others":[{"routineIds":["r2"],"name":"Pull day","folder":"Upper","entries":[
    {"id":"row","name":"Barbell Row","mode":"reps","restSec":90,"last":null,"sets":[{"w":50,"r":8,"sec":null,"done":false,"warmup":false}]}]},
    {"routineIds":["r3"],"name":"Legs","folder":"Lower","entries":[]}]}}
    """

    static let demoJSON = """
    {"v":1,"unit":"kg","restSec":90,"ready":null,"active":{"id":"demo","name":"Push day","unit":"kg","cur":0,"restSec":90,"rest":null,"start":0,"entries":[
    {"id":"0025","name":"Bench Press","mode":"reps","restSec":120,"last":"60 kg × 8, 60 kg × 8, 60 kg × 7","best":{"w":62.5,"r":8},"step":2.5,"sets":[
    {"w":40,"r":10,"sec":null,"done":false,"warmup":true},{"w":60,"r":8,"sec":null,"done":true,"warmup":false,"at":1},{"w":62.5,"r":8,"sec":null,"done":false,"warmup":false},{"w":62.5,"r":8,"sec":null,"done":false,"warmup":false}]},
    {"id":"plank","name":"Plank","mode":"time","restSec":60,"last":null,"best":{"sec":60},"sets":[
    {"w":null,"r":null,"sec":45,"done":false,"warmup":false},{"w":null,"r":null,"sec":45,"done":false,"warmup":false}]},
    {"id":"pullup","name":"Pull-up","mode":"reps","restSec":null,"last":null,"bodyweight":true,"sets":[
    {"w":0,"r":8,"sec":null,"done":false,"warmup":false},{"w":5,"r":6,"sec":null,"done":false,"warmup":false}]},
    {"id":"split","name":"Bulgarian Split Squat","mode":"reps","restSec":null,"last":null,"perSide":true,"sets":[
    {"w":20,"r":16,"sec":null,"done":false,"warmup":false,"sides":{"L":{"w":20,"r":8,"done":true},"R":{"w":20,"r":8,"done":false}}},
    {"w":20,"r":16,"sec":null,"done":false,"warmup":false,"sides":{"L":{"w":20,"r":8,"done":false},"R":{"w":20,"r":8,"done":false}}}]},
    {"id":"curl","name":"Biceps Curl","mode":"reps","restSec":null,"last":null,"group":"s1","sets":[
    {"w":12,"r":10,"sec":null,"done":false,"warmup":false},{"w":12,"r":10,"sec":null,"done":false,"warmup":false}]},
    {"id":"pushdown","name":"Triceps Pushdown","mode":"reps","restSec":null,"last":null,"group":"s1","sets":[
    {"w":25,"r":12,"sec":null,"done":false,"warmup":false},{"w":25,"r":12,"sec":null,"done":false,"warmup":false}]}]}}
    """
}

/*
 * The watch's taps, one pattern per meaning, so the wrist alone says what happened:
 *   done       one firm tap (a set logged)
 *   side       a light click (one side of a per-side set: the other one now)
 *   restOver   an alarm: two strong taps and a rising one (again after 5 s if not noticed)
 *   start      the system's start
 *   finished   on the summary medal's beats (Medal.beats): stop as it is struck, then a success
 *              once it rests, or a rising tap per record's diamond (3 at most)
 *   skip       a soft one going down
 *   count      a click each second of the 3-2-1 before a workout
 *   restCount  a firm tap at 3, 2 and 1 seconds of rest left
 *   ask        two taps: "All done?", nothing logged for 20 minutes
 *   discarded  stop alone: the workout is gone, nothing saved
 */
enum Haptics {
    private static var device: WKInterfaceDevice { WKInterfaceDevice.current() }
    private static var finishedTaps: [DispatchWorkItem] = []
    @discardableResult
    private static func play(_ steps: [(Double, WKHapticType)]) -> [DispatchWorkItem] {
        var later: [DispatchWorkItem] = []
        for (delay, type) in steps {
            if delay == 0 { device.play(type); continue }
            let item = DispatchWorkItem { device.play(type) }
            DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: item)
            later.append(item)
        }
        return later
    }
    static func cancelFinished() { finishedTaps.forEach { $0.cancel() }; finishedTaps = [] }
    static func done() { play([(0, .success)]) }
    static func side() { play([(0, .click)]) }
    static func restOver() { play([(0, .notification), (0.45, .notification), (0.9, .directionUp)]) }
    static func start() { play([(0, .start)]) }
    static func finished(records: Int) {
        finishedTaps = play(Medal.beats(records: records).map { b -> (Double, WKHapticType) in
            (b.at, b.beat == .strike ? .stop : b.beat == .settled ? .success : .directionUp)
        })
    }
    static func skip() { play([(0, .directionDown)]) }
    static func count() { play([(0, .click)]) }
    // A click is lost with the wrist down: the rest's last seconds take the firm tap.
    static func restCount() { play([(0, .notification)]) }
    static func ask() { play([(0, .notification), (0.6, .notification)]) }
    static func discarded() { play([(0, .stop)]) }
}
