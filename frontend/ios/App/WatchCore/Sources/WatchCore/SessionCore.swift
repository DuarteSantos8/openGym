import Foundation

/*
 * The session as the watch keeps it, and every change to it, as pure functions: the watch app's
 * SessionStore only calls these, saves the state after each, and sends the events they return.
 * Tested with `swift test` (Tests/WatchCoreTests), no watch needed.
 *
 * The sync, case by case (the phone's side: frontend lib/watch-sync.js):
 *
 *   watch app never opened before the workout started on the phone
 *       the phone keeps its snapshot as the application context, which the watch reads when it
 *       launches (applySnapshot): it picks the running workout up where the phone has it.
 *   watch app killed and relaunched mid-workout
 *       the whole state is saved after every change and restored at launch; then the latest
 *       snapshot is applied over it, with the watch's own unconfirmed ticks kept (below).
 *   phone asleep, locked in a pocket, app killed, Bluetooth off, out of range
 *       the watch runs the session alone; each tick, start and finish is an event sent with
 *       transferUserInfo, which the system queues and delivers, in order, when it can; the phone
 *       applies each one once, by its id.
 *   a snapshot older than the watch's own ticks (sent before the phone applied them)
 *       a tick stays pending until a snapshot shows that set done at the tick's time or later;
 *       until then the snapshot's copy of that set is replaced by the watch's.
 *   the same set changed on both sides
 *       the later tick (`at`) wins, on both sides: here in applySnapshot, on the phone in the
 *       workout screen's watch handler.
 *   finished on the watch while the phone was away
 *       the workout leaves the watch at once; a snapshot that still shows it running (the phone
 *       has not heard yet) does not bring it back.
 *   finished on the phone while the watch was away
 *       a snapshot without it ends it here; ticks the watch made meanwhile are still sent, and
 *       the phone writes them into the saved workout.
 *   started on the watch while the phone was away
 *       kept until the phone reports it back running; a snapshot without it does not end it.
 *   the phone names the events it applied (`acked`, 1.4.5)
 *       a tick it applied is the phone's from then on (an untick or edit there sticks here too);
 *       a start it applied counts as reported back, so a workout the phone started and ended
 *       before any snapshot showed it running does not go on here as a zombie.
 *   every event, whatever the link does
 *       kept in the Outbox (Outbox.swift) until the phone has applied it, and sent again until then.
 */

struct PendingTick: Codable, Equatable {
    var w: Double?
    var r: Double?
    var at: Double
    /// A hold's seconds.
    var sec: Double?
    /// The event that carried it: once the phone has applied that (`acked`), the phone's copy counts.
    var id: String? = nil
    /// The watch's clock minus the phone's when it was ticked (ms, protocol 2): `at` is the watch's
    /// clock, a snapshot's row times are the phone's.
    var off: Double? = nil
}

struct SessionState: Codable, Equatable {
    var workout: ActiveWorkout?
    var ready: Ready?
    /// The hash of the routines file the newest snapshot goes with.
    var routinesHash: String?
    var settings = WatchSettings()
    var unit = "kg"
    var restSec: Double = 90
    /// A session started here that the phone has not reported back running yet.
    var startedHere: String?
    /// The id of that session's start event: once the phone has applied it, it is reported back.
    var startId: String?
    /// Sessions finished here that the phone may still report running for a while.
    var finishedHere: [String] = []
    /// Ticks made here, until a snapshot shows them: by the set's id ("s:<sid>", SessionCore.rowKey)
    /// when the phone sent one, else by its place ("e<entry>:<exerciseId>#<set>"), a side after "#".
    var pending: [String: PendingTick] = [:]
    /// The exercise on screen.
    var entryIndex = 0
    /// Sets passed over here ("n<copy>:exerciseId#setIndex", SessionCore.placeKey), not done: the next one comes up instead.
    /// Optional, like every field added later, so a state saved by an older build still loads.
    var skipped: [String]?
    /// The effort rated here per set ("n<copy>:exerciseId#setIndex"), kept for the Effort page: the phone's
    /// snapshot does not carry it back. In the profile's scale (`settings.effort`).
    var efforts: [String: Double]?
    /// The newest change to the rest this watch knows of, its own or the phone's (ms, the phone's
    /// clock, protocol 2, RestMath.follow). 0 or nil: none yet in this workout.
    var restAt: Double?
    /// The rest running here: its end and start (ms, the watch's clock), so a relaunch mid-rest
    /// picks the countdown up instead of losing it (a snapshot does not bring back an older rest).
    var restEnd: Double?
    var restFrom: Double?
    /// Set menu edits made here (SetMenu: marks, sets added or taken out), in the order made, until
    /// the phone has applied them (`acked`): replayed over every snapshot before the ticks.
    var edits: [PendingEdit]?
    /// The workout's note edited here, until the phone acks it (its snapshot cannot flash it away).
    var noteDraft: NoteDraft?
}

/// A note edited on the Overview: its event's id, the workout it is for and its text.
struct NoteDraft: Codable, Equatable {
    var id: String
    var wid: String
    var text: String
}

typealias Event = [String: Any]

enum SessionCore {
    /// The exercise and the set's place in it: the key a 1.4.4 build saved a pending tick under.
    static func key(_ exId: String, _ si: Int, _ side: String? = nil) -> String {
        side.map { "\(exId)#\(si)#\($0)" } ?? "\(exId)#\(si)"
    }

    /// A skipped set's and a rating's key: which copy of its exercise the entry is (0: the first) and
    /// the set ("n1:bench#2"), so the same lift twice keeps its own (#1455), and an exercise the phone
    /// moves or takes out does not carry one off (Wear's placeKey). From cubetes' #1139.
    static func placeKey(_ w: ActiveWorkout, entry ei: Int, set si: Int) -> String {
        let id = w.entries[ei].id
        return "n\(w.entries[..<ei].filter { $0.id == id }.count):\(id)#\(si)"
    }

