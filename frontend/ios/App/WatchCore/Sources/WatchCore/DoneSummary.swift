import Foundation

/*
 * What the exercise done panel shows about an exercise: a bar per set (height = the load), the top
 * set, whether it beat the old best and by how much. Read from the sets and `best` the phone sent;
 * nothing is stored. Tested in DoneSummaryTests.swift.
 */
struct DoneSummary: Equatable {
    enum Kind: Equatable { case warmup, work, top, waiting }
    struct Bar: Equatable {
        var kind: Kind
        /// 0.3 to 1, relative to the heaviest set (a warm-up and a waiting set carry no weight of their own: 0.3 / 0.6).
        var height: Double
    }

    var bars: [Bar]
    /// The best set done (heaviest, then most reps; the longest hold). A per-side set is judged by its left side (`numbers`).
    var top: SetRow?
    var topIndex: Int?
    /// A done set beats the best before this workout (SessionCore.beatsBest).
    var isPR: Bool
    /// How much heavier (lighter when assisted) the top set is than the old best; nil for reps or holds.
    var prDelta: Double?
    /// Work sets done and in all (warm-ups not counted, unless there is nothing else).
    var done: Int
    var total: Int
    /// The first set still to do (a skipped one, when the panel is up).
    var waiting: Int?

    /// A set's numbers: a per-side set reads its left side.
    static func numbers(_ r: SetRow) -> (w: Double, r: Double, sec: Double) {
        let side = r.sides?.L
        return (side?.w ?? r.w ?? 0, side?.r ?? r.r ?? 0, r.sec ?? 0)
    }

    static func of(_ e: Entry) -> DoneSummary {
        let work = e.sets.indices.filter { !e.sets[$0].warmup }
        let counted = work.isEmpty ? Array(e.sets.indices) : work
        let doneWork = counted.filter { e.sets[$0].done }
        // The score of a set: weight, then reps; a hold: seconds. Later sets win a tie.
        func score(_ i: Int) -> [Double] {
            let n = numbers(e.sets[i])
            return e.isTimed ? [n.sec] : [e.assisted == true ? -n.w : n.w, n.r]
        }
        // An assisted exercise at 0 kg is no assistance at all: it is not the top set unless it is all there is.
        let loaded = doneWork.filter { numbers(e.sets[$0]).w > 0 }
        let candidates = e.assisted == true && !loaded.isEmpty ? loaded : doneWork
        let topIndex = candidates.max { a, b in
            let x = score(a), y = score(b)
            return x.lexicographicallyPrecedes(y) || x == y
        }
        // Height: the load; with no load anywhere, the seconds or the reps.
        func metric(_ r: SetRow) -> Double {
            let n = numbers(r)
            if e.isTimed { return n.sec }
            return doneWork.contains { numbers(e.sets[$0]).w > 0 } ? n.w : n.r
        }
        let most = doneWork.map { metric(e.sets[$0]) }.max() ?? 0
        let bars = e.sets.indices.map { i -> Bar in
            let r = e.sets[i]
            // A warm-up still to do is a ring too (a dashed work bar would count it among the work sets).
            if !r.done { return r.warmup && !work.isEmpty ? Bar(kind: .warmup, height: 0.3) : Bar(kind: .waiting, height: 0.6) }
            if r.warmup && !work.isEmpty { return Bar(kind: .warmup, height: 0.3) }
            let h = most > 0 ? min(1, max(0.3, metric(r) / most)) : 0.6
            return Bar(kind: i == topIndex ? .top : .work, height: h)
        }
        let top = topIndex.map { e.sets[$0] }
        var pr = false
        var delta: Double?
        if let best = e.best {
            pr = SessionCore.beatsBest(e, doneWork.map { e.sets[$0] }, best)
            if pr, !e.isTimed, let t = top, let bw = best.w, numbers(t).w > 0 {
                let d = e.assisted == true ? bw - numbers(t).w : numbers(t).w - bw
                if d > 0 { delta = d }
            }
        }
        return DoneSummary(bars: bars, top: top, topIndex: topIndex, isPR: pr, prDelta: delta, done: doneWork.count, total: counted.count,
        waiting: e.sets.indices.first { !e.sets[$0].done })
    }

    /// Where the next exercise is: the app's own rule (SessionCore.next: the exercise itself, then later ones, then back to
    /// earlier ones, a superset in turns); nil: nothing is left to do, this is the end (Finish).
    static func next(_ s: SessionState, after ei: Int) -> Int? {
        guard let w = s.workout else { return nil }
        let to = SessionCore.next(after: s, entry: ei, set: -1).entry
        return to < w.entries.count ? to : nil
    }

    /// For the last exercise's "6 of 6 exercises, 24 sets": exercises with every set done, all of them, work sets done.
    static func counts(_ s: SessionState) -> (exercises: Int, of: Int, sets: Int) {
        guard let w = s.workout else { return (0, 0, 0) }
        return (w.entries.filter { !$0.sets.isEmpty && $0.sets.allSatisfy { $0.done } }.count, w.entries.count, SessionCore.progress(s).done)
    }
}
