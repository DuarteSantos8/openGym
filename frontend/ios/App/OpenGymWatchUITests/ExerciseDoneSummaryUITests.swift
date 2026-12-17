import XCTest

/**
 * Taps every control of the exercise done panel ("what you did", ExerciseDonePanel) on the watch demo
 * session and checks where each lands: Next to the next exercise, Finish and the list glyph to the
 * Overview, Do set N to that set's page, Skip on to the next exercise, and the result (the number and
 * the bars) to the last set, open to be corrected. Run by .github/workflows/ios.yml.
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
        XCTAssertTrue(setUp(4), "the skipped set 4 is not the one up")
    }

    /// The set page says which set it is on, in the pill beside the clock ("Set 4 of 4").
    private func setUp(_ n: Int) -> Bool {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Set \(n) of 4")).firstMatch.waitForExistence(timeout: 5)
    }

    func testTheResultOpensTheLastSetToCorrectIt() {
        launch("done")
        let result = waitForPanel("doneBack")
        XCTAssertGreaterThanOrEqual(result.frame.height, 44, "the result is a target under 44 pt")
        result.tap()
        leaves(result, "the tap on the result left the panel up")
        XCTAssertFalse(app.buttons["doneNext"].exists, "the panel is still up")
        XCTAssertTrue(setUp(4), "the last set did not open")
    }

    func testSkipGoesOnToTheNextExercise() {
        launch("done-skip")
        let skip = waitForPanel("doneSkip")
        skip.tap()
        leaves(skip, "the Skip tap left the panel up")
        XCTAssertTrue(app.staticTexts["Plank"].waitForExistence(timeout: 5), "the next exercise's page did not come up")
    }
}
