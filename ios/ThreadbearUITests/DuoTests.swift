import XCTest

/// The list beside the open thread on an iPhone Duo that's open, and folding
/// and unfolding it (issue 194), on the sample threads. Run by
/// ios/scripts/ui-tests.sh, which gives these an iPhone Duo of their own.
final class DuoTests: XCTestCase {
    @MainActor private lazy var app = XCUIApplication()

    /// Launched open, as its first screen, unless `folded`.
    @MainActor private func open(folded: Bool = false, _ args: String...) throws {
        continueAfterFailure = false
        guard let hinge = XCUIDevice.shared.hinge else { throw XCTSkip("These need an iPhone Duo") }
        XCUIDevice.shared.orientation = .portrait
        hinge.angle = folded ? 0 : .pi
        app.launchArguments = ["-ThreadbearFake"] + args
        app.launch()
        waitForLayout(folded: folded)
    }

    @MainActor private func fold() {
        XCUIDevice.shared.hinge?.angle = 0
        waitForLayout(folded: true)
    }

    @MainActor private func unfold() {
        XCUIDevice.shared.hinge?.angle = .pi
        waitForLayout(folded: false)
    }

    @MainActor private func waitForLayout(folded: Bool) {
        let done = expectation(for: NSPredicate { [app] _, _ in
            MainActor.assumeIsolated { (min(app.frame.width, app.frame.height) < 600) == folded }
        }, evaluatedWith: nil)
        wait(for: [done], timeout: 20)
        // The displays swap over, then the layout settles.
        Thread.sleep(forTimeInterval: 1.5)
    }

