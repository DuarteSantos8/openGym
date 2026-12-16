import Foundation

/// The four exercises the first slice can count. The raw values are the catalogue ids the phone
/// already sends, so no new mapping has to be kept on the server or in the workout model.
public enum ExerciseKind: String, CaseIterable, Codable, Sendable {
    case barbellCurl = "0031"
    case lateralRaise = "0334"
    case shoulderPress = "0405"
    case bentOverRow = "0027"

    public init?(catalogueID: String) {
        self.init(rawValue: catalogueID)
    }

    /// The phone's exercise name is shown instead in the review; this is for tests and logs.
    public var englishName: String {
        switch self {
        case .barbellCurl: return "barbell curl"
        case .lateralRaise: return "dumbbell lateral raise"
        case .shoulderPress: return "dumbbell seated shoulder press"
        case .bentOverRow: return "barbell bent over row"
        }
    }
}

/// How sure the rule-based check is about the planned exercise. It is a match score, not a
/// calibrated probability.
public enum RepConfidence: String, Equatable, Sendable {
    case good
    case check
    case unsure
}

public struct RepClassification: Equatable, Sendable {
    public var best: ExerciseKind
    public var bestScore: Double
    public var planned: ExerciseKind
    public var plannedScore: Double
    public var confidence: RepConfidence

    /// A confident different class is the mismatch prompt. The score is provisional.
    public var isMismatch: Bool { best != planned && bestScore >= 0.80 }
}

/// A small, deterministic classifier over the rep features. The planned exercise is still the
/// context that selects the detector; this only notices a motion that clearly looks like another
/// supported lift. It makes no claim about the trunk angle or the muscle being trained.
public enum RepClassifier {
    public static func classify(_ rep: Rep, planned: ExerciseKind) -> RepClassification {
        let scores = ExerciseKind.allCases.map { ($0, score($0, rep)) }
        let best = scores.max { $0.1 < $1.1 } ?? (planned, 0)
        let plannedScore = scores.first { $0.0 == planned }?.1 ?? 0
        let confidence: RepConfidence = plannedScore >= 0.80 ? .good : plannedScore >= 0.60 ? .check : .unsure
        return RepClassification(best: best.0, bestScore: best.1, planned: planned,
                                 plannedScore: plannedScore, confidence: confidence)
    }

    /// A bounded match score, 0 to 1. The constants are provisional. `elevation` is the mean
    /// `-gravity.y`; `vertical` and `lateral` are energy magnitudes, so their ratio is used.
    public static func score(_ kind: ExerciseKind, _ rep: Rep) -> Double {
        let vertical = clamp(rep.vertical / 0.8)
        let lateral = clamp(rep.lateral / 0.8)
        let total = vertical + lateral + 0.001
        let verticalShare = vertical / total
        let lateralShare = lateral / total
        let rotation = clamp(rep.rotation / 1.5)
        let elevation = clamp(rep.elevation)
        let range = clamp(rep.amplitude / 0.8)
        let slow = rep.period <= 0 ? 0.5 : clamp((rep.period - 0.5) / 2.5)
        let symmetry = clamp(rep.symmetry)

        let raw: Double
        switch kind {
        case .barbellCurl:
            raw = 0.46 + 0.20 * verticalShare + 0.14 * rotation + 0.10 * slow + 0.08 * range + 0.02 * symmetry
        case .lateralRaise:
            raw = 0.46 + 0.28 * lateralShare + 0.14 * range + 0.08 * (1 - elevation) + 0.04 * symmetry
        case .shoulderPress:
            raw = 0.46 + 0.30 * elevation + 0.14 * verticalShare + 0.08 * range + 0.02 * symmetry
        case .bentOverRow:
            raw = 0.46 + 0.18 * verticalShare + 0.14 * rotation + 0.10 * slow + 0.08 * (1 - elevation) + 0.04 * range
        }
        return clamp(raw)
    }

    private static func clamp(_ v: Double) -> Double { min(1, max(0, v)) }
}
