import Foundation

/// On-watch plate loading breakdown matching `frontend/src/lib/plates.js`.
/// Pure and stateless so Crown weight edits recompute plates live without phone round-trips.
enum PlateMath {
    static let defaultKg: [PlateCount] = [25, 20, 15, 10, 5, 2.5, 1.25].map { PlateCount(w: $0, n: 6) }
    static let defaultLb: [PlateCount] = [45, 35, 25, 10, 5, 2.5].map { PlateCount(w: $0, n: 6) }

    /// Plates to load (per side when `single == false`, or total stack when `single == true`).
    /// `inventory == nil` uses the standard gym rack; `inventory == []` means no plates available.
    static func breakdown(total: Double, bar: Double, single: Bool, unit: String, inventory: [PlateCount]?) -> [Double] {
        guard total.isFinite, bar.isFinite, total > bar else { return [] }
        let target = single ? (total - bar) : (total - bar) / 2
        guard target > 1e-6 else { return [] }
        let source = inventory ?? (unit == "lb" ? defaultLb : defaultKg)
        let rack = source
            .filter { $0.w.isFinite && $0.w > 0 && $0.n > 0 }
            .sorted { $0.w > $1.w }
        guard !rack.isEmpty else { return [] }

        var rem = target
        var greedy: [Double] = []
        for item in rack {
            let maxCount = single ? item.n * 2 : item.n
            var used = 0
            while used < maxCount && rem + 1e-6 >= item.w {
                greedy.append(item.w)
                rem -= item.w
                used += 1
            }
            if rem <= 1e-6 { return greedy }
        }

        // At or above the whole rack, greedy already put every plate on; skip DP (matches plates.js).
        let maxLoad = rack.reduce(0.0) { $0 + $1.w * Double(single ? $1.n * 2 : $1.n) }
        if target + 1e-6 >= maxLoad { return greedy }

        // Greedy left a remainder (e.g. [35:1, 25:2] for 50/side): bounded DP finds an exact or closer fit.
        if let dp = dpBreakdown(target: target, rack: rack, single: single) {
            let dpSum = dp.reduce(0, +)
            let greedySum = greedy.reduce(0, +)
            if dpSum > greedySum + 1e-6 || (abs(dpSum - greedySum) <= 1e-6 && dp.count < greedy.count) {
                return dp
            }
        }
        return greedy
    }

    private static func dpBreakdown(target: Double, rack: [PlateCount], single: Bool) -> [Double]? {
        let quarterClean = rack.allSatisfy { abs(($0.w * 4) - ($0.w * 4).rounded()) < 1e-6 }
            && abs((target * 4) - (target * 4).rounded()) < 1e-6
        let scale: Double = quarterClean ? 4 : 100
        let scaledTarget = target * scale + 1e-6
        guard scaledTarget.isFinite, scaledTarget >= 1, scaledTarget <= 20_000 else { return nil }
        let cap = Int(scaledTarget.rounded(.down))

        // dp[s] = min plate count to reach sum s (Int.max = unreachable)
        var dp = [Int](repeating: Int.max, count: cap + 1)
        var pick = [Int](repeating: -1, count: cap + 1)
        var prev = [Int](repeating: -1, count: cap + 1)
        dp[0] = 0

        for (idx, item) in rack.enumerated() {
            let scaledW = item.w * scale
            guard scaledW.isFinite, scaledW > 0, scaledW <= Double(cap) else { continue }
            let w = Int(scaledW.rounded())
            guard w > 0, w <= cap else { continue }
            let copies = min(single ? item.n * 2 : item.n, cap / w)
            for _ in 0..<copies {
                var s = cap
                while s >= w {
                    if dp[s - w] != Int.max && dp[s - w] + 1 < dp[s] {
                        dp[s] = dp[s - w] + 1
                        pick[s] = idx
                        prev[s] = s - w
                    }
                    s -= 1
                }
            }
        }

        var best = cap
        while best > 0 && dp[best] == Int.max { best -= 1 }
        guard best > 0 else { return nil }
        var out: [Double] = []
        var cur = best
        while cur > 0 {
            let idx = pick[cur]
            guard idx >= 0 else { break }
            out.append(rack[idx].w)
            cur = prev[cur]
        }
        return out.sorted(by: >)
    }

    /// Compact display string (e.g. "20 + 15 + 5 / side" or "20 + 10"), nil when nothing to load.
    /// Appends the shortfall (e.g. "(−10)") when the rack cannot reach the requested weight.
    static func label(total: Double, bar: Double, single: Bool, unit: String, inventory: [PlateCount]?) -> String? {
        let plates = breakdown(total: total, bar: bar, single: single, unit: unit, inventory: inventory)
        guard !plates.isEmpty else { return nil }
        let target = single ? (total - bar) : (total - bar) / 2
        let missing = target - plates.reduce(0, +)
        let joined = plates.map(fmt).joined(separator: " + ")
        let shortfall = missing > 0.005 ? " (−\(fmt(missing)))" : ""
        return single ? "\(joined)\(shortfall)" : "\(joined)\(shortfall) / side"
    }

    private static func fmt(_ v: Double) -> String {
        if v.rounded() == v { return String(SafeNum.int(v.rounded())) }
        let two = String(format: "%.2f", v)
        return two.hasSuffix("0") ? String(format: "%.1f", v) : two
    }
}
