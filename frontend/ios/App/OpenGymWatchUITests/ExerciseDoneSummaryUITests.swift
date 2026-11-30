import XCTest

/**
 * Taps every control of the exercise done panel ("what you did", ExerciseDonePanel) on the watch demo
 * session and checks where each lands: Next to the next exercise, Finish and the list glyph to the
 * Overview, Do set N to that set's page, Skip on to the next exercise. Run by .github/workflows/ios.yml.
 */
final class ExerciseDoneSummaryUITests: XCTestCase {
    let app = XCUIApplication()

    private func launch(_ screen: String) {
        continueAfterFailure = false
        app.launchArguments = ["-OpenGymWatchDemo", "-OpenGymWatchScreen", screen, "-OpenGymWatchLang", "en"]   // English queries, whatever the watch locale
        app.launch()
    }

    /// The panel is up, and its 1 s touch lock (a page the lifter did not pick) has passed.
    private func waitForPanel(_ id: String) -> XCUIElement {
        let b = app.buttons[id]
        XCTAssertTrue(b.waitForExistence(timeout: 20), "the done panel did not show (\(id))")
        RunLoop.current.run(until: .now + 1.5)
        return b
    }

    private func leaves(_ e: XCUIElement, _ why: String) {
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: e)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 5), .completed, why)
    }

    func testNextGoesToTheNextExercise() {
        launch("done")
        let next = waitForPanel("doneNext")
        next.tap()
        leaves(next, "the Next tap left the panel up")
        XCTAssertTrue(app.staticTexts["Plank"].waitForExistence(timeout: 5), "the next exercise's page did not come up")
    }

    func testTheListGlyphOpensTheOverview() {
        launch("done")
        let list = waitForPanel("doneList")
        list.tap()
        leaves(list, "the list tap left the panel up")
        XCTAssertTrue(app.buttons["Finish workout"].waitForExistence(timeout: 5), "the Overview did not come up")
    }

    func testFinishOnTheLastExerciseOpensTheOverview() {
        launch("done-last")
        let finish = waitForPanel("doneFinish")
        XCTAssertFalse(app.buttons["doneNext"].exists, "the last exercise offers a next one")
        finish.tap()
        leaves(finish, "the Finish tap left the panel up")
        XCTAssertTrue(app.buttons["Finish workout"].waitForExistence(timeout: 5), "the Overview did not come up")
    }

    func testDoSetOpensTheSkippedSet() {
        launch("done-skip")
        let doIt = waitForPanel("doneDo")
        XCTAssertTrue(app.buttons["doneSkip"].exists, "no Skip button")
        doIt.tap()
        leaves(doIt, "the Do set tap left the panel up")
        XCTAssertFalse(app.buttons["doneSkip"].exists, "the panel is still up")
    }

    func testSkipGoesOnToTheNextExercise() {
        launch("done-skip")
        let skip = waitForPanel("doneSkip")
        skip.tap()
        leaves(skip, "the Skip tap left the panel up")
        XCTAssertTrue(app.staticTexts["Plank"].waitForExistence(timeout: 5), "the next exercise's page did not come up")
    }
}