    /// A state saved by 1.4.5, whose skips and ratings were keyed "exerciseId#setIndex": those go to
    /// the exercise's first copy. Safe to run more than once.
    static func upgraded(_ s0: SessionState) -> SessionState {
        func up(_ k: String) -> String { k.range(of: #"^n\d+:"#, options: .regularExpression) == nil ? "n0:" + k : k }
        var s = s0
        s.skipped = s0.skipped.map { $0.map(up).sorted() }
        s.efforts = s0.efforts.map { Dictionary($0.map { (up($0.key), $0.value) }) { a, _ in a } }
        return s
    }

    /// A pending tick's key (protocol 2, rule 5): "s:<sid>" for a set the phone named, else its place
    /// with the entry's index ("e2:bench#1"), so the same exercise twice in a workout never shares
    /// one; a side of a per-side set after "#". Never the exercise and set alone.
    static func rowKey(sid: String?, entry ei: Int, exId: String, set si: Int, side: String? = nil) -> String {
        let base = sid.flatMap { $0.isEmpty ? nil : "s:\($0)" } ?? "e\(ei):\(exId)#\(si)"
        return side.map { "\(base)#\($0)" } ?? base
    }

    /// The pending tick for this row: by its id first, then its place, then the key a 1.4.4 build
    /// saved (a watch updated mid-workout). The key it was found under, or nil.
    static func pendingKey(_ s: SessionState, sid: String?, entry ei: Int, exId: String, set si: Int, side: String? = nil) -> String? {
        let keys = [sid == nil ? nil : rowKey(sid: sid, entry: ei, exId: exId, set: si, side: side),
                    rowKey(sid: nil, entry: ei, exId: exId, set: si, side: side),
                    key(exId, si, side)]
        return keys.compactMap { $0 }.first { s.pending[$0] != nil }
    }

    /// A snapshot from the phone, over what the watch has.
    static func applySnapshot(_ s0: SessionState, _ snap: Snapshot) -> SessionState {
        var s = s0
        s.ready = snap.ready
        s.routinesHash = snap.routinesHash
        if let u = snap.unit { s.unit = u }
        if let r = snap.restSec, r > 0 { s.restSec = r }
        if let st = snap.settings { s.settings = st }

        let acked = Set(snap.acked ?? [])
        if let d = s.noteDraft, acked.contains(d.id) { s.noteDraft = nil }
        // The phone applied the start: it had this workout, whatever its snapshot shows now.
        if s.startedHere != nil, let sid = s.startId, acked.contains(sid) { s.startedHere = nil; s.startId = nil }
        // Ticks the phone applied: its copy of those sets is the one that counts from now on.
        if !acked.isEmpty {
            s.pending = s.pending.filter { item in
                guard let id = item.value.id else { return true }
                return !acked.contains(id)
            }
            s.edits = s.edits?.filter { !acked.contains($0.id) }
            if s.edits?.isEmpty == true { s.edits = nil }
        }

        // A session started here that the phone has not reported back yet stays, whatever it sends,
        // unless the phone says it discarded it: it had it after all, and dropped it.
        let droppedThere = discarded(s.workout?.id, in: snap)
        if droppedThere && s.workout?.id == s.startedHere { s.startedHere = nil }
        let unconfirmed = s.workout?.id != nil && s.workout?.id == s.startedHere
        guard var next = snap.active, !(next.id.map { s.finishedHere.contains($0) } ?? false) else {
            // No workout on the phone, or one the watch has finished already.
            if unconfirmed { return s }
            s.noteDraft = nil
            s.workout = nil
            s.pending = [:]
            s.edits = nil
            s.restAt = nil
            s.restEnd = nil
            s.restFrom = nil
            return s
        }
        let same = next.id != nil && next.id == s.workout?.id
        if next.id != nil && next.id == s.startedHere { s.startedHere = nil; s.startId = nil }
        if !same && unconfirmed {
            // The phone runs a different workout than the one started here and not yet confirmed:
            // the watch keeps its own; the phone keeps its own (frontend: a start while another runs).
            return s
        }
        if !same {
            // Another workout (or the first one this watch sees): its own position, no old ticks.
            s.noteDraft = nil
            s.pending = [:]
            s.skipped = nil
            s.efforts = nil
            s.edits = nil
            s.entryIndex = next.cur
            // Its rest is that workout's (rule 2): this one's rest stamp starts afresh.
            s.restAt = nil
            s.restEnd = nil
            s.restFrom = nil
        }
        // The watch's set menu edits the phone has not applied yet, in the order made (a tick may be on
        // a set one added or moved); a held removal too, so a snapshot does not end its Undo (#1162).
        if let edits = s.edits { next = SetMenu.replay(edits, on: next) }
        // The watch's ticks the phone has not shown yet win; the later tick wins on a set both changed.
        // The row's time is the phone's clock, the tick's the watch's own (`off` apart).
        for (ei, e) in next.entries.enumerated() {
            for (si, row) in e.sets.enumerated() {
                if let k = pendingKey(s, sid: row.sid, entry: ei, exId: e.id, set: si), let p = s.pending[k] {
                    let off = p.off ?? 0
                    if row.done && (row.at ?? .infinity) + off >= p.at {
                        s.pending[k] = nil          // the phone has it (or a later change of its own)
                    } else {
                        next.entries[ei].sets[si].done = true
                        next.entries[ei].sets[si].w = p.w ?? row.w
                        next.entries[ei].sets[si].r = p.r ?? row.r
                        if let sec = p.sec { next.entries[ei].sets[si].sec = sec }
                        next.entries[ei].sets[si].at = p.at - off
                    }
                }
                // A per-side set: each side by itself, the same way.
                for side in ["L", "R"] {
                    guard let ks = pendingKey(s, sid: row.sid, entry: ei, exId: e.id, set: si, side: side), let p = s.pending[ks] else { continue }
                    let off = p.off ?? 0
                    let have = next.entries[ei].sets[si]
                    if have.sides?[side].done == true && (row.at ?? .infinity) + off >= p.at {
                        s.pending[ks] = nil
                    } else if have.sides != nil {
                        next.entries[ei].sets[si] = markSide(have, side, w: p.w, r: p.r, at: p.at - off)
                    } else {
                        s.pending[ks] = nil         // no longer a per-side set on the phone
                    }
                }
            }
        }
        // The phone moved to another exercise (its Next, or the last set of one ticked there): the watch
        // goes along, as after a tick here. A page opened on the wrist stays while the phone stays put.
        if same, let was = s0.workout?.cur, was != next.cur { s.entryIndex = next.cur }
        s.entryIndex = min(max(0, s.entryIndex), next.entries.count)   // the last page is Finish
        if same, let was = s0.workout, let m = s.efforts { s.efforts = followEfforts(m, from: was, to: next) }
        s.workout = next
        return s
    }

    /// Ratings are keyed by place: each follows its set by the set's id from the rows it was keyed on to
    /// where that set is now (a replay that refuses a local move puts the rows back; Wear's followEfforts).
    /// A rating whose set is gone is dropped; one on a set without an id keeps its place.
    static func followEfforts(_ m: [String: Double], from: ActiveWorkout, to: ActiveWorkout) -> [String: Double] {
        var out: [String: Double] = [:]
        for (k, v) in m {
            let at = from.entries.indices.lazy.flatMap { ei in from.entries[ei].sets.indices.map { (ei, $0) } }
                .first { placeKey(from, entry: $0.0, set: $0.1) == k }
            guard let (ei0, si0) = at, let sid = from.entries[ei0].sets[si0].sid else { if out[k] == nil { out[k] = v }; continue }
            guard let (ei, si) = SetMenu.find(to, sid: sid) else { continue }
            out[placeKey(to, entry: ei, set: si)] = v
        }
        return out
    }

    /// One side of a per-side set done, the row's own numbers following both sides (as the phone's
    /// syncSideAggregate: reps the sum, weight the heavier, done when both are).
    static func markSide(_ row0: SetRow, _ side: String, w: Double?, r: Double?, at: Double) -> SetRow {
        guard var sides = row0.sides else { return row0 }
        var row = row0
        var one = sides[side]
        one.done = true
        if let w = w { one.w = w }
        if let r = r { one.r = r }
        sides[side] = one
        row.sides = sides
        row.done = sides.L.done && sides.R.done
        row.r = (sides.L.r ?? 0) + (sides.R.r ?? 0)
        row.w = max(sides.L.w ?? 0, sides.R.w ?? 0)
        row.at = max(row0.at ?? 0, at)
        return row
    }

    /// A set ticked here: the state with it done, and the event for the phone. `side` ticks one
    /// side of a per-side set; `sec` is a hold's seconds; a cardio tick carries no numbers.
    /// Protocol 2: `off` is the watch's clock minus the phone's, `restEnd` the end of the rest this
    /// tick starts (the watch's clock; 0: none), left out (nil) for a correction of a done set.
    static func tick(_ s0: SessionState, entry ei: Int, set si: Int, side: String? = nil, w: Double?, r: Double?, sec: Double? = nil,
                     at: Double, id: String, hr: [String: Double]? = nil, effort: Effort.Rating? = nil,
                     off: Double = 0, restEnd: Double? = nil) -> (SessionState, Event?) {
        guard var workout = s0.workout, workout.entries.indices.contains(ei), workout.entries[ei].sets.indices.contains(si) else { return (s0, nil) }
        var s = s0
        let e = workout.entries[ei]
        let sid = e.sets[si].sid
        let oneSide = side.flatMap { e.sets[si].sides != nil ? $0 : nil }
        // The row keeps the phone's clock, as a snapshot's rows do.
        let rowAt = at - off
        if let side = oneSide {
            workout.entries[ei].sets[si] = markSide(e.sets[si], side, w: w, r: r, at: rowAt)
        } else {
            workout.entries[ei].sets[si].done = true
            if let w = w { workout.entries[ei].sets[si].w = w }
            if let r = r { workout.entries[ei].sets[si].r = r }
            if let sec = sec { workout.entries[ei].sets[si].sec = sec }
            workout.entries[ei].sets[si].at = rowAt
        }
        s.workout = workout
        // One pending tick per set: an older key of the same set (a 1.4.4 build's) gives way.
        if let old = pendingKey(s, sid: sid, entry: ei, exId: e.id, set: si, side: oneSide) { s.pending[old] = nil }
        s.pending[rowKey(sid: sid, entry: ei, exId: e.id, set: si, side: oneSide)] = PendingTick(w: w, r: r, at: at, sec: sec, id: id, off: off)
        var event: Event = [
            "id": id, "type": "setDone", "wid": workout.id ?? "", "exId": e.id,
            "entryIdx": ei, "setIdx": si, "at": at, "off": off,
        ]
        if let sid = sid, !sid.isEmpty { event["sid"] = sid }
        if let restEnd = restEnd { event["restEnd"] = restEnd }
        if let w = w { event["w"] = w }
        if let r = r { event["r"] = r }
        if let sec = sec { event["sec"] = sec }
        if let side = oneSide { event["side"] = side }
        if let hr = hr { event["hr"] = hr }
        // "rpe": 8.5 or "rir": 2, never both; the phone puts it on the set (watch-sync.js effortFrom)
        if let r = effort, Effort.range(r.kind) != nil {
            event[r.kind] = r.value
            s.efforts = (s.efforts ?? [:]).merging([placeKey(workout, entry: ei, set: si): r.value]) { $1 }
            // the row holds it too, so a set opened again before the next snapshot shows it
            if let side = oneSide {
                if r.kind == "rpe" { s.workout?.entries[ei].sets[si].sides?[side].rpe = r.value } else { s.workout?.entries[ei].sets[si].sides?[side].rir = r.value }
            } else if r.kind == "rpe" { s.workout?.entries[ei].sets[si].rpe = r.value } else { s.workout?.entries[ei].sets[si].rir = r.value }
        }
        return (s, event)
    }

    /// +15, −15 or Skip pressed here (protocol 2, rule 4): the rest's new end (the watch's clock),
    /// nil for a Skip or −15 down to nothing, as a `rest` event; the state with the watch's own rest
    /// stamp moved to the moment, on the phone's clock, so the phone's echo of it is not newer.
    /// Nil without a workout. A rest ended by a snapshot, or running out by itself, sends none.
    static func rest(_ s0: SessionState, endsAt: Double?, at: Double, off: Double, id: String) -> (SessionState, Event)? {
        guard let w = s0.workout else { return nil }
        var s = s0
        s.restAt = max(s.restAt ?? 0, at - off)
        let event: Event = ["id": id, "type": "rest", "wid": w.id ?? "", "endsAt": endsAt.map { $0 as Any } ?? NSNull(),
                            "at": at, "off": off]
        return (s, event)
    }

    /// A set passed over here: not done, the next one comes up (a tap on its dot brings it back).
    static func skip(_ s0: SessionState, entry ei: Int, set si: Int) -> SessionState {
        guard let w = s0.workout, w.entries.indices.contains(ei), w.entries[ei].sets.indices.contains(si) else { return s0 }
        var s = s0
        let k = placeKey(w, entry: ei, set: si)
        s.skipped = Array(Set((s.skipped ?? []) + [k])).sorted()
        return s
    }

    static func isSkipped(_ s: SessionState, entry ei: Int, _ si: Int) -> Bool {
        guard let w = s.workout, w.entries.indices.contains(ei) else { return false }
        return s.skipped?.contains(placeKey(w, entry: ei, set: si)) ?? false
    }

    /// A set the phone ticked (#1101, the Apple twin of #1165): the exercise the watch goes to, when
    /// that is another one than on screen (the set after it, wherever it is, as after a tick here),
    /// or nil to stay. The Finish page is the Overview's to bring up (Overview.atEnd), not this.
    static func followTick(_ s: SessionState, entry ei: Int, set si: Int) -> Int? {
        guard let count = s.workout?.entries.count else { return nil }
        let to = next(after: s, entry: ei, set: si).entry
        return to < count && to != s.entryIndex ? to : nil
    }

    /// Whether a hold started for set `si` (and `side`, on a per-side set) of exercise `ei` still has its
    /// set to log. The phone logs a hold of its own first with "Timed holds start by themselves", and a
    /// hold ending here then would log the set after it, so the hold is over when this is false.
    /// The set is found by its id when it has one (a set added or removed on the phone moves the places),
    /// else by place.
    static func holdOpen(_ s: SessionState, entry ei: Int, set si: Int, side: String?, sid: String? = nil) -> Bool {
        guard let w = s.workout, let p = holdPlace(s, entry: ei, set: si, sid: sid) else { return false }
        let row = w.entries[p.entry].sets[p.set]
        return !row.done && row.sideUp == side
    }

    /// Where a hold's own set is now: by its id (a set added or removed on the phone moves the places),
    /// else by the place it had. nil when it is gone.
    static func holdPlace(_ s: SessionState, entry ei: Int, set si: Int, sid: String? = nil) -> (entry: Int, set: Int)? {
        guard let w = s.workout else { return nil }
        if let sid {
            for (e, entry) in w.entries.enumerated() {
                if let i = entry.sets.firstIndex(where: { $0.sid == sid }) { return (e, i) }
            }
            return nil
        }
        return w.entries.indices.contains(ei) && w.entries[ei].sets.indices.contains(si) ? (ei, si) : nil
    }

    /// Where to go after a set of exercise `ei` (set `si`) was done, and whether a rest comes first.
    ///   per-side set with a side to go   the same exercise, no rest (the other side now)
    ///   superset                          the next exercise of the group in turn; the rest only
    ///                                     after the last one of a round
    ///   otherwise                         this exercise while it has sets to do, then the next one
    ///                                     that has; after the last, the Finish page (index = count)
    static func next(after s: SessionState, entry ei: Int, set si: Int) -> (entry: Int, rest: Bool) {
        guard let w = s.workout, w.entries.indices.contains(ei) else { return (s.entryIndex, false) }
        let count = w.entries.count
        if w.entries[ei].sets.indices.contains(si), w.entries[ei].sets[si].sideUp != nil { return (ei, false) }
        let open: (Int) -> Bool = { setIndex(s, entry: $0) != nil }
        if let g = w.entries[ei].group {
            var lo = ei, hi = ei
            while lo > 0 && w.entries[lo - 1].group == g { lo -= 1 }
            while hi + 1 < count && w.entries[hi + 1].group == g { hi += 1 }
            if hi > lo {
                let members = Array(lo...hi)
                let inTurn = members.filter { $0 > ei } + members.filter { $0 <= ei }
                if let n = inTurn.first(where: open) { return (n, n <= ei) }
                if let n = ((hi + 1)..<count).first(where: open) ?? (0..<lo).first(where: open) { return (n, true) }
                return (count, true)
            }
        }
        if open(ei) { return (ei, true) }
        if let n = ((ei + 1)..<count).first(where: open) ?? (0..<ei).first(where: open) { return (n, true) }
        return (count, true)
    }

    /// Whether workout `wid`, gone from this snapshot, was discarded on the phone (not finished):
    /// then nothing of it is saved to Apple Health (#776). An older phone never says: saved, as before.
    static func discarded(_ wid: String?, in snap: Snapshot) -> Bool {
        guard let wid = wid else { return false }
        return snap.discarded?.contains(wid) ?? false
    }

    /// How the watch's Apple Health workout session rolls over across one snapshot: ending a prior
    /// workout that left (saved unless the phone discarded it), and starting a newly picked-up one.
    struct HealthRollover: Equatable {
        enum End: Equatable { case save, discard }
        var end: End?
        var start: Bool
    }

    static func healthRollover(from before: ActiveWorkout?, to next: ActiveWorkout?, in snap: Snapshot) -> HealthRollover {
        let switched = before != nil && (next == nil || next?.id != before?.id)
        let end: HealthRollover.End? = switched ? (discarded(before?.id, in: snap) ? .discard : .save) : nil
        let start = next != nil && (before == nil || next?.id != before?.id)
        return HealthRollover(end: end, start: start)
    }

    /// A set the phone ticked, which the watch did not: its heart rate is the watch's to work out
    /// (the phone has no sensor), from the watch session's readings up to `at`.
    struct PhoneTick: Equatable {
        var exId: String
        var entryIdx: Int
        var setIdx: Int
        /// When the phone ticked it (ms since 1970, the phone's clock).
        var at: Double
        /// The set's id (protocol 2), for the setHr that names it.
        var sid: String? = nil
    }

    /// The sets done in `after` and not in `before`, the same workout on both sides, oldest tick
    /// first. A set the watch ticked itself is done in `before` already (tick), so only the phone's
    /// show up here; a set without the phone's `at` is left out (no time to measure up to).
    /// One side of a per-side set counts too: the row's `at` is that side's tick.
    /// A set is matched by its id, so sets the phone moves are no tick; one without an id by place.
    static func phoneTicks(_ before: ActiveWorkout?, _ after: ActiveWorkout?) -> [PhoneTick] {
        guard let b = before, let a = after, let wid = a.id, wid == b.id else { return [] }
        var out: [PhoneTick] = []
        for (ei, e) in a.entries.enumerated() {
            let old = b.entries.indices.contains(ei) && b.entries[ei].id == e.id ? b.entries[ei].sets : []
            for (si, row) in e.sets.enumerated() {
                guard let at = row.at else { continue }
                let was: SetRow
                if let sid = row.sid, !sid.isEmpty {
                    guard let (pe, ps) = SetMenu.find(b, sid: sid) else { continue }
                    was = b.entries[pe].sets[ps]
                } else {
                    guard old.indices.contains(si) else { continue }
                    was = old[si]
                }
                let newSide = ["L", "R"].contains { row.sides?[$0].done == true && was.sides?[$0].done != true }
                if (row.done && !was.done) || newSide { out.append(PhoneTick(exId: e.id, entryIdx: ei, setIdx: si, at: at, sid: row.sid)) }
            }
        }
        return out.sorted { $0.at < $1.at }
    }

    /// Of the deleted workouts the phone names, the ones this watch has not taken out of Apple Health
    /// yet (`done`: already removed, or found to have no copy of the watch's). Only workout ids.
    static func healthToDelete(gone: [String]?, done: [String]) -> [String] {
        let seen = Set(done)
        var out: [String] = []
        for id in gone ?? [] where id.hasPrefix("opengym-w-") && !seen.contains(id) && !out.contains(id) { out.append(id) }
        return out
    }

    /// `done` with these ids added, the newest kept (a few hundred is plenty: the phone names at
    /// most the last sixty deletions).
    static func healthDeleted(_ done: [String], adding ids: [String]) -> [String] {
        var out = done.filter { !ids.contains($0) }
        out.append(contentsOf: ids)
        return Array(out.suffix(300))
    }

    /// What the phone is told once they are out, so its own retries of them stop.
    static func healthDeletedEvent(_ ids: [String], id: String) -> Event? {
        ids.isEmpty ? nil : ["id": id, "type": "healthDeleted", "ids": ids]
    }

    /// The weigh-in before a workout started here, for the phone's body weight list.
    static func weighIn(_ w: Double, at: Double, id: String) -> Event? {
        guard w > 0, w < 700 else { return nil }
        return ["id": id, "type": "weighIn", "w": (w * 10).rounded() / 10, "at": at]
    }

    /// A ready session started here, with the body weight just weighed in (or none).
    static func start(_ s0: SessionState, _ session: ReadySession, wid: String, at: Double, id: String, bw: Double? = nil) -> (SessionState, Event) {
        var s = s0
        s.workout = ActiveWorkout(id: wid, name: session.name, unit: s.unit, cur: 0, restSec: s.restSec, rest: nil, entries: session.entries, start: at, healthType: session.healthType, muscleNames: session.muscleNames)
        s.startedHere = wid
        s.startId = id
        s.pending = [:]
        s.skipped = nil
        s.efforts = nil
        s.edits = nil
        s.entryIndex = 0
        s.restAt = nil
        s.restEnd = nil
        s.restFrom = nil
        var event: Event = ["id": id, "type": "start", "routineIds": session.routineIds, "wid": wid, "at": at]
        if let bw = bw, bw > 0 { event["bw"] = (bw * 10).rounded() / 10 }
        return (s, event)
    }

    /// The session finished here, or discarded here (the phone drops it unsaved).
    /// `idle`: ended as forgotten (Idle), not by a tap: the phone checks it against its own log
    /// before it saves anything (frontend lib/watch-sync.js staleWatchFinish, #904).
    static func finish(_ s0: SessionState, at: Double, id: String, discard: Bool = false, idle: Bool = false, left: Bool = false) -> (SessionState, Event?) {
        guard let w = s0.workout else { return (s0, nil) }
        var s = s0
        s.workout = nil
        s.pending = [:]
        s.skipped = nil
        s.efforts = nil
        s.edits = nil
        s.startedHere = nil
        s.startId = nil
        s.restAt = nil
        s.restEnd = nil
        s.restFrom = nil
        if let wid = w.id { s.finishedHere = Array((s.finishedHere + [wid]).suffix(5)) }
        var event: Event = ["id": id, "type": discard ? "discard" : "finish", "wid": w.id ?? "", "at": at]
        if idle && !discard { event["idle"] = true }
        if idle && left && !discard { event["left"] = true }
        return (s, event)
    }

    /// The most of the workout's note the watch carries (the phone's own limit is higher).
    static let noteMax = 280

    /// The Overview offers "Add note": a workout is on, and the phone says it applies workoutNote.
    static func canNote(_ s: SessionState) -> Bool { s.workout?.id != nil && s.settings.workoutNote == true }

    /// The note the Overview shows: this watch's own edit until the phone acks it, else the phone's.
    static func shownNote(_ s: SessionState) -> String {
        if let d = s.noteDraft, d.wid == s.workout?.id { return d.text }
        return s.workout?.note ?? ""
    }

    /// The Overview's note edited: control characters out, trimmed, cut. `was` is what the phone has (or will
    /// have once an earlier edit is applied), so it can keep its own text when it changed meanwhile.
    /// nil: no button here, or nothing changed.
    static func workoutNote(_ s0: SessionState, _ text: String, at: Double, id: String) -> (SessionState, Event)? {
        guard canNote(s0), let wid = s0.workout?.id else { return nil }
        let clean = String(String(String.UnicodeScalarView(text.unicodeScalars.map { $0.value < 32 || $0.value == 127 ? " " : $0 }))
            .trimmingCharacters(in: .whitespacesAndNewlines).prefix(noteMax))
        let was = shownNote(s0)
        if clean == was { return nil }
        var s = s0
        s.noteDraft = NoteDraft(id: id, wid: wid, text: clean)
        return (s, ["id": id, "type": "workoutNote", "wid": wid, "note": clean, "was": was, "at": at])
    }

    /// "Keep going" on "Still training?": the phone stops asking too (lib/watch-sync.js stillHere).
    static func stillHere(_ s: SessionState, at: Double, id: String) -> Event? {
        guard let w = s.workout else { return nil }
        return ["id": id, "type": "stillHere", "wid": w.id ?? "", "at": at]
    }

    /// The set to do next in an exercise: the one picked, or the first not done.
    static func setIndex(_ s: SessionState, entry ei: Int, picked: Int? = nil) -> Int? {
        guard let w = s.workout, w.entries.indices.contains(ei) else { return nil }
        let sets = w.entries[ei].sets
        if let p = picked, sets.indices.contains(p), !sets[p].done { return p }
        return sets.indices.first { !sets[$0].done && !isSkipped(s, entry: ei, $0) }
    }

    /// Sets done and sets in all, for the complication's ring.
    static func progress(_ s: SessionState) -> (done: Int, total: Int) {
        guard let w = s.workout else { return (0, 0) }
        let all = w.entries.flatMap { $0.sets }.filter { !$0.warmup }
        return (all.filter { $0.done }.count, all.count)
    }

    /// The workout as the summary shows it at its end (here, or on the phone).
    static func summary(_ w: ActiveWorkout, end: Double, startedAt: Double? = nil, endedOnPhone: Bool = false) -> WorkoutSummary {
        var sets = 0, volume = 0.0
        var prs: [String] = []
        var records: [RecordLine] = []
        for e in w.entries {
            let work = e.sets.filter { !$0.warmup }
            // An exercise in a unit of its own (#657) counts in the workout's unit.
            let f = e.factor(to: w.unit)
            for row in work {
                if let sides = row.sides {
                    for one in [sides.L, sides.R] where one.done { volume += (one.w ?? 0) * (one.r ?? 0) * f }
                    if row.done { sets += 1 }
                } else if row.done {
                    sets += 1
                    if !e.isTimed && !e.isCardio { volume += (row.w ?? 0) * (row.r ?? 0) * f }
                }
            }
            if let best = e.best, let record = record(e, work.filter { $0.done }, best, unit: w.unit) {
                prs.append(e.name)
                records.append(record)
            }
        }
        let from = w.start ?? startedAt
        return WorkoutSummary(name: w.name, unit: w.unit, duration: from.map { max(0, (end - $0) / 1000) },
                              sets: sets, volume: volume, prs: prs, endedOnPhone: endedOnPhone,
                              records: records, endedAt: end)
    }

    /// The record these done sets set, with the best they beat (beatsBest): the heaviest weight past
    /// it (the lightest when assisted), else the most reps at the best weight, or the longest hold.
    static func record(_ e: Entry, _ done: [SetRow], _ best: BestSet, unit: String) -> RecordLine? {
        guard beatsBest(e, done, best) else { return nil }
        let u = e.weightUnit(unit)
        if e.isTimed {
            return RecordLine(name: e.name, kind: .hold, old: best.sec ?? 0, new: done.compactMap { $0.sec }.max() ?? 0, unit: u)
        }
        let bw = best.w ?? 0, br = best.r ?? 0
        let assisted = e.assisted == true
        let past = done.compactMap { $0.w }.filter { $0 > 0 && (assisted ? $0 < bw : $0 > bw) }
        if let w = assisted ? past.min() : past.max() {
            return RecordLine(name: e.name, kind: .weight, old: bw, new: w, unit: u)
        }
        let reps = done.filter { ($0.w ?? 0) == bw }.compactMap { $0.r }.max() ?? br
        return RecordLine(name: e.name, kind: .reps, old: br, new: reps, unit: u)
    }

    /// Whether one of these done sets beats the best before this workout: a heavier weight (a
    /// lighter one when assisted), or more reps at the same; a longer hold. No history, no PR.
    static func beatsBest(_ e: Entry, _ done: [SetRow], _ best: BestSet) -> Bool {
        if e.isTimed {
            guard let b = best.sec, b > 0 else { return false }
            return done.contains { ($0.sec ?? 0) > b }
        }
        guard !e.isCardio, let bw = best.w, let br = best.r, bw > 0 || br > 0 else { return false }
        let assisted = e.assisted == true
        return done.contains { row in
            let w = row.w ?? 0, r = row.r ?? 0
            if w != bw { return w > 0 && (assisted ? w < bw : w > bw) }
            return r > br
        }
    }
}

/// The end of a workout, on one screen: how long, how much, and what was a first.
struct WorkoutSummary: Codable, Equatable {
    var name: String
    var unit: String
    /// Seconds.
    var duration: Double?
    /// Work sets done (a per-side set once both sides are).
    var sets: Int
    var volume: Double
    /// The exercises with a personal record in this workout.
    var prs: [String]
    var hrAvg: Double?
    var hrMax: Double?
    /// Active kilocalories, from the Apple Health workout.
    var calories: Double?
    /// The phone ended it (finished or discarded there) while the watch had it running.
    var endedOnPhone: Bool
    /// Each record with the best it beat (the medal's record bars), in the order of `prs`.
    var records: [RecordLine] = []
    /// When it ended, ms since 1970 (the date on the medal's back).
    var endedAt: Double? = nil
}

extension WorkoutSummary {
    /// A summary written by an older build has no records or end: they read as none.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        unit = try c.decode(String.self, forKey: .unit)
        duration = try c.decodeIfPresent(Double.self, forKey: .duration)
        sets = try c.decode(Int.self, forKey: .sets)
        volume = try c.decode(Double.self, forKey: .volume)
        prs = try c.decode([String].self, forKey: .prs)
        hrAvg = try c.decodeIfPresent(Double.self, forKey: .hrAvg)
        hrMax = try c.decodeIfPresent(Double.self, forKey: .hrMax)
        calories = try c.decodeIfPresent(Double.self, forKey: .calories)
        endedOnPhone = try c.decode(Bool.self, forKey: .endedOnPhone)
        records = try c.decodeIfPresent([RecordLine].self, forKey: .records) ?? []
        endedAt = try c.decodeIfPresent(Double.self, forKey: .endedAt)
    }
}

/// A record on the summary: the exercise, its best before this workout and the one that beat it.
struct RecordLine: Codable, Equatable {
    enum Kind: String, Codable { case weight, reps, hold }
    var name: String
    var kind: Kind
    /// A weight (in `unit`), a number of reps, or a hold's seconds.
    var old: Double
    var new: Double
    /// The exercise's weight unit, kg or lb.
    var unit: String

