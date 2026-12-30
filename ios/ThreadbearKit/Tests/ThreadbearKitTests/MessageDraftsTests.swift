import Foundation
import Testing
@testable import ThreadbearKit

/// What's typed to a thread and not sent, as threads open over the list and
/// beside it (issue 194). A box is its thread's `MessageDraft`, and what's open
/// is a list of them, the one on show last.
@MainActor @Suite struct MessageDraftsTests {
    typealias Draft = MessageDraft<String>
    let drafts = MessageDrafts<String>()

    /// From the list, or a link in the one on show.
    private func push(_ id: String, on open: inout [Draft], in layout: InboxLayout) {
        show(open + [drafts.opens(id, over: open, in: layout)], &open, in: layout)
    }

    /// From the list beside it, in place of what's open.
    private func swap(_ id: String, for open: inout [Draft]) {
        show([drafts.takesOver(id, from: open)], &open, in: .beside)
    }

    private func back(_ open: inout [Draft], in layout: InboxLayout) { show(Array(open.dropLast()), &open, in: layout) }

    private func show(_ new: [Draft], _ open: inout [Draft], in layout: InboxLayout) {
        drafts.changed(from: open, to: new, in: layout)
        open = new
    }

    @Test func besideTheListWhatsTypedIsKeptAsAnothersChosen() {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        open[0].text = "Half a sentence"
        open[0].photos = ["p1"]
        swap("b", for: &open)
        #expect(open[0].text.isEmpty && open[0].photos.isEmpty)
        open[0].text = "For b"
        swap("a", for: &open)
        #expect(open[0].text == "Half a sentence" && open[0].photos == ["p1"])
        swap("b", for: &open)
        #expect(open[0].text == "For b")
    }

    /// Opened unfolded, typed in folded, then another chosen unfolded.
    @Test func whatsTypedFoldedIsKeptOnceUnfolded() {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        open[0].text = "Typed folded"
        swap("b", for: &open)
        swap("a", for: &open)
        #expect(open[0].text == "Typed folded")
    }

    @Test func overTheListGoingBackDropsIt() {
        var open: [Draft] = []
        push("a", on: &open, in: .stacked)
        open[0].text = "Half a sentence"
        back(&open, in: .stacked)
        push("a", on: &open, in: .stacked)
        #expect(open[0].text.isEmpty)
    }

    /// Kept beside the list and opened again folded, it goes like any other.
    @Test func keptBesideTheListThenLeftFoldedItGoes() {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        open[0].text = "Half a sentence"
        swap("b", for: &open)
        back(&open, in: .stacked)
        push("a", on: &open, in: .stacked)
        #expect(open[0].text == "Half a sentence")
        back(&open, in: .stacked)
        push("a", on: &open, in: .stacked)
        #expect(open[0].text.isEmpty)
    }

    /// Another's on show, folded since, as it turns out it didn't go.
    @Test func wordsThatDidntGoAreInTheirOwnBox() async {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        let sent = open[0]
        sent.text = "Didn't go"
        sent.photos = ["p1"]
        await sent.send {
            #expect(sent.sending)
            swap("b", for: &open)
            open[0].text = "For b"
            return false
        }
        #expect(open[0].text == "For b" && open[0].photos.isEmpty && !open[0].sending)
        swap("a", for: &open)
        #expect(open[0].text == "Didn't go" && open[0].photos == ["p1"] && !open[0].sending)
        swap("b", for: &open)
        #expect(open[0].text == "For b")
    }

    /// On show again while it's on its way: it says so, and takes no typing.
    @Test(arguments: [true, false]) func comingBackToASendOnItsWay(goes: Bool) async {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        open[0].text = "On its way"
        await open[0].send {
            swap("b", for: &open)
            swap("a", for: &open)
            #expect(open[0].sending && open[0].text == "On its way")
            return goes
        }
        #expect(!open[0].sending && open[0].text == (goes ? "" : "On its way"))
    }

    /// It went while another was on show: nothing's there to send again.
    @Test func whatsSentIsntKept() async {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        open[0].text = "Went"
        open[0].photos = ["p1"]
        await open[0].send {
            swap("b", for: &open)
            return true
        }
        swap("a", for: &open)
        #expect(open[0].isEmpty)
    }

    /// A links to B and B back to A.
    @Test func bothBoxesOfAThreadAreTheOneDraftBesideTheList() async {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        open[0].text = "Only once"
        push("b", on: &open, in: .beside)
        push("a", on: &open, in: .beside)
        #expect(open[2].text == "Only once")
        await open[2].send { true }
        back(&open, in: .beside)
        back(&open, in: .beside)
        #expect(open.map(\.threadId) == ["a"] && open[0].text.isEmpty)
    }

