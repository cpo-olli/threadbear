import Foundation
import Testing
@testable import ThreadbearKit

/// The share extension's half of starting a thread (ShareStart.swift).
struct ShareStartTests {
    private let pairing = SharedPairing(deploymentURL: URL(string: "https://bear-1.convex.cloud")!, token: "tok")

    /// Answers each request in turn and keeps what was asked.
    private actor Server {
        var answers: [Result<(String, Int), URLError>]
        private(set) var asked: [(url: String, type: String?, body: Data)] = []
        init(_ answers: [Result<(String, Int), URLError>]) { self.answers = answers }
        func answer(_ request: URLRequest, _ body: Data) throws -> (Data, Int) {
            asked.append((request.url!.absoluteString, request.value(forHTTPHeaderField: "Content-Type"), body))
            let (text, status) = try answers.removeFirst().get()
            return (Data(text.utf8), status)
        }
        private func json(_ i: Int) -> [String: Any] { (try? JSONSerialization.jsonObject(with: asked[i].body) as? [String: Any]) ?? [:] }
        func args(_ i: Int) -> String {
            let data = try? JSONSerialization.data(withJSONObject: json(i)["args"] ?? [:], options: [.sortedKeys])
            return String(decoding: data ?? Data(), as: UTF8.self)
        }
        func path(_ i: Int) -> String? { json(i)["path"] as? String }
    }

    private func sender(_ server: Server) -> ShareSender {
        ShareSender(pairing: pairing) { try await server.answer($0, $1) }
    }

    /// The keychain, which outlives the app, and the App Group's folder, which doesn't.
    private final class Phone {
        var keychain: Data?
        /// Takes nothing new; stuck, it doesn't let go of what it has either.
        var full = false, stuck = false
        let mark = FileManager.default.temporaryDirectory.appending(path: "paired-\(UUID().uuidString).txt")
        deinit { deleteApp() }
        func deleteApp() { try? FileManager.default.removeItem(at: mark) }
        var place: SharedPairingStore.Place {
            .init(read: { self.keychain }, write: { if self.full { return false }; self.keychain = $0; return true },
                  delete: { if !self.stuck { self.keychain = nil } }, mark: mark)
        }
        var shares: SharedPairing? { SharedPairingStore.loadForThisInstall(from: place) }
    }

    @Test func theSheetIsPairedFromTheFirstTimeTheAppOpens() {
        let phone = Phone()
        #expect(phone.shares == nil)
        #expect(SharedPairingStore.save(pairing, in: phone.place))
        #expect(phone.shares == pairing)
        // And from the next, with nothing to write.
        #expect(SharedPairingStore.save(pairing, in: phone.place))
        #expect(phone.shares == pairing)
    }

    @Test func pairingAgainGivesTheSheetTheNewOne() {
        let phone = Phone()
        let renewed = SharedPairing(deploymentURL: pairing.deploymentURL, token: "tok2")
        let other = SharedPairing(deploymentURL: URL(string: "https://bear-2.convex.cloud")!, token: "tok3")
        for next in [pairing, renewed, other] {
            #expect(SharedPairingStore.save(next, in: phone.place))
            #expect(phone.shares == next)
        }
        SharedPairingStore.clear(phone.place)
        #expect(phone.shares == nil && phone.keychain == nil)
    }

    @Test func aPairingFromBeforeTheAppWasDeletedIsNotUsed() {
        let phone = Phone()
        #expect(SharedPairingStore.save(pairing, in: phone.place))
        phone.deleteApp()
        #expect(phone.keychain != nil && phone.shares == nil)
        #expect(SharedPairingStore.save(pairing, in: phone.place))
        #expect(phone.shares == pairing)
    }

    @Test(arguments: [false, true]) func aCopyThatCannotBeWrittenLeavesTheSheetUnpaired(stuck: Bool) {
        let phone = Phone()
        let renewed = SharedPairing(deploymentURL: pairing.deploymentURL, token: "tok2")
        #expect(SharedPairingStore.save(pairing, in: phone.place))
        phone.full = true
        phone.stuck = stuck
        #expect(!SharedPairingStore.save(renewed, in: phone.place))
        #expect(phone.shares == nil)
        // Opening the app again puts it right.
        phone.full = false
        phone.stuck = false
        #expect(SharedPairingStore.save(renewed, in: phone.place))
        #expect(phone.shares == renewed)
    }