    /// A thread's row, which says more after its title, unlike its page's title.
    @MainActor private func row(_ title: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label CONTAINS %@", title + ",")).firstMatch
    }
    /// A slow drag up or down the window, of which the app's own frame is no
    /// guide: it says it's upright when it isn't.
    @MainActor private func drag(x: Double, from: Double, to: Double) {
        let window = app.windows.firstMatch
        window.coordinate(withNormalizedOffset: CGVector(dx: x, dy: from))
            .press(forDuration: 0.05, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: x, dy: to)),
                   withVelocity: 600, thenHoldForDuration: 0.1)
    }
    @MainActor private func text(_ words: String) -> XCUIElement { app.staticTexts[words].firstMatch }
    @MainActor private func says(_ words: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    }
    @MainActor private var box: XCUIElement { app.textViews.firstMatch }
    @MainActor private var typed: String { box.value as? String ?? "" }

    /// The box on show says it, once it's up.
    @MainActor private func boxSays(_ words: String) -> Bool {
        app.textViews.matching(NSPredicate(format: "value == %@", words)).firstMatch.waitForExistence(timeout: 5)
    }
    /// From the list beside it.
    @MainActor private func choose(_ title: String, line: UInt = #line) {
        XCTAssertTrue(row(title).waitForExistence(timeout: 20), line: line)
        row(title).tap()
        XCTAssertTrue(row(title).wait(for: \.isSelected, toEqual: true, timeout: 10), line: line)
        XCTAssertTrue(box.waitForExistence(timeout: 10), line: line)
    }
    @MainActor private func type(_ words: String) {
        box.tap()
        box.typeText(words)
    }
    /// Said for a few seconds, whatever's on show.
    @MainActor private func waitForItNotToGo() {
        let failed = says("Couldn't send that.")
        XCTAssertTrue(failed.waitForExistence(timeout: 60))
    }

    @MainActor private func shoot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private let datePicker = "Date picker on small screens"
    private let flags = "Tidy up old feature flags"
    private let nightly = "Watch the nightly build"

    @MainActor func testChoosingInTheListSwapsTheThreadBesideIt() throws {
        try open()
        XCTAssertTrue(text("No thread open").waitForExistence(timeout: 20))
        shoot("none-open")
        row(datePicker).tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertFalse(text("No thread open").exists)
        XCTAssertFalse(app.buttons["Back"].exists, "Nothing's under it to go back to")
        shoot("beside")
        let place = row(flags).frame
        row(flags).tap()
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertFalse(row(datePicker).isSelected)
        XCTAssertEqual(row(flags).frame.minY, place.minY, accuracy: 1)
        XCTAssertTrue(row(datePicker).isHittable)
        // Nor does a swipe back leave it.
        let window = app.windows.firstMatch
        window.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.5))
            .press(forDuration: 0.02, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5)))
        Thread.sleep(forTimeInterval: 1)
        XCTAssertTrue(row(flags).isSelected)
    }

    @MainActor func testFoldingKeepsWhatsBeingTyped() throws {
        try open()
        row(datePicker).tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        box.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        shoot("typing-open")
        box.typeText("Half a ")
        fold()
        shoot("typing-folded")
        XCTAssertEqual(typed, "Half a ")
        XCTAssertFalse(row(flags).isHittable, "The thread's over the list")
        app.typeText("sentence")
        XCTAssertEqual(typed, "Half a sentence")
        unfold()
        XCTAssertEqual(typed, "Half a sentence")
        XCTAssertTrue(row(datePicker).isSelected)
        app.typeText(", finished")
        XCTAssertEqual(typed, "Half a sentence, finished")
        XCTAssertFalse(text("Half a sentence").exists, "Nothing was sent")
    }

    @MainActor func testChoosingAnotherKeepsWhatsTyped() throws {
        try open()
        row(datePicker).tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        box.tap()
        box.typeText("Not sent yet")
        row(flags).tap()
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertNotEqual(typed, "Not sent yet")
        row(datePicker).tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertTrue(app.textViews.matching(NSPredicate(format: "value == 'Not sent yet'")).firstMatch.waitForExistence(timeout: 5))
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(says("Not sent yet").waitForExistence(timeout: 10))
        row(flags).tap()
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 5))
        row(datePicker).tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        Thread.sleep(forTimeInterval: 1)
        XCTAssertNotEqual(typed, "Not sent yet", "Sent, so not there to be sent again")
    }

    /// Reading back through a long one, the same step stays on screen.
    @MainActor func testFoldingKeepsThePlaceInAThread() throws {
        try open("-ThreadbearLong", "-ThreadbearOpen", "long")
        XCTAssertTrue(box.waitForExistence(timeout: 20))
        for _ in 0..<3 { drag(x: 0.65, from: 0.3, to: 0.7) }
        XCTAssertFalse(app.buttons["Archive"].firstMatch.isHittable, "The end of it is off the screen")
        let steps = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Step '"))
        let reading = try XCTUnwrap(steps.allElementsBoundByIndex.first { $0.isHittable && $0.frame.minY > 90 })
        let step = text(reading.label), was = step.frame.minY
        shoot("reading-open")
        fold()
        shoot("reading-folded")
        XCTAssertTrue(step.isHittable)
        XCTAssertEqual(step.frame.minY, was, accuracy: 120)
        unfold()
        XCTAssertTrue(step.isHittable)
        XCTAssertEqual(step.frame.minY, was, accuracy: 60)
    }

    @MainActor func testFoldingAtTheEndStaysThere() throws {
        try open(folded: true, "-ThreadbearLong", "-ThreadbearOpen", "long")
        XCTAssertTrue(app.buttons["Archive"].firstMatch.waitForExistence(timeout: 20))
        unfold()
        XCTAssertTrue(app.buttons["Archive"].firstMatch.isHittable, "The done card is the end of it")
        fold()
        XCTAssertTrue(app.buttons["Archive"].firstMatch.isHittable)
    }

    @MainActor func testASheetStaysUpWithWhatsInIt() throws {
        try open()
        XCTAssertTrue(row(datePicker).waitForExistence(timeout: 20))
        app.buttons["New"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Start"].firstMatch.waitForExistence(timeout: 10))
        box.tap()
        box.typeText("A new one")
        fold()
        shoot("sheet-folded")
        XCTAssertEqual(typed, "A new one")
        unfold()
        shoot("sheet-open")
        XCTAssertEqual(typed, "A new one")
        app.buttons["Start"].firstMatch.tap()
        // It opens beside the list, over nothing.
        XCTAssertTrue(app.buttons["Start"].firstMatch.waitForNonExistence(timeout: 10))
        XCTAssertTrue(text("No thread open").waitForNonExistence(timeout: 15))
        XCTAssertTrue(row("A new one").wait(for: \.isSelected, toEqual: true, timeout: 10))
    }

    /// The turn goes on, and its end shows, however often it's folded meanwhile.
    @MainActor func testFoldingMidTurn() throws {
        try open("-ThreadbearFinishSoon", "-ThreadbearOpen", "a5")
        XCTAssertTrue(app.buttons["Stop"].firstMatch.waitForExistence(timeout: 20))
        fold()
        XCTAssertTrue(app.buttons["Stop"].firstMatch.exists)
        unfold()
        XCTAssertTrue(app.buttons["Stop"].firstMatch.waitForNonExistence(timeout: 30))
        XCTAssertTrue(box.exists)
        shoot("turn-finished")
    }

    @MainActor func testArchivingTheOpenOneFromTheListClosesIt() throws {
        try open()
        row(flags).tap()
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 10))
        row(flags).swipeLeft()
        app.buttons["Archive"].firstMatch.tap()
        XCTAssertTrue(text("No thread open").waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Undo"].firstMatch.waitForExistence(timeout: 5))
        shoot("archived")
        // Another one put away leaves the open one be.
        row(datePicker).tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        row("Where should the settings live?").swipeLeft()
        app.buttons["Archive"].firstMatch.tap()
        XCTAssertTrue(row("Where should the settings live?").waitForNonExistence(timeout: 5))
        XCTAssertTrue(row(datePicker).isSelected)
        XCTAssertTrue(box.exists)
    }

    @MainActor func testHibernatingTheOpenOneFromTheListClosesIt() throws {
        try open()
        row(flags).tap()
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 10))
        row(flags).swipeRight()
        app.buttons["Hibernate"].firstMatch.tap()
        app.buttons["1 hour"].firstMatch.tap()
        XCTAssertTrue(text("No thread open").waitForExistence(timeout: 5))
        XCTAssertTrue(row(flags).waitForNonExistence(timeout: 5))
    }

    @MainActor func testArchivingFromTheThreadClosesIt() throws {
        try open("-ThreadbearOpen", "a4")
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 20))
        // The done card's own button, on the right.
        let archive = app.buttons.matching(identifier: "Archive").allElementsBoundByIndex.first { $0.isHittable && $0.frame.minX > 360 }
        try XCTUnwrap(archive).tap()
        XCTAssertTrue(text("No thread open").waitForExistence(timeout: 5))
        XCTAssertTrue(row(flags).waitForNonExistence(timeout: 5))
    }

    /// Tasks goes over the open thread, and Back comes back to it as it was.
    @MainActor func testAPageGoesOverTheThreadAndBack() throws {
        try open("-ThreadbearTaskWorkspace")
        row(datePicker).tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        box.tap()
        box.typeText("Still here")
        app.buttons["Tasks"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Back"].firstMatch.waitForExistence(timeout: 10))
        shoot("tasks-beside")
        XCTAssertFalse(row(datePicker).isSelected)
        fold()
        shoot("tasks-folded")
        unfold()
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertEqual(typed, "Still here")
        // And with the page up, choosing a thread puts the page away.
        app.buttons["Tasks"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Back"].firstMatch.waitForExistence(timeout: 10))
        row(flags).tap()
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertTrue(app.buttons["Back"].firstMatch.waitForNonExistence(timeout: 5))
        XCTAssertTrue(box.isHittable)
        shoot("chosen-over-tasks")
    }

    /// One opened folded, over the list, is on the right unfolded, and choosing
    /// a thread puts it away too.
    @MainActor func testAPageOpenedFoldedGoesBesideTheList() throws {
        try open(folded: true, "-ThreadbearTaskWorkspace")
        XCTAssertTrue(row(datePicker).waitForExistence(timeout: 20))
        app.buttons["Tasks"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Back"].firstMatch.waitForExistence(timeout: 10))
        unfold()
        shoot("tasks-unfolded")
        XCTAssertTrue(app.buttons["Back"].firstMatch.exists)
        row(datePicker).tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertTrue(app.buttons["Back"].firstMatch.waitForNonExistence(timeout: 5))
        XCTAssertTrue(box.isHittable)
    }

    @MainActor func testTheListKeepsItsPlace() throws {
        try open("-ThreadbearManyThreads")
        let threads = app.buttons.matching(NSPredicate(format: "label CONTAINS 'ago' OR label CONTAINS ','"))
        XCTAssertTrue(threads.firstMatch.waitForExistence(timeout: 20))
        XCTAssertTrue(row(datePicker).waitForExistence(timeout: 20))
        for _ in 0..<2 { drag(x: 0.2, from: 0.75, to: 0.3) }
        XCTAssertFalse(row(datePicker).exists && row(datePicker).isHittable, "It's off the top")
        let seen = try XCTUnwrap(threads.allElementsBoundByIndex.first { $0.isHittable && $0.frame.minY > 200 && $0.frame.maxX < 360 })
        let label = seen.label, was = seen.frame.minY, one = app.buttons[label].firstMatch
        one.tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        XCTAssertEqual(one.frame.minY, was, accuracy: 1)
        shoot("list-scrolled")
        fold()
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(one.waitForExistence(timeout: 5))
        XCTAssertTrue(one.isHittable)
        shoot("list-scrolled-folded")
        unfold()
        XCTAssertTrue(one.isHittable)
    }

    /// A search result opens beside the results, at its message, and another
    /// tap on it goes back to the message.
    @MainActor func testASearchOpensBesideItsResults() throws {
        try open("-ThreadbearHarbour", "-ThreadbearSearch", "lighthouse", "-ThreadbearOpenFound")
        let found = app.descendants(matching: .any)["The message you searched for"].firstMatch
        XCTAssertTrue(found.waitForExistence(timeout: 20))
        XCTAssertTrue(found.isHittable)
        XCTAssertTrue(text("Inside threads").exists || says("lighthouse").exists)
        shoot("search-beside")
        fold()
        XCTAssertTrue(found.isHittable)
        unfold()
        XCTAssertTrue(found.isHittable)
    }

    /// Folded, it's the iPhone it always was.
    @MainActor func testFoldedTheThreadIsOverTheList() throws {
        try open(folded: true)
        XCTAssertTrue(row(datePicker).waitForExistence(timeout: 20))
        XCTAssertFalse(text("No thread open").exists)
        shoot("folded-inbox")
        row(datePicker).tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["New"].firstMatch.isHittable)
        shoot("folded-thread")
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertFalse(row(datePicker).isSelected)
    }

    // What's typed and not sent, however it's folded and whatever's chosen.

    /// It was opened unfolded and typed in folded.
    @MainActor func testWhatsTypedFoldedIsKeptAsAnothersChosen() throws {
        try open()
        choose(datePicker)
        fold()
        type("Typed folded")
        unfold()
        choose(flags)
        XCTAssertNotEqual(typed, "Typed folded")
        choose(datePicker)
        XCTAssertTrue(boxSays("Typed folded"))
        // Back to the list folded, it goes, as on any iPhone.
        fold()
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isHittable, toEqual: true, timeout: 5))
        row(datePicker).tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        Thread.sleep(forTimeInterval: 1)
        XCTAssertNotEqual(typed, "Typed folded")
    }

    /// Another's on show, folded, as it turns out not to have gone.
    @MainActor func testWordsThatDidntGoAreBackInTheirOwnBox() throws {
        try open("-ThreadbearSlowMessages", "35", "-ThreadbearRefuseMessages")
        choose(datePicker)
        type("Didn't go")
        app.buttons["Send"].firstMatch.tap()
        choose(flags)
        type("For the flags")
        fold()
        waitForItNotToGo()
        XCTAssertEqual(typed, "For the flags")
        unfold()
        choose(datePicker)
        XCTAssertTrue(boxSays("Didn't go"))
        XCTAssertTrue(app.buttons["Send"].firstMatch.isEnabled)
        choose(flags)
        XCTAssertTrue(boxSays("For the flags"))
    }

    /// It's on show again by then: still on its way, so it can't be typed over.
    @MainActor func testComingBackToASendOnItsWay() throws {
        try open("-ThreadbearSlowMessages", "35", "-ThreadbearRefuseMessages")
        choose(datePicker)
        type("Didn't go")
        app.buttons["Send"].firstMatch.tap()
        choose(flags)
        choose(datePicker)
        XCTAssertFalse(app.buttons["Send"].firstMatch.isEnabled, "It's going already")
        waitForItNotToGo()
        XCTAssertTrue(boxSays("Didn't go"))
        XCTAssertTrue(app.buttons["Send"].firstMatch.isEnabled)
    }

    /// A links to B and B back to A: one draft in both of A's boxes, so it
    /// can't be sent twice.
    @MainActor func testASentMessageIsntStillInTheThreadsOtherBox() throws {
        try open("-ThreadbearReply", "As in [the picker](thread:a3)")
        choose(datePicker)
        type("Only once")
        app.links["nightly build"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Back"].firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(app.navigationBars[nightly].waitForExistence(timeout: 5))
        type("Where was that?")
        app.buttons["Send"].firstMatch.tap()
        let link = app.links["the picker"].firstMatch
        XCTAssertTrue(link.waitForExistence(timeout: 10))
        link.tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertTrue(boxSays("Only once"))
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(text("Only once").waitForExistence(timeout: 10))
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars[nightly].waitForExistence(timeout: 5))
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        Thread.sleep(forTimeInterval: 1)
        XCTAssertNotEqual(typed, "Only once")
    }

    /// Refused by the runner after it had gone, with two pages of its thread
    /// open: the one on show gets the words back, and the one under it, which
    /// finds out only when it's back on show, doesn't once they've been sent.
    @MainActor func testRefusedWordsComeBackOnce() throws {
        try open("-ThreadbearRefuseFirst", "45", "-ThreadbearReply", "As in [the picker](thread:a3)")
        choose(datePicker)
        type("Only once")
        app.buttons["Send"].firstMatch.tap()
        app.links["nightly build"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars[nightly].waitForExistence(timeout: 10))
        type("Where was that?")
        app.buttons["Send"].firstMatch.tap()
        let link = app.links["the picker"].firstMatch
        XCTAssertTrue(link.waitForExistence(timeout: 10))
        link.tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertTrue(says("couldn't be read").waitForExistence(timeout: 60))
        XCTAssertTrue(boxSays("Only once"))
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(app.textViews.matching(NSPredicate(format: "value == 'Only once'")).firstMatch.waitForNonExistence(timeout: 10))
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars[nightly].waitForExistence(timeout: 5))
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        Thread.sleep(forTimeInterval: 3)
        XCTAssertNotEqual(typed, "Only once")
    }

    /// A box of its own for each page of a thread, typed in folded.
    @MainActor func testBothBoxesOfAThreadAreKept() throws {
        try open(folded: true, "-ThreadbearReply", "As in [the picker](thread:a3)")
        XCTAssertTrue(row(datePicker).waitForExistence(timeout: 20))
        row(datePicker).tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        type("Below")
        app.links["nightly build"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars[nightly].waitForExistence(timeout: 10))
        type("Where was that?")
        app.buttons["Send"].firstMatch.tap()
        let link = app.links["the picker"].firstMatch
        XCTAssertTrue(link.waitForExistence(timeout: 10))
        link.tap()
        XCTAssertTrue(app.navigationBars[datePicker].waitForExistence(timeout: 10))
        Thread.sleep(forTimeInterval: 1)
        type("On top")
        unfold()
        choose(flags)
        choose(datePicker)
        XCTAssertTrue(boxSays("Below\nOn top"))
    }

    /// Each thread's box here has a photo that takes 20 s to be ready.
    @MainActor func testAPhotoOnItsWayGoesToItsOwnThread() throws {
        let photo = FileManager.default.temporaryDirectory.appending(path: "duo-photo.png")
        try UIGraphicsImageRenderer(size: CGSize(width: 60, height: 60)).pngData { $0.cgContext.fill(CGRect(x: 0, y: 0, width: 60, height: 60)) }.write(to: photo)
        defer { try? FileManager.default.removeItem(at: photo) }
        try open("-ThreadbearPhoto", photo.path(), "-ThreadbearSlowPhoto")
        choose(datePicker)
        XCTAssertTrue(app.descendants(matching: .any)["Preparing attachment"].firstMatch.waitForExistence(timeout: 10))
        choose(flags)
        let ready = app.images.matching(identifier: "Photo to send")
        XCTAssertTrue(ready.firstMatch.waitForExistence(timeout: 40))
        XCTAssertEqual(ready.count, 1, "Only its own")
        choose(datePicker)
        XCTAssertTrue(ready.firstMatch.waitForExistence(timeout: 3), "It was ready here first")
        XCTAssertEqual(ready.count, 1)
        shoot("photo-kept")
    }

    // Folding with something else going on.

    @MainActor func testFoldingWhileSearchingLeavesTheThreadsKeyboardAlone() throws {
        try open()
        choose(flags)
        app.searchFields.firstMatch.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        fold()
        Thread.sleep(forTimeInterval: 1)
        shoot("searching-folded")
        XCTAssertFalse(app.keyboards.firstMatch.exists, "For a search he can't see")
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(row(flags).wait(for: \.isHittable, toEqual: true, timeout: 5))
        Thread.sleep(forTimeInterval: 1)
        XCTAssertFalse(app.keyboards.firstMatch.exists)
    }

    /// With the list itself on show, the search goes on.
    @MainActor func testFoldingGoesOnSearchingTheList() throws {
        try open()
        XCTAssertTrue(row(flags).waitForExistence(timeout: 20))
        let search = app.searchFields.firstMatch
        search.tap()
        search.typeText("fla")
        fold()
        app.typeText("gs")
        XCTAssertEqual(search.value as? String, "flags")
        unfold()
        app.typeText("!")
        XCTAssertEqual(search.value as? String, "flags!")
    }

    @MainActor func testTheHibernateDialogStaysUp() throws {
        try open()
        choose(flags)
        row(flags).swipeRight()
        app.buttons["Hibernate"].firstMatch.tap()
        let hour = app.buttons["1 hour"].firstMatch
        XCTAssertTrue(hour.waitForExistence(timeout: 5))
        fold()
        shoot("hibernate-folded")
        XCTAssertTrue(hour.waitForExistence(timeout: 5))
        unfold()
        XCTAssertTrue(hour.waitForExistence(timeout: 5))
        shoot("hibernate-open")
        hour.tap()
        XCTAssertTrue(row(flags).waitForNonExistence(timeout: 5))
        XCTAssertTrue(text("No thread open").waitForExistence(timeout: 5))
        // Put away by a tap outside it, it stays away.
        row(datePicker).swipeRight()
        app.buttons["Hibernate"].firstMatch.tap()
        XCTAssertTrue(hour.waitForExistence(timeout: 5))
        app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.1)).tap()
        XCTAssertTrue(hour.waitForNonExistence(timeout: 5))
        fold()
        XCTAssertFalse(hour.waitForExistence(timeout: 2))
        // And the other way.
        row(datePicker).swipeRight()
        app.buttons["Hibernate"].firstMatch.tap()
        XCTAssertTrue(hour.waitForExistence(timeout: 5))
        unfold()
        XCTAssertTrue(hour.waitForExistence(timeout: 5))
        fold()
        XCTAssertTrue(hour.waitForExistence(timeout: 5))
        hour.tap()
        XCTAssertTrue(row(datePicker).waitForNonExistence(timeout: 5))
    }

    /// Asked for from the list beside it, so it closes over the list too.
    @MainActor func testHibernatingTheOpenOneOnceFoldedClosesIt() throws {
        try open()
        choose(flags)
        let hour = app.buttons["1 hour"].firstMatch
        // Another first, which leaves the open one be.
        row(datePicker).swipeRight()
        app.buttons["Hibernate"].firstMatch.tap()
        XCTAssertTrue(hour.waitForExistence(timeout: 5))
        fold()
        XCTAssertTrue(hour.waitForExistence(timeout: 5))
        hour.tap()
        Thread.sleep(forTimeInterval: 1)
        XCTAssertTrue(app.navigationBars[flags].exists)
        unfold()
        row(flags).swipeRight()
        app.buttons["Hibernate"].firstMatch.tap()
        XCTAssertTrue(hour.waitForExistence(timeout: 5))
        fold()
        XCTAssertTrue(hour.waitForExistence(timeout: 5))
        hour.tap()
        XCTAssertTrue(app.navigationBars[flags].waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.buttons["New"].firstMatch.isHittable)
        XCTAssertTrue(row(flags).waitForNonExistence(timeout: 5))
    }

    /// Something else has opened in its place.
    @MainActor func testTheHibernateDialogGivesWay() throws {
        try open("-ThreadbearNewAsItFolds")
        choose(flags)
        row(flags).swipeRight()
        app.buttons["Hibernate"].firstMatch.tap()
        let hour = app.buttons["1 hour"].firstMatch
        XCTAssertTrue(hour.waitForExistence(timeout: 5))
        fold()
        XCTAssertTrue(app.buttons["Start"].firstMatch.waitForExistence(timeout: 10))
        XCTAssertFalse(hour.exists)
        app.buttons["Cancel"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Start"].firstMatch.waitForNonExistence(timeout: 5))
        XCTAssertFalse(hour.waitForExistence(timeout: 3))
    }

    /// A thread's open, so folded the list is under it.
    @MainActor func testRenamingFromTheListStaysUp() throws {
        try open()
        choose(flags)
        row(datePicker).press(forDuration: 1)
        app.buttons["Rename…"].firstMatch.tap()
        let title = app.alerts["Rename thread"].textFields.firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        fold()
        shoot("rename-folded")
        XCTAssertTrue(title.exists)
        title.typeText(" again")
        unfold()
        app.alerts.buttons["Rename"].firstMatch.tap()
        XCTAssertTrue(row(datePicker + " again").waitForExistence(timeout: 5))
        XCTAssertTrue(row(flags).isSelected)
    }

    @MainActor func testChoosingAPictureStaysUp() throws {
        try open("-ThreadbearChangePicture")
        choose(flags)
        app.buttons["Sam"].firstMatch.tap()
        app.buttons["Change picture"].firstMatch.tap()
        let picker = app.navigationBars["Photos"].firstMatch
        XCTAssertTrue(picker.waitForExistence(timeout: 20))
        fold()
        shoot("picture-folded")
        XCTAssertTrue(picker.exists)
        unfold()
        XCTAssertTrue(picker.exists)
        shoot("picture-open")
        app.buttons["Cancel"].firstMatch.tap()
        XCTAssertTrue(picker.waitForNonExistence(timeout: 5))
        fold()
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(row(flags).wait(for: \.isHittable, toEqual: true, timeout: 5))
        app.buttons["Sam"].firstMatch.tap()
        app.buttons["Change picture"].firstMatch.tap()
        XCTAssertTrue(picker.waitForExistence(timeout: 20))
    }

    /// Asked for with a thread on show beside the list, and ready once folded.
    @MainActor func testAThreadAskedForUnfoldedOpensFolded() throws {
        try open("-ThreadbearSlowStart", "15")
        choose(flags)
        app.buttons["New"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Start"].firstMatch.waitForExistence(timeout: 10))
        // Not the thread's, under the sheet.
        let words = app.textViews.matching(NSPredicate(format: "label != 'Reply'")).firstMatch
        words.tap()
        words.typeText("A new one")
        app.buttons["Start"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Start"].firstMatch.waitForNonExistence(timeout: 10))
        fold()
        XCTAssertTrue(app.navigationBars[flags].exists)
        XCTAssertTrue(app.navigationBars["A new one"].waitForExistence(timeout: 30))
    }

    /// It opens in place of Tasks, which was over the list, so unfolded there's
    /// nothing under it.
    @MainActor func testANotificationOverTasksThenUnfolding() throws {
        try open(folded: true, "-ThreadbearTaskWorkspace", "-ThreadbearTasks", "-ThreadbearOpenNext", "a3", "15")
        XCTAssertTrue(app.navigationBars[datePicker].waitForExistence(timeout: 40))
        unfold()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertFalse(app.buttons["Back"].exists)
    }

    /// Clear of a thread's message box, and just over the bar without one.
    @MainActor func testTheUndoNoteKeepsItsPlaceOnceFolded() throws {
        try open()
        choose(datePicker)
        let undo = app.buttons["Undo"].firstMatch, new = app.buttons["New"].firstMatch
        row(flags).swipeLeft()
        app.buttons["Archive"].firstMatch.tap()
        XCTAssertTrue(undo.waitForExistence(timeout: 5))
        fold()
        XCTAssertTrue(undo.exists)
        XCTAssertLessThanOrEqual(undo.frame.maxY, box.frame.minY)
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isHittable, toEqual: true, timeout: 5))
        row(datePicker).swipeLeft()
        app.buttons["Archive"].firstMatch.tap()
        Thread.sleep(forTimeInterval: 1)
        XCTAssertTrue(undo.exists)
        XCTAssertLessThan(new.frame.minY - undo.frame.maxY, 40)
    }

    /// It waits while it's dragged, and a fold takes it away with the finger
    /// still down.
    @MainActor func testTheUndoNoteStillGoesAfterAFoldMidDrag() throws {
        try open()
        choose(datePicker)
        row(flags).swipeLeft()
        app.buttons["Archive"].firstMatch.tap()
        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.waitForExistence(timeout: 5))
        let note = undo.coordinate(withNormalizedOffset: CGVector(dx: -1.5, dy: 0.5))
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { XCUIDevice.shared.hinge?.angle = 0 }
        note.press(forDuration: 0.05, thenDragTo: note.withOffset(CGVector(dx: 30, dy: 0)), withVelocity: 100, thenHoldForDuration: 5)
        waitForLayout(folded: true)
        XCTAssertTrue(undo.waitForNonExistence(timeout: 12))
    }
}
