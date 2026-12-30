import CoreGraphics

/// How the inbox and the open thread share the window: a thread over the list,
/// as on every iPhone, or the list beside it, on an iPhone Duo that's open.
///
/// By the window's own size, never the device's name or its size class: a Pro
/// Max on its side has a regular width too, and only an open Duo has the room
/// both ways (669 x 951 points; folded it's 466 x 678, and the biggest Pro Max
/// is 440 x 956).
public enum InboxLayout: Sendable, Equatable {
    case stacked, beside

    /// The least a window needs both across and down.
    static let least: CGFloat = 600

    public init(window: CGSize) {
        self = min(window.width, window.height) >= Self.least ? .beside : .stacked
    }

    /// How wide the list is beside a thread: narrower on a Duo held upright,
    /// so the thread still has as much as an iPhone gives it.
    public static func listWidth(in window: CGFloat) -> CGFloat {
        min(max(window * 0.37, 290), 350)
    }

    /// What a tap on a thread in the list does to the ones open.
    public enum Step: Sendable, Equatable {
        /// Over what's open, for Back to come back to.
        case push
        /// In place of what's open.
        case swap
        /// Back to one that's under what's open: this many are left.
        case back(to: Int)
        /// It's the one on show.
        case stay
    }

    /// `open`: the ids of the threads open, the one on show last. `atMessage`:
    /// to be shown at a message a search found, so one that's open already
    /// opens again there.
    public func step(to id: String, atMessage: Bool = false, open: [String]) -> Step {
        guard self == .beside else { return .push }
        guard !atMessage, let at = open.lastIndex(of: id) else { return .swap }
        return at == open.count - 1 ? .stay : .back(to: at + 1)
    }

    /// Whether a thread that's just been started opens. Over the list, only if
    /// nothing else is open; beside it, only if what's on show is still what was
    /// there when it was asked for. Asked for beside it and folded since, either
    /// will do: what's over the list now was beside it then.
    public func opensStarted(askedIn asked: InboxLayout, nothingOpen: Bool, sameAsWhenAsked: Bool) -> Bool {
        if self == .stacked, nothingOpen { return true }
        return (self == .beside || asked == .beside) && sameAsWhenAsked
    }

    /// Whether putting a thread away from the list closes it: only the one on
    /// show beside it. Over the list, the page being left says so itself.
    public func closes(_ id: String, open: [String]) -> Bool {
        self == .beside && open.last == id
    }
}
