import XCTest

/**
 * Stepping back to the last logged set of an exercise from RestView or ExerciseDonePanel without
 * editing it must still let the lifter leave via Next set or when the rest timer runs out.
 * Run by .github/workflows/ios.yml (ios/ci/add-watch-ui-tests.rb).
 */
final class FixLastSetUITests: XCTestCase {
    let app = XCUIApplication()

    override func setUp() {
        continueAfterFailure = false
    }

    private func launch(_ args: String...) {
        app.launchArguments = ["-OpenGymWatchDemo"] + args
        app.launch()
    }

    private func assertGone(_ element: XCUIElement, timeout: TimeInterval = 10, _ message: String) {
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: timeout), .completed, message)
    }

    func testNextArrowExitsLastSetInspectionBackToRest() {
        launch("-OpenGymWatchScreen", "rest-last")
        let back = app.buttons["Back"].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 15), "the rest Back button did not show up")
        back.tap()

        let save = app.buttons["Save"].firstMatch
        XCTAssertTrue(save.waitForExistence(timeout: 5), "fix mode did not open")
        XCTAssertFalse(save.isEnabled, "Save was enabled without edits")

        let next = app.buttons["Next set"].firstMatch
        XCTAssertTrue(next.waitForExistence(timeout: 5), "Next set button did not show up")
        XCTAssertTrue(next.isEnabled, "Next set was disabled on the last set in fix mode")
        next.tap()

        assertGone(save, "fix mode stayed open after tapping Next set")
        XCTAssertTrue(app.buttons["Skip"].firstMatch.waitForExistence(timeout: 5), "the rest screen did not come back")
    }

    func testRestEndingClearsLastSetInspectionToNextExercise() {
        launch("-OpenGymWatchScreen", "rest-last", "-OpenGymWatchRestSeconds", "8")
        let back = app.buttons["Back"].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 15), "the rest Back button did not show up")
        back.tap()

        let save = app.buttons["Save"].firstMatch
        XCTAssertTrue(save.waitForExistence(timeout: 5), "fix mode did not open")

        assertGone(save, timeout: 20, "rest ended but fix mode stayed stuck")
        XCTAssertTrue(app.buttons["Start hold"].firstMatch.waitForExistence(timeout: 10), "the next exercise did not come up")
    }

    func testNextArrowExitsLastSetInspectionBackToExerciseDone() {
        launch("-OpenGymWatchScreen", "done")
        let prev = app.buttons["Previous set"].firstMatch
        XCTAssertTrue(prev.waitForExistence(timeout: 15), "ExerciseDonePanel Previous set button did not show up")
        prev.tap()

        let save = app.buttons["Save"].firstMatch
        XCTAssertTrue(save.waitForExistence(timeout: 5), "fix mode did not open")
        XCTAssertFalse(save.isEnabled, "Save was enabled without edits")

        let next = app.buttons["Next set"].firstMatch
        XCTAssertTrue(next.isEnabled, "Next set was disabled on the last set in fix mode")
        next.tap()

        assertGone(save, "fix mode stayed open after tapping Next set")
        XCTAssertTrue(app.buttons["Overview"].firstMatch.waitForExistence(timeout: 5), "ExerciseDonePanel did not come back")
    }
}
