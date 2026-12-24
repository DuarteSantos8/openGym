import XCTest
@testable import WatchCore

/// Numbers as the phone prints them in the app's language, and nothing but the screen changed by it.
final class NumberTextTests: XCTestCase {
    func testTheSignFollowsTheAppsLanguage() {
        XCTAssertEqual(NumberText.mark(lang: "de", sent: nil, system: "."), ",")
        XCTAssertEqual(NumberText.mark(lang: "pt-BR", sent: nil, system: "."), ",")
        XCTAssertEqual(NumberText.mark(lang: "en", sent: nil, system: ","), ".", "an English app on a German watch")
        XCTAssertEqual(NumberText.mark(lang: "ar", sent: nil, system: "٫"), ".", "as the phone: Latin digits and a point")
        XCTAssertEqual(NumberText.mark(lang: "de", sent: ".", system: ","), ".", "Swiss German")
        XCTAssertEqual(NumberText.mark(lang: "de", sent: "x", system: nil), ",", "junk is no sign")
        XCTAssertEqual(NumberText.mark(lang: nil, sent: nil, system: ","), ",", "no phone yet: the watch's own")
        XCTAssertEqual(NumberText.mark(lang: "", sent: nil, system: "٫"), ".")
        XCTAssertEqual(NumberText.mark(lang: nil, sent: nil, system: nil), ".")
    }

    func testANumberKeepsTheDecimalsItHas() {
        XCTAssertEqual(NumberText.string(62.5, mark: ","), "62,5")
        XCTAssertEqual(NumberText.string(62.25, mark: ","), "62,25")
        XCTAssertEqual(NumberText.string(62.25, mark: "."), "62.25")
        XCTAssertEqual(NumberText.string(60, mark: ","), "60")
        XCTAssertEqual(NumberText.string(1200, mark: ","), "1200", "no thousands sign in a box")
        XCTAssertEqual(NumberText.string(62.999999, mark: ","), "63")
        XCTAssertEqual(NumberText.string(3.2000000000000002, mark: ",", places: 1), "3,2")
        XCTAssertEqual(NumberText.string(4, mark: ",", places: 1), "4")
        XCTAssertEqual(NumberText.string(.nan, mark: ","), "0")
        XCTAssertEqual(NumberText.string(1e20, mark: ","), String(Int.max), "a typo on the phone never traps")
        XCTAssertEqual(NumberText.tenths(81, mark: ","), "81,0")
        XCTAssertEqual(NumberText.tenths(8.25, mark: ","), "8,3", "a mean of 8 and 8.5 rounds up, as before")
        XCTAssertEqual(NumberText.tenths(81.4, mark: "."), "81.4")
        XCTAssertEqual(Effort.chipLabel("rpe", 8.5, mark: ","), "8,5")
        XCTAssertEqual(Effort.chipLabel("rpe", 8.5), "8.5")
    }

    /// The comma is on the key and in the display alone: the pad types, holds and reads a point.
    func testTheKeypadShowsACommaAndReadsAPoint() {
        var pad = Keypad(decimals: 2)
        for k in ["6", "2", ".", "2", "5"] { pad.press(k) }
        XCTAssertEqual(NumberText.shown(pad.text, mark: ","), "62,25")
        XCTAssertEqual(pad.text, "62.25")
        XCTAssertEqual(pad.value, 62.25)
        pad.back(); pad.back()
        XCTAssertEqual(NumberText.shown(pad.text, mark: ","), "62,")
        XCTAssertEqual(NumberText.shown(".", mark: ","), ",", "the key")
        XCTAssertEqual(NumberText.shown("7", mark: ","), "7")
    }

    func testTheSentSignIsOptional() throws {
        let old = try JSONDecoder().decode(WatchSettings.self, from: Data(#"{"lang":"de"}"#.utf8))
        XCTAssertNil(old.dec)
        let swiss = try JSONDecoder().decode(WatchSettings.self, from: Data(#"{"lang":"de","dec":"."}"#.utf8))
        XCTAssertEqual(swiss.dec, ".")
    }
}
