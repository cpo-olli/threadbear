import SwiftUI
import ThreadbearKit

/// A page the Inbox's bar or your picture's menu opens.
private enum InboxPage: Hashable { case settings, runnerOrder, tasks, livePages }

/// A thread open over the Inbox (or beside it), and the message it was opened
/// at, from Inside threads.
private struct OpenThread: Hashable {
    var id: String
    /// What's in its message box (MessageDrafts), which makes each thread opened
    /// over the list an entry of its own.
    var draft: MessageDraft<PickedPhoto>?
    var message: FoundMessage?
    /// Goes up as the same result is tapped again beside it, to go back there.
    var again = 0
    /// A page rather than a thread, over what's open beside the list: opened as
    /// `InboxView.page`, SwiftUI drops the thread under it.
    var page: InboxPage?

    init(_ draft: MessageDraft<PickedPhoto>, message: FoundMessage? = nil, again: Int = 0) {
        id = draft.threadId
        self.draft = draft
        self.message = message
        self.again = again
    }

    init(page: InboxPage) {
        id = "page:\(page)"
        self.page = page
    }
}

/// What's open: for a thread that's just been started to tell whether anything
/// else has been opened since.
private struct OpenPlace: Equatable {
    var stack: [String]
    var page: InboxPage?
}

struct InboxView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var path: [OpenThread] = []
    /// What Back has popped, for a swipe left on a thread (PageSwipe.swift).
    @State private var forward = ForwardStack()
    @State private var composing = false
    /// New › New task's sheet.
    @State private var newTaskShown = false
    /// Settings, Runner order, Tasks or Live pages, over the list.
    @State private var page: InboxPage?
    @State private var projectsShown = false
    @State private var projectShown: ProjectTarget?
    @State private var composeText = ""
    @State private var hibernateTarget: PhoneThread?
    /// The same, as a Duo's folded or unfolded meanwhile. Not the new list's to
    /// ask: that can be under a thread, where the dialog wouldn't show.
    @State private var stillHibernating: PhoneThread?
    @State private var renameTarget: PhoneThread?
    @State private var query = ""
    /// What's been asked of phone:search, and its answer.
    @State private var asker = ThreadAsker()
    @FocusState private var searchFocused: Bool
    /// A thread started from the sheet that's ready before the sheet's gone,
    /// to open once it has.
    @State private var afterCompose: String?
    /// The start the sheet closed with, until it's slid away: only that one's
    /// thread waits to open, not one asked for earlier landing meanwhile.
    @State private var closingFor: String?
    /// A failed start, back in the sheet as it was.
    @State private var composeDraft: NewThreadDraft?
    /// How far the list's pulled down, for the bear peeking over it. Only the
    /// bear reads it, so a pull redraws the bear and not the whole list.
    @State private var pull = PullState()
    /// The tasks over the Inbox's threads (InboxTaskRows.swift), and whether
    /// all of them show.
    @State private var tasks = TasksStore(defaults: nil)
    @State private var taskSheets = InboxTaskSheets()
    @State private var allTasks = false
    /// Whether the list is beside the open thread: only on an iPhone Duo
    /// that's open, by the window's size (ThreadbearKit's InboxLayout).
    @State private var layout = InboxLayout(window: InboxView.windowSize)
    @State private var windowWidth = InboxView.windowSize.width
    /// What the status bar takes off the top: nothing on a Duo held wide.
    @State private var topInset: CGFloat = 0
    /// What's typed to each thread and not sent.
    @State private var drafts = MessageDrafts<PickedPhoto>()
    /// What was open as the new thread sheet came up, and how.
    @State private var openAtCompose = OpenPlace(stack: [])
    @State private var layoutAtCompose = InboxLayout.stacked
    /// Your picture is being chosen, from its menu.
    @State private var choosingPicture = false
    /// What the list was showing, for the one that takes its place as the Duo's
    /// folded or unfolded.
    @State private var listPlace: ListPlace?
    /// The share the new thread sheet is showing (AppModel.sharedDraft).
    @State private var openShare: String?

    /// What's searched for, however it was typed: nothing for only spaces.
    private var typed: SearchQuery { SearchQuery(query) }
    private var isSearching: Bool { !typed.text.isEmpty }

    /// Something shared while offline, in the new thread sheet. Not over one
    /// you're writing: that one closing brings it up.
    private func composeShared() {
        guard !composing, model.canOpenShared, let shared = model.sharedDraft else { return }
        composeDraft = shared.draft
        openShare = shared.id
        composing = true
    }

    private var beside: Bool { layout == .beside }

    /// The stack of open threads is the same one in both layouts, never made
    /// again: the open thread is in it, with what's typed, where it's scrolled
    /// to and any sheet over it, and folding a Duo mustn't lose those. Only the
    /// list moves, from the stack's root to beside it.
    var body: some View {
        HStack(spacing: 0) {
            if beside {
                besideList.frame(width: InboxLayout.listWidth(in: windowWidth))
                Rectangle().fill(Look.tile).frame(width: 1).ignoresSafeArea()
            }
            NavigationStack(path: $path) {
                root
                    .toolbar(.hidden, for: .navigationBar)
                    .modifier(InboxTasksHost(store: tasks, sheets: taskSheets, showsNote: !beside))
                    // On the list's own page, for the list to end above it. On the
                    // stack the list wasn't told, and Archived, its last heading,
                    // stopped under the bar (29 Dec 2026). Pages opened go over it.
                    .safeAreaInset(edge: .bottom, spacing: 0) { if !beside && showsBar { actionBar } }
            }
            .overlay(alignment: .bottom) {
                if !beside {
                    BottomToasts(overComposer: path.last?.draft != nil, overBar: showsBar && path.isEmpty && page == nil)
                }
            }
        }
        .background {
            // All of it, the keyboard's part too: measured outside `ignoresSafeArea`
            // it's only what's left over.
            Color.clear
                .onGeometryChange(for: CGSize.self) { $0.size } action: { resized(to: $0) }
                .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { topInset = $0 }
                .ignoresSafeArea()
        }
        // Over both halves: on the stack's root, neither shows with a thread open.
        .renameDialog(for: $renameTarget)
        // Asked for beside the thread on show, it closes that however it's folded since.
        .hibernateDialog(for: $stillHibernating, picked: { if path.last?.id == $0 { path.removeLast() } })
        .environment(\.pushThread) { open($0) }
        .environment(\.pageForward, forward.next.map { id in PageForward(threadId: id) { open(id) } })
        // Beside the list there's nothing under the first thread to go back to.
        .environment(\.isFirstBesideList, beside && page == nil && path.first?.page == nil && threads(in: path).count == 1)
    }

    /// Out of the way while searching.
    private var showsBar: Bool { !searchFocused && !isSearching }

    private var actionBar: some View {
        InboxActionBar(
            tasks: { show(.tasks) },
            projects: { projectsShown = true },
            livePages: { show(.livePages) },
            newThread: { composing = true },
            newTask: { newTaskShown = true }
        )
    }

    /// The list and all that goes with it, on the left of the open thread.
    private var besideList: some View {
        inbox
            // Level with the thread's title, where the status bar leaves the top free.
            .padding(.top, max(0, 18 - topInset))
            .overlay(alignment: .bottom) { TaskEditNote(store: tasks).padding(.bottom, 12) }
            .overlay(alignment: .bottom) { BottomToasts() }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if showsBar { actionBar }
            }
    }

    /// Under the open threads: the inbox, or beside it what's there with none
    /// open. A ZStack, so what's on it (the sheets above all) outlives the swap.
    private var root: some View {
        opening(ZStack {
            if beside { NoThreadOpen() } else { inbox }
        })
    }

    /// The app's own, not another display's.
    private static var scene: UIWindowScene? {
        UIApplication.shared.connectedScenes.lazy.filter { $0.session.role == .windowApplication }.compactMap { $0 as? UIWindowScene }.first
    }

    /// The window before it has been laid out, so an open Duo starts beside.
    private static var windowSize: CGSize {
        guard let scene else { return .zero }
        if #available(iOS 26, *) { return scene.effectiveGeometry.coordinateSpace.bounds.size }
        return scene.coordinateSpace.bounds.size
    }

    /// Folded, unfolded or turned round.
    private func resized(to window: CGSize) {
        windowWidth = window.width
        let new = InboxLayout(window: window)
        guard new != layout else { return }
        listPlace = ListPlace(row: pull.isScrolled ? model.rowFrames.topRow : nil, searching: searchFocused)
        // The old list's rows go as the new one's come, and would take their
        // frames with them.
        model.rowFrames = RowFrames()
        if let thread = hibernateTarget ?? stillHibernating {
            hibernateTarget = nil
            stillHibernating = nil
            askAgain(thread)
        }
        layout = new
        model.threadOpen = !path.isEmpty && !beside
        #if DEBUG
        // `-ThreadbearNewAsItFolds`: another app's link landing just then.
        if ProcessInfo.processInfo.arguments.contains("-ThreadbearNewAsItFolds") { composing = true }
        #endif
    }

    /// The Hibernate dialog, once it's gone from where it was. Any sooner and the
    /// new one's taken to have gone with it: it stays up, and its buttons do
    /// nothing. Not if that takes long, or anything else has opened meanwhile.
    private func askAgain(_ thread: PhoneThread) {
        let place = openPlace
        let folded = ContinuousClock.now
        Task {
            while true {
                try? await Task.sleep(for: .milliseconds(100))
                guard folded.duration(to: .now) < .seconds(2), openPlace == place, !asksElsewhere else { return }
                guard Self.scene?.keyWindow?.rootViewController?.presentedViewController != nil else { return stillHibernating = thread }
            }
        }
    }

    /// One of the Inbox's own sheets or dialogs is up, or about to be.
    private var asksElsewhere: Bool {
        composing || newTaskShown || projectsShown || choosingPicture || projectShown != nil || renameTarget != nil || hibernateTarget != nil
            || taskSheets.open != nil || taskSheets.due != nil
    }

    private var inbox: some View {
        VStack(spacing: 0) {
            InboxSearchField(query: $query, focused: $searchFocused) { chosen in
                switch chosen {
                case .settings: show(.settings)
                case .runnerOrder: show(.runnerOrder)
                case .picture: choosingPicture = true
                }
            }
            ScrollViewReader { proxy in
                List {
                    if let problem = model.backendProblem {
                        Section {
                            Label(problem, systemImage: "arrow.down.circle")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                    }
                    if model.connected, let offline = model.offlineText {
                        Section {
                            Label(offline, systemImage: "moon.zzz")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        } footer: {
                            Text("Anything you send waits until it's back.")
                        }
                    }
                    if !model.artifactAccessRequests.isEmpty {
                        Section {
                            ForEach(model.artifactAccessRequests.prefix(4)) { req in
                                let resolving = model.resolvingAccessRequests[req.id]
                                VStack(alignment: .leading, spacing: 10) {
                                    Label(req.headline, systemImage: "globe")
                                        .font(.subheadline.weight(.medium))
                                    HStack(spacing: 8) {
                                        Button {
                                            model.resolveArtifactAccessRequest(req, makePublic: true)
                                        } label: {
                                            if resolving == true {
                                                ProgressView().controlSize(.small)
                                            } else {
                                                Text("Make public")
                                            }
                                        }
                                        .buttonStyle(.borderedProminent)
                                        .controlSize(.small)
                                        .disabled(resolving != nil)
                                        Button {
                                            model.resolveArtifactAccessRequest(req, makePublic: false)
                                        } label: {
                                            if resolving == false {
                                                ProgressView().controlSize(.small)
                                            } else {
                                                Text("Ignore")
                                            }
                                        }
                                        .buttonStyle(.bordered)
                                        .controlSize(.small)
                                        .disabled(resolving != nil)
                                    }
                                }
                                .padding(.vertical, 4)
                            }
                            if let err = model.accessRequestError {
                                Text(err)
                                    .font(.caption)
                                    .foregroundStyle(.red)
                            }
                        }
                    }
                    if !isSearching, !model.starting.isEmpty {
                        Section {
                            ForEach(model.starting) { startingRow($0) }
                        } header: {
                            if model.starting.contains(where: { $0.isQueued(in: model) }) { Text("Queued") }
                        }
                    }
                    let sections = model.sections
                    if isSearching {
                        let typed = self.typed
                        results(search(typed), typed)
                    } else if !model.loaded.contains(.inbox) {
                        LoadingRows()
                    }
                    if !isSearching, model.loaded.contains(.inbox) {
                        // Real sections, so each heading sticks to the top while
                        // its rows scroll under it. A row changing heading flies
                        // there over the list (RowFlight.swift), as a List only
                        // fades a row from one section to another.
                        ForEach(PhoneSection.allCases, id: \.self) { section($0) }
                    }
                }
                // A flat list with the Mac sidebar's headings, not grouped cards.
                .listStyle(.plain)
                .listSectionSeparator(.hidden)
                // Folded headings sit one under another, without the gap an
                // empty section would leave.
                .listSectionSpacing(0)
                .scrollDismissesKeyboard(.interactively)
                .modifier(AsksThreads(asker: asker, words: typed.text))
                .hibernateDialog(for: $hibernateTarget, picked: { putAway($0) })
                // Its own pull to refresh rather than .refreshable, whose spinner
                // holds back until the list's been pulled about 190 pt: the bear
                // blinks at 80, as in the mockup Mike picked, and letting go there
                // refreshes, holding the list open while it does.
                .onScrollGeometryChange(for: CGPoint.self) { CGPoint(x: $0.contentInsets.top, y: $0.contentOffset.y) } action: { _, g in
                    pull.scrolled(offset: g.y, topInset: g.x)
                }
                .onScrollPhaseChange { old, new in
                    if new == .interacting { pull.touching = true }
                    if old == .interacting, new != .interacting {
                        pull.touching = false
                        if pull.letGo() { Task { await refresh() } }
                    }
                }
                .contentMargins(.top, pull.holding ? PullPeek.hold : 0, for: .scrollContent)
                .accessibilityAction(named: "Reconnect") { Task { await refresh() } }
                .overlay { RowFlightLayer() }
                .overlay(alignment: .top) {
                    if !isSearching { PullPeekBear(pull: pull) }
                }
                .environment(\.searched, isSearching ? typed : nil)
                .onChange(of: spoken) { _, words in
                    if let words { UIAccessibility.post(notification: .announcement, argument: words) }
                }
                .onAppear { takePlace(proxy) }
                // `-ThreadbearScrollTo`: once the rows are there.
                .onChange(of: model.loaded.contains(.inbox), initial: true) { _, loaded in
                    guard loaded, let id = model.scrollToThreadId else { return }
                    model.scrollToThreadId = nil
                    let under: PhoneSection = model.sections.running.contains { $0.threadId == id } ? .running
                        : model.sections.starred.contains { $0.threadId == id } ? .starred : .inbox
                    Task {
                        try? await Task.sleep(for: .milliseconds(300))
                        proxy.scrollTo(RowFrames.row(id, under: under), anchor: .top)
                    }
                }
            }
        }
    }

    /// Everything that opens over the inbox or in the stack, on the stack's root
    /// rather than the list, which moves as a Duo's folded: a sheet up then
    /// stays up, with what's typed in it.
    private func opening(_ root: some View) -> some View {
        root
        // Each its own page, though it takes another's place in the stack: kept
        // for the next one, one thread's page had what was picked in another's.
        .navigationDestination(for: OpenThread.self) { open in
            if let page = open.page {
                pageView(page)
            } else if let draft = open.draft {
                ThreadView(threadId: open.id, at: open.message, draft: draft).id(open)
            }
        }
        // One destination for them all. With one `isPresented` each, a push
        // while the app was busy could have SwiftUI rebuild the new page
        // for ever, on a black screen (26 Dec 2026).
        .navigationDestination(item: $page) { pageView($0) }
        .onAppear {
            if model.opensSettingsAtLaunch || model.opensRunnerOrderAtLaunch {
                model.opensSettingsAtLaunch = false
                page = .settings
            }
        }
        .sheet(isPresented: $newTaskShown) { NewTaskSheet() }
        .sheet(isPresented: $projectsShown) {
            ProjectsList { choose($0) }
        }
        // `-ThreadbearProject <projectId>`: start with its sheet open, for screenshots.
        .sheet(item: $projectShown) { target in
            ProjectSheet(target: target) { choose($0) }
        }
        .onAppear {
            let args = ProcessInfo.processInfo.arguments
            if projectShown == nil, let i = args.firstIndex(of: "-ThreadbearProject"), i + 1 < args.count {
                projectShown = ProjectTarget(runnerId: "", projectId: args[i + 1])
            }
            // `-ThreadbearTasks`: start on the Tasks page, for screenshots.
            if args.contains("-ThreadbearTasks") { page = .tasks }
            // `-ThreadbearLivePages`: on Live pages (`-ThreadbearLivePage` opens the first).
            if args.contains("-ThreadbearLivePages") { page = .livePages }
            #if DEBUG
            // `-ThreadbearAvatarMenu`: the menu under your picture open, for screenshots.
            if args.contains("-ThreadbearAvatarMenu") {
                Task {
                    try? await Task.sleep(for: .seconds(1))
                    MenuOpener.openAvatar()
                }
            }
            #endif
            // `-ThreadbearNewTask`: start with New task open (`-ThreadbearNewTaskText <text>` fills it).
            if args.contains("-ThreadbearNewTask") { newTaskShown = true }
        }
        .sheet(isPresented: $composing, onDismiss: {
            composeText = ""
            // Only once the sheet has gone: pushed while it was still
            // sliding away with the keyboard, the thread could open
            // blank on the phone until you went back and in again.
            composeDraft = nil
            if let openShare { model.finishedShared(openShare, started: closingFor != nil) }
            openShare = nil
            closingFor = nil
            if let id = afterCompose, opensStarted { choose(id) }
            afterCompose = nil
            // The next one shared while offline, if there is one.
            if model.sharedDraft == nil { model.openShared() } else { composeShared() }
        }) { [composeDraft, composeText] in
            // Captured, so the body depends on them: read only in here,
            // the sheet came up with what they were before (empty).
            if let composeDraft {
                NewThreadView(draft: composeDraft) {
                    closingFor = $0
                    // Now, not once the sheet has gone: the app closing
                    // in between would open it to be started again.
                    if let openShare { model.finishedShared(openShare, started: true) }
                }
            } else {
                NewThreadView(text: composeText) { closingFor = $0 }
            }
        }
        // A thread that started soon after Start opens, as the sheet
        // used to wait to do, unless you've gone into another or are
        // writing the next one meanwhile.
        .onChange(of: model.justStarted?.threadId) {
            guard let started = model.justStarted else { return }
            model.justStarted = nil
            if started.commandId == closingFor { afterCompose = started.threadId }
            else if !composing, opensStarted { choose(started.threadId) }
        }
        .onChange(of: composing) {
            guard composing else { return }
            openAtCompose = openPlace
            layoutAtCompose = layout
        }
        .onChange(of: model.retryDraft != nil) {
            guard let draft = model.retryDraft else { return }
            model.retryDraft = nil
            composeDraft = draft
            composing = true
        }
        .onChange(of: model.sharedDraft?.id, initial: true) { composeShared() }
        .onChange(of: model.canOpenShared, initial: true) {
            model.openShared()
            composeShared()
        }
        .onChange(of: model.composeText, initial: true) { _, text in
            guard let text else { return }
            composeText = text
            composing = true
            model.composeText = nil
        }
        .modifier(PicturePicker(choosing: $choosingPicture))
        #if DEBUG
        // `-ThreadbearOpenFound`: opens the first of Inside threads, as a tap does.
        .onChange(of: asker.ask.found != nil) { _, found in
            guard found, path.isEmpty, ProcessInfo.processInfo.arguments.contains("-ThreadbearOpenFound") else { return }
            if let first = search(typed).inside.first { choose(first, typed) }
        }
        #endif
        .onChange(of: isSearching, initial: true) { _, searching in model.setSearching(searching) }
        .onChange(of: model.searchText, initial: true) { _, text in
            guard let text else { return }
            query = text
            model.searchText = nil
        }
        .onChange(of: path.isEmpty, initial: true) { _, empty in model.threadOpen = !empty && !beside }
        .onChange(of: path) { old, new in
            drafts.changed(from: old.compactMap(\.draft), to: new.compactMap(\.draft), in: layout)
            forward.pathChanged(from: threads(in: old), to: threads(in: new))
            // `-ThreadbearForward <threadId>`: that thread forward from the
            // first one opened, for screenshots of the swipe card.
            let args = ProcessInfo.processInfo.arguments
            if old.isEmpty, forward.next == nil, let i = args.firstIndex(of: "-ThreadbearForward"), i + 1 < args.count {
                forward = ForwardStack(ids: [args[i + 1]])
            }
        }
        .onChange(of: model.openThreadId, initial: true) { _, id in
            guard let id else { return }
            if beside {
                // The question's in sight already, at the top of the list.
                if !id.hasPrefix("artifact-access-") { choose(id) }
            } else if id.hasPrefix("artifact-access-") {
                // The question is at the top of the Inbox.
                page = nil
                path = []
            } else {
                page = nil
                path = [OpenThread(drafts.takesOver(id, from: openDrafts))]
            }
            model.openThreadId = nil
        }
    }

    @ViewBuilder private func pageView(_ page: InboxPage) -> some View {
        switch page {
        case .settings: if model.opensRunnerOrderAtLaunch { RunnerOrderView() } else { SettingsView() }
        case .runnerOrder: RunnerOrderView()
        case .tasks: TasksPage()
        case .livePages: LivePagesPage()
        }
    }

    private func threads(in path: [OpenThread]) -> [String] { path.filter { $0.page == nil }.map(\.id) }
    private var openDrafts: [MessageDraft<PickedPhoto>] { path.compactMap(\.draft) }

    /// Over what's open: from a link in a thread, or a page.
    private func open(_ threadId: String, at message: FoundMessage? = nil) {
        path.append(OpenThread(drafts.opens(threadId, over: openDrafts, in: layout), message: message))
    }

    /// From the list. Beside it, that's in place of what's open, with no slide:
    /// the list is still there to say what changed.
    private func choose(_ threadId: String, at message: FoundMessage? = nil) {
        let next: [OpenThread]
        switch layout.step(to: threadId, atMessage: message != nil, open: path.map(\.id)) {
        case .push: return open(threadId, at: message)
        case .swap:
            next = [OpenThread(drafts.takesOver(threadId, from: openDrafts), message: message,
                               again: (path.last?.again ?? 0) + (message == nil ? 0 : 1))]
        case let .back(count): next = Array(path.prefix(count))
        case .stay: return
        }
        var still = Transaction()
        still.disablesAnimations = true
        withTransaction(still) {
            // One that was open as it was unfolded, and is under them all.
            if next.first != path.first { page = nil }
            path = next
        }
    }

    private func choose(_ found: FoundThread, _ typed: SearchQuery) {
        choose(found.thread.threadId, at: found.hit.map { FoundMessage(seq: $0.seq, words: typed.words) })
    }

    /// A page from the bar or your picture's menu. Beside the list it goes over
    /// the open thread, which Back then comes back to, in place of any other page.
    private func show(_ new: InboxPage) {
        guard beside else { return page = new }
        guard path.last?.page != new, !(path.isEmpty && page == new) else { return }
        page = nil
        path = path.prefix { $0.page == nil } + [OpenThread(page: new)]
    }

    /// The thread on show beside the list, for its row to be marked.
    private var chosenId: String? {
        guard beside, let open = path.last, open.page == nil else { return nil }
        return open.id
    }

    /// Archived or hibernated from its row.
    private func putAway(_ threadId: String) {
        guard chosenId == threadId, layout.closes(threadId, open: path.map(\.id)) else { return }
        path.removeLast()
    }

    private var openPlace: OpenPlace { OpenPlace(stack: path.map(\.id), page: page) }

    private var opensStarted: Bool {
        layout.opensStarted(askedIn: layoutAtCompose, nothingOpen: path.isEmpty, sameAsWhenAsked: openPlace == openAtCompose)
    }

    /// The list as it was before the Duo was folded or unfolded.
    private func takePlace(_ proxy: ScrollViewProxy) {
        guard let place = listPlace else { return }
        listPlace = nil
        Task {
            // Once its rows are laid out.
            try? await Task.sleep(for: .milliseconds(50))
            if let row = place.row { proxy.scrollTo(row, anchor: .top) }
            // Not under an open thread, whose keyboard it would take.
            if place.searching, beside || (path.isEmpty && page == nil) { searchFocused = true }
        }
    }

    /// Pull to refresh: the bear blinks with a light tap as the list's held open,
    /// the app reconnects to Convex for real, the bear nods, then ducks back
    /// behind the list as it slides home.
    private func refresh() async {
        guard !pull.refreshing else { return }
        pull.refreshing = true
        pull.holding = true
        await model.reconnect()
        if !reduceMotion {
            pull.nods += 1
            try? await Task.sleep(for: .milliseconds(560))
        }
        withAnimation(.easeIn(duration: 0.2)) { pull.ducked = true }
        try? await Task.sleep(for: .milliseconds(200))
        withAnimation(.snappy(duration: 0.32)) { pull.holding = false }
        try? await Task.sleep(for: .milliseconds(320))
        pull.refreshing = false
    }

    /// As on the Mac's sidebar: tap a heading to fold it away, and folded it says
    /// how many it hides. The Inbox never folds.
    @ViewBuilder private func heading(_ section: PhoneSection) -> some View {
        if section == .inbox {
            SectionHeading(title: section.title, icon: section.icon)
                .reportsFrame(RowFrames.heading(section), to: model.rowFrames)
        } else {
            let folded = model.folds.isFolded(section)
            // A tap rather than a Button: a button in a list header
            // is drawn dimmed, so the heading looked disabled.
            SectionHeading(title: section.title, icon: section.icon, fold: .init(folded: folded, count: model.count(section)),
                           bounce: section == .hibernating && !reduceMotion ? model.tucks.bounces : 0)
                .onTapGesture { withAnimation(.snappy(duration: 0.2)) { model.toggle(section) } }
                .accessibilityAction { model.toggle(section) }
                .accessibilityHint(folded ? "Shows these threads" : "Hides these threads")
                // Where a row rises from, or sinks into, while it's folded.
                .reportsFrame(RowFrames.heading(section), to: model.rowFrames)
        }
    }

    /// A heading and its rows, as on the Mac's sidebar. Hibernating and Archived
    /// load only once they're opened, and a folded one with no count (an older
    /// backend) still shows its heading, so there's a way to open it. Empty
    /// sections are left out, Inbox aside, which has the empty view instead.
    @ViewBuilder private func section(_ section: PhoneSection) -> some View {
        let count = model.count(section)
        if section == .inbox {
            let threads = model.threads(section)
            if !threads.isEmpty || !tasks.inboxTasks.isEmpty {
                Section {
                    InboxTaskRows(store: tasks, sheets: taskSheets, all: $allTasks)
                    rows(threads)
                } header: { heading(section) }
            } else if model.sections.isInboxZero {
                // In the Inbox's place, so anything still running sits under it.
                InboxZeroView(celebrating: model.inboxJustCleared)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }
        } else if count != 0 {
            Section {
                if !model.folds.isFolded(section) {
                    if section == .starred || section == .running {
                        rows(model.threads(section), running: section == .running, starred: section == .starred)
                    } else if section == .hibernating {
                        // The scheduled ones are in the inbox list already;
                        // the snoozed ones load once it's opened.
                        hibernatingRows(model.threads(section))
                        if !model.loaded.contains(.hibernating) { LoadingRows(count: 3) }
                    } else if let view = section.view {
                        if !model.loaded.contains(view) {
                            LoadingRows(count: 3)
                        } else {
                            putAwayRows(model.threads(section), from: view)
                        }
                    }
                }
            } header: {
                heading(section)
            }
        }
    }

    /// What the search found, under the same headings as the Mac's sidebar,
    /// the put-away threads too.
    @ViewBuilder private func results(_ search: ThreadSearch, _ typed: SearchQuery) -> some View {
        let ask = asker.ask
        // Only once Convex has answered and every list is in.
        if search.isEmpty, !ask.asking, ask.found != nil || !model.canSearchThreads {
            if everyListIsIn {
                ContentUnavailableView.search(text: typed.text)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            } else {
                LoadingRows(count: 3)
            }
        }
        if !search.starred.isEmpty {
            Section { rows(search.starred, starred: true) } header: { SectionHeading(title: "Starred", icon: "star") }
        }
        if !search.inbox.isEmpty {
            Section { rows(search.inbox) } header: { SectionHeading(title: "Inbox", icon: "tray") }
        }
        if !search.running.isEmpty {
            Section { rows(search.running, running: true) } header: { SectionHeading(title: "Running", icon: "bolt") }
        }
        if !search.hibernating.isEmpty {
            Section { hibernatingRows(search.hibernating) } header: { SectionHeading(title: "Hibernating", icon: "moon.zzz") }
        }
        if !search.archived.isEmpty {
            Section { putAwayRows(search.archived, from: .den) } header: { SectionHeading(title: "Archived", icon: "archivebox") }
        }
        InsideThreads(found: search.inside, ask: ask, words: typed.words) {
            asker.change { $0.reconnected(now: $1) }
        } open: { one in
            choose(one, typed)
        }
    }

    private func search(_ typed: SearchQuery) -> ThreadSearch {
        ThreadSearch(typed, sections: model.sections, hibernating: model.searchable(model.hibernating), archived: model.searchable(model.den),
                     others: model.inbox.map(model.shown), found: model.searchable(asker.ask.found ?? []),
                     unsettled: asker.ask.unsettled, now: model.now, wakes: model.wakes)
    }

    private var everyListIsIn: Bool { model.loaded.isSuperset(of: [.inbox, .hibernating, .den]) }

    /// What a screen reader hears as the search comes to something: this one,
    /// not the words before the last letter typed.
    private var spoken: String? {
        let ask = asker.ask, typed = self.typed
        guard UIAccessibility.isVoiceOverRunning, isSearching, ask.text == typed.text else { return nil }
        if let trouble = ask.trouble { return trouble.text }
        guard ask.found != nil else { return "Searching messages" }
        let search = search(typed)
        let inside = search.inside.count
        if inside > 0 { return inside == 1 ? "1 thread found inside" : "\(inside) threads found inside" }
        guard !ask.asking, everyListIsIn else { return "Searching messages" }
        return search.isEmpty ? "No threads found" : "Nothing found inside threads"
    }

    /// Hibernating or archived rows: open on a tap, and swipe to bring
    /// back.
    private func putAwayRows(_ threads: [PhoneThread], from view: ThreadsView) -> some View {
        ForEach(threads) { putAwayRow($0, from: view) }
    }

    private func putAwayRow(_ thread: PhoneThread, from view: ThreadsView) -> some View {
        Button { choose(thread.threadId) } label: { ThreadRow(thread: thread) }
            .buttonStyle(.plain)
            .listRowInsets(ThreadRow.insets)
            .listRowSeparator(.hidden)
            .chosenRow(chosenId == thread.threadId)
            .bringBackSwipe(thread, from: view)
    }

    /// Under Hibernating, snoozed threads wake with a swipe. One only
    /// waiting on a schedule isn't snoozed, so it gets an inbox row that
    /// says when the schedule runs, and can be hibernated for real.
    private func hibernatingRows(_ threads: [PhoneThread]) -> some View {
        ForEach(threads) { thread in
            if InboxSections.isSnoozed(thread, now: model.now) {
                putAwayRow(thread, from: .hibernating)
            } else {
                row(thread, scheduled: true)
            }
        }
    }

    /// A new thread the runner hasn't made yet. A failed one opens the sheet
    /// again with what was typed, or swipes away.
    private func startingRow(_ row: StartingThread) -> some View {
        Button { if row.failed != nil { model.retryStarting(row) } } label: { StartingRow(row: row) }
            .buttonStyle(.plain)
            .allowsHitTesting(row.failed != nil)
            .listRowInsets(ThreadRow.insets)
            .listRowSeparator(.hidden)
            .swipeActions(edge: .trailing) {
                if row.failed != nil {
                    Button(role: .destructive) { model.dropStarting(row.id) } label: { Label("Remove", systemImage: "xmark") }
                }
            }
    }

    /// Each row's id says its heading too, so a row changing heading is one going
    /// and another coming, not the same row moved: a List moving one between
    /// sections redrew its old look sliding about inside the new row. The
    /// picture flying over the list (RowFlight.swift) is what travels.
    private func rows(_ threads: [PhoneThread], running: Bool = false, starred: Bool = false) -> some View {
        let under: PhoneSection = running ? .running : starred ? .starred : .inbox
        return ForEach(threads.map { (key: RowFrames.row($0.threadId, under: under), thread: $0) }, id: \.key) {
            row($0.thread, running: running, starred: starred)
        }
    }

    @ViewBuilder private func row(_ thread: PhoneThread, running: Bool = false, scheduled: Bool = false, starred: Bool = false) -> some View {
        // Starred rows stay here even while asleep.
        let asleep = starred && InboxSections.isSnoozed(thread, now: model.now)
        // A plain row, not a NavigationLink: the Mac's rows have no
        // chevron, and the status sits where it would go.
        let under: PhoneSection = running ? .running : scheduled ? .hibernating : starred ? .starred : .inbox
        let task = under == .inbox ? tasks.inboxHeld[thread.threadId] : nil
        Button { choose(thread.threadId) } label: {
            ThreadRow(thread: thread, underRunning: running, wake: scheduled ? model.wakes[thread.threadId] : nil, asleep: asleep, held: task)
                .reportsFrame(RowFrames.row(thread.threadId, under: under), to: model.rowFrames)
                // Flying here from another heading: the picture stands in until it lands.
                .opacity(model.flights[thread.threadId] == nil ? 1 : 0)
                // At once, both ways: the list's change is animated, and fading
                // in it showed a ghost of the row under the picture as it landed.
                .animation(nil, value: model.flights[thread.threadId] == nil)
                // Off to the left, the way a swipe to archive goes.
                .offset(x: model.slidingOff.contains(thread.threadId) && !reduceMotion ? -500 : 0)
                // Hibernating goes down instead, towards its heading.
                .offset(y: model.sinking.contains(thread.threadId) && !reduceMotion ? 14 : 0)
                .scaleEffect(model.sinking.contains(thread.threadId) && !reduceMotion ? 0.96 : 1)
                .opacity(model.slidingOff.contains(thread.threadId) || model.sinking.contains(thread.threadId) ? 0 : 1)
        }
        .buttonStyle(.plain)
        .listRowInsets(ThreadRow.insets)
        .listRowSeparator(.hidden)
        .chosenRow(chosenId == thread.threadId)
        .swipeActions(edge: .trailing) {
            Button { archive(thread) } label: { Label("Archive", systemImage: "archivebox") }
                .tint(.brown)
        }
        .swipeActions(edge: .leading) {
            if asleep {
                Button { perform(thread, .wake) } label: { Label("Wake", systemImage: "sun.max") }
                    .tint(.accentColor)
            } else {
                Button { hibernateTarget = thread } label: { Label("Hibernate", systemImage: "moon.zzz") }
                    .tint(.indigo)
            }
            if model.canStar { starButton(thread).tint(.yellow) }
        }
        .contextMenu {
            if model.canStar { starButton(thread) }
            if asleep {
                Button { perform(thread, .wake) } label: { Label("Wake", systemImage: "sun.max") }
            } else {
                Button { hibernateTarget = thread } label: { Label("Hibernate…", systemImage: "moon.zzz") }
            }
            Button { archive(thread) } label: { Label("Archive", systemImage: "archivebox") }
            Button { renameTarget = thread } label: { Label("Rename…", systemImage: "pencil") }
            if let task = task?.task {
                Button { taskSheets.open = .init(id: task.id) } label: { Label("Open Task #\(task.number)", systemImage: "checklist") }
            }
            if thread.unread || thread.needsYou {
                Button { perform(thread, .markSeen) } label: { Label("Mark as read", systemImage: "envelope.open") }
            }
            Button { UIPasteboard.general.string = thread.threadId } label: { Label("Copy Thread ID", systemImage: "number") }
        }
    }

    private func starButton(_ thread: PhoneThread) -> some View {
        let starred = thread.starredAt != nil
        return Button { perform(thread, .star(!starred)) } label: {
            Label(starred ? "Remove Star" : "Star", systemImage: starred ? "star.slash" : "star")
        }
    }

    private func archive(_ thread: PhoneThread) {
        model.archive(thread.threadId)
        putAway(thread.threadId)
    }

    /// Shown at once (AppModel.shown), back with why if it's refused.
    private func perform(_ thread: PhoneThread, _ change: ThreadChange) {
        model.change(thread.threadId, change)
    }
}

