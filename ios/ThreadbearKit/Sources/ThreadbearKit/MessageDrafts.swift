import Foundation
import Observation

/// Where a message box's cursor is, in its words (UTF-16). A plain reference,
/// so moving the cursor doesn't redraw the box; the text field keeps it up to
/// date and puts the cursor back there after the words change.
public final class TextCursor {
    public var range = NSRange(location: NSNotFound, length: 0)

    public init() {}
}

/// What's in a thread's message box and not sent. The box only shows it, so a
/// photo that's ready, or a send that didn't go, once the box is off the screen
/// still ends up in its own thread's.
@MainActor @Observable public final class MessageDraft<Photo>: Hashable {
    public let threadId: String
    public var text = ""
    public var photos: [Photo] = [] {
        // One that was still being prepared as this box closed.
        didSet { if joined { join() } }
    }
    /// Photos still being prepared, which it isn't sent without.
    public var adding = 0 {
        didSet { if joined { lower?.adding += adding - oldValue } }
    }
    /// On its way. The words stay until it's gone, and nothing more goes in.
    public private(set) var sending = false
    @ObservationIgnored public let cursor = TextCursor()

    /// The box of the same thread this one was over, which has its words now.
    @ObservationIgnored private var lower: MessageDraft?
    @ObservationIgnored private var joined = false
    /// Boxes that were over this one, to join it once its send has ended.
    @ObservationIgnored private var waiting: [MessageDraft] = []
    /// The messages of it `refused` has heard of.
    @ObservationIgnored private var refusals: Set<String> = []

    init(threadId: String) { self.threadId = threadId }

    /// Empties it if `go` says it went, and otherwise leaves it as it was. Not
    /// once it's closed, as the lower one has its words.
    public func send(_ go: @MainActor () async -> Bool) async {
        guard !sending, lower == nil else { return }
        sending = true
        if await go() {
            text = ""
            photos = []
        }
        sending = false
        join()
        let next = waiting
        waiting = []
        for draft in next { draft.join() }
    }

    /// A message from here that the runner refused after it had gone: back in
    /// the box, unless there's something newer in it. Once each, as every open
    /// page of the thread hears of it, one under another only when it's back on
    /// show. False if it's been heard of.
    public func refused(_ commandId: String, text: String) -> Bool {
        if let lower { return lower.refused(commandId, text: text) }
        guard refusals.insert(commandId).inserted else { return false }
        putBack(text)
        return true
    }

    /// A message that isn't going after all: back in the box, unless there's
    /// something newer in it.
    public func putBack(_ text: String) {
        if let lower { return lower.putBack(text) }
        if self.text.isEmpty { self.text = text }
    }

    /// This box is closing: what's in it goes on the end of `lower`, and so does
    /// anything still on its way into it.
    func join(_ lower: MessageDraft) {
        guard self.lower == nil, lower !== self else { return }
        self.lower = lower
        lower.refusals.formUnion(refusals)
        join()
    }

    /// Not while either's being sent, which empties the box if it goes.
    private func join() {
        guard let lower, !sending else { return }
        guard !lower.sending else { return lower.waiting.append(self) }
        // Its field can write its words back as it closes: they've gone already.
        let words = InlinePictures.normalized(joined ? "" : text, count: photos.count)
        if !joined { lower.adding += adding }
        joined = true
        guard !words.isEmpty else { return }
        let over = photos
        photos = []
        text = ""
        let under = InlinePictures.normalized(lower.text, count: lower.photos.count)
        lower.text = under.isEmpty ? words : under + "\n" + words
        lower.photos += over
    }

    nonisolated public static func == (a: MessageDraft, b: MessageDraft) -> Bool { a === b }
    nonisolated public func hash(into hasher: inout Hasher) { hasher.combine(ObjectIdentifier(self)) }
}

/// Which draft each open thread's box shows, and which are kept as threads
/// close. In memory only. Over the list, a box starts empty and goes with its
/// page, as on every iPhone. Beside it (InboxLayout), where one tap in the list
/// closes what's open, a thread has one draft, there again when it's next opened.
@MainActor public final class MessageDrafts<Photo> {
    public typealias Draft = MessageDraft<Photo>

    /// Of threads that aren't open.
    private var kept: [String: Draft] = [:]

    public init() {}

    /// For a thread that's opening, over the ones in `open`.
    public func opens(_ threadId: String, over open: [Draft], in layout: InboxLayout) -> Draft {
        if layout == .beside, let same = open.last(where: { $0.threadId == threadId }) { return same }
        return kept.removeValue(forKey: threadId) ?? Draft(threadId: threadId)
    }

    /// For a thread that opens in place of all that's open: chosen in the list
    /// beside it, or by a notification over the list. He didn't leave them, so
    /// their words are kept.
    public func takesOver(_ threadId: String, from open: [Draft]) -> Draft {
        let draft = open.first { $0.threadId == threadId } ?? opens(threadId, over: [], in: .stacked)
        keep(open, with: [draft])
        return draft
    }

    /// The open threads have changed, in this layout.
    public func changed(from old: [Draft], to new: [Draft], in layout: InboxLayout) {
        if layout == .beside { keep(old.filter { !new.contains($0) }, with: new) }
    }

    /// Empty ones too: words can still come back to them. Of a thread's boxes
    /// from when they were over the list, the lowest has the others' words too.
    private func keep(_ closed: [Draft], with open: [Draft]) {
        for draft in closed {
            if let lower = open.first(where: { $0.threadId == draft.threadId }) ?? kept[draft.threadId] {
                draft.join(lower)
            } else {
                kept[draft.threadId] = draft
            }
        }
    }
}
