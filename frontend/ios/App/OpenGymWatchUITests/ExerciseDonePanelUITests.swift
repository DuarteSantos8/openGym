import XCTest

/**
 * Taps the exercise done panel in the watch demo session (-OpenGymWatchScreen done): the centred
 * Overview pill opens the Overview, and ‹ goes back to the exercise's sets. Run by
 * .github/workflows/ios.yml, which adds this target for the run only (ios/ci/add-watch-ui-tests.rb).
 */
final class ExerciseDonePanelUITests: XCTestCase {
    let app = XCUIApplication()

    override func setUp() {
        continueAfterFailure = false
        app.launchArguments = ["-OpenGymWatchDemo", "-OpenGymWatchScreen", "done", "-OpenGymWatchLang", "en"]   // English queries, whatever the watch locale
        app.launch()
    }

    func testOverviewPillOpensTheOverview() {
        let status = app.staticTexts["All sets done"]
        XCTAssertTrue(status.waitForExistence(timeout: 20), "the done panel did not show")
        let pill = app.buttons["Overview"]
        XCTAssertTrue(pill.exists, "no Overview button")
        pill.tap()
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: status)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 5), .completed, "the Overview tap left the panel up")
        XCTAssertTrue(app.buttons["Finish workout"].waitForExistence(timeout: 5), "the Overview page did not come up")
    }

    func testBackArrowLeavesThePanel() {
        let status = app.staticTexts["All sets done"]
        XCTAssertTrue(status.waitForExistence(timeout: 20), "the done panel did not show")
        let back = app.buttons["Previous set"]
        XCTAssertTrue(back.isEnabled, "the back arrow is disabled")
        back.tap()
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: status)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 5), .completed, "the back arrow left the panel up")
    }
}