    /// The two bests as the record bar shows them, "100" and "105", "8" and "10", "1:00" and "1:15".
    func texts(locale: Locale) -> (old: String, new: String) {
        kind == .hold ? (Medal.clock(old), Medal.clock(new)) : (Medal.number(old, locale: locale), Medal.number(new, locale: locale))
    }
}

/// After the watch turns the page by itself (a superset's partner, the next exercise, the end of a
/// rest), taps are ignored for a second: a second Done meant for the page that just left would
/// otherwise land on the new one and log a set nobody did. A swipe by hand unlocks it at once.
struct TouchLock: Equatable {
    static let seconds: TimeInterval = 1
    private(set) var until = Date.distantPast

    /// The Crown is ignored a little less: its leftover turn goes nowhere once a rest has ended under it.
    static let crownSeconds: TimeInterval = 0.6
    private(set) var crownUntil = Date.distantPast

    mutating func lock(at t: Date) { until = t.addingTimeInterval(TouchLock.seconds) }
    mutating func lockCrown(at t: Date) { crownUntil = t.addingTimeInterval(TouchLock.crownSeconds) }
    mutating func unlock() { until = .distantPast }
    func allows(at t: Date) -> Bool { t >= until }
    func crownAllows(at t: Date) -> Bool { t >= crownUntil }
}

/// The rating dial after a chip is tapped: armed (the Crown and the − / + discs move the value),
/// then settled 5 s after the last touch. A burst of changes is one update to the phone: it goes out
/// 0.6 s after the last change, or at once when the dial is let go (`disarm`).
struct EffortDial: Equatable {
    static let send: TimeInterval = 0.6
    static let settle: TimeInterval = 5
    private(set) var armed = false
    private(set) var unsent = false
    private var touched = Date.distantPast