extension View {
    /// Wake a hibernating thread, or put an archived one back in the inbox.
    func bringBackSwipe(_ thread: PhoneThread, from view: ThreadsView) -> some View {
        modifier(BringBackSwipe(thread: thread, view: view))
    }
}

private struct BringBackSwipe: ViewModifier {
    @Environment(AppModel.self) private var model
    var thread: PhoneThread
    var view: ThreadsView

    func body(content: Content) -> some View {
        content.swipeActions(edge: .trailing) {
            Button {
                // Gone from this list at once, back with why if it's refused.
                model.change(thread.threadId, view == .den ? .unarchive : .wake)
            } label: {
                Label(view == .den ? "Back to inbox" : "Wake", systemImage: view == .den ? "tray.and.arrow.up" : "sun.max")
            }
            .tint(.accentColor)
        }
    }
}

/// A row as the Mac sidebar draws one: the project's tile two lines tall,
/// the title across the width, and under it where the thread belongs and
/// what it's doing, with the unread dot (or the done tick) in the gutter
/// left of the tile.
/// A thread row's look for a new thread on its way: what was asked, and
/// "Starting" with a spinner where a working row's time goes, until the
/// runner has made it and its own row takes over.
private extension StartingThread {
    @MainActor func target(in model: AppModel) -> PhoneRunner? {
        if let id = draft.runnerId { return model.startTargets.first { $0.runnerId == id } }
        return model.startTargets.count == 1 ? model.startTargets.first : nil
    }

