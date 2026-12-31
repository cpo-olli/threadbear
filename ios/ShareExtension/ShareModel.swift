import Foundation
import Observation
import UIKit
import UniformTypeIdentifiers

/// What's being shared, and sending it.
@MainActor @Observable final class ShareModel {
    enum Phase: Equatable {
        case loading, ready, sending, started, kept
        case failed(ShareFailure)
    }

    struct Picture: Identifiable {
        let id = UUID()
        let jpeg: Data
        let thumbnail: UIImage
        /// Once it's up, so trying again doesn't send it twice.
        var storageId: String?
    }

    var note = ""
    private(set) var phase = Phase.loading
    private(set) var pictures: [Picture] = []
    private(set) var words: [String] = []
    /// Something was shared that couldn't be read, so it isn't left out silently.
    private(set) var missing = 0
    let pairing = SharedPairingStore.loadForThisInstall()
    @ObservationIgnored var close: () -> Void = {}
    @ObservationIgnored private var sending: Task<Void, Never>?
    @ObservationIgnored private let startKey = ShareSender.startKey()
    /// A start went and no answer came. From then on the words stay as they
    /// were sent (the backend knows them by `startKey`, so changed ones would
    /// be dropped), and it can't be kept for later, which could start it twice.
    private(set) var maybeStarted = false

    var isEmpty: Bool { pictures.isEmpty && words.isEmpty && note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    var canStart: Bool {
        guard pairing != nil, !isEmpty else { return false }
        return switch phase {
        case .ready, .failed: phase != .failed(.signedOut)
        case .loading, .sending, .started, .kept: false
        }
    }

    func load(_ items: [NSExtensionItem]) async {
        var pieces: [String] = []
        for item in items {
            if let text = item.attributedContentText?.string { pieces.append(text) }
            // One at a time: an extension has little memory for pictures.
            for provider in (item.attachments ?? []).map(Attachment.init) {
                switch await provider.read() {
                case .picture(let picture) where pictures.count < PhotoPrep.maxPhotos:
                    pictures.append(Picture(jpeg: picture.jpeg, thumbnail: UIImage(cgImage: picture.thumbnail)))
                case .words(let text): pieces.append(text)
                case .picture, .unreadable: missing += 1
                }
            }
        }
        words = SharedWords.tidy(pieces)
        phase = .ready
    }

    func start() {
        guard canStart, let pairing = stillPaired() else { return }
        phase = .sending
        let message = SharedWords.message(note: note, shared: words)
        sending = Task {
            let sender = ShareSender(pairing: pairing)
            do {
                for i in pictures.indices where pictures[i].storageId == nil {
                    pictures[i].storageId = try await sender.upload(pictures[i].jpeg)
                }
                try Task.checkCancellation()
                try await sender.start(text: message, images: pictures.compactMap(\.storageId), startKey: startKey)
                phase = .started
                await closeSoon()
            } catch let failure as ShareFailure {
                failed(failure)
            } catch is CancellationError {
            } catch {
                phase = .failed(.refused(error.localizedDescription))
            }
        }
    }

    private func failed(_ failure: ShareFailure) {
        if failure == .unsure { maybeStarted = true }
        // Up but not used: the backend may have cleared them out since.
        if case .refused = failure { for i in pictures.indices { pictures[i].storageId = nil } }
        phase = .failed(failure == .offline && maybeStarted ? .unsure : failure)
    }

    /// The pairing, if the app hasn't unpaired or paired elsewhere while this
    /// sheet was open.
    private func stillPaired() -> SharedPairing? {
        if let pairing, SharedPairingStore.loadForThisInstall() == pairing { return pairing }
        phase = .failed(.signedOut)
        return nil
    }

    /// Offline: left for the app to open in its New thread sheet.
    func keep() {
        guard phase == .failed(.offline), let pairing = stillPaired() else { return }
        do {
            guard let outbox = ShareOutbox.shared() else { throw CocoaError(.fileNoSuchFile) }
            try outbox.save(text: SharedWords.message(note: note, shared: words), photos: pictures.map(\.jpeg), for: pairing.deploymentURL)
            phase = .kept
            Task { await closeSoon() }
        } catch {
            phase = .failed(.refused("Couldn't save it: \(error.localizedDescription)"))
        }
    }

    func cancel() {
        sending?.cancel()
        close()
    }

    /// Long enough to read that it worked.
    private func closeSoon() async {
        try? await Task.sleep(for: .seconds(1))
        close()
    }
}

/// One shared thing. NSItemProvider isn't marked Sendable, but it's made to
/// be read from any thread.
nonisolated struct Attachment: @unchecked Sendable {
    enum Content: Sendable {
        case picture(PhotoPrep.Prepared), words(String), unreadable
    }

    let provider: NSItemProvider

    func read() async -> Content {
        if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
            switch await imageFile() {
            case .picture(let picture): return .picture(picture)
            case .refused: return .unreadable
            case .noFile: return await imageItem().map(Content.picture) ?? .unreadable
            }
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
           !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            return await item(.url) { ($0 as? URL)?.absoluteString }.map(Content.words) ?? .unreadable
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            return await item(.plainText) { value in
                if let text = value as? String { return text }
                if let data = value as? Data { return data.count <= Self.maxTextBytes ? String(data: data, encoding: .utf8) : nil }
                guard let url = value as? URL, Self.small(url, most: Self.maxTextBytes) else { return nil }
                return try? String(contentsOf: url, encoding: .utf8)
            }.map(Content.words) ?? .unreadable
        }
        return .unreadable
    }

