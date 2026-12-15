import Foundation

/*
 * What the phone sends the watch (frontend lib/watch-sync.js buildSnapshot), as the watch reads
 * it. Plain data, no media. Every field the phone may leave out is optional, so an older or a
 * newer phone never makes the watch fail to read a snapshot.
 */

struct Snapshot: Codable, Equatable {
    var v: Int
    var unit: String?
    var restSec: Double?
    var active: ActiveWorkout?
    var ready: Ready?
    var settings: WatchSettings?
    /// Apple Health sync ids of workouts deleted in openGym ("opengym-w-<id>", newest first): the
    /// watch takes out the copies it saved itself, which the phone may not delete.
    var healthGone: [String]?
    /// Workouts discarded on the phone lately (their ids): one of these that leaves the snapshot
    /// was not finished, so the watch drops its Apple Health workout instead of saving it (#776).
    var discarded: [String]?
    /// The ids of this watch's events the phone has applied lately (1.4.5): the outbox lets go of
    /// them, and the watch's own copy of a set it ticked gives way to the phone's.
    var acked: [String]?
    /// The phone's clock when it made this snapshot (ms, protocol 2): from a snapshot that came as
    /// a message, the watch works out how far its own clock is off the phone's (ClockOffset).
    var now: Double? = nil
    /// The routines file this snapshot goes with (lib/watch-routines-file.js): `ready.others` is only
    /// what fitted the size limit, the file has all of them. None from an older phone.
    var routinesHash: String? = nil
}

/// The file the phone sends with every routine the watch can start (not archived, by folder).
struct RoutinesFile: Codable, Equatable {
    var h: String
    var others: [ReadySession]
}

/// What the watch can start by itself: today's planned session and a few other routines.
struct Ready: Codable, Equatable {
    var today: ReadySession?
    var others: [ReadySession]
}

struct ReadySession: Codable, Equatable {
    var routineIds: [String]
    var name: String
    var entries: [Entry]
    /// Apple Health's workout type for it (lib/health-connect.js plannedType, #799); none from an older phone.
    var healthType: String?
    /// Each muscle's name in the app's language, carried into the workout it starts. Older phones never send it.
    var muscleNames: [String: String]? = nil
    /// The phone's folder for it (Plan, lib/routine-folders.js); none from an older phone or for a routine in no folder.
    var folder: String? = nil
}

struct ActiveWorkout: Codable, Equatable {
    var id: String?
    var name: String
    var unit: String
    var cur: Int
    var restSec: Double
    var rest: RestInfo?
    var entries: [Entry]
    /// When it started (ms since 1970), for the summary's duration.
    var start: Double?
    /// Apple Health's workout type for it (#799); none: strength training, as before.
    var healthType: String?
    /// When it was last worked on on the phone (ms): a set ticked, an edit, the app opened with it
    /// (#904). The forgotten-workout check counts from it as from a set logged here.
    var activeAt: Double? = nil
    /// Paused on the phone at this moment (ms, #976): the workout clock stands still until it
    /// resumes, when `start` moves on by the pause. Older phones never send it.
    var pausedAt: Double? = nil
    /// The phone walked out of the gym at this moment (ms) during this workout (forgotten
    /// workouts, 1.4.5): "Looks like you left the gym" at once. Older phones never send it.
    var leftGymAt: Double? = nil
    /// When the rest last changed on purpose, on either side (ms, the phone's clock, protocol 2):
    /// a start, ±15, a pause or a Skip. The watch follows only a change newer than its own
    /// (RestMath.follow). Older phones never send it, and the old rules hold then.
    var restAt: Double? = nil
    /// The phone's rest is paused (a circuit's, or the workout's): `restLeft` seconds are left (the
    /// phone timer's `left`, whole seconds, not ms like every time in this snapshot).
    var restPaused: Bool? = nil
    var restLeft: Double? = nil
    /// Each muscle's name in the app's language, for the Muscles page. Older phones never send it.
    var muscleNames: [String: String]? = nil
    /// The workout's own note (the phone's session note, cut at 280), for the Overview's "Add note".
    var note: String? = nil
    /// The phone's circuit clock, while it runs for this workout (HIIT intervals, EMOM, AMRAP, a
    /// circuit): the step on now, which the set page shows as the interval screen. Older phones never send it.
    var circuit: CircuitStep? = nil
    /// The groups that clock runs: an exercise in one shows the phone's "Ready when you are" and
    /// Start the clock instead of the set (no hold of its own). Older phones never send it.
    var clocks: [ClockPlan]? = nil

    /// The group of the phone's clock exercise `ei` is in, while no clock runs (the ready page's).
    func clockPlan(for ei: Int) -> ClockPlan? {
        guard circuit == nil else { return nil }
        return clocks?.first { $0.at.contains(ei) }
    }

    /// Whether exercise `ei` is the phone's clock's (it runs, or it would): it never starts a hold of its own here.
    func onClock(_ ei: Int) -> Bool {
        clocks?.contains { $0.at.contains(ei) } == true
    }
}