    @MainActor func isQueued(in model: AppModel) -> Bool {
        failed == nil && (onPhone || !model.connected || target(in: model)?.isOnline(at: model.now) == false)
    }
}

private struct StartingRow: View {
    @Environment(AppModel.self) private var model
    var row: StartingThread

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            if row.isQueued(in: model) {
                Image(systemName: row.onPhone ? "icloud.and.arrow.up" : "clock")
                    .frame(width: 36, height: 36)
                    .background(.quaternary, in: RoundedRectangle(cornerRadius: 10))
            } else {
                ProjectTiles(projects: [], runnerId: "")
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.body)
                    .foregroundStyle(row.failed == nil ? .secondary : .primary)
                    .lineLimit(1)
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(line2).font(.subheadline).foregroundStyle(row.isQueued(in: model) ? Color.orange : Color.secondary).lineLimit(2)
                    Spacer(minLength: 6)
                    if row.failed != nil {
                        Text("Failed").font(.footnote.weight(.medium)).foregroundStyle(Look.failed)
                    } else if !row.isQueued(in: model) {
                        HStack(alignment: .firstTextBaseline, spacing: 5) {
                            ProgressView()
                                .controlSize(.mini)
                                .tint(.accentColor)
                                .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
                            Text("Starting")
                        }
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Color.accentColor)
                    }
                }
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint(row.failed != nil ? "Opens it again to try once more" : "")
    }

    private var title: String {
        let first = row.message.split(whereSeparator: \.isNewline).first.map(String.init) ?? ""
        if !first.isEmpty { return first }
        let photos = row.draft.photos.count
        return photos == 1 ? "A photo" : "\(photos) photos"
    }

    private var line2: String {
        if let failed = row.failed { return "Tap to try again · \(failed)" }
        let target = row.target(in: model)
        if row.onPhone { return "On this phone · Will send to \(target?.name ?? "your runner")" }
        guard let runner = target else { return "Queued" }
        if row.isQueued(in: model) { return "Waiting for \(runner.name) · You can close the app" }
        return runner.name
    }
}

