import SwiftUI

/// The sheet after you tap Threadbear in the share list: a note, what's being
/// shared, and Start.
struct ShareView: View {
    @Bindable var model: ShareModel
    @FocusState private var writing: Bool

    private var busy: Bool { [.sending, .started, .kept].contains(model.phase) }

    private var failed: Bool {
        if case .failed = model.phase { true } else { false }
    }

    var body: some View {
        NavigationStack {
            Group {
                if model.pairing == nil {
                    // Not paired, or Threadbear hasn't been opened since it was installed.
                    ContentUnavailableView("Open Threadbear first", systemImage: "iphone.slash",
                                           description: Text("Then share this again. If it asks you to pair, go to **Settings › Phone & browser › Show the code** in Threadbear on your Mac, and scan it."))
                } else {
                    form
                }
            }
            .navigationTitle("New thread")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { model.cancel() }
                        .disabled(model.phase == .started || model.phase == .kept)
                }
                ToolbarItem(placement: .confirmationAction) {
                    if model.phase == .sending || model.phase == .loading, model.pairing != nil {
                        ProgressView()
                    } else {
                        Button(failed ? "Try again" : "Start") { model.start() }
                            .disabled(!model.canStart)
                    }
                }
            }
        }
        .interactiveDismissDisabled(busy)
    }

    private var form: some View {
        Form {
            status
            Section {
                TextField("What should it do?", text: $model.note, axis: .vertical)
                    .lineLimit(3...8)
                    .focused($writing)
                    .disabled(busy || model.maybeStarted)
            }
            if !model.pictures.isEmpty {
                Section {
                    ScrollView(.horizontal) {
                        HStack(spacing: 10) {
                            ForEach(model.pictures) { picture in
                                Image(uiImage: picture.thumbnail)
                                    .resizable()
                                    .scaledToFit()
                                    .frame(height: 160)
                                    .clipShape(.rect(cornerRadius: 10))
                                    .accessibilityLabel("Picture to share")
                            }
                        }
                    }
                }
            }
            if !model.words.isEmpty {
                Section {
                    // All of it: nothing goes that you couldn't read here first.
                    Text(model.words.joined(separator: "\n\n"))
                        .font(.callout)
                        .foregroundStyle(.secondary)
                }
            }
            if model.missing > 0 {
                Text(model.missing == 1 ? "One item couldn't be added." : "\(model.missing) items couldn't be added.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .onAppear { writing = true }
    }

    @ViewBuilder private var status: some View {
        switch model.phase {
        case .started:
            Label("Thread started", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
        case .kept:
            Label("Saved. Open Threadbear to start it.", systemImage: "tray.and.arrow.down.fill")
        case .failed(let failure):
            Section {
                Label(failure.localizedDescription, systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.orange)
                if failure == .offline {
                    Button("Save it for later") { model.keep() }
                }
            }
        case .loading, .ready, .sending:
            EmptyView()
        }
    }
}
