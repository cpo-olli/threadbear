import Foundation
import Security

// What the share extension (ios/ShareExtension) needs to start a thread by
// itself: the pairing, the words, the requests, and somewhere to leave a
// share that couldn't go. The extension compiles this file, PhotoPrep.swift
// and PushKey.swift itself rather than loading ThreadbearKit, whose Convex
// client is too big for an extension's memory. So nothing here may use
// anything else in the kit.

/// The pairing, where the extension can read it: a copy of the app's own
/// (PairingStore), kept in the keychain under the shared App Group.
public struct SharedPairing: Codable, Equatable, Sendable {
    public var deploymentURL: URL
    public var token: String

    public init(deploymentURL: URL, token: String) {
        self.deploymentURL = deploymentURL
        self.token = token
    }
}

public enum SharedPairingStore {
    static let service = "com.mikecann.threadbear.sharePairing"

    /// Where the copy's kept: the keychain, and a file in the App Group's folder
    /// saying this install of the app wrote it. Tests bring their own.
    struct Place {
        var read: () -> Data?
        var write: (Data) -> Bool
        var delete: () -> Void
        /// Nil off the phone, where there's no App Group.
        var mark: URL?
    }

    /// The keychain's written only when it differs, as this is asked each time
    /// the app opens.
    @discardableResult
    public static func save(_ pairing: SharedPairing) -> Bool { save(pairing, in: phone) }

    /// For the extension: only what this install of the app was paired with.
    /// The keychain outlives the app being deleted, and someone can share
    /// before opening it again; the App Group's folder goes with the app.
    public static func loadForThisInstall() -> SharedPairing? { loadForThisInstall(from: phone) }

    public static func clear() { clear(phone) }

    static func save(_ pairing: SharedPairing, in place: Place) -> Bool {
        if load(from: place) != pairing {
            // The mark goes first: stopped or refused from here on, the sheet's
            // unpaired, never still sending to the Mac before.
            clear(place)
            guard let data = try? JSONEncoder().encode(pairing), place.write(data) else { return false }
        }
        // And comes back last. Written before the copy was replaced it was gone
        // again, and a phone that was paired was told to pair until the app was
        // next opened afresh (Mike's, 30 Dec 2026).
        guard let mark = place.mark else { return true }
        return (try? Data(pairing.deploymentURL.absoluteString.utf8).write(to: mark, options: .atomic)) != nil
    }

    static func loadForThisInstall(from place: Place) -> SharedPairing? {
        guard let pairing = load(from: place), let mark = place.mark,
              (try? Data(contentsOf: mark)) == Data(pairing.deploymentURL.absoluteString.utf8) else { return nil }
        return pairing
    }

    static func clear(_ place: Place) {
        if let mark = place.mark { try? FileManager.default.removeItem(at: mark) }
        place.delete()
    }

    private static func load(from place: Place) -> SharedPairing? {
        place.read().flatMap { try? JSONDecoder().decode(SharedPairing.self, from: $0) }
    }

    private static var phone: Place {
        Place(read: {
            var query = item
            query[kSecReturnData as String] = true
            var out: AnyObject?
            return SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
        }, write: { data in
            var new = item
            new[kSecValueData as String] = data
            new[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            return SecItemAdd(new as CFDictionary, nil) == errSecSuccess
        }, delete: {
            SecItemDelete(item as CFDictionary)
        }, mark: mark)
    }

    private static var mark: URL? {
        #if os(iOS)
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: PushKeyStore.accessGroup)?.appending(path: "paired.txt")
        #else
        nil
        #endif
    }

    private static var item: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
         kSecAttrAccount as String: "pairing", kSecAttrAccessGroup as String: PushKeyStore.accessGroup]
    }
}

/// The new thread's first message: your note, then what was shared.
public enum SharedWords {
    /// As much as a threadbear://new link may bring (NewThreadLink).
    public static let maxScalars = 20_000

    public static func message(note: String, shared: [String]) -> String {
        ([note.trimmingCharacters(in: .whitespacesAndNewlines)] + shared).filter { !$0.isEmpty }.joined(separator: "\n\n")
    }

    /// What was shared, tidied: hidden characters out, and nothing twice (a
    /// selection often comes as both the item's text and its attachment).
    public static func tidy(_ pieces: [String]) -> [String] {
        var out: [String] = []
        var left = maxScalars
        for piece in pieces {
            let words = String(String.UnicodeScalarView(plain(piece).unicodeScalars.prefix(left)))
                .trimmingCharacters(in: .whitespacesAndNewlines)
            guard !words.isEmpty, !out.contains(words) else { continue }
            out.append(words)
            left -= words.unicodeScalars.count
        }
        return out
    }

