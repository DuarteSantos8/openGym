import Foundation
import Security

// Only public certificates go in the binding. The signing key belongs to a SecIdentity
// in the app's private access group. A missing key must never look like an unbound server.
enum ServerIdentity {
    enum Failure: String, Error { case unavailable, expired, invalid }
    private static let service = "ch.duartesantos.opengym.client-identity"
    private static let protection = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly

    static func origin(_ url: URL) -> String? {
        guard url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
              let host = url.host?.lowercased(), !host.isEmpty else { return nil }
        return "\(host):\(url.port ?? 443)"
    }

    private static func query(_ origin: String) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: origin]
    }

    static func chain(_ origin: String) throws -> [SecCertificate]? {
        var q = query(origin)
        q[kSecReturnData] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = item as? Data,
              let encoded = try? PropertyListDecoder().decode([Data].self, from: bytes),
              !encoded.isEmpty else { throw Failure.unavailable }
        return try encoded.map {
            guard let cert = SecCertificateCreateWithData(nil, $0 as CFData) else { throw Failure.invalid }
            return cert
        }
    }

    // Hold the same lock through the Keychain commit and the challenge decision.
    // A reimport of the same leaf still starts a new selection.
    final class Selection {
        fileprivate static let lock = NSLock()
        private static let current = NSMapTable<NSString, Selection>.strongToWeakObjects()
        // Uploads can spend minutes crossing the bridge before a task exists.
        // Keep the revision alive even when the last weak Selection goes away.
        private static var revisions: [String: String] = [:]
        let revision: String
        private init(_ revision: String) { self.revision = revision }
        fileprivate var revoked = false
        private let tasks = NSHashTable<URLSessionTask>.weakObjects()

        static func capture(_ origin: String) -> Selection {
            lock.lock()
            defer { lock.unlock() }
            if let selection = current.object(forKey: origin as NSString) { return selection }
            let selection = Selection(revisions[origin] ?? "initial")
            current.setObject(selection, forKey: origin as NSString)
            return selection
        }

        func chain(_ origin: String) throws -> [SecCertificate]? {
            // Keychain can block. Validate even a missing binding after the read so
            // a concurrent removal can't turn a pending request into plain HTTPS.
            let chain = try ServerIdentity.chain(origin)
            Self.lock.lock()
            defer { Self.lock.unlock() }
            guard !revoked else { throw Failure.unavailable }
            return chain
        }

        fileprivate func track(_ task: URLSessionTask) {
            Self.lock.lock()
            let cancel = revoked
            if !cancel { tasks.add(task) }
            Self.lock.unlock()
            if cancel { task.cancel() }
        }

        fileprivate static func change(_ origin: String, expected: Selection? = nil, write: () throws -> Void) throws {
            lock.lock()
            var cancel: [URLSessionTask] = []
            defer {
                lock.unlock()
                for task in cancel { task.cancel() }
            }
            if expected?.revoked == true { throw Failure.unavailable }
            try write()
            revisions[origin] = UUID().uuidString
            if let old = current.object(forKey: origin as NSString) {
                old.revoked = true
                cancel = old.tasks.allObjects
                current.removeObject(forKey: origin as NSString)
            }
        }
    }

    static func clear(_ origin: String) throws {
        try Selection.change(origin) {
            let result = SecItemDelete(query(origin) as CFDictionary)
            guard result == errSecSuccess || result == errSecItemNotFound else { throw Failure.unavailable }
        }
    }

    static func install(_ data: Data, password: String, for origin: String, expected: Selection? = nil) throws {
        var items: CFArray?
        let options = [kSecImportExportPassphrase: password] as CFDictionary
        guard SecPKCS12Import(data as CFData, options, &items) == errSecSuccess,
              let records = items as? [[String: Any]], records.count == 1, let record = records.first,
              let value = record[kSecImportItemIdentity as String],
              let certs = record[kSecImportItemCertChain as String] as? [SecCertificate],
              let leaf = certs.first else { throw Failure.invalid }
        try checkDate(leaf)
        let identity = value as! SecIdentity
        let add: [CFString: Any] = [kSecValueRef: identity, kSecAttrAccessible: protection]
        let result = SecItemAdd(add as CFDictionary, nil)
        guard result == errSecSuccess || result == errSecDuplicateItem else { throw Failure.unavailable }
        // Verify retrieval before replacing a working selection, including on duplicate imports.
        _ = try credential(certs)
        let bytes = try PropertyListEncoder().encode(certs.map { SecCertificateCopyData($0) as Data })
        try Selection.change(origin, expected: expected) {
            let q = query(origin)
            let update = [kSecValueData: bytes] as CFDictionary
            var status = SecItemUpdate(q as CFDictionary, update)
            if status == errSecItemNotFound {
                var entry = q
                entry[kSecAttrAccessible] = protection
                entry[kSecValueData] = bytes
                status = SecItemAdd(entry as CFDictionary, nil)
            }
            guard status == errSecSuccess else { throw Failure.unavailable }
        }
    }

    static func checkDate(_ cert: SecCertificate) throws {
        if #available(iOS 18, *) {
            if let end = SecCertificateCopyNotValidAfterDate(cert) as Date?, end <= Date() { throw Failure.expired }
            if let start = SecCertificateCopyNotValidBeforeDate(cert) as Date?, start > Date() { throw Failure.invalid }
        }
    }

    static func credential(_ certs: [SecCertificate]) throws -> URLCredential {
        guard let leaf = certs.first else { throw Failure.invalid }
        try checkDate(leaf)
        // On iOS 15–17 the direct date accessors are unavailable. Only bind or
        // present an identity that Keychain considers valid at lookup time.
        let q: [CFString: Any] = [
            kSecClass: kSecClassIdentity, kSecReturnRef: true,
            kSecMatchLimit: kSecMatchLimitAll, kSecMatchValidOnDate: Date()
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess,
              let identities = item as? [SecIdentity] else { throw Failure.unavailable }
        for identity in identities {
            var cert: SecCertificate?
            guard SecIdentityCopyCertificate(identity, &cert) == errSecSuccess, let cert,
                  CFEqual(cert, leaf) else { continue }
            // Foundation indexes the first intermediate when given a non-nil array.
            let intermediates = certs.count > 1 ? Array(certs.dropFirst()) : nil
            return URLCredential(identity: identity, certificates: intermediates, persistence: .none)
        }
        throw Failure.unavailable
    }
}