    /// Going back to the first of them isn't leaving the thread.
    @Test func typedInTheUpperBoxItsInTheLowerOne() {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        push("b", on: &open, in: .beside)
        push("a", on: &open, in: .beside)
        open[2].text = "Typed on top"
        back(&open, in: .beside)
        back(&open, in: .beside)
        #expect(open[0].text == "Typed on top")
        swap("c", for: &open)
        swap("a", for: &open)
        #expect(open[0].text == "Typed on top")
    }

    /// Over the list each has always had its own.
    @Test func overTheListEachBoxIsItsOwn() {
        var open: [Draft] = []
        push("a", on: &open, in: .stacked)
        open[0].text = "Below"
        push("b", on: &open, in: .stacked)
        push("a", on: &open, in: .stacked)
        #expect(open[2].text.isEmpty)
        open[2].text = "On top"
        back(&open, in: .stacked)
        back(&open, in: .stacked)
        #expect(open[0].text == "Below")
    }

    // Two boxes of a thread, from when it was folded: a's, b over it, and a's again.

    private func twoBoxes(_ below: String, _ onTop: String) -> [Draft] {
        var open: [Draft] = []
        for id in ["a", "b", "a"] { push(id, on: &open, in: .stacked) }
        open[0].text = below
        open[2].text = onTop
        return open
    }

    @Test(arguments: [("Below", "On top", "Below\nOn top"), ("Below", "", "Below"), ("", "On top", "On top")])
    func ofTwoBoxesBothAreKept(below: String, onTop: String, kept: String) {
        // Another's chosen beside it, or opened by a notification over the list.
        for layout in [InboxLayout.beside, .stacked] {
            var open = twoBoxes(below, onTop)
            show([drafts.takesOver("c", from: open)], &open, in: layout)
            #expect(drafts.opens("a", over: open, in: layout).text == kept)
        }
    }

    @Test func bothLotsOfPhotosAreKeptWhereTheyWere() {
        var open = twoBoxes("See \u{FFFC} first", "and \u{FFFC} too")
        open[0].photos = ["p1"]
        open[2].photos = ["p2"]
        swap("c", for: &open)
        swap("a", for: &open)
        #expect(open[0].text == "See \u{FFFC} first\nand \u{FFFC} too")
        #expect(open[0].photos == ["p1", "p2"])
    }

    /// One of them stays open, and has both: its own notification, a result in
    /// it that a search found, or Back from the upper one.
    @Test func theOneStillOpenHasBoth() {
        for layout in [InboxLayout.beside, .stacked] {
            var open = twoBoxes("Below", "On top")
            show([drafts.takesOver("a", from: open)], &open, in: layout)
            #expect(open.map(\.text) == ["Below\nOn top"])
        }
        var open = twoBoxes("Below", "On top")
        back(&open, in: .beside)
        #expect(open.map(\.text) == ["Below\nOn top", ""])
        back(&open, in: .beside)
        #expect(open.map(\.text) == ["Below\nOn top"])
        swap("c", for: &open)
        #expect(drafts.opens("a", over: open, in: .beside).text == "Below\nOn top")
    }

    /// The field writes what it had once more as it goes, a correction put in say.
    @Test func whatsKeptIsntAddedTwice() {
        var open = twoBoxes("Below", "On top")
        let upper = open[2]
        swap("a", for: &open)
        upper.text = "On top"
        upper.photos.append("late")
        #expect(open[0].text == "Below\nOn top\n\u{FFFC}")
        #expect(open[0].photos == ["late"])
    }

    @Test(arguments: [true, false]) func theUpperOnesSendEndsOnceItsClosed(goes: Bool) async {
        var open = twoBoxes("Below", "On top")
        await open[2].send {
            swap("a", for: &open)
            #expect(open[0].text == "Below" && !open[0].sending)
            return goes
        }
        #expect(open[0].text == (goes ? "Below" : "Below\nOn top"))
    }

    @Test(arguments: [true, false]) func theLowerOnesSendTakesOnlyItsOwnWords(goes: Bool) async {
        var open = twoBoxes("Below", "On top")
        await open[0].send {
            swap("a", for: &open)
            #expect(open[0].text == "Below" && open[0].sending)
            return goes
        }
        #expect(open[0].text == (goes ? "On top" : "Below\nOn top"))
    }

