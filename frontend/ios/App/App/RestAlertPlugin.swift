import AVFoundation
import AudioToolbox
import Capacitor
import Foundation
import UIKit
import UserNotifications

/**
 * The rest-over alert on the iPhone (lib/rest-alert.js, the same calls as RestAlertPlugin.java).
 *
 * iOS stops the page's countdown as soon as the app leaves the screen, so the end of a rest is a
 * local notification scheduled for the moment it ends, with the end tone Settings → Sound picked
 * (RestTone.swift). With the app in front the page rings the end itself, so the notification is
 * only pending while the app is in the background: it is taken back when the app comes to the
 * front and put back for the same moment when the app leaves it. A paused rest has no end, so
 * hold() calls the notification off; resuming schedules it again.
 *
 * tone() plays the end tone with the app in front through the audio session, which turns music
 * down for it and back up after (a page's Web Audio cannot). buzz() stands in for the page's
 * navigator.vibrate, which iOS does not have.
 */
@objc(RestAlertPlugin)
public class RestAlertPlugin: CAPPlugin, CAPBridgedPlugin, AVSpeechSynthesizerDelegate, AVAudioPlayerDelegate {
    public let identifier = "RestAlertPlugin"
    public let jsName = "RestAlert"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "schedule", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hold", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tone", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "buzz", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setAccent", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "speak", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hush", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "voices", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "prepare", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tick", returnType: CAPPluginReturnPromise),
    ]

    static let requestId = "opengym.rest"
    /// Timed holds that run themselves (lib/auto-holds.js): the alerts after the rest's, each its own
    /// notification. At most this many, and all of them taken back with the rest's.
    static let maxCues = 16
    static let cueIds: [String] = (1...RestAlertPlugin.maxCues).map { "\(RestAlertPlugin.requestId).c\($0)" }

    /** One alert after the first: `dt` seconds after it. */
    private struct Cue {
        let dt: TimeInterval
        let title: String
    }

    /** The rest waiting to be rung, kept so it can go back in when the app leaves the screen. */
    private struct Pending {
        let at: Date
        let title: String
        let sound: Bool
        let tone: String
        var cues: [Cue] = []
        /// When this end was set (ms): a watch's change older than it is left alone (PhoneRestAlarm).
        var since: Double = Date().timeIntervalSince1970 * 1000
    }
    private var pending: Pending?
    /// Last scheduled sound/tone preferences, reused if a Lock Screen tap starts a new rest after pending cleared.
    private var lastSound = true
    private var lastTone = "chime"
    /// Background assertion held while releasing a ducked audio session on backgrounding.
    private var bgTask: UIBackgroundTaskIdentifier = .invalid
    /// The Natural model is loading now / when the last load ended (main queue only): a line waits for a load instead of being covered.
    private var modelLoading = false
    private var loadEndedAt: Date?
    /// This load already told the page a line waits on it (once per load).
    private var waitingSent = false
    /// The tones playing now, by their CueAudioLedger id (an end tone, an own clip, a hype clip).
    private var players: [Int: AVAudioPlayer] = [:]
    /// The spoken lines not finished yet, to their CueAudioLedger id.
    private var lines: [ObjectIdentifier: Int] = [:]
    /// Which of our sounds play now, and whether the session is held for them.
    private var ledger = CueAudioLedger()
    /// A line in the Natural voice, from the moment it is asked for until its sound ended.
    private final class NaturalLine {
        let text: String, voice: String, speed: Double, id: Int
        let apple: (lang: String, rate: Float, pitch: Float, fallback: String, onSilent: Bool)
        var segments: [(url: URL, pauseMs: Int)] = []
        var segIdx = 0
        var streamDone = false
        var hasAudio: Bool { !segments.isEmpty }
        var player: AVAudioPlayer?
        var done = false
        /// The sound missed: the Apple voice says it once the line is first in the queue.
        var fallBack = false
        /// When it was asked for and whether it is a Settings sample: a newer line drops it only once its own window has passed.
        let asked = Date()
        var patient = false
        /// The Apple voice is saying it now; the line stays first until that ends.
        var speaking = false
        var frontAt: Date?
        /// The render in progress: cancelled when the line leaves the queue.
        var task: Task<Void, Never>?
        init(text: String, voice: String, speed: Double, id: Int, apple: (lang: String, rate: Float, pitch: Float, fallback: String, onSilent: Bool)) {
            self.text = text; self.voice = voice; self.speed = speed; self.id = id; self.apple = apple
        }
    }
    /// Natural lines in the order asked: the first one plays once its sound is there, the rest wait behind it.
    private var naturalQueue: [NaturalLine] = []
    /// The beat between two Natural lines: nothing starts during it (a flush clears it).
    private var pausing = false
    private var pauseId = 0  // a stale timer from an earlier pause never ends a newer one
    /// Apple-voice utterances that cover a Natural line, to that line (it ends when they do).
    private var covers: [ObjectIdentifier: NaturalLine] = [:]
    /// Whether a spoken cue is talking, without making the synthesizer just to ask.
    private var speechMade = false
    /// Spoken cues (lib/spoken-cues.js): made the first time something is said.
    private lazy var speech: AVSpeechSynthesizer = {
        let synth = AVSpeechSynthesizer()
        synth.delegate = self
        // Our session (the mixing one above), never one of its own that could stop the music.
        synth.usesApplicationAudioSession = true
        speechMade = true
        return synth
    }()

    override public func load() {
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(cameToFront), name: UIApplication.didBecomeActiveNotification, object: nil)
        nc.addObserver(self, selector: #selector(leftFront), name: UIApplication.didEnterBackgroundNotification, object: nil)
        // The Live Activity's Skip rest (WorkoutActivity.swift): this rest's alert is not posted later.
        nc.addObserver(self, selector: #selector(restSkipped(_:)), name: LiveActivityQueue.restSkipped, object: nil)
        // The Live Activity's Stop auto: the chain's alerts after this one are not rung.
        nc.addObserver(self, selector: #selector(autoStopped), name: LiveActivityQueue.autoStopped, object: nil)
        // The Lock Screen's +15 or a set logged there booked the alert itself: that is the newest change of the rest.
        nc.addObserver(self, selector: #selector(restBooked(_:)), name: LiveActivityQueue.restBooked, object: nil)
        // The watch's +15, −15, Skip or a set's rest, with the page asleep: this alert moves with it.
        nc.addObserver(self, selector: #selector(watchRest(_:)), name: WatchLink.eventStored, object: nil)
        nc.addObserver(self, selector: #selector(audioInterrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
        // Written ahead, off the main thread: the first rest then finds its sound file there.
        DispatchQueue.global(qos: .utility).async { RestTone.kinds.forEach { _ = RestTone.soundFile($0) } }
        // An app's session starts as .soloAmbient, which stops the music the moment anything in
        // the app makes a sound (Discord: "the app pauses my music"). .ambient mixes with it and
        // keeps to the ring/silent switch; not activated here, only the kind it will be.
        RestAlertPlugin.mixWithMusic()
        if #available(iOS 16.0, *) {
            Task { await NaturalVoiceEngine.shared.setOnLoading { [weak self] on in
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    self.modelLoading = on
                    if !on { self.loadEndedAt = Date(); self.waitingSent = false }
                    let waiting = on && self.naturalQueue.contains { !$0.hasAudio && !$0.done && !$0.fallBack }
                    if waiting { self.waitingSent = true }
                    self.notifyListeners("voiceLoading", data: ["on": on, "waiting": waiting])
                }
            } }
        }
    }

    /** The app's resting audio session: mixes with other audio, never interrupts it. */
    static func mixWithMusic() {
        try? AVAudioSession.sharedInstance().setCategory(.ambient, mode: .default, options: [])
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    @objc func schedule(_ call: CAPPluginCall) {
        guard let atMs = call.getDouble("at") else {
            call.reject("at is required")
            return
        }
        let at = Date(timeIntervalSince1970: atMs / 1000)
        // Finite and within a day: a rest end of 1e300 or NaN never reaches the notification trigger.
        guard atMs.isFinite, at > Date(), at.timeIntervalSinceNow < 86_400 else {
            call.reject("at must be in the future")
            return
        }
        let given: [JSObject] = call.getArray("cues", JSObject.self) ?? []
        let cues: [Cue] = given.prefix(RestAlertPlugin.maxCues).compactMap { c in
            let raw = c["dt"]
            guard let dt = (raw as? Double) ?? (raw as? NSNumber)?.doubleValue ?? (raw as? Int).map(Double.init), dt.isFinite, dt >= 0, dt < 86_400_000,
                  let title = c["title"] as? String else { return nil }
            return Cue(dt: dt / 1000, title: title)
        }
        let sound = call.getBool("sound") ?? true
        let tone = RestTone.normalised(call.getString("tone") ?? ((call.getBool("classic") ?? false) ? "classic" : "chime"))
        let next = Pending(
            at: at,
            title: call.getString("title") ?? "Rest’s over. Next set!",
            sound: sound,
            tone: tone,
            cues: cues
        )
        DispatchQueue.main.async {
            self.lastSound = sound
            self.lastTone = tone
            self.pending = next
            if UIApplication.shared.applicationState != .active {
                self.withdraw()
                self.post()
            }
            call.resolve()
        }
    }

    @objc func cancel(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.pending = nil
            self.withdraw()
            call.resolve()
        }
    }

    @objc func hold(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.pending = nil
            self.withdraw()
            call.resolve()
        }
    }

    @objc func setAccent(_ call: CAPPluginCall) {
        call.resolve()
    }

    /// A light tap for the long press on the orb.
    @objc func tick(_ call: CAPPluginCall) {
        DispatchQueue.main.async { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
        call.resolve()
    }

    /**
     * The page's vibration pattern (on, off, on, … in milliseconds). iOS has one vibration of its
     * own length and no patterns, so each pulse of 100 ms or more is that vibration at its moment
     * in the pattern, and a shorter one (a set tick) is a tap of the haptic engine.
     */
    @objc func buzz(_ call: CAPPluginCall) {
        let pattern = (call.getArray("pattern") as? [NSNumber])?.map { $0.doubleValue } ?? [400]
        DispatchQueue.main.async {
            var at = 0.0
            for (i, ms) in pattern.enumerated() {
                if i % 2 == 0 && ms > 0 {
                    let long = ms >= 100
                    DispatchQueue.main.asyncAfter(deadline: .now() + at / 1000) {
                        if long {
                            AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
                        } else {
                            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                        }
                    }
                }
                at += ms
            }
            call.resolve()
        }
    }

    @objc func tone(_ call: CAPPluginCall) {
        let kind = RestTone.normalised(call.getString("kind"))
        // Settings → "Play even on silent": .playback rings through the switch, and mixing plus
        // ducking keeps it from stopping the music, which only turns down for the tone.
        let onSilent = call.getBool("onSilent") ?? false
        DispatchQueue.global(qos: .userInitiated).async {
            guard let url = RestTone.soundFile(kind) ?? RestTone.soundFile("chime") else {
                call.reject("no sound file")
                return
            }
            DispatchQueue.main.async {
                let p: AVAudioPlayer
                do { p = try AVAudioPlayer(contentsOf: url) } catch {
                    call.reject("could not play the tone")
                    return
                }
                // Plays over the user's music and never stops it; the music ducks for it only with
                // "Play even on silent" (CueAudioLedger).
                let id = self.beginSound(.tone, onSilent: onSilent)
                self.players[id] = p
                p.play()
                DispatchQueue.main.asyncAfter(deadline: .now() + p.duration + 0.1) {
                    self.players[id] = nil
                    self.endSound(id)
                }
                call.resolve()
            }
        }
    }

    /**
     * A spoken cue (Settings → Timer alerts → Spoken cues): { text, lang, rate, onSilent, flush }.
     * The same audio session as the end tone: other audio ducks for the line and never stops,
     * and comes back up once nothing is left to say. `flush` cuts off what is still being said
     * (a countdown number).
     */
    @objc func speak(_ call: CAPPluginCall) {
        guard let text = call.getString("text"), !text.isEmpty else {
            call.reject("nothing to say")
            return
        }
        let lang = call.getString("lang") ?? ""
        let rate = Float(call.getDouble("rate") ?? 1)
        let pitch = Float(call.getDouble("pitch") ?? 1)
        let voiceId = call.getString("voice") ?? ""
        let fallback = call.getString("fallback") ?? ""
        let onSilent = call.getBool("onSilent") ?? false
        let flush = call.getBool("flush") ?? false
        let patient = call.getBool("patient") ?? false
        DispatchQueue.main.async {
            // The line is not heard at volume 0, whichever voice says it.
            let muted = AVAudioSession.sharedInstance().outputVolume == 0
            if voiceId.hasPrefix("natural:"), #available(iOS 16, *) {
                self.speakNatural(text, raw: String(voiceId.dropFirst("natural:".count)), apple: (lang, rate, pitch, fallback, onSilent), flush: flush, patient: patient)
            } else {
                self.speakApple(text, lang: lang, rate: rate, pitch: pitch, voiceId: voiceId.hasPrefix("natural:") ? fallback : voiceId, onSilent: onSilent, flush: flush)
            }
            call.resolve(["muted": muted])
        }
    }

    /// Makes lines ahead in the Natural voice, so a cue finds its sound ready. Answers at once.
    @objc func prepare(_ call: CAPPluginCall) {
        let texts = call.getArray("texts", String.self) ?? []
        let raw = (call.getString("voice") ?? "").replacingOccurrences(of: "natural:", with: "")
        let speed = max(0.5, min(2, call.getDouble("rate") ?? 1))
        call.resolve()
        if #available(iOS 16, *), !texts.isEmpty, !raw.isEmpty {
            Task { await NaturalVoiceEngine.shared.prepare(texts, voice: raw, speed: speed) }
        }
    }

    /// The phone's own voice says the line: Settings → Timer alerts → Voice, or the cover for a Natural line that missed.
    private func speakApple(_ text: String, lang: String, rate: Float, pitch: Float, voiceId: String, onSilent: Bool, flush: Bool, cover: NaturalLine? = nil) {
        let utterance = AVSpeechUtterance(string: text)
        // Settings → Timer alerts → Voice (v1.4.5): the voice picked there, by its identifier;
        // one that is not on this phone (any more) leaves the language's default.
        if !voiceId.isEmpty, let picked = AVSpeechSynthesisVoice(identifier: voiceId) {
            utterance.voice = picked
        } else if !lang.isEmpty {
            let base = String(lang.split(separator: "-").first ?? "")
            if let voice = AVSpeechSynthesisVoice(language: lang) ?? AVSpeechSynthesisVoice(language: base) {
                utterance.voice = voice
            }
        }
        let wanted = AVSpeechUtteranceDefaultSpeechRate * max(0.5, min(2, rate))
        utterance.rate = max(AVSpeechUtteranceMinimumSpeechRate, min(AVSpeechUtteranceMaximumSpeechRate, wanted))
        utterance.pitchMultiplier = max(0.5, min(2, pitch))
        // The new line holds the session before the old ones are cut off, so the music stays
        // down across a flush instead of bouncing up for a moment.
        // A covered Natural line already holds its sound: its id ends when the utterance does (finish).
        let id = cover == nil ? beginSound(.speech, onSilent: onSilent) : 0
        if let cover = cover { covers[ObjectIdentifier(utterance)] = cover } else { lines[ObjectIdentifier(utterance)] = id }
        if flush && speech.isSpeaking {
            speech.stopSpeaking(at: .immediate)
        }
        if flush && cover == nil { stopNatural(endingSounds: true) }  // flush cuts off the current cue, whichever voice it is in
        speech.speak(utterance)
        // The synthesizer now and then never reports a line as done: it lets go by itself.
        DispatchQueue.main.asyncAfter(deadline: .now() + CueAudioLedger.speechCap(text: text, rate: Double(rate))) {
            if let cover = cover { self.covers[ObjectIdentifier(utterance)] = nil; self.finish(cover) }
            else if self.lines.removeValue(forKey: ObjectIdentifier(utterance)) != nil { self.endSound(id) }
        }
    }

    // MARK: the Natural voice (NaturalVoice/NaturalVoiceEngine.swift makes the sound, this plays it)

    @available(iOS 16.0, *)
    /// `patient` (a Settings sample): wait for the model to load instead of the cue's 2 s cover; a failure still falls back at once.
    private func speakNatural(_ text: String, raw: String, apple: (lang: String, rate: Float, pitch: Float, fallback: String, onSilent: Bool), flush: Bool, patient: Bool = false) {
        let speed = Double(max(0.5, min(2, apple.rate)))
        let id = beginSound(.speech, onSilent: apple.onSilent)
        if flush {
            // Cut off after the new line holds the session, like the synthesizer's flush.
            if speechMade && speech.isSpeaking { speech.stopSpeaking(at: .immediate) }
            stopNatural(endingSounds: true)
        }
        if modelLoading {
            // A newer line makes the older ones still waiting for the load out of date: dropped, not covered.
            for old in naturalQueue where !old.hasAudio && !old.speaking && !old.done && !old.fallBack
                && NaturalVoiceMath.windowPassed(age: Date().timeIntervalSince(old.asked), patient: old.patient) {
                old.done = true
                old.task?.cancel()
                endSound(old.id)
                // The page stops waiting for it (Settings' "Loading" text, the end of a sample).
                notifyListeners("voiceLine", data: ["text": old.text, "levels": [], "ms": 0, "dropped": true])
            }
            naturalQueue.removeAll { $0.done }
            playNext()  // the head may now be a line whose sound is ready
        }
        let line = NaturalLine(text: text, voice: raw, speed: speed, id: id, apple: apple)
        line.patient = patient
        naturalQueue.append(line)
        if let cachedURL = NaturalVoiceEngine.cachedFile(text: text, voice: raw, speed: speed) {
            line.segments.append((url: cachedURL, pauseMs: 0))
            line.streamDone = true
            Task { await NaturalVoiceEngine.shared.touchIdle() }
            self.playNext()
            return
        }
        // Only a miss waits for the model: a cached line plays at once.
        if modelLoading && !waitingSent { waitingSent = true; notifyListeners("voiceLoading", data: ["on": true, "waiting": true]) }
        line.task = Task {
            do {
                try await NaturalVoiceEngine.shared.renderStreaming(text: text, voice: raw, speed: speed) { url, pauseMs, isFinal in
                    await MainActor.run {
                        guard !line.done, !line.fallBack else { return }
                        line.segments.append((url: url, pauseMs: pauseMs))
                        if isFinal { line.streamDone = true }
                        self.playNext()
                    }
                }
                await MainActor.run {
                    guard !line.done, !line.fallBack else { return }
                    line.streamDone = true
                    if !line.hasAudio && NaturalVoiceMath.shouldFallBack(waited: 0, hasAudio: false, failed: true) {
                        self.fallBack(line)
                    } else {
                        self.playNext()
                    }
                }
            } catch {
                await MainActor.run {
                    guard !line.done, !line.fallBack else { return }
                    if !line.hasAudio && NaturalVoiceMath.shouldFallBack(waited: 0, hasAudio: false, failed: true) {
                        self.fallBack(line)
                    } else {
                        line.streamDone = true
                        if line.segIdx >= line.segments.count && !line.speaking { self.finish(line) }
                    }
                }
            }
        }
        startCoverIfFront(line)
    }

    private func startCoverIfFront(_ line: NaturalLine) {
        guard !line.done, !line.fallBack, !line.hasAudio, line.frontAt == nil, naturalQueue.first === line else { return }
        let now = Date()
        line.frontAt = now
        checkCover(line, asked: now, patient: line.patient, after: line.patient ? NaturalVoiceMath.patientFallBackSec : NaturalVoiceMath.fallBackSec)
    }

    /// Covers a line with the Apple voice only when no model load is running; a load holds it (up to the cap), then its window starts fresh.
    private func checkCover(_ line: NaturalLine, asked: Date, patient: Bool, after: Double) {
        DispatchQueue.main.asyncAfter(deadline: .now() + after) {
            guard !line.done, !line.fallBack, self.naturalQueue.first === line else { return }
            let ended = self.loadEndedAt.flatMap { $0 > asked ? Date().timeIntervalSince($0) : nil }
            switch NaturalVoiceMath.coverStep(loading: self.modelLoading, sinceAsked: Date().timeIntervalSince(asked), sinceLoadEnded: ended, hasAudio: line.hasAudio, patient: patient) {
            case .none: break
            case .cover: self.fallBack(line)
            case .wait(let s): self.checkCover(line, asked: asked, patient: patient, after: s)
            }
        }
    }

    /// A Natural line missed its sound. Only the first line in the queue is said by the Apple voice;
    /// one behind it is marked and said when it gets there, so nothing overlaps or jumps the order.
    private func fallBack(_ line: NaturalLine) {
        guard !line.done else { return }
        line.fallBack = true
        line.task?.cancel()
        playNext()
    }

    /// The first line in the queue plays when its sound is there (or is said by the Apple voice if it missed); one at a time.
    private func playNext() {
        guard !pausing, let line = naturalQueue.first, !line.speaking else { return }
        if line.fallBack {
            line.player?.stop()
            line.speaking = true
            let a = line.apple
            speakApple(line.text, lang: a.lang, rate: a.rate, pitch: a.pitch, voiceId: a.fallback, onSilent: a.onSilent, flush: false, cover: line)
            // The page stops waiting for this line (Settings' "Loading" text) and times it by its own estimate.
            notifyListeners("voiceLine", data: ["text": line.text, "levels": [], "ms": 0, "cover": true])
            return
        }
        guard line.player == nil, line.segIdx < line.segments.count else {
            if line.streamDone && line.segIdx >= line.segments.count { finish(line) } else { startCoverIfFront(line) }
            return
        }
        let seg = line.segments[line.segIdx]
        guard let p = try? AVAudioPlayer(contentsOf: seg.url) else {
            if !line.hasAudio || line.segIdx == 0 { return fallBack(line) }
            return finishSegment(line, player: nil)
        }
        line.speaking = true
        p.delegate = self
        line.player = p
        guard p.play() else {
            line.speaking = false
            if line.segIdx == 0 { return fallBack(line) }
            return finishSegment(line, player: nil)
        }
        // The screen's orb follows this curve; an unreadable file sends an empty one and the page estimates.
        let levels = NaturalVoiceMath.loudness(NaturalVoiceMath.pcm16Samples(wav: (try? Data(contentsOf: seg.url)) ?? Data()), rate: 24000)
        let extraMs = (line.streamDone && line.segIdx == line.segments.count - 1) ? 0 : 1200
        notifyListeners("voiceLine", data: ["text": line.text, "levels": levels, "ms": Int(p.duration * 1000) + extraMs])
        // The player's delegate can stay silent: let go at the sound's end plus a little.
        DispatchQueue.main.asyncAfter(deadline: .now() + p.duration + 0.5) { self.finishSegment(line, player: p) }
    }

    private func finishSegment(_ line: NaturalLine, player: AVAudioPlayer?) {
        guard !line.done else { return }
        if let player, line.player !== player { return }
        let pauseMs = line.segIdx < line.segments.count ? line.segments[line.segIdx].pauseMs : 0
        line.player?.stop()
        line.player = nil
        line.speaking = false
        line.segIdx += 1
        if line.segIdx < line.segments.count || !line.streamDone {
            if pauseMs > 0 {
                pausing = true
                pauseId += 1
                let id = pauseId
                DispatchQueue.main.asyncAfter(deadline: .now() + Double(pauseMs) / 1000) {
                    guard self.pausing, id == self.pauseId else { return }
                    self.pausing = false
                    self.playNext()
                }
            } else {
                playNext()
            }
            return
        }
        finish(line)
    }

    /// A line is over (played, failed, covered or cut off): its sound ends once, and the next one may play.
    private func finish(_ line: NaturalLine) {
        guard !line.done else { return }
        line.done = true
        line.player?.stop()
        line.player = nil
        line.speaking = false
        naturalQueue.removeAll { $0 === line }
        endSound(line.id)
        // A line said right after another waits a beat, so the two do not run together.
        if naturalQueue.isEmpty { return }
        pausing = true
        pauseId += 1
        let id = pauseId
        DispatchQueue.main.asyncAfter(deadline: .now() + Double(NaturalVoiceMath.sentencePauseMs) / 1000) {
            guard self.pausing, id == self.pauseId else { return }  // a flush ended this pause, or a newer one runs
            self.pausing = false
            self.playNext()
        }
    }

    /// Everything Natural stops. `endingSounds` is false where the ledger is ended as a whole right after.
    private func stopNatural(endingSounds: Bool) {
        let all = naturalQueue
        naturalQueue = []
        pausing = false
        covers = [:]
        for line in all where !line.done {
            line.done = true
            line.task?.cancel()
            line.player?.stop()
            if endingSounds { endSound(line.id) }
        }
        // No line waits for the load any more: the page drops its "getting the voice ready" timer.
        if modelLoading && waitingSent { waitingSent = false; notifyListeners("voiceLoading", data: ["on": true, "waiting": false]) }
    }

    public func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        DispatchQueue.main.async {
            guard let line = self.naturalQueue.first(where: { $0.player === player }) else { return }
            if flag { self.finishSegment(line, player: player) } else { self.playerFailed(line, player) }
        }
    }

    public func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        DispatchQueue.main.async {
            if let line = self.naturalQueue.first(where: { $0.player === player }) { self.playerFailed(line, player) }
        }
    }

    /// A segment broke while playing. The first one: let go of the player, then the Apple voice says the line.
    /// A later one: go on to the next, so what was already heard is not said twice.
    private func playerFailed(_ line: NaturalLine, _ player: AVAudioPlayer) {
        guard line.segIdx == 0 else { return finishSegment(line, player: player) }
        line.player?.stop()
        line.player = nil
        line.speaking = false
        fallBack(line)
    }

    // MARK: the audio session (CueAudioCore/CueAudioLedger.swift decides, this applies it)

    /// A sound of ours starts: the session takes the shape every open sound needs together.
    private func beginSound(_ kind: CueAudioLedger.Kind, onSilent: Bool) -> Int {
        let (id, step) = ledger.begin(kind, onSilent: onSilent)
        apply(step)
        // Whatever happened above, never sound in .soloAmbient (the session iOS starts an app in,
        // and the one WebKit can leave behind): it stops the music. A .playback shape the ledger
        // holds is set again, so a sound meant to ring through the silent switch still does;
        // anything else gets .ambient, which mixes with the music.
        if AVAudioSession.sharedInstance().category == .soloAmbient {
            if let shape = ledger.activeShape, shape.category == .playback { apply(.activate(shape)) } else { RestAlertPlugin.mixWithMusic() }
        }
        return id
    }

    private func endSound(_ id: Int) {
        apply(ledger.end(id))
    }

    private func apply(_ step: CueSessionStep) {
        switch step {
        case .none:
            return
        case .activate(let shape):
            let session = AVAudioSession.sharedInstance()
            do {
                try session.setCategory(shape.avCategory, mode: shape.avMode, options: shape.avOptions)
                try session.setActive(true)
                ledger.didActivate(shape)
            } catch {
                // Played anyway, without the duck. A category that took stays (play() activates
                // it, so an onSilent cue keeps .playback); one that did not falls back to the
                // mixing kind, never .soloAmbient. The next cue tries the activation again, and
                // the session is still let go once nothing sounds (CueAudioLedger.holdsSession).
                if session.category != shape.avCategory { RestAlertPlugin.mixWithMusic() }
                ledger.didFailActivation()
            }
        case .deactivate(let grace):
            DispatchQueue.main.asyncAfter(deadline: .now() + grace) { self.letGo(attempt: 0) }
        }
    }

    /// Music back up: the session goes inactive with notifyOthersOnDeactivation once nothing of
    /// ours sounds, retried while the system still calls it busy, then back to the resting kind.
    private func letGo(attempt: Int) {
        guard ledger.isIdle, ledger.holdsSession else {
            endKeepAlive()
            return
        }
        do {
            try AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
        } catch {
            if let wait = CueAudioLedger.retryDelay(attempt: attempt) {
                keepAlive()
                DispatchQueue.main.asyncAfter(deadline: .now() + wait) { self.letGo(attempt: attempt + 1) }
                return
            }
        }
        ledger.didDeactivate()
        RestAlertPlugin.mixWithMusic()
        endKeepAlive()
    }

    private func keepAlive() {
        guard bgTask == .invalid else { return }
        bgTask = UIApplication.shared.beginBackgroundTask(withName: "RestAlertAudioRelease") { [weak self] in
            self?.endKeepAlive()
        }
    }

    private func endKeepAlive() {
        guard bgTask != .invalid else { return }
        let id = bgTask
        bgTask = .invalid
        UIApplication.shared.endBackgroundTask(id)
    }

    /// A call or Siri took the audio: nothing of ours plays now, and the next cue starts afresh.
    @objc private func audioInterrupted(_ note: Notification) {
        guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
        DispatchQueue.main.async {
            self.players.values.forEach { $0.stop() }
            self.players = [:]
            self.lines = [:]
            self.stopNatural(endingSounds: false)
            self.ledger.reset()
            self.endKeepAlive()
        }
    }

    /// The phone's voices for Settings → Timer alerts → Voice: { voices: [{ id, name, lang, online, quality }] }.
    /// Every voice here is on the phone, so none needs the internet. Personal Voice is left out:
    /// it needs its own permission, and a voice made of someone's own recordings stays theirs.
    @objc func voices(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var out: [[String: Any]] = []
            for v in AVSpeechSynthesisVoice.speechVoices() {
                if #available(iOS 17.0, *), v.voiceTraits.contains(.isPersonalVoice) { continue }
                var quality = v.quality == .enhanced ? "enhanced" : "default"
                if #available(iOS 16.0, *), v.quality == .premium { quality = "premium" }
                out.append(["id": v.identifier, "name": v.name, "lang": v.language, "online": false, "quality": quality])
            }
            call.resolve(["voices": out])
        }
    }

    @objc func hush(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.speechMade { self.speech.stopSpeaking(at: .immediate) }
            self.stopNatural(endingSounds: false)
            // didCancel lets go of each line; anything it missed goes here.
            self.lines = [:]
            self.apply(self.ledger.endAll(.speech))
            call.resolve()
        }
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        lineEnded(utterance)
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        lineEnded(utterance)
    }

    /// One line done or cut off; the music comes back up once the last sound of ours ended.
    private func lineEnded(_ utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            if let cover = self.covers.removeValue(forKey: ObjectIdentifier(utterance)) { self.finish(cover); return }
            if let id = self.lines.removeValue(forKey: ObjectIdentifier(utterance)) { self.endSound(id) }
        }
    }

    @objc private func cameToFront() {
        withdraw()
    }

    @objc private func leftFront() {
        post()
        // The app is about to be suspended and cannot play on: hand the music its full volume back
        // now rather than whenever iOS gets round to it.
        players.values.forEach { $0.stop() }
        players = [:]
        lines = [:]
        stopNatural(endingSounds: false)
        if speechMade { speech.stopSpeaking(at: .immediate) }
        _ = ledger.endAll()
        if ledger.isIdle && ledger.holdsSession {
            keepAlive()
            letGo(attempt: 0)
        }
    }

    /// Skip rest on the Lock Screen. Before a hold that starts by itself, the chain goes on from
    /// now: its count-in rings at once and the alerts after it move up by the time skipped.
    /// When `clear` is set (a set logged with no rest after it, or workout finished), drop all pending alerts.
    @objc private func restSkipped(_ note: Notification) {
        let clear = (note.userInfo?["clear"] as? Bool) ?? false
        DispatchQueue.main.async {
            if clear {
                self.pending = nil
                self.withdraw()
                return
            }
            guard var p = self.pending, !p.cues.isEmpty else {
                self.pending = nil
                return
            }
            p = Pending(at: Date().addingTimeInterval(1), title: p.title, sound: p.sound, tone: p.tone, cues: p.cues)
            self.pending = p
            self.withdraw()
            if UIApplication.shared.applicationState != .active { self.post() }
        }
    }

    /// The Lock Screen booked the rest's alert (already posted): the end and the ordering mark follow it.
    @objc private func restBooked(_ note: Notification) {
        guard let end = note.userInfo?["end"] as? Double, end.isFinite else { return }
        // When it was booked, not when this block runs: a watch change stored in between still counts.
        let at = (note.userInfo?["at"] as? Double) ?? Date().timeIntervalSince1970 * 1000
        let sameRest = (note.userInfo?["sameRest"] as? Bool) ?? true
        let title = note.userInfo?["title"] as? String
        DispatchQueue.main.async {
            let newAt = Date(timeIntervalSince1970: end / 1000)
            if sameRest, let p = self.pending {
                self.pending = Pending(at: newAt, title: p.title, sound: p.sound, tone: p.tone, cues: p.cues, since: at)
            } else {
                let sound = self.pending?.sound ?? self.lastSound
                let tone = self.pending?.tone ?? self.lastTone
                self.pending = Pending(at: newAt, title: title ?? "Rest’s over. Next set!", sound: sound, tone: tone, cues: [], since: at)
            }
            self.withdraw()
            if UIApplication.shared.applicationState != .active { self.post() }
        }
    }

    /// Stop auto on the Lock Screen: the alert booked now stays (a hold running still ends), the
    /// chain's alerts after it go. Only those go, never the rest's own id: a set logged during a hold
    /// has just booked the next rest's alarm under it (tick), and this block runs after that.
    @objc private func autoStopped() {
        DispatchQueue.main.async {
            guard var p = self.pending else { return }
            p.cues = []
            self.pending = p
            self.withdraw(RestAlertPlugin.cueIds)
        }
    }

    /// The rest changed on the watch while the page sleeps (the phone locked in a pocket): the alert
    /// rings when the watch's rest ends, or not at all after a Skip there, instead of at the old end.
    /// The page books its own again when it wakes and applies the same event. In front, the page does it.
    @objc private func watchRest(_ note: Notification) {
        guard let ev = note.userInfo?["event"] as? [String: Any] else { return }
        DispatchQueue.main.async {
            guard UIApplication.shared.applicationState != .active, let p = self.pending else { return }
            let wid = UserDefaults.standard.string(forKey: WatchBridgePlugin.idleWidKey)
            guard let c = PhoneRestAlarm.change(ev, wid: wid, since: p.since, now: Date().timeIntervalSince1970 * 1000) else { return }
            self.withdraw()
            if c.sameRest, let over = c.over {
                // The watch's end passed already (an event that came late): the chain keeps its phases from it, and only what is still ahead rings.
                self.pending = Pending(at: Date(timeIntervalSince1970: over / 1000), title: p.title, sound: p.sound, tone: p.tone, cues: p.cues, since: c.at)
                self.post()
            } else if c.sameRest, let end = c.end {
                self.pending = Pending(at: Date(timeIntervalSince1970: end / 1000), title: p.title, sound: p.sound, tone: p.tone, cues: p.cues, since: c.at)
                self.post()
            } else if c.sameRest, !p.cues.isEmpty {
                // Skip before a hold that starts by itself: its count-in now, the chain after it (as restSkipped).
                self.pending = Pending(at: Date().addingTimeInterval(1), title: p.title, sound: p.sound, tone: p.tone, cues: p.cues, since: c.at)
                self.post()
            } else {
                // A Skip, or a set ticked at the wrist: that set's new rest is the page's to book when it wakes, named for the next set.
                self.pending = nil
            }
            if #available(iOS 17.0, *), let wid = wid { Task { await LiveActivityTick.followWatchRest(wid: wid, end: c.end) } }
        }
    }

    private func post() {
        guard let p = pending else { return }
        // The rest's own alert, then each of the chain's at its time after it (the ones still ahead).
        let alerts: [(String, Date, String)] = [(RestAlertPlugin.requestId, p.at, p.title)]
            + p.cues.enumerated().map { (RestAlertPlugin.cueIds[$0.offset], p.at.addingTimeInterval($0.element.dt), $0.element.title) }
        for (id, at, title) in alerts where at > Date() {
            let content = UNMutableNotificationContent()
            content.title = title
            if p.sound {
                // A sound of one's own whose file is not on this phone yet rings the chime.
                let tone = RestTone.soundFile(p.tone) != nil ? p.tone : "chime"
                content.sound = RestTone.soundFile(tone) != nil
                    ? UNNotificationSound(named: UNNotificationSoundName(RestTone.soundName(tone)))
                    : .default
            }
            if #available(iOS 15.0, *) { content.interruptionLevel = .active }
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: SafeNum.interval(at.timeIntervalSinceNow), repeats: false)
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
        }
    }

    private func withdraw(_ ids: [String] = [RestAlertPlugin.requestId] + RestAlertPlugin.cueIds) {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ids)
        center.removeDeliveredNotifications(withIdentifiers: ids)
    }
}


/// CueSessionShape (CueAudioCore) in AVAudioSession's terms.
extension CueSessionShape {
    var avCategory: AVAudioSession.Category { category == .playback ? .playback : .ambient }
    var avMode: AVAudioSession.Mode { mode == .voicePrompt ? .voicePrompt : .default }
    var avOptions: AVAudioSession.CategoryOptions {
        var o: AVAudioSession.CategoryOptions = []
        if mixWithOthers { o.insert(.mixWithOthers) }
        if duckOthers { o.insert(.duckOthers) }
        return o
    }
}