    mutating func arm(at t: Date) { armed = true; unsent = false; touched = t }
    /// A touch that moved nothing (a disc at the end of the scale): only the settle counts from now.
    mutating func touch(at t: Date) { touched = t }
    /// The value moved: the settle and the send count from now.
    mutating func change(at t: Date) { touched = t; unsent = true }
    /// A value that waits to go out has waited long enough.
    func sendDue(at t: Date) -> Bool { unsent && t >= touched.addingTimeInterval(EffortDial.send) }
    func settleDue(at t: Date) -> Bool { armed && t >= touched.addingTimeInterval(EffortDial.settle) }
    mutating func sent() { unsent = false }
    /// Let go (settled, page change, wrist down, rest end). True when a value still waits to go out.
    mutating func disarm() -> Bool {
        defer { armed = false; unsent = false }
        return unsent
    }
}

/// The 3-2-1 before a workout started on the watch: the heart-rate sensor warms up meanwhile (it
/// needs a few seconds to lock on), so the first set has its heart rate. One second a number.
enum Countdown {
    static let seconds = 3

    /// The number up `elapsed` seconds after the countdown began: 3, 2, 1, then 0 (go).
    static func number(at elapsed: Double) -> Int {
        // SafeNum: max(.nan, 0) is NaN, and Int(.nan) traps.
        max(seconds - SafeNum.int(max(SafeNum.finite(elapsed, or: 0), 0).rounded(.down)), 0)
    }
}

/// A workout left running (the lifter walked out without Finish): "Still training?" after the
/// phone's chosen quiet spell (Settings → Workout → Forgotten workouts, 45 minutes unless changed),
/// ended and saved on its own once the question has waited its grace (5 minutes), at the time of its
/// last set plus that set's rest. "Looks like you left the gym" at once when the phone says it
/// walked out of the gym (`leftGymAt`). An older phone sends no choices: asked at 20, ended at 45, as
/// before. Without it the Apple Health session goes on counting minutes and calories for hours.
/// The same decision as the phone's (frontend lib/forgotten-workout.js decideForgotten). Times in ms.
enum Idle: Equatable {
    case active, ask, left, end