struct ThreadRow: View {
    @Environment(AppModel.self) private var model
    var thread: PhoneThread
    /// Under the Running heading a working row shows just its spinner and
    /// time, as on the Mac: the heading says what it's doing.
    var underRunning = false
    /// Under the Waiting heading, the schedule that messages it next: the
    /// row says when, where the time would be, as on the Mac.
    var wake: PhoneSchedule?
    /// Under Starred and hibernating: a moon says so, as there's no heading to.
    var asleep = false
    /// The task it stands for in the Inbox, which isn't listed over the threads.
    var held: InboxTasks.Held?

    @Environment(\.searched) private var searched

    /// Room on the left for the gutter mark; the trailing edge like the Mac's.
    static let insets = EdgeInsets(top: 6, leading: 28, bottom: 6, trailing: 16)

    var body: some View {
        let kind = RowStatus.kind(thread, now: model.now)
        HStack(alignment: .center, spacing: 10) {
            ProjectTiles(projects: thread.projects ?? [], runnerId: thread.runnerId)
                .overlay(alignment: .leading) {
                    if model.landing.contains(thread.threadId) {
                        // On its way to a new heading: the mark pops in as it lands.
                    } else if done {
                        // Finished with nothing needed: a tick where the
                        // unread dot would be.
                        Image(systemName: "checkmark")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(Color.accentColor)
                            .frame(width: 10, height: 10)
                            .offset(x: -19)
                            .accessibilityLabel("Done, unread")
                            .transition(Juice.popIn)
                    } else if unread {
                        Circle()
                            .fill(Color.accentColor)
                            .frame(width: 7, height: 7)
                            .offset(x: -17)
                            .accessibilityLabel("Needs you")
                            .transition(Juice.popIn)
                    }
                }
            VStack(alignment: .leading, spacing: 3) {
                title(of: thread)
                    .font(.body.weight(emphasised ? .semibold : .regular))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        if let startedBy = thread.startedBy {
                            // Mike didn't start it: the mark alone says so,
                            // before the place every row names.
                            Image(systemName: UIImage(systemName: startedBy.symbol) == nil ? "wrench.and.screwdriver" : startedBy.symbol)
                                .font(.footnote)
                                .accessibilityLabel(thread.bylineText ?? startedBy.label)
                        }
                        if let held { ThreadTaskTag(held: held, today: TaskDay(date: model.now)) }
                        Text(line2)
                            .font(.subheadline)
                            .lineLimit(1)
                    }
                    .foregroundStyle(.secondary)
                    Spacer(minLength: 6)
                    if asleep {
                        Image(systemName: "moon.zzz").font(.footnote).foregroundStyle(Look.faint).accessibilityLabel("Hibernating")
                    }
                    trailing(kind)
                }
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// The Mac's ThreadRowLook, as far as the phone's row knows: unread
    /// with nothing waiting on Mike is "done" (a tick); needing him, a dot.
    private var done: Bool { RowStatus.kind(thread, now: model.now) == .time && thread.unread && !RowStatus.wantsYou(thread) }
    private var unread: Bool {
        let kind = RowStatus.kind(thread, now: model.now)
        return kind == .needsYou || (RowStatus.wantsYou(thread) && kind != .working) || done
    }
    private var emphasised: Bool { RowStatus.wantsYou(thread) || RowStatus.kind(thread, now: model.now) == .needsYou || done }

    /// Its name, with what's searched for marked.
    private func title(of thread: PhoneThread) -> Text {
        let title = model.title(of: thread)
        guard let searched else { return Text(verbatim: title) }
        return Text(AttributedString(title).marking { searched.spans(inTitle: $0) })
    }

    private var line2: String {
        var parts = [thread.placeText]
        // What a hibernating thread waits for, before where it is.
        if let wake = InboxSections.wakeLine(thread, now: model.now) { parts.insert(wake, at: 0) }
        if let runner = model.runnerName(thread.runnerId) { parts.append(runner) }
        if let working = thread.working, RowStatus.showsWorkingLine(thread) { parts.append(working) }
        return parts.joined(separator: " · ")
    }

    @ViewBuilder private func trailing(_ kind: RowStatus.Kind) -> some View {
        switch kind {
        case .working:
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                ProgressView()
                    .controlSize(.mini)
                    .tint(.accentColor)
                    .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
                // How long the turn has run, ticking once a second.
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    let elapsed = RowStatus.workingLabel(since: thread.workingSince(now: context.date), now: context.date)
                    Text(underRunning ? elapsed : "Working " + elapsed)
                        .monospacedDigit()
                        .contentTransition(.numericText(countsDown: false))
                        .animation(.default, value: elapsed)
                }
            }
            .font(.footnote.weight(.medium))
            .foregroundStyle(Color.accentColor)
        case .needsYou:
            // The dot before the tile says it, as on the Mac.
            Text(RelativeTime.short(thread.lastActivityAt, now: model.now)).font(.footnote).monospacedDigit().foregroundStyle(Look.faint)
        case .failed:
            Text("Failed").font(.footnote.weight(.medium)).foregroundStyle(Look.failed)
        case .waitingForRoom, .waitingForConnection:
            // Waiting for a usage reset or internet: carries on by itself.
            Text(RowStatus.text(thread, now: model.now)).font(.footnote).foregroundStyle(Look.faint).lineLimit(1)
        case .stopped:
            Text("Stopped").font(.footnote).foregroundStyle(.secondary)
        case .time where thread.woke != nil:
            // Back from hibernating by itself; the time comes back once
            // it's been opened.
            Text(RowStatus.text(thread, now: model.now)).font(.footnote.weight(.medium)).foregroundStyle(Color.accentColor)
        case .time where wake?.nextRunAt != nil:
            // When its schedule messages it next: "10:42", "Mon 10:42".
            Text(RelativeTime.clock(wake?.nextRunAt ?? model.now, now: model.now))
                .font(.footnote).monospacedDigit().foregroundStyle(Look.faint)
                // phone:wakes has no whenText (backend API 45): the time then.
                .accessibilityLabel("Scheduled: \(wake.map { $0.whenText.isEmpty ? RelativeTime.clock($0.nextRunAt ?? model.now, now: model.now) : $0.whenText } ?? "")")
        case .time:
            Text(RowStatus.text(thread, now: model.now)).font(.footnote).monospacedDigit().foregroundStyle(Look.faint)
        }
    }
}