    /// Characters that draw as nothing out, so a web page can't slip in words
    /// you don't see before Start. The two that emoji are built with stay
    /// where one can be, never as a run or after plain letters, which could
    /// spell something out. U+FFFC (where a picture was in copied words) would
    /// read as one of the message's own pictures (InlinePictures).
    static func plain(_ text: String) -> String {
        var kept = String.UnicodeScalarView()
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n")
        for s in lines.unicodeScalars {
            if s == "\r" || s.value == 0x2028 || s.value == 0x2029 { kept.append("\n"); continue }
            if s == "\n" || s == "\t" { kept.append(s); continue }
            if s.value == 0xFE0F {
                if kept.last?.properties.isEmoji == true { kept.append(s) }
                continue
            }
            if s.value == 0x200D {
                if let last = kept.last, !last.isASCII, last != s { kept.append(s) }
                continue
            }
            if s.properties.generalCategory == .control || s.properties.isDefaultIgnorableCodePoint || (0xFFF9...0xFFFC).contains(s.value) { continue }
            kept.append(s)
        }
        return String(kept)
    }
}

/// Why a share didn't start a thread, and so what can be done with it.
public enum ShareFailure: LocalizedError, Equatable {
    /// It never got there: safe to try again, or to keep for the app.
    case offline
    /// The request went and no answer came: it may have started.
    case unsure
    case signedOut
    case refused(String)

    public var errorDescription: String? {
        switch self {
        case .offline: "Couldn't reach Threadbear. Check your connection."
        case .unsure: "No answer came back, so it may have started. Check your inbox before trying again."
        case .signedOut: "This iPhone is no longer paired. Open Threadbear to pair it again."
        case .refused(let why): why
        }
    }
}

/// Starts a thread over Convex's plain HTTP API, with the calls the app's
/// New thread sheet makes (phone:imageUploadUrl, phone:create). It names no
/// runner, so the backend picks the first one online in your order.
public struct ShareSender: Sendable {
    public typealias Post = @Sendable (URLRequest, Data) async throws -> (Data, Int)

    let pairing: SharedPairing
    let post: Post

    public init(pairing: SharedPairing, post: @escaping Post = ShareSender.urlSessionPost) {
        self.pairing = pairing
        self.post = post
    }

    public static let urlSessionPost: Post = { request, body in
        let (data, response) = try await URLSession.shared.upload(for: request, from: body)
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }

    /// A key for words with no photos: sent again with the same one, they
    /// still start only one thread (phone.ts, create's startKey).
    public static func startKey(now: Date = .now) -> String {
        "\(Int64(now.timeIntervalSince1970 * 1000))-\(UUID().uuidString)"
    }

    /// Returns the photo's storage id. Nothing has started yet, so any
    /// trouble on the way is just being offline.
    public func upload(_ jpeg: Data) async throws -> String {
        let answer: Any
        do { answer = try await mutation("phone:imageUploadUrl", [:]) } catch ShareFailure.unsure { throw ShareFailure.offline }
        guard let text = answer as? String, let url = URL(string: text) else { throw ShareFailure.refused("Couldn't upload the picture.") }
        var request = URLRequest(url: url, timeoutInterval: 60)
        request.httpMethod = "POST"
        request.setValue("image/jpeg", forHTTPHeaderField: "Content-Type")
        let data: Data
        let status: Int
        do { (data, status) = try await post(request, jpeg) } catch {
            try Task.checkCancellation()
            throw ShareFailure.offline
        }
        if (400..<500).contains(status) { throw ShareFailure.refused("Couldn't upload the picture.") }
        // A server in trouble, or a hotel's sign-in page in its place.
        guard status == 200, let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = body["storageId"] as? String else { throw ShareFailure.offline }
        return id
    }

    public func start(text: String, images: [String], startKey: String) async throws {
        var args: [String: Any] = ["text": text]
        if images.isEmpty { args["startKey"] = startKey } else { args["images"] = images }
        _ = try await mutation("phone:create", args)
    }