    /// When to ask and how long to wait for an answer; `off` never asks.
    struct Rules: Equatable {
        var askAfter: Double
        var grace: Double
        var leaveGym: Bool
        var off: Bool { askAfter <= 0 }

        /// Before 1.4.5 phones said nothing: asked at 20 minutes, ended at 45.
        static let older = Rules(askAfter: 20 * 60 * 1000, grace: 25 * 60 * 1000, leaveGym: false)

        static func from(_ f: ForgottenSettings?) -> Rules {
            guard let f = f else { return .older }
            let ask = f.askMin ?? 45
            let grace = max(1, f.graceMin ?? 5)
            return Rules(askAfter: ask > 0 ? ask * 60 * 1000 : 0, grace: grace * 60 * 1000, leaveGym: f.leaveGym == true)
        }
    }

    static let askAfter: Double = Rules.older.askAfter
    static let endAfter: Double = Rules.older.askAfter + Rules.older.grace

    /// When the last set was logged, here or on the phone (one side of a per-side set counts), or
    /// the phone was last used in the workout (its `activeAt`: an edit, the app opened, #904),
    /// whichever is later; else when the workout started; nil when it says none of them.
    static func lastSet(_ w: ActiveWorkout) -> Double? {
        let ticks = w.entries.flatMap { $0.sets }.compactMap { $0.at }.filter { $0 > 0 }
        let phone = w.activeAt.flatMap { $0 > 0 ? $0 : nil }
        return [ticks.max(), phone].compactMap { $0 }.max() ?? w.start.flatMap { $0 > 0 ? $0 : nil }
    }

