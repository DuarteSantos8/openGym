import Foundation

/// A number as the watch shows it: 60, 62.5, 62.25 (a keypad value keeps its second decimal).
func formatNumber(_ v: Double) -> String {
    // SafeNum: a weight of 1e20 (a typo on the phone) or infinity would trap Int(v).
    if v.rounded() == v { return String(SafeNum.int(v)) }
    // 62.25 keeps its second decimal (a keypad value), 62.5 has one.
    let two = String(format: "%.2f", v)
    return two.hasSuffix("0") ? String(format: "%.1f", v) : two
}

/// A set's numbers as one short line: the rest screen's "Up next" (#911), the complication, and the
/// load under a running hold. Nothing new comes from the phone: the snapshot's set rows say it all.
enum SetLine {
    /// "24 kg", or nil when there is no load: a hold without weight (a plank) says nothing.
    static func load(_ w: Double?, unit: String) -> String? {
        guard let w = w, w.isFinite, w > 0 else { return nil }
        return "\(formatNumber(w)) \(unit)"
    }

    /// A timed set: "45 s", and its load after it when it has one ("45 s · 24 kg"), the way the
    /// phone's history reads it (lib/history/labels.ts setLabel). A farmer's walk, a weighted plank
    /// or dead hang held for time all carry their weight; a bodyweight hold reads as before.
    static func hold(sec: Double?, w: Double?, unit: String) -> String? {
        let time = sec.flatMap { $0 > 0 && $0.isFinite ? "\(formatNumber($0)) s" : nil }
        let kg = load(w, unit: unit)
        switch (time, kg) {
        case let (t?, k?): return "\(t) · \(k)"
        case let (t?, nil): return t
        case let (nil, k?): return k
        default: return nil
        }
    }

    /// Set `s` of `e` up next: "60 kg × 8", "+10 kg × 8", "× 12", "45 s" or "45 s · 24 kg", the
    /// side's own numbers on a per-side set. Nil for cardio, or when the set has nothing to say.
    static func next(_ e: Entry, _ s: SetRow, workoutUnit: String) -> String? {
        if e.isCardio { return nil }
        let (weight, reps) = s.activeNumbers
        let unit = e.weightUnit(workoutUnit)
        if e.isTimed { return hold(sec: s.sec, w: weight, unit: unit) }
        let times: String? = (reps ?? 0) > 0 ? "× \(formatNumber(reps ?? 0))" : nil
        if let kg = load(weight, unit: unit) {
            let shown = e.isBodyweight ? "+\(kg)" : kg
            return times.map { "\(shown) \($0)" } ?? shown
        }
        return times
    }
}
