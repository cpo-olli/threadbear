import XCTest

/// The Inbox's list and the bar over its end, with real scrolls and taps, on
/// the sample threads. Run by ios/scripts/ui-tests.sh.
final class InboxTests: XCTestCase {
    @MainActor private lazy var app = XCUIApplication()

    @MainActor private func open(_ args: String...) {
        app.launchArguments = ["-ThreadbearFake", "-ThreadbearManyThreads", "-ThreadbearTaskWorkspace", "-foldedSections", "(archived)"] + args
        app.launch()
        XCTAssertTrue(app.buttons["New"].firstMatch.waitForExistence(timeout: 20))
    }

    @MainActor private var archived: XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Archived'")).firstMatch
    }

    /// Scrolled as far as it goes, the last heading is clear of the bar.
    @MainActor private func checkTheEndIsClear(_ when: String, scrolling: Bool = true, line: UInt = #line) {
        if scrolling { for _ in 0..<5 { app.swipeUp(velocity: .fast) } }
        Thread.sleep(forTimeInterval: 1.5)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = when
        shot.lifetime = .keepAlways
        add(shot)
        XCTAssertTrue(archived.exists, when, line: line)
        XCTAssertLessThanOrEqual(archived.frame.maxY, app.buttons["New"].firstMatch.frame.minY, when, line: line)
    }

    /// Archived is the last thing in the list, and Mike couldn't get to it: it
    /// stopped under the bar (29 Dec 2026).
    @MainActor func testTheEndOfTheListIsClearOfTheBar() {
        open()
        checkTheEndIsClear("launched")
        // Still there after a thread's been open over it.
        app.buttons.matching(NSPredicate(format: "label CONTAINS 'Translate the help pages,'")).firstMatch.tap()
        XCTAssertTrue(app.textViews.firstMatch.waitForExistence(timeout: 10))
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(app.buttons["New"].firstMatch.waitForExistence(timeout: 5))
        checkTheEndIsClear("back from a thread", scrolling: false)
        // And while he's searching.
        app.searchFields.firstMatch.tap()
        app.buttons["Cancel search"].firstMatch.tap()
        XCTAssertTrue(app.buttons["New"].firstMatch.waitForExistence(timeout: 5))
        checkTheEndIsClear("back from a search")
        archived.tap()
        app.swipeUp()
        Thread.sleep(forTimeInterval: 1.5)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "archived open"
        shot.lifetime = .keepAlways
        add(shot)
        let last = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Rename the settings screen'")).firstMatch
        XCTAssertTrue(last.isHittable)
        XCTAssertLessThanOrEqual(last.frame.maxY, app.buttons["New"].firstMatch.frame.minY)
    }
}