/// A group the phone's circuit clock runs (lib/watch-sync.js watchClocks), in the app's language.
struct ClockPlan: Codable, Equatable {
    /// The exercises of the group (their index in the workout).
    var at: [Int]
    /// "intervals", "emom", "amrap" or "circuit".
    var mode: String? = nil
    /// Its name ("Intervals"), its plan ("0:15 on, 1:10 off × 5") and how long the clock runs,
    /// get ready included ("6:05 on the clock"; none when a station has no clock).
    var title: String
    var plan: String
    var time: String? = nil
}

/// One step of the phone's circuit clock (lib/watch-sync.js watchCircuit, docs/WATCH_SYNC.md).
struct CircuitStep: Codable, Equatable {
    /// The step's number in the run: Skip, Done and Pause here name it, so a late one does nothing.
    var s: Int
    /// The run's id (its step numbers start again with each run): named with `s`.
    var run: Double? = nil
    /// "prep" (get ready), "work" or "rest".
    var k: String
    /// "intervals", "emom", "amrap" or "circuit".
    var mode: String? = nil
    /// The exercise (its index in the workout): the one on now for work, up next for get ready and a rest.
    var i: Int
    /// Its round, from 1, and how many there are (none for AMRAP, which runs to its cap).
    var r: Int
    var n: Int? = nil
    /// The work's length in seconds; 0 for an open station (reps, ended with Done).
    var sec: Double? = nil
    /// Work only: the rest after it (s), or `last`: the run ends with this work.
    var rest: Double? = nil
    var last: Bool? = nil
    /// When the step ends (ms, the phone's clock) and its length (s); none for an open station.
    var endsAt: Double? = nil
    var total: Double? = nil
    /// The phone paused its clock, `left` seconds standing.
    var paused: Bool? = nil
    var left: Double? = nil
    /// "L" or "R": a per-side hold's side.
    var side: String? = nil
    /// A reps station's target as the phone's player has it now (its +/- included): what Done logs.
    var reps: Double? = nil

    /// A work just ended, for the wrist to hear: the clock moved on from it within the same run (to
    /// its rest, or straight to the next work), an EMOM minute finished early turned to rest on the
    /// same step, or the clock ended with it as its time ran out (the last interval). Not a stop
    /// part-way or the same step again. `nowMs` is this watch's clock, `off` its clock minus the phone's;
    /// `phoneNow` the snapshot's own time (the phone's clock), which says when the clock ended there,
    /// so a stop that arrives late does not pass for a time up.
    static func workEnded(was: CircuitStep?, now: CircuitStep?, nowMs: Double, off: Double, phoneNow: Double? = nil) -> Bool {
        guard let was = was, was.k == "work" else { return false }
        if let now = now, was.run == nil || now.run == nil || was.run == now.run {
            return now.s == was.s ? now.k == "rest" : now.s > was.s
        }
        guard was.paused != true, let end = was.endsAt, end > 0 else { return false }
        if let phoneNow = phoneNow, phoneNow > 0 { return phoneNow >= end - 1_500 }
        return nowMs >= end + off - 1_500
    }

    /// The interval screen offers Done: work the phone ends with Done, logged as done (a station
    /// without a clock, an AMRAP's or an EMOM's work under its clock). Skip is there besides.
    var offersDone: Bool {
        k == "work" && (endsAt == nil || mode == "amrap" || mode == "emom")
    }
}

struct RestInfo: Codable, Equatable {
    var endsAt: Double
    /// The rest's whole length (seconds, the phone timer's `total`), when the phone says.
    var total: Double? = nil
}

struct Entry: Codable, Equatable {
    var id: String
    var name: String
    /// "reps", "time" (a hold, `sec` per set) or "cardio" (logged on the phone).
    var mode: String
    var restSec: Double?
    var last: String?
    var sets: [SetRow]
    /// No load of its own: `w` is added weight, shown only when there is some.
    var bodyweight: Bool?
    /// Unilateral: each set is done one side at a time (`sides`).
    var perSide: Bool?
    /// A superset: neighbours with the same group are done in turns, the rest after each round.
    var group: String?
    /// The best set before this workout, for the PRs at the finish.
    var best: BestSet?
    /// Assisted (a lighter weight is the better one).
    var assisted: Bool?
    /// The weight step this exercise moves in on the phone (its plates or machine stack).
    var step: Double?
    /// Its own weight unit, "kg" or "lb", when it is not the workout's (#657): its weights, last
    /// time, best and step are in it, and so is what the watch sends back. None: the workout's.
    var unit: String?
    /// What it trains, with the phone's weights (1 for a main muscle, less for a helper). Older phones never send it.
    var muscles: [String: Double]? = nil

    var isTimed: Bool { mode == "time" }
    var isCardio: Bool { mode == "cardio" }
    var isBodyweight: Bool { bodyweight == true }
    /// The unit this exercise's weights are shown and typed in.
    func weightUnit(_ workoutUnit: String) -> String { unit ?? workoutUnit }
    /// What one of its kilos or pounds is in `workoutUnit`, for a total that mixes exercises.
    func factor(to workoutUnit: String) -> Double {
        let own = weightUnit(workoutUnit)
        if own == workoutUnit { return 1 }
        return own == "lb" ? 0.45359237 : 1 / 0.45359237
    }
}