/// The inbox's pull, kept apart from InboxView so only the bear redraws as it
/// changes (`PullPeek` has the sums).
@MainActor @Observable
final class PullState {
    private(set) var peek = PullPeek()
    /// Held open while it reconnects: the whole head shows.
    var refreshing = false {
        didSet { if refreshing { ducked = false } }
    }
    /// Gone back down behind the list, until the list is home again.
    var ducked = false
    var blinks = 0
    var nods = 0

    /// The list held open below the search field while it reconnects.
    var holding = false
    /// A finger's on the list.
    var touching = false
    /// The list isn't at its top.
    @ObservationIgnored private(set) var isScrolled = false
    @ObservationIgnored private let tap = UIImpactFeedbackGenerator(style: .light)

    func scrolled(offset: CGFloat, topInset: CGFloat) {
        isScrolled = offset + topInset > 1
        var next = peek
        next.scrolled(offset: offset, topInset: topInset, refreshing: refreshing)
        if touching, !refreshing, next.pulling(gap: next.gap) {
            // The refresh point: a blink and a light tap, so he knows letting go will do it.
            blinks += 1
            tap.impactOccurred()
        }
        // Every scroll lands here: only a change is news.
        if next != peek { peek = next }
        if ducked, !refreshing, peek.gap == 0 { ducked = false }
    }

