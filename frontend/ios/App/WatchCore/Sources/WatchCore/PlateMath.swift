import Foundation

/// On-watch plate loading breakdown matching `frontend/src/lib/plates.js`.
/// Pure and stateless so Crown weight edits recompute plates live without phone round-trips.
enum PlateMath {
    static let defaultKg: [PlateCount] = [25, 20, 15, 10, 5, 2.5, 1.25].map { PlateCount(w: $0, n: 6) }
    static let defaultLb: [PlateCount] = [45, 35, 25, 10, 5, 2.5].map { PlateCount(w: $0, n: 6) }

    /// Plates to load (per side when `single == false`, or total stack when `single == true`).
    static func breakdown(total: Double, bar: Double, single: Bool, unit: String, inventory: [PlateCount]?) -> [Double] {
        guard total.isFinite, bar.isFinite, total > bar else { return [] }
        let target = single ? (total - bar) : (total - bar) / 2
        guard target > 0.001 else { return [] }
        let rack = (inventory?.isEmpty == false ? inventory! : (unit == "lb" ? defaultLb : defaultKg))
            .filter { $0.w > 0 && $0.n > 0 }
            .sorted { $0.w > $1.w }
        var rem = target
        var out: [Double] = []
        for item in rack {
            let maxCount = single ? item.n * 2 : item.n
            var used = 0
            while used < maxCount && rem + 0.001 >= item.w {
                out.append(item.w)
                rem -= item.w
                used += 1
            }
            if rem <= 0.001 { break }
        }
        return out
    }

    /// Compact display string (e.g. "20 + 15 + 5 / side" or "20 + 10"), nil when nothing to load.
    static func label(total: Double, bar: Double, single: Bool, unit: String, inventory: [PlateCount]?) -> String? {
        let plates = breakdown(total: total, bar: bar, single: single, unit: unit, inventory: inventory)
        guard !plates.isEmpty else { return nil }
        let joined = plates.map(fmt).joined(separator: " + ")
        return single ? joined : "\(joined) / side"
    }

    private static func fmt(_ v: Double) -> String {
        if v.rounded() == v { return String(Int(v.rounded())) }
        let two = String(format: "%.2f", v)
        return two.hasSuffix("0") ? String(format: "%.1f", v) : two
    }
}