// URLSession reads a file upload asynchronously. Keep it until completion or
// cancellation instead of accumulating an entire video in the app's heap.
final class IdentityUpload {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    private(set) var count = 0

    func append(_ bytes: Data) throws {
        if count == 0 {
            // Each chunk and URLSession reopen the file. After a screen lock,
            // completeFileProtectionUnlessOpen failed on the second chunk (513).
            try bytes.write(to: url, options: [.withoutOverwriting, .completeFileProtectionUntilFirstUserAuthentication])
        } else {
            let file = try FileHandle(forWritingTo: url)
            defer { try? file.close() }
            try file.seekToEnd()
            try file.write(contentsOf: bytes)
        }
        count += bytes.count
    }

    deinit { try? FileManager.default.removeItem(at: url) }
}

// WebKit can hide a client challenge behind a generic network failure. Check
// the same HTTPS origin without sending the pairing code or any credentials.
final class CertificateProbe: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private let url: URL
    private var requested = false

    init(url: URL) { self.url = url }

    func task(_ completion: @escaping (Bool) -> Void) -> URLSessionDataTask {
        let config = URLSessionConfiguration.ephemeral
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForResource = 3
        let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        var request = URLRequest(url: url)
        request.httpMethod = "HEAD"
        return session.dataTask(with: request) { _, _, _ in
            session.finishTasksAndInvalidate()
            completion(self.requested)
        }
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let space = challenge.protectionSpace
        if space.authenticationMethod == NSURLAuthenticationMethodServerTrust {
            completionHandler(.performDefaultHandling, nil)
            return
        }
        requested = space.authenticationMethod == NSURLAuthenticationMethodClientCertificate &&
            !space.isProxy() && space.protocol?.lowercased() == "https" &&
            "\(space.host.lowercased()):\(space.port)" == ServerIdentity.origin(url)
        completionHandler(.cancelAuthenticationChallenge, nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

// One ephemeral session per exchange. No redirects, disk cache, cookies or shared credentials.
final class IdentitySession: NSObject, URLSessionDataDelegate, URLSessionDownloadDelegate, @unchecked Sendable {
    private let origin: String
    private let selection: ServerIdentity.Selection
    private let credential: URLCredential
    private let progress: ((Int64) -> Void)?
    private let limit: Int
    private var lastReported: Int64 = 0
    private var nextReport = DispatchTime.now()
    private var data = Data()
    private var upload: IdentityUpload?
    private var offeredCredential = false
    private var transferError: String?
    private var completion: ((Data, HTTPURLResponse?, String?) -> Void)?

    private init(origin: String, selection: ServerIdentity.Selection, chain: [SecCertificate], limit: Int, progress: ((Int64) -> Void)? = nil) throws {
        self.selection = selection
        self.origin = origin
        credential = try ServerIdentity.credential(chain)
        self.limit = limit
        self.progress = progress
    }

    static func selected(_ url: URL, limit: Int, revision: String? = nil, progress: ((Int64) -> Void)? = nil) throws -> IdentitySession? {
        guard let origin = ServerIdentity.origin(url) else { return nil }
        let selection = ServerIdentity.Selection.capture(origin)
        if let revision, revision != selection.revision { throw ServerIdentity.Failure.unavailable }
        guard let chain = try selection.chain(origin) else { return nil }
        return try IdentitySession(origin: origin, selection: selection, chain: chain, limit: limit, progress: progress)
    }

    private func session(_ config: URLSessionConfiguration) -> URLSession {
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.urlCache = nil
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }

    static func background(_ url: URL, config: URLSessionConfiguration) throws -> URLSession {
        try selected(url, limit: 0)?.session(config) ?? URLSession(configuration: config)
    }

    static func track(_ task: URLSessionTask, in session: URLSession) {
        (session.delegate as? IdentitySession)?.selection.track(task)
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodClientCertificate else {
            completionHandler(.performDefaultHandling, nil)
            return
        }
        guard !space.isProxy(), space.protocol?.lowercased() == "https",
              "\(space.host.lowercased()):\(space.port)" == origin, challenge.previousFailureCount == 0 else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        ServerIdentity.Selection.lock.lock()
        defer { ServerIdentity.Selection.lock.unlock() }
        guard !selection.revoked else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        offeredCredential = true
        completionHandler(.useCredential, credential)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func start(_ request: URLRequest, upload: IdentityUpload?, download: Bool,
               completion: @escaping (Data, HTTPURLResponse?, String?) -> Void) -> URLSessionTask {
        self.completion = completion
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 60
        let session = session(config)
        let task: URLSessionTask
        if let upload {
            self.upload = upload
            task = session.uploadTask(with: request, fromFile: upload.url)
        } else if download { task = session.downloadTask(with: request) }
        else { task = session.dataTask(with: request) }
        selection.track(task)
        return task
    }

    // A fast download produced 712 callbacks in 92 ms. As on Android, keep
    // the first and final counts and limit intermediate bridge events.
    private func report(_ bytes: Int64, final: Bool = false) {
        guard let progress, bytes > lastReported else { return }
        let now = DispatchTime.now()
        guard final || now >= nextReport else { return }
        lastReported = bytes
        nextReport = now + .milliseconds(100)
        progress(bytes)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
                    totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        report(totalBytesSent)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive chunk: Data) {
        if data.count + chunk.count > limit {
            transferError = "too-large"
            dataTask.cancel()
            return
        }
        data.append(chunk)
        if dataTask.originalRequest?.httpMethod == "GET" { report(Int64(data.count)) }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        if totalBytesWritten > limit || totalBytesExpectedToWrite > limit {
            transferError = "too-large"
            downloadTask.cancel()
            return
        }
        report(totalBytesWritten)
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        // URLSession removes its temporary file on return. Keep only the mapping
        // while the bridge consumes the response in pieces.
        do {
            let bytes = try Data(contentsOf: location, options: .alwaysMapped)
            if bytes.count > limit { transferError = "too-large" }
            else { data = bytes }
        } catch { transferError = "save" }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        upload = nil
        session.finishTasksAndInvalidate()
        var problem: String?
        if let error = error as? URLError {
            switch error.code {
            // URLSession can replace an HTTP 403 (including an Access refusal)
            // with -1206 even when the proxy accepted the client certificate.
            case .clientCertificateRequired: problem = offeredCredential ? "tls" : "required"
            case .clientCertificateRejected: problem = "rejected"
            case .serverCertificateUntrusted, .serverCertificateHasBadDate,
                 .serverCertificateHasUnknownRoot, .serverCertificateNotYetValid:
                problem = "trust"
                // URLSession reports -1202 for both a bad chain and a wrong host.
                // Read the failed trust decision only after the task has ended.
                var reason: CFError?
                if let trust = error.failureURLPeerTrust,
                   !SecTrustEvaluateWithError(trust, &reason), let reason,
                   CFErrorGetDomain(reason) as String == NSOSStatusErrorDomain,
                   CFErrorGetCode(reason) == errSecHostNameMismatch {
                    problem = "hostname"
                }
            case .secureConnectionFailed: problem = "tls"
            default: problem = "network"
            }
        } else if error != nil { problem = "network" }
        if transferError == nil && problem == nil {
            report(task.originalRequest?.httpMethod == "GET" ? Int64(data.count) : task.countOfBytesSent, final: true)
        }
        completion?(data, task.response as? HTTPURLResponse, transferError ?? problem)
        completion = nil
    }
}