    /// What idle time counts from: the newest of the last set, when this watch picked the workout
    /// up, the last change to it from either side (SessionStore's activityAt, the same one
    /// SensorPlan uses) and a "keep going" answered.
    static func since(lastSet: Double, seen: Double?, activity: Double?, snooze: Double?) -> Double {
        [lastSet, seen ?? 0, activity ?? 0, snooze ?? 0].max() ?? lastSet
    }

    /// Paused on the phone on purpose (#976): the lifter is away by choice, so never forgotten.
    static func isPaused(_ w: ActiveWorkout) -> Bool { (w.pausedAt ?? 0) > 0 }

    /// `since`: the last thing that counts (the last set, or a "keep going" answered since).
    /// `leftAt`: the phone left the gym then (asked at once if after `since`).
    /// `paused`: the workout is paused (`isPaused`): nothing to ask or end, as on the phone and on Wear OS.
    static func state(since: Double, now: Double, rules: Rules = .older, leftAt: Double? = nil, paused: Bool = false) -> Idle {
        if paused { return .active }
        if rules.leaveGym, let left = leftAt, left > since {
            return now >= left + rules.grace ? .end : .left
        }
        if rules.off { return .active }
        let idle = now - since
        return idle >= rules.askAfter + rules.grace ? .end : idle >= rules.askAfter ? .ask : .active
    }