struct BestSet: Codable, Equatable {
    var w: Double?
    var r: Double?
    var sec: Double?
}

/// One side of a per-side set.
struct SideRow: Codable, Equatable {
    var w: Double?
    var r: Double?
    var done: Bool
}

struct Sides: Codable, Equatable {
    var L: SideRow
    var R: SideRow

    subscript(_ side: String) -> SideRow {
        get { side == "R" ? R : L }
        set { if side == "R" { R = newValue } else { L = newValue } }
    }
}

struct SetRow: Codable, Equatable {
    var w: Double?
    var r: Double?
    var sec: Double?
    var done: Bool
    var warmup: Bool
    /// When it was ticked (ms since 1970), on whichever side ticked it: the later tick wins.
    var at: Double?
    /// A per-side set's two sides; `done` is both of them.
    var sides: Sides?
    /// The bands the set is done with, as the phone names them ("Red + Yellow"), shown only.
    var band: String?
    /// The set's id in the running workout (protocol 2, #1162): events name the set by it, so a set
    /// added or taken out elsewhere never moves a tick onto another set's place.
    var sid: String? = nil
    /// The rest after this set when it is not the exercise's (a warm-up's, a pyramid step's, #1839).
    var rest: Double? = nil

    /// The side up next on a per-side set ("L", then "R"), or nil.
    var sideUp: String? {
        guard let s = sides else { return nil }
        if !s.L.done { return "L" }
        if !s.R.done { return "R" }
        return nil
    }

    /// The weight and reps for the active side on a per-side set, else the row's own.
    var activeNumbers: (w: Double?, r: Double?) {
        if let side = sideUp, let sides = sides {
            return (sides[side].w ?? w, sides[side].r ?? r)
        }
        return (w, r)
    }
}

/// The phone's Settings → Apple Watch (frontend lib/watch-settings.js).
struct WatchSettings: Codable, Equatable {
    /// Apple Health workout session (live heart rate, saved workouts).
    var health: Bool?
    /// The wrist taps when a rest is over.
    var restHaptics: Bool?
    /// What the Digital Crown turns first on a set: "reps" or "weight" (older phones).
    var crown: String?
    /// The app's language ("en", "de", "pt-BR", …): the watch shows its words in it.
    var lang: String?
    /// Whether a workout started here asks for the body weight first (the phone's check-in).
    var weighIn: Bool?
    /// The last body weight logged, where the weigh-in's crown starts.
    var lastBw: Double?
    /// What the watch shows during a workout (Settings → Apple Watch); nil is the default.
    var show: WatchShow?
    /// The effort the profile logs per set, "rpe" or "rir"; nil: none (no effort tile).
    var effort: String?
    /// Timed holds start by themselves (the phone's Settings → Workout): rest over, 3-2-1, hold.
    var autoHolds: Bool?
    /// The app's accent colour ("#rrggbb", the dark theme's) and the ink that reads on it (1.4.5).
    var accent: String?
    var onAccent: String?
    /// The phone's Settings → Workout → Forgotten workouts (1.4.5); nil from an older phone.
    var forgotten: ForgottenSettings?
    /// The Overview may offer "Add note" (the phone applies workoutNote); nil from an older phone.
    var workoutNote: Bool?
    /// A workout started here asks the daily check-in first (#1535, the phone's "Ask on the watch
    /// too"); nil from an older phone, which never asks.
    var checkin: Bool? = nil
    /// The newest day answered on the phone (YYYY-MM-DD): today's answered, nothing to ask.
    var checkinDay: String? = nil
}

/// When "Still training?" comes and how long it waits for an answer (lib/forgotten-workout.js).
struct ForgottenSettings: Codable, Equatable {
    /// Minutes without a set before asking; 0: never asks, never ends by itself.
    var askMin: Double?
    /// Minutes the question waits before the workout finishes by itself.
    var graceMin: Double?
    /// Leaving the gym asks at once (the phone's gym reminder, set up and switched on).
    var leaveGym: Bool?
}

/// What a workout screen shows. Each nil means its default.
struct WatchShow: Codable, Equatable {
    /// The exercise's animation (on).
    var clip: Bool?
    /// The heart rate (on).
    var hr: Bool?
    /// What was lifted last time (on).
    var last: Bool?
    /// Calories so far (on).
    var kcal: Bool?
    /// The next exercise on the rest screen (on).
    var next: Bool?
    /// The heart-rate zones page, from the age in Apple Health (on). Off: the age is not used.
    var zones: Bool?
    /// The rest as a ring with the countdown ("ring", default) or the countdown alone ("plain").
    var rest: String?

    var showClip: Bool { clip ?? true }
    var showHr: Bool { hr ?? true }
    var showLast: Bool { last ?? true }
    var showKcal: Bool { kcal ?? true }
    var showNext: Bool { next ?? true }
    var showZones: Bool { zones ?? true }
    var restRing: Bool { rest != "plain" }
}