    func letGo() -> Bool { peek.letGo() }
}

/// The sat bear's head coming up over the top of the inbox as it's pulled
/// down, in the gap between the search field and the list, as far as the
/// pull goes. Under Reduce Motion it fades in whole rather than rising.
private struct PullPeekBear: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var pull: PullState

    var body: some View {
        let gap = pull.peek.gap
        let rising = pull.refreshing ? PullPeek.head : PullPeek.shown(gap: gap)
        let shown = pull.ducked ? 0 : reduceMotion ? (rising > 0 ? PullPeek.head : 0) : rising
        // The list's first heading has room above its words, so the bear can
        // come up from just behind them.
        let room = gap + 10
        PeekingBear(size: 64, blinks: pull.blinks, nods: pull.nods)
            .foregroundStyle(.secondary)
            .offset(y: room - shown)
            .opacity(reduceMotion && shown == 0 ? 0 : 1)
            .animation(reduceMotion ? .easeOut(duration: 0.15) : nil, value: shown)
            .frame(maxWidth: .infinity, maxHeight: room, alignment: .top)
            .frame(height: room, alignment: .top)
            .clipped()
            .allowsHitTesting(false)
            .opacity(gap > 0 || pull.refreshing ? 1 : 0)
    }
}

/// "Nothing in the inbox". Having just taken the last row away, the bear stands
/// up and gives one wave as the row's collapse finishes, with one soft tap, as the
/// Mac's InboxZero does. Open the app to an empty inbox and it just sits there:
/// it's a reward for clearing it, not a launch animation.
private struct InboxZeroView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown: Bool
    @State private var waves = 0
    @State private var taps = 0

    init(celebrating: Bool) {
        // Hidden from the first frame when it's about to rise, or it flashes.
        _shown = State(initialValue: !celebrating)
    }

    var body: some View {
        ContentUnavailableView {
            Label { Text("Nothing in the inbox") } icon: { WaveOnceBear(size: 46, waves: waves) }
        } description: {
            Text("Threads that finish or need you turn up here.")
        }
        .opacity(shown ? 1 : 0)
        .offset(y: shown || reduceMotion ? 0 : 8)
        .sensoryFeedback(.impact(flexibility: .soft, intensity: 0.6), trigger: taps)
        .onAppear {
            // Asked here rather than from the archive call: the List only puts
            // this row in as the last one starts to collapse.
            guard model.takeInboxCleared() else { shown = true; return }
            if reduceMotion {
                withAnimation(.easeOut(duration: 0.2)) { shown = true }
                taps += 1
                return
            }
            // The collapse is 250 ms, then 100 ms, then the snappy rise. Waited for
            // here rather than with the animation's delay: a change made as a
            // List's row appears goes in with its first frame, not animated.
            Task {
                try? await Task.sleep(for: .milliseconds(350))
                withAnimation(.snappy(duration: 0.4)) { shown = true }
                try? await Task.sleep(for: .milliseconds(250))
                waves += 1
                taps += 1
            }
        }
    }
}

