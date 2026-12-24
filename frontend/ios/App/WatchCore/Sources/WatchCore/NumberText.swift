import Foundation

/// A weight or a rep count as the watch prints it: the phone's own rule (lib/format.ts dateLocale,
/// lib/number-input.js), in the app's language and not the watch's. Latin digits, no thousands sign,
/// "62,5" in German and "62.5" in English. For the screen only: what is stored or sent stays a number.
enum NumberText {
    /// The app's languages whose decimal sign is a comma. frontend/src/lib/watch-numbers.test.js holds
    /// this list, Wear OS's and Zepp's against the phone's Intl locales.
    static let commaLangs: Set<String> = [
        "de", "es", "fr", "it", "pt", "pt-BR", "ca", "pl", "tr", "ru", "uk", "hu", "sv", "cs", "lt", "id", "vi", "da", "fi",
    ]

    /// The decimal sign. `sent`: the phone's own word on it (Swiss German is "de" to the watch, but writes
    /// a point); `system`: the watch's sign, for as long as no phone has said its language.
    static func mark(lang: String?, sent: String?, system: String?) -> String {
        if let sent = sent, sent == "," || sent == "." { return sent }
        guard let lang = lang, !lang.isEmpty else { return system == "," ? "," : "." }
        return commaLangs.contains(lang) ? "," : "."
    }

    /// 62.25 → "62,25", 62.5 → "62,5", 60 → "60", with at most `places` decimals (1 or 2).
    static func string(_ v: Double, mark: String, places: Int = 2) -> String {
        let p: Double = places == 1 ? 10 : 100
        let r = (SafeNum.finite(v, or: 0) * p).rounded() / p
        // SafeNum: a weight of 1e20 (a typo on the phone) would trap Int(v).
        if r.rounded() == r { return String(SafeNum.int(r)) }
        var s = String(format: places == 1 ? "%.1f" : "%.2f", r)
        if s.hasSuffix("0") { s.removeLast() }
        return shown(s, mark: mark)
    }

    /// Always one decimal: "81,0" (the weigh-in, the mean effort).
    static func tenths(_ v: Double, mark: String) -> String {
        shown(String(format: "%.1f", (SafeNum.finite(v, or: 0) * 10).rounded() / 10), mark: mark)
    }

    /// A number written with a point (the keypad's text, "62.") with the language's sign in it.
    static func shown(_ text: String, mark: String) -> String {
        mark == "." ? text : text.replacingOccurrences(of: ".", with: mark)
    }
}
