import Foundation
import CryptoKit

/// Natural voice: the pure rules (cache key, decimals, cache trimming, fall-back, chunk joins).
public enum NaturalVoiceMath {
    /// Same text, voice, rounded speed and model revision give the same file name.
    public static func cacheKey(text: String, voice: String, speed: Double, revision: String) -> String {
        let raw = [text, voice, String(format: "%.2f", speed), revision].joined(separator: "\u{1F}")
        return SHA256.hash(data: Data(raw.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// Numbers and gym shorthand as English words ("92.5" -> "ninety two point five",
    /// "3x8" -> "three by eight", "1RM" -> "one rep max"). Hyphens go, so the phonemizer sees whole words.
    public static func speakable(_ text: String, british: Bool = false) -> String {
        var out = text
            .replacingOccurrences(of: "\u{2019}", with: "'")
            .replacingOccurrences(of: "\u{2018}", with: "'")
            .replacingOccurrences(of: "\u{201B}", with: "'")
            .replacingOccurrences(of: "\u{02BC}", with: "'")

        out = replaceRegex(out, pattern: #"(?i)\b(\d+)\s*rm\b"#) { m, s in
            guard let n = sub(s, m, 1) else { return nil }
            return "\(n) rep max"
        }
        out = replaceRegex(out, pattern: #"(?i)\b(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\b"#) { m, s in
            guard let a = sub(s, m, 1), let b = sub(s, m, 2) else { return nil }
            return "\(a) by \(b)"
        }
        out = replaceRegex(out, pattern: #"(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\b"#) { m, s in
            guard let a = sub(s, m, 1), let b = sub(s, m, 2) else { return nil }
            return "\(a) to \(b)"
        }
        out = replaceRegex(out, pattern: #"(\d+(?:\.\d+)?)\s*%"#) { m, s in
            guard let n = sub(s, m, 1) else { return nil }
            return "\(n) percent"
        }
        out = replaceRegex(out, pattern: #"(?i)\b(\d+(?:\.\d+)?)\s*kg\b"#) { m, s in
            guard let n = sub(s, m, 1) else { return nil }
            return "\(n) \(Double(n) == 1 ? "kilo" : "kilos")"
        }
        out = replaceRegex(out, pattern: #"(?i)\b(\d+(?:\.\d+)?)\s*lbs?\b"#) { m, s in
            guard let n = sub(s, m, 1) else { return nil }
            return "\(n) \(Double(n) == 1 ? "pound" : "pounds")"
        }
        out = replaceRegex(out, pattern: #"(?i)\b(\d+)\s*secs?\b"#) { m, s in
            guard let n = sub(s, m, 1) else { return nil }
            return "\(n) \(Int(n) == 1 ? "second" : "seconds")"
        }
        out = replaceRegex(out, pattern: #"(?i)\b(\d+)\s*mins?\b"#) { m, s in
            guard let n = sub(s, m, 1) else { return nil }
            return "\(n) \(Int(n) == 1 ? "minute" : "minutes")"
        }
        out = replaceRegex(out, pattern: #"\+(\d+(?:\.\d+)?)\b"#) { m, s in
            guard let n = sub(s, m, 1) else { return nil }
            return "plus \(n)"
        }
        out = replaceRegex(out, pattern: #"(?:^|(?<=[\s(]))[-−](\d+(?:\.\d+)?)\b"#) { m, s in
            guard let n = sub(s, m, 1) else { return nil }
            return "minus \(n)"
        }

        let words = NumberFormatter()
        words.locale = Locale(identifier: british ? "en_GB" : "en_US")
        words.numberStyle = .spellOut

        out = replaceRegex(out, pattern: #"(?i)\b(\d+)(?:st|nd|rd|th)\b"#) { m, s in
            guard let raw = sub(s, m, 1), let n = Int(raw) else { return nil }
            return englishOrdinal(n, formatter: words)
        }
        out = replaceRegex(out, pattern: #"\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?"#) { m, s in
            guard let raw = sub(s, m, 0),
                  let n = Double(raw.replacingOccurrences(of: ",", with: "")),
                  let spoken = words.string(from: NSNumber(value: n)) else { return nil }
            var clean = spoken.replacingOccurrences(of: "-", with: " ")
            if british {
                clean = replaceRegex(clean, pattern: #"\bhundred (?!(?:thousand|million|billion)\b)(?=[a-z])"#) { _, _ in "hundred and " }
            }
            return clean
        }
        return out
    }

    private static func sub(_ s: String, _ m: NSTextCheckingResult, _ idx: Int) -> String? {
        guard idx < m.numberOfRanges, let r = Range(m.range(at: idx), in: s) else { return nil }
        return String(s[r])
    }

    private static func replaceRegex(_ text: String, pattern: String, with transform: (NSTextCheckingResult, String) -> String?) -> String {
        guard let re = try? NSRegularExpression(pattern: pattern) else { return text }
        var out = text
        for m in re.matches(in: text, range: NSRange(text.startIndex..., in: text)).reversed() {
            guard let r = Range(m.range, in: out), let rep = transform(m, out) else { continue }
            out.replaceSubrange(r, with: rep)
        }
        return out
    }

    private static func englishOrdinal(_ n: Int, formatter: NumberFormatter) -> String {
        let specials = [
            1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth",
            6: "sixth", 7: "seventh", 8: "eighth", 9: "ninth", 10: "tenth",
            11: "eleventh", 12: "twelfth", 13: "thirteenth", 14: "fourteenth", 15: "fifteenth",
            16: "sixteenth", 17: "seventeenth", 18: "eighteenth", 19: "nineteenth",
        ]
        let tensOrd = [20: "twentieth", 30: "thirtieth", 40: "fortieth", 50: "fiftieth",
                       60: "sixtieth", 70: "seventieth", 80: "eightieth", 90: "ninetieth"]
        let tensCard = [20: "twenty", 30: "thirty", 40: "forty", 50: "fifty",
                        60: "sixty", 70: "seventy", 80: "eighty", 90: "ninety"]
        if n >= 1 && n < 20, let s = specials[n] { return s }
        if n >= 20 && n < 100 {
            let t = (n / 10) * 10
            let u = n % 10
            if u == 0, let s = tensOrd[t] { return s }
            if let tc = tensCard[t], let us = specials[u] { return "\(tc) \(us)" }
        }
        // 100 and up: say the number, then turn its last word into the ordinal ("one hundredth", "one hundred twenty first").
        guard var words = formatter.string(from: NSNumber(value: n))?.replacingOccurrences(of: "-", with: " ").split(separator: " ").map(String.init),
              let last = words.last else { return "\(n)" }
        let irregular = ["one": "first", "two": "second", "three": "third", "five": "fifth", "eight": "eighth", "nine": "ninth", "twelve": "twelfth"]
        words[words.count - 1] = irregular[last] ?? (last.hasSuffix("y") ? String(last.dropLast()) + "ieth" : last + "th")
        return words.joined(separator: " ")
    }

    /// Raised-cosine fade-in over `count` samples to prevent seam clicks.
    public static func fadeIn(_ samples: inout [Float], count: Int) {
        let n = min(samples.count, count)
        guard n >= 2 else { return }
        let denom = Float(n - 1)
        for i in 0..<n {
            let gain = 0.5 * (1 - cos(.pi * Float(i) / denom))
            samples[i] *= gain
        }
    }

    /// Raised-cosine fade-out over the last `count` samples.
    public static func fadeOut(_ samples: inout [Float], count: Int) {
        let n = min(samples.count, count)
        guard n >= 2 else { return }
        let start = samples.count - n
        let denom = Float(n - 1)
        for i in 0..<n {
            let gain = 0.5 * (1 + cos(.pi * Float(i) / denom))
            samples[start + i] *= gain
        }
    }

    /// Normalizes active speech RMS toward `targetRMS` (bounded by `maxGain`) and applies a
    /// soft-knee ceiling above 0.92 so vocoder overshoots stay click-free inside [-0.995, 0.995].
    public static func polishAudio(_ samples: [Float], rate: Int = 24000, targetRMS: Float = 0.125, maxGain: Float = 2.4) -> [Float] {
        guard !samples.isEmpty else { return [] }
        let win = max(1, rate / 20) // 50 ms
        var activeSqSum: Double = 0
        var activeCount = 0
        var totalSqSum: Double = 0
        for i in stride(from: 0, to: samples.count, by: win) {
            let end = min(i + win, samples.count)
            var sq: Double = 0
            for j in i..<end { let v = Double(samples[j]); sq += v * v }
            totalSqSum += sq
            let wRms = sqrt(sq / Double(end - i))
            if wRms > 0.015 {
                activeSqSum += sq
                activeCount += end - i
            }
        }
        let rms = activeCount > 0 ? Float(sqrt(activeSqSum / Double(activeCount))) : Float(sqrt(totalSqSum / Double(samples.count)))
        let gain = rms > 1e-4 ? min(maxGain, max(0.5, targetRMS / rms)) : 1.0
        let knee: Float = 0.92
        let headroom: Float = 0.075
        return samples.map { s in
            let v = s * gain
            let a = abs(v)
            if a <= knee { return v }
            let shaped = knee + headroom * tanh((a - knee) / headroom)
            return (v >= 0 ? shaped : -shaped)
        }
    }

    /// Selects the length-matched 256-dim style row from either a [510, 256] table or a single [256] vector.
    public static func styleRow(from table: [Float], styleDim: Int = 256, phonemeTokens: Int) -> [Float] {
        guard styleDim > 0, table.count >= styleDim else { return table }
        let rows = table.count / styleDim
        let idx = min(rows - 1, max(0, phonemeTokens - 1))
        let start = idx * styleDim
        return Array(table[start..<(start + styleDim)])
    }

    /// The model's reported length when it is in 1...capacity, else the whole window (never cut speech on a bad value).
    public static func usableLength(reported: Int, capacity: Int) -> Int { (1...max(capacity, 1)).contains(reported) ? reported : capacity }

    /// Silence between two joined chunks.
    public static let gapMs = 80
    public static func gapSamples(rate: Int) -> Int { rate * gapMs / 1000 }

    /// Silence between two sentences, and between two lines said back to back: the model's own
    /// pause at a full stop is too short, so sentences ran into each other.
    public static let sentencePauseMs = 300
    public static func sentencePauseSamples(rate: Int) -> Int { rate * sentencePauseMs / 1000 }
    /// Punctuation-aware pause after a sentence: energetic after `!`, natural after `?`, longer after `...`/`:`/`;`.
    public static func pauseMsAfter(_ sentence: String) -> Int {
        let trimmed = sentence.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\"'\u{201D}\u{2019})")))
        if trimmed.hasSuffix("!") { return 220 }
        if trimmed.hasSuffix("?") { return 270 }
        if trimmed.hasSuffix("\u{2026}") || trimmed.hasSuffix("...") || trimmed.hasSuffix(":") || trimmed.hasSuffix(";") { return 360 }
        return sentencePauseMs
    }

    /// Sentences rendered one by one, joined with the pause (an empty one adds none).
    public static func joinSentences(_ parts: [[Float]], rate: Int) -> [Float] {
        let gap = [Float](repeating: 0, count: sentencePauseSamples(rate: rate))
        return parts.filter { !$0.isEmpty }.enumerated().reduce(into: [Float]()) { out, p in
            if p.offset > 0 { out += gap }
            out += p.element
        }
    }

    /// Sentences joined with punctuation-aware pauses after each non-empty sentence.
    public static func joinSentences(_ parts: [[Float]], sentences: [String], rate: Int) -> [Float] {
        var out: [Float] = []
        var prevSentence: String?
        for (i, part) in parts.enumerated() {
            guard !part.isEmpty else { continue }
            if let prev = prevSentence {
                let ms = pauseMsAfter(prev)
                out += [Float](repeating: 0, count: max(0, rate * ms / 1000))
            }
            out += part
            prevSentence = i < sentences.count ? sentences[i] : ""
        }
        return out
    }

    /// Names to delete so only `keep` files remain, oldest first.
    public static func prune(_ files: [(name: String, modified: Double)], keep: Int) -> [String] {
        files.sorted { $0.modified < $1.modified }.prefix(max(files.count - keep, 0)).map { $0.name }
    }

    /// Longest wait for the natural voice before the system voice speaks instead.
    public static let fallBackSec = 2.0
    /// A Settings sample the person asked to hear in this voice waits longer: a cold model load can take a few seconds.
    public static let patientFallBackSec = 15.0
    public static func shouldFallBack(waited: Double, hasAudio: Bool, failed: Bool) -> Bool {
        !hasAudio && (failed || waited >= fallBackSec)
    }

    /// While the model loads (the first time after an update or a restart is slow) a line never gets the Apple voice on time; this is the longest it waits.
    public static let firstLoadCapSec = 90.0
    /// A line's own wait (2 s, a Settings sample 15 s) is over: only then may a newer line drop it while the model loads.
    public static func windowPassed(age: Double, patient: Bool) -> Bool { age > (patient ? patientFallBackSec : fallBackSec) }
    public enum CoverStep: Equatable { case none, cover, wait(Double) }
    /// What to do about a line with no sound yet. The normal window restarts when a load ends (`sinceLoadEnded`, nil if none ended since the line was asked).
    public static func coverStep(loading: Bool, sinceAsked: Double, sinceLoadEnded: Double?, hasAudio: Bool, patient: Bool) -> CoverStep {
        if hasAudio { return .none }
        if loading { return sinceAsked >= firstLoadCapSec ? .cover : .wait(1) }
        let left = (patient ? patientFallBackSec : fallBackSec) - (sinceLoadEnded ?? sinceAsked)
        return left <= 0 ? .cover : .wait(left)
    }

    /// A copied folder is usable only when every expected file is there at its full size.
    public static func isCompleteCopy(expected: [String: Int], found: [String: Int]) -> Bool {
        expected.allSatisfy { found[$0.key] == $0.value }
    }

    /// The samples of a 16-bit mono PCM WAV, -1...1. Walks the chunks to `data` (the header is not always 44 bytes); [] for anything unreadable.
    public static func pcm16Samples(wav: Data) -> [Float] {
        let b = [UInt8](wav)
        func u32(_ at: Int) -> Int { Int(b[at]) | Int(b[at + 1]) << 8 | Int(b[at + 2]) << 16 | Int(b[at + 3]) << 24 }
        guard b.count >= 12, b[0..<4].elementsEqual("RIFF".utf8), b[8..<12].elementsEqual("WAVE".utf8) else { return [] }
        var at = 12
        while at + 8 <= b.count {
            let size = u32(at + 4)
            if b[at..<at + 4].elementsEqual("data".utf8) {
                let end = min(at + 8 + size, b.count)
                return stride(from: at + 8, to: end - 1, by: 2).map { Float(Int16(bitPattern: UInt16(b[$0]) | UInt16(b[$0 + 1]) << 8)) / 32768 }
            }
            at += 8 + size + (size & 1) // chunks are padded to an even size
        }
        return []
    }

    /// RMS per window (the last partial one too), lifted so the loudest window sits at 0.9 (at most 8x), 2 decimals.
    public static func loudness(_ samples: [Float], rate: Int, windowMs: Int = 50) -> [Double] {
        let n = max(rate * windowMs / 1000, 1)
        let rms = stride(from: 0, to: samples.count, by: n).map { i -> Double in
            let w = samples[i..<min(i + n, samples.count)]
            return (w.reduce(0.0) { $0 + Double($1) * Double($1) } / Double(w.count)).squareRoot()
        }
        let peak = rms.max() ?? 0
        let gain = peak > 0 ? min(0.9 / peak, 8) : 0
        return rms.map { (min(1, $0 * gain) * 100).rounded() / 100 }
    }
}