    @Test func aPictureGoesUpAndThenStartsTheThread() async throws {
        let server = Server([.success((#"{"status":"success","value":"https://up.example/1"}"#, 200)),
                             .success((#"{"storageId":"s1"}"#, 200)),
                             .success((#"{"status":"success","value":"c1"}"#, 200))])
        let send = sender(server)
        let id = try await send.upload(Data([1, 2]))
        try await send.start(text: "Look", images: [id], startKey: "k")
        #expect(await server.path(0) == "phone:imageUploadUrl")
        #expect(await server.asked[1].url == "https://up.example/1")
        #expect(await server.asked[1].type == "image/jpeg")
        #expect(await server.asked[1].body == Data([1, 2]))
        #expect(await server.asked[2].url == "https://bear-1.convex.cloud/api/mutation")
        #expect(await server.path(2) == "phone:create")
        // The backend refuses a startKey beside photos.
        #expect(await server.args(2) == #"{"images":["s1"],"text":"Look","token":"tok"}"#)
    }

    @Test func wordsAloneCarryAKeySoTryingAgainStartsOneThread() async throws {
        let server = Server([.success((#"{"status":"success","value":"c1"}"#, 200))])
        let key = ShareSender.startKey(now: Date(timeIntervalSince1970: 1_766_000_000))
        try await sender(server).start(text: "Hi", images: [], startKey: key)
        #expect(await server.args(0) == #"{"startKey":"\#(key)","text":"Hi","token":"tok"}"#)
        // phone.ts checks this shape.
        #expect(key.wholeMatch(of: /\d{13}-[A-Fa-f0-9]{8}-(?:[A-Fa-f0-9]{4}-){3}[A-Fa-f0-9]{12}/) != nil)
    }

    @Test(arguments: [
        (Result<(String, Int), URLError>.failure(URLError(.notConnectedToInternet)), ShareFailure.offline),
        // A hotel's sign-in page in the way: refused before anything was sent.
        (.failure(URLError(.serverCertificateUntrusted)), .offline),
        (.failure(URLError(.timedOut)), .unsure),
        (.failure(URLError(.networkConnectionLost)), .unsure),
        (.success(("<html>", 502)), .unsure),
        (.success((#"{"status":"error","errorMessage":"x","errorData":{"kind":"auth","message":"No"}}"#, 560)), .signedOut),
        (.success((#"{"status":"error","errorMessage":"x","errorData":{"kind":"tooMany","message":"Too much is waiting"}}"#, 560)), .refused("Too much is waiting")),
    ])
    func aFailedStartSaysWhetherItCouldHaveStarted(answer: Result<(String, Int), URLError>, expected: ShareFailure) async {
        await #expect(throws: expected) { try await sender(Server([answer])).start(text: "Hi", images: [], startKey: "k") }
    }

    @Test func troubleUploadingIsNeverUnsure() async {
        await #expect(throws: ShareFailure.offline) { try await sender(Server([.failure(URLError(.timedOut))])).upload(Data()) }
        let lost = Server([.success((#"{"status":"success","value":"https://up.example/1"}"#, 200)), .failure(URLError(.networkConnectionLost))])
        await #expect(throws: ShareFailure.offline) { try await sender(lost).upload(Data()) }
    }

    @Test(arguments: [(502, ShareFailure.offline), (200, .offline), (413, .refused("Couldn't upload the picture."))])
    func onlyAnAnswerAboutThePictureRefusesIt(status: Int, expected: ShareFailure) async {
        let server = Server([.success((#"{"status":"success","value":"https://up.example/1"}"#, 200)), .success(("<html>", status))])
        await #expect(throws: expected) { try await sender(server).upload(Data()) }
    }

    @Test func theNoteComesFirstAndNothingIsSaidTwice() {
        let shared = SharedWords.tidy(["A page", " A page\n", "https://example.com/", ""])
        #expect(shared == ["A page", "https://example.com/"])
        #expect(SharedWords.message(note: " Read this \n", shared: shared) == "Read this\n\nA page\n\nhttps://example.com/")
        #expect(SharedWords.message(note: "", shared: []) == "")
    }

    @Test func hiddenCharactersAreLeftOutAndEmojiKept() {
        #expect(SharedWords.tidy(["a\u{200B}\u{202E}b\u{E0041}\u{0007}\r\nc"]) == ["ab\nc"])
        #expect(SharedWords.tidy(["👩‍💻 ❤️"]) == ["👩‍💻 ❤️"])
        #expect(SharedWords.tidy([String(repeating: "a", count: 30_000)])[0].count == SharedWords.maxScalars)
        // Neither of emoji's own can spell anything out, or stand for a picture.
        #expect(SharedWords.tidy(["a\u{200D}\u{FE0F}\u{200D}b\u{FE0F}\u{FFFC}"]) == ["ab"])
        #expect(SharedWords.tidy(["❤\u{FE0F}\u{FE0F}\u{200D}\u{200D}🔥"]) == ["❤️‍🔥"])
    }

    @Test func aKeptShareWaitsForTheAppOldestFirst() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "outbox-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let outbox = ShareOutbox(folder: folder)
        let bear = pairing.deploymentURL
        #expect(outbox.next(for: bear) == nil)
        try outbox.save(text: "Second", photos: [], for: bear, now: Date(timeIntervalSince1970: 1_766_000_002))
        try outbox.save(text: "First", photos: [Data([1]), Data([2])], for: bear, now: Date(timeIntervalSince1970: 1_766_000_001))
        let first = try #require(outbox.next(for: bear))
        #expect(first.text == "First")
        #expect(first.photos == [Data([1]), Data([2])])
        #expect(outbox.next(for: bear)?.id == first.id)
        outbox.remove(first.id)
        #expect(outbox.next(for: bear)?.text == "Second")
        outbox.clear()
        #expect(outbox.next(for: bear) == nil)
    }

    @Test func aShareKeptForOneBackendNeverOpensOnAnother() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "outbox-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let outbox = ShareOutbox(folder: folder)
        let other = URL(string: "https://bear-2.convex.cloud")!
        try outbox.save(text: "Old Mac", photos: [], for: pairing.deploymentURL, now: Date(timeIntervalSince1970: 1_766_000_001))
        try outbox.save(text: "New Mac", photos: [], for: other, now: Date(timeIntervalSince1970: 1_766_000_002))
        #expect(outbox.next(for: other)?.text == "New Mac")
        #expect(outbox.next(for: pairing.deploymentURL) == nil)
    }
}