/// A small note at the bottom when Convex can't be reached, or a call failed.
struct ConnectionToast: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Group {
            // First: a change that couldn't be sent says so while there's no connection.
            if let error = model.lastError {
                toast(error, icon: "exclamationmark.triangle")
                    .onTapGesture { model.clearError() }
                    .task(id: error) {
                        // Cancelled by the picker closing (it has one of these too), or by another error: that one stays.
                        guard (try? await Task.sleep(for: .seconds(6))) != nil, model.lastError == error else { return }
                        model.clearError()
                    }
            } else if !model.connected {
                toast("Reconnecting…", icon: "wifi.slash")
            }
        }
        .animation(.default, value: model.connected)
        .animation(.default, value: model.lastError)
    }

    private func toast(_ text: String, icon: String) -> some View {
        Label(text, systemImage: icon)
            .font(.footnote)
            .lineLimit(2)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(.regularMaterial, in: Capsule())
            .padding(.horizontal)
            .transition(.move(edge: .bottom).combined(with: .opacity))
    }
}

extension View {
    /// The Hibernate presets as a dialog, for a swipe or a menu. `leaving` is
    /// for a thread's own page: picking one goes back to the inbox, as archive
    /// does, rather than leaving him on a thread he's just put to sleep.
    /// `picked` hears which thread it was, for the list to close it beside it.
    func hibernateDialog(for target: Binding<PhoneThread?>, leaving: (() -> Void)? = nil, picked: ((String) -> Void)? = nil) -> some View {
        modifier(HibernateDialog(target: target, leaving: leaving, picked: picked))
    }
}