    /// Still being prepared as its box closed: the one it goes to can't be sent
    /// without it.
    @Test(arguments: [true, false]) func aPhotoOnItsWayHoldsUpTheOneItGoesTo(isRead: Bool) {
        var open = twoBoxes("Below", "On top")
        let upper = open[2]
        upper.adding = 2
        swap("c", for: &open)
        swap("a", for: &open)
        #expect(open[0].text == "Below\nOn top" && open[0].adding == 2)
        upper.adding -= 1
        if isRead { upper.photos.append("late") }
        #expect(open[0].adding == 1 && open[0].photos == (isRead ? ["late"] : []))
        upper.adding -= 1
        #expect(open[0].adding == 0)
    }

    /// Tapped as another's chosen, before the send had begun: its words are in
    /// the lower box by then, so they don't go from here too.
    @Test func aBoxThatsClosedSendsNothing() async {
        var open = twoBoxes("Below", "On top")
        let upper = open[2]
        swap("c", for: &open)
        await upper.send {
            Issue.record("sent from a closed box")
            return true
        }
        #expect(drafts.opens("a", over: open, in: .beside).text == "Below\nOn top")
    }

    /// Still being prepared as another thread's chosen.
    @Test func aPhotoOnItsWayGoesToItsOwnThread() {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        let first = open[0]
        first.adding = 1
        swap("b", for: &open)
        first.adding = 0
        first.photos.append("late")
        #expect(open[0].photos.isEmpty)
        swap("a", for: &open)
        #expect(open[0].photos == ["late"])
    }

    /// Words put back in an empty box (a message refused, or taken back) once
    /// another's been chosen.
    @Test func wordsPutBackInAClosedBoxAreThere() {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        let first = open[0]
        swap("b", for: &open)
        first.text = "Refused"
        swap("a", for: &open)
        #expect(open[0].text == "Refused")
    }

    // A message the runner refuses after it went: each open page of its thread hears.

    @Test func refusedWordsComeBackOnce() {
        var open: [Draft] = []
        for id in ["a", "b", "a"] { push(id, on: &open, in: .beside) }
        #expect(open[2].refused("cmd", text: "Refused"))
        #expect(open[2].text == "Refused")
        // Sent again, and back to the first page, which finds out only now.
        open[2].text = ""
        #expect(!open[0].refused("cmd", text: "Refused"))
        #expect(open[0].text.isEmpty)
        #expect(open[0].refused("cmd2", text: "Another"))
        #expect(open[0].text == "Another")
    }

    @Test func refusedWordsNeverGoOverNewerOnes() {
        let draft = drafts.opens("a", over: [], in: .stacked)
        draft.text = "Newer"
        #expect(draft.refused("cmd", text: "Refused"))
        #expect(draft.text == "Newer")
    }

    /// The upper page's box, closed since, told them; or hears of it only then.
    @Test func ofTwoBoxesEitherHearsForBoth() {
        var open = twoBoxes("", "")
        let upper = open[2]
        #expect(upper.refused("cmd", text: "Refused"))
        upper.text = ""
        swap("a", for: &open)
        #expect(!open[0].refused("cmd", text: "Refused") && open[0].text.isEmpty)
        #expect(upper.refused("cmd2", text: "Another"))
        #expect(open[0].text == "Another")
        // A message taken back, answered only now.
        open[0].text = ""
        upper.putBack("Taken back")
        #expect(open[0].text == "Taken back")
        upper.putBack("Not over newer ones")
        #expect(open[0].text == "Taken back")
    }

    /// Over the list, the notification's thread takes the place of all that's open.
    @Test func aNotificationLeavesTheWordsWithTheirOwnThread() {
        var open: [Draft] = []
        push("a", on: &open, in: .stacked)
        open[0].text = "For a"
        push("c", on: &open, in: .stacked)
        open[1].text = "For c"
        show([drafts.takesOver("b", from: open)], &open, in: .stacked)
        #expect(open[0].threadId == "b" && open[0].text.isEmpty)
        back(&open, in: .stacked)
        push("a", on: &open, in: .stacked)
        #expect(open[0].text == "For a")
        push("c", on: &open, in: .stacked)
        #expect(open[1].text == "For c")
    }

    /// It was opened from a search, or is under another.
    @Test func aNotificationForAThreadThatsOpenKeepsItsWords() {
        var open: [Draft] = []
        push("a", on: &open, in: .stacked)
        open[0].text = "For a"
        show([drafts.takesOver("a", from: open)], &open, in: .stacked)
        #expect(open[0].text == "For a")
        push("b", on: &open, in: .stacked)
        open[1].text = "For b"
        show([drafts.takesOver("a", from: open)], &open, in: .stacked)
        #expect(open.map(\.threadId) == ["a"] && open[0].text == "For a")
        push("b", on: &open, in: .stacked)
        #expect(open[1].text == "For b")
    }
}

private extension MessageDraft {
    var isEmpty: Bool { text.isEmpty && photos.isEmpty && adding == 0 }
}
