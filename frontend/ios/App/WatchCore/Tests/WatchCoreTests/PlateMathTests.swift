import XCTest
@testable import WatchCore

final class PlateMathTests: XCTestCase {
    func testStandardKgBarbell() {
        XCTAssertEqual(PlateMath.breakdown(total: 100, bar: 20, single: false, unit: "kg", inventory: nil), [25, 15])
        XCTAssertEqual(PlateMath.label(total: 100, bar: 20, single: false, unit: "kg", inventory: nil), "25 + 15 / side")
    }

    func testStandardLbBarbell() {
        XCTAssertEqual(PlateMath.breakdown(total: 225, bar: 45, single: false, unit: "lb", inventory: nil), [45, 45])
        XCTAssertEqual(PlateMath.label(total: 225, bar: 45, single: false, unit: "lb", inventory: nil), "45 + 45 / side")
    }

    func testCustomHomeGymInventoryRespectsPairCount() {
        let home = [PlateCount(w: 20, n: 1), PlateCount(w: 15, n: 1), PlateCount(w: 5, n: 2)]
        XCTAssertEqual(PlateMath.breakdown(total: 100, bar: 20, single: false, unit: "kg", inventory: home), [20, 15, 5])
    }

    func testSingleStackUsesBothPlatesOfPair() {
        let home = [PlateCount(w: 20, n: 1)]
        XCTAssertEqual(PlateMath.breakdown(total: 40, bar: 0, single: true, unit: "kg", inventory: home), [20, 20])
        XCTAssertEqual(PlateMath.label(total: 40, bar: 0, single: true, unit: "kg", inventory: home), "20 + 20")
    }

    func testWeightAtOrBelowBarReturnsEmpty() {
        XCTAssertEqual(PlateMath.breakdown(total: 20, bar: 20, single: false, unit: "kg", inventory: nil), [])
        XCTAssertNil(PlateMath.label(total: 15, bar: 20, single: false, unit: "kg", inventory: nil))
    }

    func testEmptyInventoryReturnsEmptyInsteadOfDefaultRack() {
        XCTAssertEqual(PlateMath.breakdown(total: 100, bar: 20, single: false, unit: "kg", inventory: []), [])
        XCTAssertNil(PlateMath.label(total: 100, bar: 20, single: false, unit: "kg", inventory: []))
    }

    func testDPFallbackSolvesNonGreedyRack() {
        // Greedy would pick 35 leaving 15 (unreachable); DP picks 25 + 25 = 50/side.
        let rack = [PlateCount(w: 35, n: 1), PlateCount(w: 25, n: 2)]
        XCTAssertEqual(PlateMath.breakdown(total: 145, bar: 45, single: false, unit: "lb", inventory: rack), [25, 25])
    }

    func testFractionalKgAndNoOverloadRounding() {
        XCTAssertEqual(PlateMath.breakdown(total: 62.5, bar: 20, single: false, unit: "kg", inventory: nil), [20, 1.25])
        XCTAssertEqual(PlateMath.label(total: 62.5, bar: 20, single: false, unit: "kg", inventory: nil), "20 + 1.25 / side")
        // 2.499 per side must NOT overload to 2.5
        let only25 = [PlateCount(w: 2.5, n: 2)]
        XCTAssertEqual(PlateMath.breakdown(total: 24.998, bar: 20, single: false, unit: "kg", inventory: only25), [])
    }
}