private struct HibernateDialog: ViewModifier {
    @Environment(AppModel.self) private var model
    @Binding var target: PhoneThread?
    var leaving: (() -> Void)?
    var picked: ((String) -> Void)?

    func body(content: Content) -> some View {
        content.confirmationDialog("Hibernate until", isPresented: Binding(get: { target != nil }, set: { if !$0 { target = nil } }),
                                   titleVisibility: .visible, presenting: target) { thread in
            ForEach(Hibernate.presets(now: .now)) { preset in
                Button(preset.title) { change(thread, .snooze(until: preset.date), detail: preset.title) }
            }
            Button("Until the runner restarts") { change(thread, .snoozeUntilRestart, detail: "Until restart") }
        }
    }

    private func change(_ thread: PhoneThread, _ change: ThreadChange, detail: String?) {
        model.hibernate(thread.threadId, change, detail: detail, leavingThread: leaving != nil)
        leaving?()
        picked?(thread.threadId)
    }
}

extension View {
    /// Asks for a thread's new title, filled in with its current one.
    func renameDialog(for target: Binding<PhoneThread?>) -> some View {
        modifier(RenameDialog(target: target))
    }
}

private struct RenameDialog: ViewModifier {
    @Environment(AppModel.self) private var model
    @Binding var target: PhoneThread?
    @State private var text = ""

    func body(content: Content) -> some View {
        content
            .alert("Rename thread", isPresented: Binding(get: { target != nil }, set: { if !$0 { target = nil } }), presenting: target) { thread in
                TextField("Title", text: $text)
                    .submitLabel(.done)
                Button("Cancel", role: .cancel) {}
                Button("Rename") { model.rename(thread.threadId, to: text) }
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .onChange(of: target?.threadId) {
                if let thread = target { text = model.shown(thread).title }
            }
    }
}

/// Grey placeholder rows, shaped like thread rows, while a list waits for
/// its first answer from Convex, so a list that's loading doesn't look
/// empty.
struct LoadingRows: View {
    var count = 6
    @State private var dim = false

    var body: some View {
        ForEach(0..<count, id: \.self) { i in
            HStack(alignment: .center, spacing: 10) {
                RoundedRectangle(cornerRadius: 5).frame(width: 22, height: 22)
                VStack(alignment: .leading, spacing: 7) {
                    // Varied widths, so it reads as rows of titles rather than bars.
                    Capsule().frame(width: [190, 150, 220, 170, 130, 200][i % 6], height: 11)
                    Capsule().frame(width: [110, 90, 130, 80, 120, 100][i % 6], height: 9)
                }
                Spacer()
                Capsule().frame(width: 24, height: 9)
            }
            .foregroundStyle(Color(.tertiarySystemFill))
            .opacity(dim ? 0.45 : 1)
            .listRowInsets(ThreadRow.insets)
            .listRowSeparator(.hidden)
            .accessibilityHidden(true)
        }
        .onAppear {
            withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { dim = true }
        }
        .accessibilityElement()
        .accessibilityLabel("Loading threads")
    }
}