    /// `refused` is final: asking for the same picture in memory instead would
    /// load what was just turned down.
    private enum ImageFile: Sendable { case picture(PhotoPrep.Prepared), refused, noFile }

    /// As a file, so its size is known before it's read (PhotoWords.pastedData),
    /// and made ready before iOS takes the file away: mapped, never all of it
    /// in an extension's little memory.
    private func imageFile() async -> ImageFile {
        await withCheckedContinuation { done in
            _ = provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
                guard let url else { return done.resume(returning: .noFile) }
                done.resume(returning: Self.prepared(fileAt: url).map(ImageFile.picture) ?? .refused)
            }
        }
    }

    /// The screenshot editor hands over a picture in memory, with no file.
    private func imageItem() async -> PhotoPrep.Prepared? {
        await item(.image) { value in
            if let url = value as? URL { return Self.prepared(fileAt: url) }
            return autoreleasepool { ((value as? Data) ?? (value as? UIImage).flatMap(Self.png(of:))).flatMap(PhotoPrep.prepared(from:)) }
        }
    }

    private static func prepared(fileAt url: URL) -> PhotoPrep.Prepared? {
        guard small(url) else { return nil }
        return autoreleasepool { (try? Data(contentsOf: url, options: .alwaysMapped)).flatMap(PhotoPrep.prepared(from:)) }
    }

    /// Made smaller first: a PNG of a whole camera photo is more than an
    /// extension may hold.
    private static func png(of image: UIImage) -> Data? {
        let size = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        let shrink = CGFloat(PhotoPrep.maxPixels) / max(size.width, size.height, 1)
        guard shrink < 1 else { return image.pngData() }
        return image.preparingThumbnail(of: CGSize(width: size.width * shrink, height: size.height * shrink))?.pngData()
    }

    private func item<T: Sendable>(_ type: UTType, _ read: @escaping @Sendable (Any?) -> T?) async -> T? {
        await withCheckedContinuation { done in
            provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { value, _ in done.resume(returning: read(value)) }
        }
    }

    /// Far more than the words a message takes (SharedWords.maxScalars).
    private static let maxTextBytes = 1024 * 1024

    private static func small(_ url: URL, most: Int = PhotoPrep.maxSourceBytes) -> Bool {
        ((try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize).map { $0 <= most } ?? false
    }
}