    /// When a workout that ended by itself really ended: its last set plus the rest after it, never
    /// later than now. `lastSet` nil (nothing logged): it ended where it began, or now.
    static func endAt(_ w: ActiveWorkout, now: Double) -> Double {
        var best: (at: Double, rest: Double)? = nil
        for e in w.entries {
            for s in e.sets {
                guard let at = s.at, at > 0, s.done || s.sides?.L.done == true || s.sides?.R.done == true else { continue }
                if best == nil || at > best!.at { best = (at, e.restSec ?? w.restSec) }
            }
        }
        guard let b = best else { return min(now, w.start.flatMap { $0 > 0 ? $0 : nil } ?? now) }
        return min(now, b.at + max(0, b.rest) * 1000)
    }

    /// What the phone answers when the watch asks before ending a workout as forgotten: the workout
    /// it runs and when it was last used in it (its newest snapshot, read by the phone app's native
    /// side, so the answer comes even while the page sleeps).
    struct PhoneReply: Equatable {
        var wid: String?
        var activeAt: Double?
    }

    /// The Apple Health session rests (SensorPlan's pause, early) once the workout is past ending as
    /// forgotten but the phone could not be asked: `verdict` only asks then, so the sensor would
    /// stay at workout rate until SensorPlan's three hours. Not an end: the next activity resumes it.
    static func sensorRests(since: Double, now: Double, reply: PhoneReply?, rules: Rules = .older, leftAt: Double? = nil, paused: Bool = false) -> Bool {
        reply == nil && state(since: since, now: now, rules: rules, leftAt: leftAt, paused: paused) == .end
    }

