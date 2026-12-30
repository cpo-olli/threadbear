import CoreGraphics
import Testing
@testable import ThreadbearKit

/// The list beside the open thread on an iPhone Duo that's open, and nowhere
/// else (issue 194). The sizes are each simulator's own, in points.
@Suite struct InboxLayoutTests {
    @Test(arguments: [(951, 669), (669, 951)]) func aDuoThatsOpenHasThemSideBySide(width: Double, height: Double) {
        #expect(InboxLayout(window: CGSize(width: width, height: height)) == .beside)
    }

    @Test(arguments: [
        (466, 678), (678, 466),  // A Duo folded.
        (440, 956), (956, 440),  // iPhone 18 Pro Max: on its side it has a regular width class too.
        (414, 896), (896, 414),  // iPhone XS Max.
        (420, 912), (375, 667), (320, 568),
        (475, 669), (951, 334),  // Half of a Duo that's open.
        (0, 0),
    ]) func everythingElseHasTheThreadOverTheList(width: Double, height: Double) {
        #expect(InboxLayout(window: CGSize(width: width, height: height)) == .stacked)
    }

    /// The list never takes so much that the thread has less than an iPhone gives it.
    @Test func theThreadKeepsAnIPhonesWidth() {
        for window in stride(from: 600.0, through: 1100, by: 1) {
            let list = InboxLayout.listWidth(in: window)
            #expect(list >= 290 && list <= 350)
            #expect(window - list >= 310)
        }
        #expect(InboxLayout.listWidth(in: 951) == 350)
        #expect(669 - InboxLayout.listWidth(in: 669) >= 375)
    }

    @Test func overTheListATapAlwaysPushes() {
        #expect(InboxLayout.stacked.step(to: "a", open: []) == .push)
        #expect(InboxLayout.stacked.step(to: "a", open: ["a"]) == .push)
        #expect(InboxLayout.stacked.step(to: "a", atMessage: true, open: ["b"]) == .push)
    }

    @Test func besideItATapSwapsTheThread() {
        #expect(InboxLayout.beside.step(to: "a", open: []) == .swap)
        #expect(InboxLayout.beside.step(to: "b", open: ["a"]) == .swap)
        #expect(InboxLayout.beside.step(to: "c", open: ["a", "b"]) == .swap)
    }

    /// Opening the same one again would lose his place in it.
    @Test func besideItTheOpenOneStaysAsItIs() {
        #expect(InboxLayout.beside.step(to: "a", open: ["a"]) == .stay)
        #expect(InboxLayout.beside.step(to: "b", open: ["a", "b"]) == .stay)
        #expect(InboxLayout.beside.step(to: "a", open: ["a", "b", "c"]) == .back(to: 1))
        #expect(InboxLayout.beside.step(to: "a", atMessage: true, open: ["a"]) == .swap)
    }

    @Test func aStartedThreadOpensUnlessHesMovedOn() {
        #expect(InboxLayout.stacked.opensStarted(askedIn: .stacked, nothingOpen: true, sameAsWhenAsked: false))
        #expect(!InboxLayout.stacked.opensStarted(askedIn: .stacked, nothingOpen: false, sameAsWhenAsked: true))
        for asked in [InboxLayout.stacked, .beside] {
            #expect(InboxLayout.beside.opensStarted(askedIn: asked, nothingOpen: false, sameAsWhenAsked: true))
            #expect(!InboxLayout.beside.opensStarted(askedIn: asked, nothingOpen: true, sameAsWhenAsked: false))
        }
    }

    /// The thread that was beside the list is over it now, and he hasn't gone anywhere.
    @Test func aThreadAskedForUnfoldedOpensFolded() {
        #expect(InboxLayout.stacked.opensStarted(askedIn: .beside, nothingOpen: false, sameAsWhenAsked: true))
        #expect(InboxLayout.stacked.opensStarted(askedIn: .beside, nothingOpen: true, sameAsWhenAsked: false))
        #expect(!InboxLayout.stacked.opensStarted(askedIn: .beside, nothingOpen: false, sameAsWhenAsked: false))
    }

    @Test func puttingAwayTheOneOnShowClosesIt() {
        #expect(InboxLayout.beside.closes("a", open: ["a"]))
        #expect(!InboxLayout.beside.closes("b", open: ["a"]))
        #expect(!InboxLayout.beside.closes("a", open: ["a", "b"]))
        #expect(!InboxLayout.beside.closes("a", open: []))
        #expect(!InboxLayout.stacked.closes("a", open: ["a"]))
    }
}