    private func mutation(_ name: String, _ args: [String: Any]) async throws -> Any {
        var request = URLRequest(url: pairing.deploymentURL.appendingPathComponent("api/mutation"), timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let all = args.merging(["token": pairing.token]) { $1 }
        let body = try JSONSerialization.data(withJSONObject: ["path": name, "args": all, "format": "json"])
        let data: Data
        let status: Int
        do { (data, status) = try await post(request, body) } catch {
            try Task.checkCancellation()
            throw Self.neverSent(error) ? ShareFailure.offline : ShareFailure.unsure
        }
        // 560 is Convex's own status for a function that threw.
        guard status == 200 || status == 560, let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw ShareFailure.unsure
        }
        if answer["status"] as? String == "success" { return answer["value"] ?? NSNull() }
        let why = answer["errorData"] as? [String: Any]
        if why?["kind"] as? String == "auth" { throw ShareFailure.signedOut }
        throw ShareFailure.refused(why?["message"] as? String ?? "Threadbear couldn't start it.")
    }

    /// The connection was never made, so the request can't have arrived.
    static func neverSent(_ error: any Error) -> Bool {
        guard let code = (error as? URLError)?.code else { return false }
        return [.notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed, .dataNotAllowed,
                .internationalRoamingOff, .callIsActive, .secureConnectionFailed,
                .serverCertificateUntrusted, .serverCertificateHasUnknownRoot,
                .serverCertificateHasBadDate, .serverCertificateNotYetValid].contains(code)
    }
}

/// Shares that couldn't be sent, kept in the App Group for the app to open in
/// its New thread sheet. A folder each: server.txt (the backend it was for),
/// words.txt and the photos in order.
public struct ShareOutbox: Sendable {
    public struct Draft: Sendable, Equatable {
        public let id: String
        public let text: String
        public let photos: [Data]
    }

    let folder: URL

    public init(folder: URL) { self.folder = folder }

    /// Nil when the App Group isn't there (a build signed without it).
    public static func shared(group: String = PushKeyStore.accessGroup) -> ShareOutbox? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
            .map { ShareOutbox(folder: $0.appending(path: "Shared", directoryHint: .isDirectory)) }
    }

    /// Written aside and moved in whole, so the app never opens half of one.
    public func save(text: String, photos: [Data], for server: URL, now: Date = .now) throws {
        let files = FileManager.default
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        var kept = folder
        var flags = URLResourceValues()
        flags.isExcludedFromBackup = true
        try? kept.setResourceValues(flags)
        // Named by time, so the oldest is first.
        let id = ShareSender.startKey(now: now)
        let making = folder.appending(path: ".\(id)", directoryHint: .isDirectory)
        do {
            try files.createDirectory(at: making, withIntermediateDirectories: false)
            try write(Data(server.absoluteString.utf8), to: making.appending(path: "server.txt"))
            try write(Data(text.utf8), to: making.appending(path: "words.txt"))
            for (i, photo) in photos.enumerated() { try write(photo, to: making.appending(path: "\(i).jpg")) }
            try files.moveItem(at: making, to: folder.appending(path: id, directoryHint: .isDirectory))
        } catch {
            try? files.removeItem(at: making)
            throw error
        }
    }

    /// The oldest one waiting for this backend. It stays until `remove`. One
    /// for another goes: the sheet can have been left open while the phone was
    /// paired with somewhere else, then saved.
    public func next(for server: URL) -> Draft? {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        for id in names.filter({ !$0.hasPrefix(".") }).sorted() {
            let dir = folder.appending(path: id, directoryHint: .isDirectory)
            guard (try? Data(contentsOf: dir.appending(path: "server.txt"))) == Data(server.absoluteString.utf8) else {
                remove(id)
                continue
            }
            guard let words = try? Data(contentsOf: dir.appending(path: "words.txt")) else { continue }
            var photos: [Data] = []
            while let photo = try? Data(contentsOf: dir.appending(path: "\(photos.count).jpg")) { photos.append(photo) }
            return Draft(id: id, text: String(decoding: words, as: UTF8.self), photos: photos)
        }
        return nil
    }

    public func remove(_ id: String) {
        try? FileManager.default.removeItem(at: folder.appending(path: id, directoryHint: .isDirectory))
    }

    public func clear() { try? FileManager.default.removeItem(at: folder) }

    private func write(_ data: Data, to url: URL) throws {
        #if os(iOS)
        try data.write(to: url, options: [.completeFileProtectionUntilFirstUserAuthentication])
        #else
        try data.write(to: url)
        #endif
    }
}