    /// The watch's copy can be stale: in #904 no snapshot had reached it for 45 minutes while sets
    /// were ticked on the phone, and it ended that workout. So `.end` is only the watch's to call
    /// once the phone has had its say:
    ///   no answer (out of reach, no reply)       ask, never end: the lifter decides
    ///   the phone runs another workout, or none  end: nothing of this one goes on there
    ///   the phone used it since                  counted from then, like a set logged here
    static func verdict(since: Double, now: Double, wid: String?, reply: PhoneReply?, rules: Rules = .older, leftAt: Double? = nil, paused: Bool = false) -> Idle {
        let alone = state(since: since, now: now, rules: rules, leftAt: leftAt, paused: paused)
        guard alone == .end else { return alone }
        let asking: Idle = (rules.leaveGym && (leftAt ?? 0) > since) ? .left : .ask
        guard let r = reply else { return asking }
        guard r.wid != nil, r.wid == wid else { return .end }
        let later = max(since, r.activeAt ?? 0)
        return state(since: later, now: now, rules: rules, leftAt: leftAt, paused: paused)
    }
}

/*
 * RPE or RIR on a set, in the scale the phone's profile logs (lib/history.js EFFORT). Empty by
 * default: a set nobody rated sends no effort. The rest's chips rate a whole value; the Crown and the
 * − / + discs then walk it in half steps, and turning up is always the number going up, whichever
 * the scale:
 *   RPE   6 to 10   (half points, as on the phone)
 *   RIR   0 to 5    (reps left; 0 = failure)
 * The fix view can also clear it (one step below the floor), so it has a place for "not rated".
 */
enum Effort {
    struct Rating: Equatable {
        var kind: String
        var value: Double
    }

    /// One Crown detent, one disc tap.
    static let step = 0.5

    /// The scale's range, nil for a scale the watch does not know.
    static func range(_ kind: String?) -> ClosedRange<Double>? {
        switch kind {
        case "rpe": return 6...10
        case "rir": return 0...5
        default: return nil
        }
    }

    /// `steps` half steps from `v`, held inside the scale. From "not rated" the first step lands on
    /// `start`; with `clear`, a step down from the floor clears it again (nil). A value outside the
    /// scale (a phone's RIR 7) is shown as it is until the first step brings it in.
    static func nudged(_ kind: String, _ v: Double?, by steps: Int, clear: Bool) -> Double? {
        guard let r = range(kind), steps != 0 else { return v }
        guard let v = v else { return start(kind) }
        let to = ((v + Double(steps) * step) * 2).rounded() / 2
        if to < r.lowerBound { return clear && v <= r.lowerBound ? nil : r.lowerBound }
        return min(to, r.upperBound)
    }

    /// The Crown's detents run 0 … `slots`: with `clear`, 0 is "not rated", then the scale in half steps.
    static func slots(_ kind: String, clear: Bool) -> Int {
        guard let r = range(kind) else { return 0 }
        return SafeNum.int((r.upperBound - r.lowerBound) / step) + (clear ? 1 : 0)
    }

    /// Where a value sits on those detents (the nearest; one outside the scale sits at its end).
    static func slot(_ kind: String, _ v: Double?, clear: Bool) -> Int {
        guard let r = range(kind), let v = v else { return 0 }
        return SafeNum.int(((min(max(v, r.lowerBound), r.upperBound) - r.lowerBound) / step).rounded()) + (clear ? 1 : 0)
    }

    /// "RPE" / "RIR": the phone's own column heading, the same word in every language.
    static func name(_ kind: String) -> String { kind == "rpe" ? "RPE" : "RIR" }

    /// Where the first step from "not rated" lands: a hard working set, RPE 8 / RIR 2.
    static func start(_ kind: String) -> Double { kind == "rpe" ? 8 : 2 }

    /// The phone's colour band (lib/effort.js EFFORT_BANDS), by RIR: 0 nothing left … 5 easy.
    static func band(_ kind: String, _ value: Double) -> Int {
        let rir = kind == "rpe" ? 10 - value : value
        let tops: [Double] = [0.25, 0.75, 1.5, 2.5, 3.5]
        return tops.firstIndex { rir <= $0 } ?? tops.count
    }
}

/*
 * The weigh-in's crown, in two parts: the whole kilos (or pounds) and the tenth after the point.
 * One crown in tenths moved a whole kilo in a flick and was fiddly to stop on the right one.
 */
enum WeighIn {
    /// 79.4 → (79, 4). Rounded to the tenth first, so 79.95 is (80, 0), never (79, 10).
    static func parts(_ v: Double) -> (whole: Double, tenth: Double) {
        let tenths = (max(0, v) * 10).rounded()
        return ((tenths / 10).rounded(.down), tenths.truncatingRemainder(dividingBy: 10))
    }

    /// (79, 4) → 79.4, on the tenth's grid (no 79.40000001 to send to the phone).
    static func join(whole: Double, tenth: Double) -> Double {
        let t = min(9, max(0, tenth.rounded()))
        return (whole.rounded() * 10 + t) / 10
    }
}
