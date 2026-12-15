import XCTest

/**
 * The last set of the workout has no rest after it, so its effort is rated on the done panel
 * (-OpenGymWatchScreen lastset): tap a RIR chip, the rating shows, and Finish workout is still there.
 * With the effort setting off (-OpenGymWatchNoEffort) there are no chips. Run by
 * .github/workflows/ios.yml, which adds this target for the run only (ios/ci/add-watch-ui-tests.rb).
 */
final class LastSetEffortUITests: XCTestCase {
    let app = XCUIApplication()

    private func launch(_ extra: [String] = []) {
        continueAfterFailure = false
        app.launchArguments = ["-OpenGymWatchDemo", "-OpenGymWatchScreen", "lastset"] + extra
        app.launch()
    }

    func testTappingAChipRatesTheLastSet() {
        launch()
        let chip = app.buttons["RIR 2"]
        XCTAssertTrue(chip.waitForExistence(timeout: 20), "no RIR chip on the done panel")
        XCTAssertTrue(app.buttons["Finish workout"].exists, "no Finish workout button")
        chip.tap()
        let rated = app.buttons["Effort"]
        XCTAssertTrue(rated.waitForExistence(timeout: 5), "the rating did not show")
        XCTAssertEqual(rated.value as? String, "RIR 2", "the stored rating is not RIR 2")
        XCTAssertTrue(app.buttons["Finish workout"].exists, "Finish workout went away after rating")
        app.buttons["Finish workout"].tap()
        XCTAssertTrue(app.buttons["Discard workout"].waitForExistence(timeout: 5), "the Overview page did not come up")
    }

    func testNoChipsWhenEffortIsOff() {
        launch(["-OpenGymWatchNoEffort"])
        XCTAssertTrue(app.buttons["Finish workout"].waitForExistence(timeout: 20), "the done panel did not show")
        XCTAssertFalse(app.buttons["RIR 2"].exists, "chips showed with the effort setting off")
    }
}
