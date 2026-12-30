import SwiftUI
import ThreadbearKit

// The parts of an iPhone Duo's two halves, open: the list on the left, the
// open thread on the right (InboxView; ThreadbearKit's InboxLayout has the rules).

/// On the right with no thread open.
struct NoThreadOpen: View {
    var body: some View {
        ContentUnavailableView("No thread open", systemImage: "text.bubble",
                               description: Text("Choose one in the list to read it here."))
    }
}

/// What the list was showing as it moved from one layout to the other.
struct ListPlace {
    /// Its top row, unless it was at its own top.
    var row: String?
    var searching: Bool
}

extension View {
    /// The row of the thread on show beside the list, marked as the Mac's
    /// sidebar marks one. Never over the list, where there's no thread on show.
    func chosenRow(_ chosen: Bool) -> some View {
        listRowBackground(chosen ? ChosenRowBackground() : nil)
            .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}

private struct ChosenRowBackground: View {
    var body: some View {
        RoundedRectangle(cornerRadius: 12, style: .continuous)
            .fill(Color(uiColor: .secondarySystemFill))
            .padding(.horizontal, 6)
    }
}

extension EnvironmentValues {
    /// The open thread is the first one, beside the list, so its bar has no Back.
    @Entry var isFirstBesideList = false
}
